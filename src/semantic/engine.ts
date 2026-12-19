// 本機語意搜尋：在你的裝置上跑一個小型多語模型，把筆記段落變成向量，
// 搜尋時找「意思相近」的段落。不連任何 AI 服務、不需要金鑰、不送出筆記內容。
// 只有第一次下載模型和執行程式時會連網（下載前會先問你）。
import { Notice, requestUrl, TFile, type App, type DataAdapter } from "obsidian";
import { splitPassages } from "./passages.ts";
import { planUpdate, VectorIndex, type IndexMeta, type SemanticHit, type VaultFile } from "./vindex.ts";

/** 模型要用的 WebAssembly 執行檔（固定版本，和打包進外掛的程式配對），從 npm 的官方 CDN 下載 */
export const ORT_VERSION = "1.22.0-dev.20250409-89f8206ba4";
const RUNTIME_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const RUNTIME_FILES = ["ort-wasm-simd-threaded.jsep.wasm"];

/** 多語嵌入模型：multilingual-e5-small（MIT 授權），量化版 */
export const MODEL_ID = "Xenova/multilingual-e5-small";
export const MODEL_LICENSE = "MIT";
const MODEL_FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"];
/** 查不到大小時先用的估計值（MB） */
export const APPROX_MB = 140;

export type EngineState = "off" | "missing" | "downloading" | "loading" | "ready" | "indexing" | "paused" | "error";

export interface Embedder {
  dim: number;
  embed(texts: string[], kind: "query" | "passage"): Promise<Float32Array[]>;
}

export interface EngineOptions {
  /** 外掛資料夾（例如 .obsidian/plugins/inbox-compass） */
  dir: string;
  /** 不建索引的資料夾 */
  exclude: () => string[];
  /** 測試用：換成別的模型 */
  modelId?: string;
}

/** 至少要有最像那筆的幾成像，才算「意思相近」 */
export const RELATIVE_FLOOR = 0.92;

const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/** 讓畫面喘口氣：用 MessageChannel，視窗在背景時也不會被拖慢（setTimeout 在背景會被延遲很多） */
const channel = new MessageChannel();
const waiting: (() => void)[] = [];
channel.port1.onmessage = () => waiting.shift()?.();
const yieldNow = () => new Promise<void>((r) => { waiting.push(r); channel.port2.postMessage(0); });

export class SemanticEngine {
  state: EngineState = "off";
  done = 0;
  total = 0;
  error = "";
  index: VectorIndex | null = null;
  private embedder: Embedder | null = null;
  private loadingEmbedder: Promise<Embedder> | null = null;
  private running = false;
  private paused = false;
  private stopped = false;
  private dirty = new Set<string>();
  private listeners = new Set<() => void>();
  private queryCache = new Map<string, Float32Array>();
  private timer = 0;
  readonly modelId: string;

  constructor(private app: App, private opts: EngineOptions) {
    this.modelId = opts.modelId ?? MODEL_ID;
  }

  private get adapter(): DataAdapter { return this.app.vault.adapter; }
  private get base() { return `${this.opts.dir}/semantic`; }
  private runtimePath(f: string) { return `${this.base}/runtime/${f}`; }
  private modelPath(f: string) { return `${this.base}/model/${this.modelId}/${f}`; }

  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { this.listeners.forEach((f) => f()); }
  private set(state: EngineState) { this.state = state; this.emit(); }

  get isReady(): boolean { return !!this.index && (this.state === "ready" || this.state === "indexing" || this.state === "paused"); }
  get isPaused(): boolean { return this.paused; }

  /** 模型和執行程式都下載好了嗎 */
  async installed(): Promise<boolean> {
    for (const f of RUNTIME_FILES) if (!(await this.adapter.exists(this.runtimePath(f)))) return false;
    for (const f of MODEL_FILES) if (!(await this.adapter.exists(this.modelPath(f)))) return false;
    return true;
  }

  /** 已經佔了多少空間（MB） */
  async diskMB(): Promise<number> {
    let bytes = 0;
    const walk = async (dir: string) => {
      if (!(await this.adapter.exists(dir))) return;
      const ls = await this.adapter.list(dir);
      for (const f of ls.files) bytes += (await this.adapter.stat(f))?.size ?? 0;
      for (const d of ls.folders) await walk(d);
    };
    await walk(this.base);
    return bytes / 1048576;
  }

  /** 下載前先問大小：跟伺服器要每個檔案的大小（只問大小，不下載） */
  async downloadSize(): Promise<{ mb: number; exact: boolean }> {
    let bytes = 0, exact = true;
    for (const url of this.urls().map((u) => u.url)) {
      try {
        const r = await requestUrl({ url, method: "HEAD", throw: false });
        const h = r.headers ?? {};
        const n = Number(h["x-linked-size"] ?? h["X-Linked-Size"] ?? h["content-length"] ?? h["Content-Length"] ?? 0);
        if (n > 0) bytes += n; else exact = false;
      } catch { exact = false; }
    }
    return exact && bytes > 0 ? { mb: bytes / 1048576, exact: true } : { mb: Math.max(APPROX_MB, bytes / 1048576), exact: false };
  }

  private urls(): { url: string; path: string }[] {
    return [
      ...RUNTIME_FILES.map((f) => ({ url: RUNTIME_BASE + f, path: this.runtimePath(f) })),
      ...MODEL_FILES.map((f) => ({ url: `https://huggingface.co/${this.modelId}/resolve/main/${f}`, path: this.modelPath(f) })),
    ];
  }

  private async mkdirs(path: string) {
    const parts = path.split("/").slice(0, -1);
    let cur = "";
    for (const p of parts) {
      cur = cur ? `${cur}/${p}` : p;
      if (!(await this.adapter.exists(cur))) await this.adapter.mkdir(cur);
    }
  }

  /** 下載模型和執行程式（使用者按了確認才會呼叫）。onFile：第幾個檔案、總共幾個 */
  async download(onFile?: (i: number, n: number, name: string) => void): Promise<boolean> {
    const list = this.urls();
    this.set("downloading");
    try {
      for (let i = 0; i < list.length; i++) {
        const { url, path } = list[i];
        onFile?.(i, list.length, path.split("/").pop() ?? "");
        if (await this.adapter.exists(path)) continue;
        const r = await requestUrl({ url, method: "GET", throw: false });
        if (r.status !== 200) throw new Error(`下載失敗（${r.status}）：${path.split("/").pop()}`);
        await this.mkdirs(path);
        await this.adapter.writeBinary(path + ".part", r.arrayBuffer);
        await this.adapter.rename(path + ".part", path);
      }
      onFile?.(list.length, list.length, "");
      this.set("loading");
      return true;
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.set("error");
      return false;
    }
  }

  /** 刪掉模型、執行程式和索引 */
  async remove(): Promise<void> {
    this.stop();
    this.embedder = null;
    this.loadingEmbedder = null;
    this.index = null;
    if (await this.adapter.exists(this.base)) await this.adapter.rmdir(this.base, true);
    this.set("missing");
  }

  /** 載入模型（只讀外掛資料夾裡的檔案，不連網） */
  async loadEmbedder(): Promise<Embedder> {
    if (this.embedder) return this.embedder;
    this.loadingEmbedder ??= (async () => {
      // 打包進來的 WebAssembly 版執行環境：執行檔用下載好的，單執行緒（手機也能跑）
      const ort = await import("onnxruntime-web");
      ort.env.wasm.wasmBinary = await this.adapter.readBinary(this.runtimePath("ort-wasm-simd-threaded.jsep.wasm"));
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const T = await import("@huggingface/transformers");
      // 模型程式預設會去 CDN 抓執行環境的程式碼；這裡清掉，改用打包在外掛裡的那一份（不連網）
      ort.env.wasm.wasmPaths = undefined;
      const env = T.env;
      env.useFSCache = false;
      const local = async (key: string): Promise<Response | undefined> => {
        const k = String(key);
        const i = k.indexOf(this.modelId + "/");
        if (i < 0) return undefined;
        const rel = k.slice(i + this.modelId.length + 1).replace(/^resolve\/[^/]+\//, "").split("?")[0];
        const p = this.modelPath(rel);
        if (!(await this.adapter.exists(p))) return undefined;
        return new Response(await this.adapter.readBinary(p));
      };
      env.allowLocalModels = false;
      env.allowRemoteModels = true;
      // 萬一缺檔案也不會偷偷連網：遠端位址指向一個不存在的地方
      env.remoteHost = "https://offline.invalid/";
      env.useBrowserCache = false;
      env.useCustomCache = true;
      env.customCache = { match: local, put: async () => {} };
      const ex = await T.pipeline("feature-extraction", this.modelId, { dtype: "q8", device: "wasm" }) as unknown as
        (texts: string[], o: Record<string, unknown>) => Promise<{ data: Float32Array; dims: number[] }>;
      let dim = 0;
      const emb: Embedder = {
        get dim() { return dim; },
        async embed(texts, kind) {
          const out = await ex(texts.map((t) => (kind === "query" ? "query: " : "passage: ") + t), { pooling: "mean", normalize: true });
          dim = out.dims[out.dims.length - 1];
          const res: Float32Array[] = [];
          for (let i = 0; i < texts.length; i++) res.push(out.data.slice(i * dim, (i + 1) * dim));
          return res;
        },
      };
      await emb.embed(["暖機"], "query");
      this.embedder = emb;
      return emb;
    })();
    try {
      return await this.loadingEmbedder;
    } catch (e) {
      this.loadingEmbedder = null;
      throw e;
    }
  }

  // ---------- 索引 ----------
  async loadIndex(): Promise<VectorIndex | null> {
    const mp = `${this.base}/index.json`, vp = `${this.base}/index.bin`;
    try {
      if (!(await this.adapter.exists(mp)) || !(await this.adapter.exists(vp))) return null;
      const meta = JSON.parse(await this.adapter.read(mp)) as IndexMeta;
      if (meta.version !== 1 || meta.model !== this.modelId) return null;
      return VectorIndex.load(meta, new Int8Array(await this.adapter.readBinary(vp)));
    } catch {
      return null;
    }
  }

  private async saveIndex() {
    if (!this.index) return;
    const { meta, vectors } = this.index.serialize();
    await this.mkdirs(`${this.base}/index.json`);
    await this.adapter.writeBinary(`${this.base}/index.bin`, vectors.buffer.slice(vectors.byteOffset, vectors.byteOffset + vectors.byteLength) as ArrayBuffer);
    await this.adapter.write(`${this.base}/index.json`, JSON.stringify(meta));
  }

  private files(): VaultFile[] {
    const skip = this.opts.exclude().map((f) => f.replace(/^\/+|\/+$/g, "")).filter(Boolean).map((f) => f + "/");
    return this.app.vault.getMarkdownFiles()
      .filter((f) => !skip.some((s) => f.path.startsWith(s)))
      .map((f) => ({ path: f.path, mtime: f.stat.mtime }));
  }

  /** 打開語意搜尋：載入索引，接著在背景補齊（只算新的或改過的筆記） */
  async start(): Promise<void> {
    this.stopped = false;
    if (!(await this.installed())) { this.set("missing"); return; }
    this.set("loading");
    try {
      await this.loadEmbedder();
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.set("error");
      return;
    }
    this.index ??= (await this.loadIndex()) ?? new VectorIndex(this.modelId, this.embedder!.dim);
    void this.run();
  }

  stop(): void {
    this.stopped = true;
    window.clearTimeout(this.timer);
    this.set("off");
  }

  pause(): void { this.paused = true; if (this.state === "indexing") this.set("paused"); }
  resume(): void {
    this.paused = false;
    if (this.state === "paused") this.set("indexing");
    if (!this.running && this.index) void this.run();
  }

  /** 重建：清掉索引從頭算 */
  async rebuild(): Promise<void> {
    if (!this.embedder) return;
    this.index = new VectorIndex(this.modelId, this.embedder.dim);
    await this.saveIndex();
    void this.run();
  }

  /** 筆記改了：等一下再補算，避免打字時一直算 */
  touch(path: string): void {
    if (!this.index || this.stopped) return;
    this.dirty.add(path);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { if (!this.running) void this.run(); }, 4000);
  }

  forget(path: string): void { this.index?.remove(path); this.touch(path); }
  renamed(from: string, to: string): void { this.index?.rename(from, to); this.touch(to); }

  private async run(): Promise<void> {
    if (this.running || !this.index || !this.embedder) return;
    this.running = true;
    try {
      for (;;) {
        this.dirty.clear();
        const index: VectorIndex | null = this.index, emb: Embedder | null = this.embedder;
        if (!index || !emb) break;
        const files = this.files();
        const { todo, removed } = planUpdate(index.entries(), files);
        removed.forEach((p) => index.remove(p));
        this.total = todo.length;
        this.done = 0;
        if (!todo.length) { if (removed.length) await this.saveIndex(); break; }
        this.set(this.paused ? "paused" : "indexing");
        let lastSave = Date.now(), lastYield = performance.now();
        for (const f of todo) {
          while (this.paused && !this.stopped) await sleep(300);
          if (this.stopped || this.index !== index) return;
          const file = this.app.vault.getAbstractFileByPath(f.path);
          if (file instanceof TFile) {
            const passages = splitPassages(f.path, await this.app.vault.cachedRead(file));
            const vecs: Float32Array[] = [];
            for (let i = 0; i < passages.length; i += 8) {
              vecs.push(...(await emb.embed(passages.slice(i, i + 8).map((p) => p.text), "passage")));
              // 每算 12 毫秒左右就讓一下，打字和捲動才不會卡
              if (performance.now() - lastYield > 12) { await yieldNow(); lastYield = performance.now(); }
            }
            index.put(f.path, f.mtime, passages.map((p) => p.line), vecs);
          }
          this.done++;
          if (this.done % 5 === 0 || this.done === this.total) this.emit();
          if (Date.now() - lastSave > 15000) { await this.saveIndex(); lastSave = Date.now(); }
        }
        await this.saveIndex();
        if (!this.dirty.size) break;
      }
      this.set("ready");
    } catch (e) {
      this.error = e instanceof Error ? e.message : String(e);
      this.set("error");
      new Notice(`語意索引停下來了：${this.error}`);
    } finally {
      this.running = false;
    }
  }

  /** 找意思相近的段落；還沒準備好就回傳空的（只用關鍵字） */
  async search(query: string, limit = 20, exclude: string[] = []): Promise<SemanticHit[]> {
    const q = query.trim();
    if (!this.index || !this.embedder || q.length < 2) return [];
    let v = this.queryCache.get(q);
    if (!v) {
      v = (await this.embedder.embed([q], "query"))[0];
      this.queryCache.set(q, v);
      if (this.queryCache.size > 50) this.queryCache.delete(this.queryCache.keys().next().value as string);
    }
    const skip = exclude.map((f) => f.replace(/^\/+|\/+$/g, "")).filter(Boolean).map((f) => f + "/");
    const hits = this.index.search(v, limit, 2, (p) => skip.some((s) => p.startsWith(s)));
    // 模型給的分數普遍偏高，只留下和最像的那筆差不多像的，避免不相干的段落混進來
    const top = hits[0]?.score ?? 0;
    return hits.filter((h) => h.score >= top * RELATIVE_FLOOR);
  }

  destroy(): void { this.stop(); this.listeners.clear(); }
}

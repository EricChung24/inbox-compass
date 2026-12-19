// 語意索引：每一塊段落存成一個向量（量化成 -127～127 的整數，省空間），
// 外加「這塊在哪個檔案第幾行」。只存向量和位置，不存筆記內文。
// 這個檔案不依賴 Obsidian，可以直接在 Node 測試。

export interface FileEntry {
  path: string;
  mtime: number;
  /** 這個檔案的段落在陣列裡從哪裡開始、有幾塊 */
  start: number;
  count: number;
  /** 每一塊的行號 */
  lines: number[];
}

export interface IndexMeta {
  version: 1;
  model: string;
  dim: number;
  files: FileEntry[];
}

export interface VaultFile { path: string; mtime: number }

export interface SemanticHit { path: string; line: number; score: number }

/** 跟上次比，哪些檔案要重新算、哪些要拿掉 */
export function planUpdate(indexed: VaultFile[] | null, files: VaultFile[]): { todo: VaultFile[]; removed: string[] } {
  const old = new Map((indexed ?? []).map((f) => [f.path, f]));
  const now = new Set(files.map((f) => f.path));
  const todo = files.filter((f) => { const o = old.get(f.path); return !o || o.mtime !== f.mtime; });
  const removed = [...old.keys()].filter((p) => !now.has(p));
  // 最近改過的先做，使用者最常找的通常是新的筆記
  todo.sort((a, b) => b.mtime - a.mtime);
  return { todo, removed };
}

export function quantize(v: Float32Array | number[]): Int8Array {
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * 127)));
  return q;
}

export class VectorIndex {
  readonly model: string;
  readonly dim: number;
  private files = new Map<string, { path: string; mtime: number; lines: number[]; vecs: Int8Array }>();

  constructor(model: string, dim: number) { this.model = model; this.dim = dim; }

  get fileCount(): number { return this.files.size; }
  get passageCount(): number { let n = 0; for (const f of this.files.values()) n += f.lines.length; return n; }

  /** 索引裡有哪些檔案、各是什麼時候算的 */
  entries(): VaultFile[] { return [...this.files.values()].map((f) => ({ path: f.path, mtime: f.mtime })); }

  has(path: string, mtime: number): boolean { return this.files.get(path)?.mtime === mtime; }

  /** 放進一個檔案的所有段落向量（已經是單位長度的 float 向量） */
  put(path: string, mtime: number, lines: number[], vectors: Float32Array[]): void {
    const vecs = new Int8Array(lines.length * this.dim);
    vectors.forEach((v, i) => vecs.set(quantize(v), i * this.dim));
    this.files.set(path, { path, mtime, lines: [...lines], vecs });
  }

  remove(path: string): void { this.files.delete(path); }

  rename(from: string, to: string): void {
    const f = this.files.get(from);
    if (!f) return;
    this.files.delete(from);
    this.files.set(to, { ...f, path: to });
  }

  /** 找最像的段落；同一則筆記最多回傳 perNote 塊 */
  search(query: Float32Array, limit = 40, perNote = 2, skip: (path: string) => boolean = () => false): SemanticHit[] {
    const q = quantize(query), d = this.dim;
    const best: SemanticHit[] = [];
    let floor = -Infinity;
    for (const f of this.files.values()) {
      if (skip(f.path)) continue;
      const scores: { line: number; s: number }[] = [];
      for (let k = 0; k < f.lines.length; k++) {
        let dot = 0;
        const o = k * d;
        for (let i = 0; i < d; i++) dot += q[i] * f.vecs[o + i];
        scores.push({ line: f.lines[k], s: dot / (127 * 127) });
      }
      scores.sort((a, b) => b.s - a.s);
      for (const sc of scores.slice(0, perNote)) {
        if (best.length >= limit && sc.s <= floor) break;
        best.push({ path: f.path, line: sc.line, score: sc.s });
        if (best.length > limit * 2) { best.sort((a, b) => b.score - a.score); best.length = limit; floor = best[limit - 1].score; }
      }
    }
    return best.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /** 存檔：一個小的 JSON（檔案清單）加一塊二進位（向量） */
  serialize(): { meta: IndexMeta; vectors: Int8Array } {
    const files: FileEntry[] = [];
    let total = 0;
    for (const f of this.files.values()) total += f.lines.length;
    const vectors = new Int8Array(total * this.dim);
    let start = 0;
    for (const f of this.files.values()) {
      vectors.set(f.vecs, start * this.dim);
      files.push({ path: f.path, mtime: f.mtime, start, count: f.lines.length, lines: f.lines });
      start += f.lines.length;
    }
    return { meta: { version: 1, model: this.model, dim: this.dim, files }, vectors };
  }

  static load(meta: IndexMeta, vectors: Int8Array): VectorIndex {
    const ix = new VectorIndex(meta.model, meta.dim);
    for (const f of meta.files) {
      const vecs = vectors.slice(f.start * meta.dim, (f.start + f.count) * meta.dim);
      if (vecs.length !== f.count * meta.dim) continue; // 檔案不完整就跳過，之後會重算
      ix.files.set(f.path, { path: f.path, mtime: f.mtime, lines: f.lines, vecs });
    }
    return ix;
  }
}

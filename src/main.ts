import { setBrandFonts } from "./fonts.ts";
import { debounce, Modal, Notice, Plugin, TFile, TFolder } from "obsidian";
import { buildAgentsDoc } from "./agents.ts";
import { DEFAULT_SETTINGS } from "./defaults.ts";
import { ObsidianVault } from "./obsidianPort.ts";
import { apply, freePath, plan, resolveReview, ROUTE_FIELDS, undo } from "./organizer.ts";
import { decide, isInFolder } from "./router.ts";
import { CompassSettingTab } from "./settingsTab.ts";
import type { CompassSettings, MoveRecord, RouteDecision } from "./types.ts";
import { CiteSearchModal, PreviewModal, QuickCaptureModal, REVIEW_VIEW, ReviewView, reducedMotion } from "./views.ts";
import { buildCapture } from "./capture.ts";
import { TourModal } from "./tour.ts";
import { SemanticEngine } from "./semantic/engine.ts";
import { SemanticModal } from "./semantic/ui.ts";
import { addEntries, dailyReport, findDuplicates, isoWeek, removeEntries, weeklyReview, type FiledEntry } from "./stats.ts";

interface StoredData {
  settings: CompassSettings;
  lastBatch: MoveRecord[];
  history?: FiledEntry[];
}

export default class InboxCompassPlugin extends Plugin {
  settings: CompassSettings = structuredClone(DEFAULT_SETTINGS);
  lastBatch: MoveRecord[] = [];
  history: FiledEntry[] = [];
  vaultPort!: ObsidianVault;
  semantic!: SemanticEngine;
  private pending = new Map<string, number>();

  async onload() {
    await this.loadSettings();
    setBrandFonts(this.settings.handwriting);
    this.register(() => setBrandFonts(false));
    this.applyPaper();
    this.register(() => document.body.removeClass("ic-paper-on"));
    this.vaultPort = new ObsidianVault(this.app);
    this.semantic = new SemanticEngine(this.app, {
      dir: this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`,
      exclude: () => [this.logFolder()],
    });
    this.register(() => this.semantic.destroy());

    this.registerView(REVIEW_VIEW, (leaf) => new ReviewView(leaf, this));
    this.addSettingTab(new CompassSettingTab(this.app, this));
    this.addRibbonIcon("compass", "Inbox Compass：整理收件匣", () => this.openPreview());
    this.addRibbonIcon("pencil", "Inbox Compass：快速記一則", () => this.quickCapture());

    this.addCommand({ id: "preview", name: "預覽並整理收件匣", callback: () => this.openPreview() });
    this.addCommand({ id: "organize-now", name: "立即整理收件匣（不預覽）", callback: () => this.organize() });
    this.addCommand({ id: "route-current", name: "整理目前這則筆記", checkCallback: (checking) => {
      const f = this.app.workspace.getActiveFile();
      if (!f || f.extension !== "md") return false;
      if (!checking) void this.routeOne(f);
      return true;
    } });
    this.addCommand({ id: "open-review", name: "開啟待整理佇列", callback: () => this.openReview() });
    this.addCommand({ id: "undo", name: "復原上一次整理", callback: () => this.undoLast() });
    this.addCommand({ id: "cite-search", name: "搜尋並插入引用", callback: () => this.show(new CiteSearchModal(this.app, [this.logFolder()], this.semantic, () => this.openSemantic())) });
    this.addCommand({ id: "semantic", name: "語意搜尋：下載模型、看索引進度", callback: () => this.openSemantic() });
    this.addCommand({ id: "semantic-pause", name: "語意搜尋：暫停／繼續建立索引", checkCallback: (checking) => {
      const st = this.semantic.state;
      if (st !== "indexing" && st !== "paused") return false;
      if (!checking) { if (this.semantic.isPaused) this.semantic.resume(); else this.semantic.pause(); new Notice(this.semantic.isPaused ? "已暫停建立語意索引" : "繼續建立語意索引"); }
      return true;
    } });
    this.addCommand({ id: "export-agents", name: "產生 AI 規則檔（AGENTS.md）", callback: () => this.exportAgents() });
    this.addCommand({ id: "weekly-review", name: "產生本週整理回顧", callback: () => this.writeWeeklyReview() });
    this.addCommand({ id: "tour", name: "顯示新手導覽", callback: () => this.showTour() });
    this.addCommand({ id: "quick-capture", name: "快速記一則（存進收件匣）", callback: () => this.quickCapture() });
    this.addCommand({ id: "accept-all", name: "待整理：全部接受建議", callback: () => void this.acceptAll() });

    // 佇列有變動就重畫側邊欄（refreshViews 本身會把連發的事件合併成一次）
    const refresh = () => this.refreshViews();
    this.registerEvent(this.app.vault.on("rename", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.metadataCache.on("changed", refresh));

    // 新筆記自動整理：等 Obsidian 載入完才開始聽，避免開啟時把所有檔案當新檔
    this.app.workspace.onLayoutReady(() => {
      if (!this.settings.seenTour) this.later(() => this.firstTour(), 800);
      else this.later(() => void this.remindIfFull(), 2500);
      this.registerEvent(this.app.vault.on("create", (f) => this.scheduleAuto(f)));
      this.registerEvent(this.app.vault.on("modify", (f) => this.scheduleAuto(f, true)));
      // 語意索引：筆記新增、修改、刪除、改名時補算
      this.registerEvent(this.app.vault.on("create", (f) => { if (this.settings.semanticSearch && f instanceof TFile) this.semantic.touch(f.path); }));
      this.registerEvent(this.app.vault.on("modify", (f) => { if (this.settings.semanticSearch && f instanceof TFile) this.semantic.touch(f.path); }));
      this.registerEvent(this.app.vault.on("delete", (f) => { if (this.settings.semanticSearch) this.semantic.forget(f.path); }));
      this.registerEvent(this.app.vault.on("rename", (f, old) => { if (this.settings.semanticSearch) this.semantic.renamed(old, f.path); }));
      if (this.settings.semanticSearch) this.later(() => void this.semantic.start(), 3000);
    });
  }

  // 第一次的導覽要開在主視窗：從「設定」視窗啟用外掛時，等使用者回到主視窗才顯示
  private tourWaiting = false;
  firstTour() {
    if (this.settings.seenTour) return;
    if (activeWindow === window) { this.showTour(); return; }
    if (this.tourWaiting) return;
    this.tourWaiting = true;
    this.registerDomEvent(window, "focus", () => {
      if (!this.tourWaiting || this.settings.seenTour) return;
      this.tourWaiting = false;
      window.setTimeout(() => this.showTour(), 300);
    });
  }

  showTour() {
    this.show(new TourModal(this.app, this.settings.handwriting, () => {
      if (this.settings.seenTour) return;
      this.settings.seenTour = true;
      void this.saveSettings();
    }));
  }

  onunload() {
    for (const t of this.pending.values()) window.clearTimeout(t);
    // 停用外掛時，把還開著的視窗一起關掉，不留在畫面上
    for (const m of [...this.modals]) m.close();
    this.refreshViews.cancel();
  }

  private modals = new Set<Modal>();
  /** 延遲執行，停用外掛時一起取消，舊的計時器才不會在停用後還跳出提醒 */
  private later(fn: () => void, ms: number) {
    const id = window.setTimeout(fn, ms);
    this.register(() => window.clearTimeout(id));
  }
  /** 開視窗並記下來，關掉時自動移除 */
  private show(m: Modal) {
    this.modals.add(m);
    const done = m.onClose.bind(m);
    m.onClose = () => { this.modals.delete(m); done(); };
    m.open();
  }

  async loadSettings() {
    const data = ((await this.loadData()) ?? {}) as Partial<StoredData>;
    this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(data.settings ?? {}) };
    this.lastBatch = data.lastBatch ?? [];
    this.history = data.history ?? [];
  }

  async saveSettings() {
    await this.saveData({ settings: this.settings, lastBatch: this.lastBatch, history: this.history } satisfies StoredData);
  }

  /** 重畫待整理側欄。一次搬很多檔時事件會連發，合併成 0.1 秒後畫一次，畫面才不會一直閃 */
  refreshViews = debounce(() => {
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW)) {
      const v = leaf.view;
      if (v instanceof ReviewView) v.render();
    }
  }, 100, true);

  async openReview() {
    const existing = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0];
    const leaf = existing ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: REVIEW_VIEW, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  async openPreview() {
    try {
      const decisions = this.markDuplicates(await plan(this.vaultPort, this.settings));
      this.show(new PreviewModal(this.app, decisions, () => {
        void this.runApply(decisions);
      }, this.settings.handwriting, () => this.quickCapture()));
    } catch (e) {
      this.fail(e);
    }
  }

  async organize() {
    try {
      await this.runApply(this.markDuplicates(await plan(this.vaultPort, this.settings)));
    } catch (e) {
      this.fail(e);
    }
  }

  /** 整理紀錄和週回顧所在的資料夾（搜尋引用時略過，免得紀錄洗版） */
  /** 類紙面板：在 body 上掛一個標記，樣式表只對外掛自己的側欄和視窗生效 */
  applyPaper() {
    document.body.toggleClass("ic-paper-on", this.settings.paperPanels);
  }

  openSemantic() {
    this.show(new SemanticModal(this.app, this.semantic, () => this.settings.semanticSearch, (on) => this.setSemantic(on)));
  }

  async setSemantic(on: boolean) {
    this.settings.semanticSearch = on;
    await this.saveSettings();
    if (on) await this.semantic.start(); else this.semantic.stop();
  }

  logFolder(): string {
    const f = this.settings.logFile.trim();
    return f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "_compass";
  }

  private async runApply(decisions: Parameters<typeof apply>[2]) {
    // 一次整理很多則時顯示進度，才不會像當掉
    const total = decisions.filter((d) => d.kind !== "skip").length;
    const progress = total >= 15 ? new Notice(`整理中…0 / ${total}（Obsidian 還在建立索引時會慢一點）`, 0) : null;
    let records: Awaited<ReturnType<typeof apply>>;
    try {
      records = await apply(this.vaultPort, this.settings, decisions, (done) => {
        if (progress && (done % 5 === 0 || done === total)) progress.setMessage(`整理中…${done} / ${total}`);
      });
    } finally {
      progress?.hide();
    }
    const at = Date.now();
    const filed = records.filter((r) => r.kind === "move").map((r): FiledEntry => ({ at, to: r.to, how: "auto" }));
    if (records.length) {
      this.lastBatch = records;
      this.history = addEntries(this.history, filed);
      await this.saveSettings();
    }
    const moved = filed.length;
    const review = records.filter((r) => r.kind === "review").length;
    const st = dailyReport(this.history, at).streak;
    new Notice(`整理完成：自動歸檔 ${moved} 則，待你確認 ${review} 則${moved && st > 1 ? `。連續整理第 ${st} 天` : ""}`);
    if (review > 0) void this.openReview();
    this.refreshViews();
  }

  async routeOne(file: TFile) {
    try {
      const d = decide(await this.vaultPort.readNote(file.path), this.settings);
      if (d.kind === "skip") {
        new Notice("這則筆記標記為不整理");
        return;
      }
      await this.runApply([d]);
    } catch (e) {
      this.fail(e);
    }
  }

  /** 快速記一則：存進收件匣並打開提示；自動整理開著時，照平常的規則等一下再整理 */
  quickCapture() {
    this.show(new QuickCaptureModal(this.app, this.settings.handwriting, async (title, body) => {
      try {
        const { name, content } = buildCapture(title, body, new Date());
        await this.vaultPort.ensureFolder(this.settings.inboxFolder);
        const path = await freePath(this.vaultPort, this.settings.inboxFolder, name);
        await this.app.vault.create(path, content);
        new Notice(`已存進收件匣：${path.split("/").pop()?.replace(/\.md$/, "")}`);
      } catch (e) {
        this.fail(e);
      }
    }));
  }

  /** 待整理裡有建議資料夾的筆記，一次全部放好 */
  async acceptAll(): Promise<number> {
    const files = this.reviewFilesWithSuggestion();
    if (!files.length) { new Notice("待整理裡沒有附建議的筆記"); return 0; }
    let n = 0;
    for (const [file, to] of files) {
      try {
        const dest = await resolveReview(this.vaultPort, file.path, to);
        this.history = addEntries(this.history, [{ at: Date.now(), to: dest, how: "you" }]);
        n++;
      } catch (e) {
        this.fail(e);
      }
    }
    await this.saveSettings();
    new Notice(`已全部接受：放好 ${n} 則`);
    this.refreshViews();
    return n;
  }

  /** 待整理裡附有建議資料夾的筆記 */
  reviewFilesWithSuggestion(): [TFile, string][] {
    const out: [TFile, string][] = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!isInFolder(f.path, this.settings.reviewFolder)) continue;
      const s = String(this.app.metadataCache.getFileCache(f)?.frontmatter?.[ROUTE_FIELDS.suggestion] ?? "").trim();
      if (s) out.push([f, s]);
    }
    return out;
  }

  /** 打開 Obsidian 時，收件匣累積到設定的數量就提醒一下 */
  async remindIfFull() {
    const at = this.settings.remindAt;
    if (!at) return;
    const n = (await this.vaultPort.listMarkdown(this.settings.inboxFolder)).length;
    if (n < at) return;
    const frag = createFragment((f) => {
      f.createSpan({ text: `收件匣有 ${n} 則筆記在等你整理。` });
      const b = f.createEl("button", { cls: "mod-cta ic-remind-btn", text: "現在整理" });
      b.onclick = () => { notice.hide(); void this.openPreview(); };
    });
    const notice = new Notice(frag, 9000);
  }

  async resolve(file: TFile, folder: string) {
    try {
      const to = await resolveReview(this.vaultPort, file.path, folder);
      this.history = addEntries(this.history, [{ at: Date.now(), to, how: "you" }]);
      await this.saveSettings();
      // 待整理卡片上已經蓋了「已放到…」的章；關掉動畫時才另外跳提示
      if (reducedMotion()) new Notice(`已放到 ${to.includes("/") ? to.slice(0, to.lastIndexOf("/")) : "根目錄"}`);
      this.refreshViews();
    } catch (e) {
      this.fail(e);
    }
  }

  /** 收件匣裡和別處同名的筆記，就算分數夠高也先交給你確認 */
  markDuplicates(decisions: RouteDecision[]): RouteDecision[] {
    const dups = this.duplicates();
    if (!dups.size) return decisions;
    return decisions.map((d) => {
      const hit = dups.get(d.note.path);
      if (!hit || d.kind === "skip") return d;
      return { ...d, kind: "review", reasons: [`可能和「${hit.replace(/\.md$/, "")}」重複`, ...d.reasons] };
    });
  }

  duplicates(): Map<string, string> {
    const s = this.settings;
    const all = this.app.vault.getMarkdownFiles().map((f) => f.path);
    const inbox = all.filter((p) => isInFolder(p, s.inboxFolder) || isInFolder(p, s.reviewFolder));
    const others = all.filter((p) => !isInFolder(p, s.inboxFolder) && !isInFolder(p, s.reviewFolder));
    return findDuplicates(inbox, others);
  }

  report() {
    return dailyReport(this.history, Date.now());
  }

  async writeWeeklyReview() {
    try {
      const s = this.settings;
      const files = this.app.vault.getMarkdownFiles();
      const left = {
        inbox: files.filter((f) => isInFolder(f.path, s.inboxFolder)).length,
        review: files.filter((f) => isInFolder(f.path, s.reviewFolder)).length,
      };
      const now = Date.now();
      const dir = s.logFile.includes("/") ? s.logFile.slice(0, s.logFile.lastIndexOf("/")) : "_compass";
      const path = `${dir}/整理週回顧 ${isoWeek(now)}.md`;
      await this.vaultPort.ensureFolder(dir);
      const text = weeklyReview(this.history, now, left, (p) => this.vaultPort.linkText(p, path));
      const existing = this.app.vault.getAbstractFileByPath(path);
      const file = existing instanceof TFile ? (await this.app.vault.modify(existing, text), existing) : await this.app.vault.create(path, text);
      await this.app.workspace.getLeaf("tab").openFile(file);
      new Notice(`週回顧寫好了：${file.basename}`);
    } catch (e) {
      this.fail(e);
    }
  }

  async undoLast() {
    if (!this.lastBatch.length) {
      new Notice("沒有可以復原的整理");
      return;
    }
    try {
      const n = await undo(this.vaultPort, this.lastBatch);
      this.history = removeEntries(this.history, this.lastBatch.map((r) => r.to));
      this.lastBatch = [];
      await this.saveSettings();
      new Notice(`已把 ${n} 則筆記搬回原位`);
      this.refreshViews();
    } catch (e) {
      this.fail(e);
    }
  }

  async exportAgents() {
    const folders = this.app.vault
      .getAllLoadedFiles()
      .filter((f): f is TFolder => f instanceof TFolder && !f.isRoot())
      .map((f) => f.path);
    const text = buildAgentsDoc(this.settings, folders);
    const path = this.settings.agentsFile || "AGENTS.md";
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) await this.app.vault.modify(existing, text);
    else await this.app.vault.create(path, text);
    new Notice(`已產生 ${path}，Claude Code 或 Codex 開這個筆記庫時會讀它`);
  }

  /** 收件匣有新筆記或剛被修改：重設計時器，停手一段時間後才整理 */
  private scheduleAuto(f: unknown, onlyIfPending = false) {
    if (!this.settings.autoRoute || !(f instanceof TFile) || f.extension !== "md") return;
    if (!isInFolder(f.path, this.settings.inboxFolder) || isInFolder(f.path, this.settings.reviewFolder)) return;
    if (onlyIfPending && !this.pending.has(f.path)) return;
    const old = this.pending.get(f.path);
    if (old) window.clearTimeout(old);
    const t = window.setTimeout(() => {
      this.pending.delete(f.path);
      const cur = this.app.vault.getAbstractFileByPath(f.path);
      if (cur instanceof TFile && isInFolder(cur.path, this.settings.inboxFolder)) void this.routeOne(cur);
    }, this.settings.autoRouteDelaySec * 1000);
    this.pending.set(f.path, t);
  }

  private fail(e: unknown) {
    console.error("[Inbox Compass]", e);
    new Notice(`Inbox Compass 出錯了：${e instanceof Error ? e.message : String(e)}`);
  }
}

// 介面：待整理佇列側邊欄、預覽視窗、資料夾選擇器、帶引用搜尋。
import { App, FuzzySuggestModal, ItemView, MarkdownView, Modal, Notice, Platform, SuggestModal, TFile, TFolder, WorkspaceLeaf, setIcon } from "obsidian";
import type InboxCompassPlugin from "./main.ts";
import { ROUTE_FIELDS } from "./organizer.ts";
import { isInFolder } from "./router.ts";
import { highlightParts, passageAt, search, toCitation, type SearchDoc, type SearchHit } from "./search.ts";
import type { SemanticEngine } from "./semantic/engine.ts";
import type { SemanticHit } from "./semantic/vindex.ts";
import { fuse } from "./semantic/hybrid.ts";
import { stateText } from "./semantic/ui.ts";
import { confidenceLevel, previewOrder, reasonTag } from "./tags.ts";
import type { RouteDecision } from "./types.ts";

export const REVIEW_VIEW = "inbox-compass-review";

/** 系統設定「減少動態效果」時就不播動畫 */
export const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** 數字從 from 跳到 to（第一次打開從 0 開始；之後只在數字變多時跳一下） */
function countUp(el: HTMLElement, to: number, from = 0) {
  if (reducedMotion() || to <= from) { el.setText(String(to)); return; }
  const start = performance.now(), dur = from ? 480 : 700;
  const tick = () => {
    const p = Math.max(0, Math.min(1, (performance.now() - start) / dur));
    el.setText(String(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)))));
    if (p < 1) window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

/** 信心分數：小長條＋數字，顏色依高中低 */
function confMeter(parent: HTMLElement, c: number) {
  const wrap = parent.createSpan({ cls: `ic-meter is-${confidenceLevel(c)}` });
  wrap.setAttr("aria-label", `信心 ${c.toFixed(2)}`);
  const bar = wrap.createSpan({ cls: "ic-meter-bar" });
  bar.createSpan({ cls: "ic-meter-fill" }).style.setProperty("--ic-c", String(Math.max(0, Math.min(1, c))));
  wrap.createSpan({ cls: "ic-meter-num", text: c.toFixed(2) });
  return wrap;
}

/** 原因小標籤 */
function tagChip(parent: HTMLElement, reasons: string[] | string) {
  const t = reasonTag(reasons);
  if (t) parent.createSpan({ cls: `ic-tag is-${t.tone}`, text: t.label });
}

/** 選資料夾的小視窗 */
export class FolderPicker extends FuzzySuggestModal<TFolder> {
  onPick: (folder: TFolder) => void;
  constructor(app: App, onPick: (folder: TFolder) => void) {
    super(app);
    this.onPick = onPick;
    this.modalEl.addClass("ic-folder");
    this.setPlaceholder("要放到哪個資料夾？");
  }
  getItems(): TFolder[] {
    return this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder && !f.isRoot());
  }
  getItemText(f: TFolder): string {
    return f.path;
  }
  onChooseItem(f: TFolder): void {
    this.onPick(f);
  }
}

/**
 * 手機：卡片往左滑超過三分之一就接受建議，不夠遠就彈回原位。
 * 用左滑是因為右側欄在手機上往右滑會被收起來。只認手指和觸控筆；上下滑還是捲動清單。
 */
function swipeToAccept(card: HTMLElement, accept: () => Promise<void>) {
  const hint = card.createDiv({ cls: "ic-swipe-hint", text: "接受建議" });
  hint.setAttr("aria-hidden", "true");
  let x0 = 0, y0 = 0, dx = 0, active = false, mode: "" | "drag" | "scroll" = "";
  const width = () => Math.max(120, card.getBoundingClientRect().width);
  const set = (px: number) => {
    const lim = width() * 0.34;
    card.style.setProperty("--ic-dx", `${-px}px`);
    card.style.setProperty("--ic-p", String(Math.min(1, px / lim)));
  };
  const reset = () => {
    card.addClass("ic-snap");
    set(0);
    window.setTimeout(() => card.removeClass("ic-snap"), 450);
  };
  // 用 touch 事件：拖動時攔下來，Obsidian 的側欄手勢才不會跟著動
  card.addEventListener("touchstart", (e) => {
    if (card.hasClass("is-done") || e.touches.length !== 1 || (e.target as HTMLElement).closest("button, a")) { active = false; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; mode = ""; active = true;
  }, { passive: true });
  card.addEventListener("touchmove", (e) => {
    if (!active || mode === "scroll") return;
    const mx = x0 - e.touches[0].clientX, my = e.touches[0].clientY - y0;
    if (!mode) {
      if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { mode = "scroll"; return; }
      if (mx > 10 && mx > Math.abs(my) * 1.3) { mode = "drag"; card.addClass("ic-dragging"); }
      else return;
    }
    e.preventDefault();
    e.stopPropagation();
    // 越拉越緊：超過門檻以後移動變慢，手感比較像真的卡片
    const lim = width() * 0.34;
    dx = mx <= lim ? Math.max(0, mx) : lim + (mx - lim) * 0.35;
    set(dx);
  }, { passive: false });
  const end = (e: TouchEvent) => {
    if (!active) return;
    active = false;
    card.removeClass("ic-dragging");
    if (mode !== "drag") return;
    e.stopPropagation();
    if (dx < width() * 0.34) { reset(); return; }
    if (reducedMotion()) { void accept(); return; }
    card.addClass("is-swiped");
    window.setTimeout(() => card.addClass("is-leaving"), 220);
    window.setTimeout(() => { void accept(); }, 520);
  };
  card.addEventListener("touchend", end);
  card.addEventListener("touchcancel", end);
}

/** 側邊欄：待整理佇列 */
export class ReviewView extends ItemView {
  plugin: InboxCompassPlugin;
  /** 上一次畫過的卡片和數字：重畫時只有新出現的卡片播進場動畫，數字只在變多時跳動 */
  private seen = new Set<string>();
  private prevNums: number[] = [];
  private prevCount = -1;
  constructor(leaf: WorkspaceLeaf, plugin: InboxCompassPlugin) {
    super(leaf);
    this.plugin = plugin;
  }
  getViewType() {
    return REVIEW_VIEW;
  }
  getDisplayText() {
    return "待整理佇列";
  }
  getIcon() {
    return "compass";
  }
  async onOpen() {
    this.render();
  }

  /** 每日整理小報：今天歸檔幾則、連續天數、最活躍資料夾 */
  private renderReport(root: HTMLElement) {
    const r = this.plugin.report();
    const again = this.prevNums.length > 0;
    const box = root.createDiv({ cls: "ic-report" });
    if (again) box.addClass("ic-still");
    const prev = this.prevNums;
    this.prevNums = [r.today, r.streak, r.week];
    let i = 0;
    const cell = (n: number, label: string, cls = "") => {
      const old = again ? prev[i] ?? 0 : 0;
      i++;
      const c = box.createDiv({ cls: `ic-stat ${cls}` });
      const num = c.createDiv({ cls: "ic-num", text: String(old) });
      c.createDiv({ cls: "ic-lbl", text: label });
      countUp(num, n, old);
      if (again && n > old && !reducedMotion()) c.addClass("is-bump");
    };
    cell(r.today, "今天歸檔");
    cell(r.streak, "連續天數", r.streak >= 2 ? "is-hot" : "");
    cell(r.week, "這 7 天");
    const line = box.createDiv({ cls: "ic-report-line" });
    if (r.topFolder) line.setText(`最活躍：${r.topFolder}（${r.topCount} 則）`);
    else line.setText("今天還沒整理，丟幾則筆記進收件匣吧");
    const wk = line.createEl("a", { cls: "ic-report-link", text: "產生週回顧" });
    wk.onclick = () => this.plugin.writeWeeklyReview();
  }

  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass("inbox-compass-review");
    const s = this.plugin.settings;
    root.toggleClass("ic-hand", s.handwriting);
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isInFolder(f.path, s.reviewFolder))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    const again = this.prevCount >= 0;
    const kick = root.createDiv({ cls: "ic-kicker", text: "INBOX REVIEW / 待整理" });
    if (again) kick.addClass("ic-still");
    const head = root.createDiv({ cls: "ic-head" });
    if (again) head.addClass("ic-still");
    const h = head.createEl("h4", { text: "待整理（" });
    const cnt = h.createSpan({ cls: "ic-count", text: String(files.length) });
    h.appendText("）");
    if (again && files.length !== this.prevCount && !reducedMotion()) cnt.addClass(files.length < this.prevCount ? "is-down" : "is-up");
    this.prevCount = files.length;
    const btn = head.createEl("button", { text: "整理收件匣" });
    btn.onclick = () => this.plugin.openPreview();
    this.renderReport(root);

    if (files.length === 0) {
      const empty = root.createDiv({ cls: "ic-empty" });
      empty.createDiv({ cls: "ic-empty-art" });
      empty.createEl("p", { text: "目前沒有需要你確認的筆記。" });
      empty.createEl("p", { cls: "ic-empty-sub", text: "收件匣有新筆記時，按上面的「整理收件匣」。" });
      return;
    }

    // 全部接受：按第一下先問一次，3 秒內再按才真的做；卡片依序蓋章、收起
    const withSug = files.filter((f) => String(this.app.metadataCache.getFileCache(f)?.frontmatter?.[ROUTE_FIELDS.suggestion] ?? "").trim());
    if (withSug.length >= 2) {
      const bar = root.createDiv({ cls: "ic-bulk" });
      if (again) bar.addClass("ic-still");
      bar.createSpan({ cls: "ic-bulk-text", text: `${withSug.length} 則有建議的資料夾` });
      const all = bar.createEl("button", { cls: "ic-bulk-btn", text: "全部接受" });
      let armed = 0;
      all.onclick = () => {
        if (!armed) {
          all.setText(`確定放好 ${withSug.length} 則？`);
          all.addClass("mod-warning");
          armed = window.setTimeout(() => { armed = 0; all.setText("全部接受"); all.removeClass("mod-warning"); }, 3000);
          return;
        }
        window.clearTimeout(armed);
        all.setAttr("disabled", "true");
        const cards = [...root.querySelectorAll<HTMLElement>(".ic-card.has-sug")];
        const quick = reducedMotion();
        cards.forEach((c, i) => window.setTimeout(() => {
          c.addClass("is-done");
          c.createDiv({ cls: "ic-stamp", text: "已放好" });
        }, quick ? 0 : i * 70));
        window.setTimeout(() => cards.forEach((c) => c.addClass("is-leaving")), quick ? 0 : cards.length * 70 + 380);
        window.setTimeout(() => { void this.plugin.acceptAll(); }, quick ? 0 : cards.length * 70 + 680);
      };
    }

    const dups = this.plugin.duplicates();
    const seen = this.seen;
    this.seen = new Set(files.map((f) => f.path));
    let fresh = 0, no = 0;
    files.forEach((file) => {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
      const suggestion = String(fm[ROUTE_FIELDS.suggestion] ?? "");
      const conf = Number(fm[ROUTE_FIELDS.confidence] ?? 0);
      const reason = String(fm[ROUTE_FIELDS.reason] ?? "");

      const card = root.createDiv({ cls: "ic-card" });
      if (seen.has(file.path)) card.addClass("ic-still");
      else card.style.setProperty("--ic-i", String(Math.min(fresh++, 12)));
      // 按下後：卡片蓋上「已放到…」的章，再收起來，最後才真的搬檔
      const leave = (to: string, go: () => Promise<void>) => {
        if (card.hasClass("is-done")) return;
        if (reducedMotion()) { void go(); return; }
        card.addClass("is-done");
        card.createDiv({ cls: "ic-stamp", text: `已放到 ${to || "根目錄"}` });
        window.setTimeout(() => card.addClass("is-leaving"), 420);
        window.setTimeout(() => { void go(); }, 720);
      };
      const top = card.createDiv({ cls: "ic-card-top" });
      top.createSpan({ cls: "ic-no", text: String(++no).padStart(2, "0") });
      const title = top.createEl("a", { cls: "ic-title", text: file.basename });
      title.onclick = () => { void this.app.workspace.getLeaf(false).openFile(file); };
      const meta = card.createDiv({ cls: "ic-meta" });
      const where = meta.createSpan({ cls: "ic-where" });
      where.createSpan({ cls: "ic-arrow", text: "→" });
      where.createSpan({ text: suggestion || "沒有建議的資料夾" });
      confMeter(meta, conf);
      if (reason) {
        const why = card.createDiv({ cls: "ic-why" });
        tagChip(why, reason);
        why.createSpan({ cls: "ic-reason", text: reason });
      }
      const dup = dups.get(file.path);
      if (dup) {
        const tip = card.createDiv({ cls: "ic-dup" });
        tip.createSpan({ text: "可能重複：" });
        const a = tip.createEl("a", { text: dup.replace(/\.md$/, "") });
        a.onclick = () => { const f = this.app.vault.getAbstractFileByPath(dup); if (f instanceof TFile) void this.app.workspace.getLeaf("tab").openFile(f); };
      }

      const actions = card.createDiv({ cls: "ic-actions" });
      if (suggestion) {
        const ok = actions.createEl("button", { cls: "mod-cta", text: "接受建議" });
        ok.onclick = () => leave(suggestion, () => this.plugin.resolve(file, suggestion));
        card.addClass("has-sug");
        swipeToAccept(card, () => this.plugin.resolve(file, suggestion));
      }
      const other = actions.createEl("button", { text: "放到別處…" });
      other.onclick = () => new FolderPicker(this.app, (f) => leave(f.path, () => this.plugin.resolve(file, f.path))).open();
    });
  }
}

/** 預覽：先看結果，按下按鈕才真的搬 */
export class PreviewModal extends Modal {
  decisions: RouteDecision[];
  onConfirm: () => void;
  hand: boolean;
  onCapture?: () => void;
  constructor(app: App, decisions: RouteDecision[], onConfirm: () => void, hand = true, onCapture?: () => void) {
    super(app);
    this.hand = hand;
    this.onCapture = onCapture;
    this.decisions = decisions;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("inbox-compass-preview");
    this.modalEl.addClass("inbox-compass-preview-modal");
    contentEl.toggleClass("ic-hand", this.hand);
    contentEl.createDiv({ cls: "ic-kicker", text: "PREVIEW / 整理預覽" });
    const h3 = contentEl.createEl("h3", { cls: "ic-paper-title" });
    h3.appendText("先看一眼，");
    h3.createEl("br");
    h3.appendText("再放進資料夾。");
    const count = (k: RouteDecision["kind"]) => this.decisions.filter((d) => d.kind === k).length;
    const sum = contentEl.createDiv({ cls: "ic-summary" });
    const chip = (n: number, label: string, cls: string) => {
      if (!n) return;
      const c = sum.createSpan({ cls: `ic-sum ${cls}` });
      c.createEl("b", { text: String(n) });
      c.createSpan({ text: label });
    };
    chip(count("review"), "則待你確認", "is-review");
    chip(count("move"), "則自動歸檔", "is-move");
    chip(count("skip"), "則略過", "is-skip");

    if (this.decisions.length === 0) {
      const empty = contentEl.createDiv({ cls: "ic-empty" });
      empty.createDiv({ cls: "ic-empty-art" });
      empty.createEl("p", { text: "收件匣是空的，沒有要整理的筆記。" });
      // 空的時候給下一步：想到什麼，直接記一則進收件匣
      empty.createEl("p", { cls: "ic-empty-sub", text: "想到什麼，可以用「快速記一則」直接放進收件匣，下次整理時一起歸位。" });
      const foot = contentEl.createDiv({ cls: "ic-footer" });
      const close = foot.createEl("button", { text: "關閉" });
      close.onclick = () => this.close();
      if (this.onCapture) {
        const cap = foot.createEl("button", { cls: "mod-cta", text: "快速記一則" });
        cap.onclick = () => { this.close(); this.onCapture?.(); };
      }
      return;
    }

    const wrap = contentEl.createDiv({ cls: "ic-table-wrap" });
    const table = wrap.createEl("table", { cls: "ic-table" });
    const hr = table.createEl("thead").createEl("tr");
    ["筆記", "處理", "放到", "信心", "原因"].forEach((h) => hr.createEl("th", { text: h }));
    const body = table.createEl("tbody");
    previewOrder(this.decisions).forEach((d, idx) => {
      const tr = body.createEl("tr", { cls: `ic-row-${d.kind}` });
      tr.style.setProperty("--ic-i", String(Math.min(idx, 20)));
      const name = tr.createEl("td", { cls: "ic-name", attr: { title: d.note.path } });
      name.createSpan({ cls: "ic-no", text: String(idx + 1).padStart(2, "0") });
      name.appendText(d.note.basename);
      tr.createEl("td").createSpan({ cls: `ic-kind is-${d.kind}`, text: d.kind === "move" ? "自動歸檔" : d.kind === "review" ? "待確認" : "略過" });
      tr.createEl("td", { cls: "ic-target", text: d.target ?? "—", attr: { title: d.target ?? "" } });
      confMeter(tr.createEl("td"), d.confidence);
      const why = tr.createEl("td", { cls: "ic-why" });
      if (d.kind !== "move") tagChip(why, d.reasons);
      why.createSpan({ cls: "ic-reason", text: d.reasons.join("；") });
    });

    const footer = contentEl.createDiv({ cls: "ic-footer" });
    const cancel = footer.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const n = count("move") + count("review");
    const go = footer.createEl("button", { cls: "mod-cta", text: n ? `開始整理 ${n} 則` : "開始整理" });
    go.disabled = n === 0;
    go.onclick = () => {
      this.close();
      this.onConfirm();
    };
  }
  onClose() {
    this.contentEl.empty();
  }
}

/** 帶引用搜尋：選一筆結果，就把引用插進目前的筆記。語意搜尋打開時，意思相近的段落也會出現 */
type CiteHit = SearchHit & { kind: "keyword" | "semantic" | "both" };

export class CiteSearchModal extends SuggestModal<CiteHit> {
  docs: SearchDoc[] = [];
  ready: Promise<void>;
  private query = "";
  private statusEl: HTMLElement;
  private offEngine: (() => void) | null = null;
  constructor(app: App, private exclude: string[] = [], private engine: SemanticEngine | null = null, private openSettings: (() => void) | null = null) {
    super(app);
    this.modalEl.addClass("ic-cite");
    this.modalEl.prepend(createDiv({ cls: "ic-kicker ic-cite-kicker", text: "CITE SEARCH / 帶引用搜尋" }));
    this.setPlaceholder("輸入關鍵字，或直接寫你想找的意思");
    this.emptyStateText = "找不到符合的段落，換個說法試試";
    this.setInstructions([
      { command: "↑↓", purpose: "選段落" },
      { command: "↵", purpose: "插入引用" },
      { command: Platform.isMacOS ? "⌘↵" : "Ctrl+↵", purpose: "跳到那一段" },
      { command: "esc", purpose: "關閉" },
    ]);
    this.statusEl = createDiv({ cls: "ic-cite-status" });
    this.modalEl.insertBefore(this.statusEl, this.resultContainerEl);
    this.scope.register(["Mod"], "Enter", (e) => {
      e.preventDefault();
      const chooser = (this as unknown as { chooser?: { values?: CiteHit[]; selectedItem?: number } }).chooser;
      const hit = chooser?.values?.[chooser.selectedItem ?? 0];
      if (hit) { this.close(); void this.jump(hit); }
      return false;
    });
    this.ready = this.load();
  }
  onOpen() {
    void super.onOpen();
    this.offEngine = this.engine?.onChange(() => this.renderStatus()) ?? null;
    this.renderStatus();
  }
  onClose() { this.offEngine?.(); super.onClose(); }
  private renderStatus() {
    const e = this.engine, el = this.statusEl;
    el.empty();
    if (!e || e.state === "off" || e.state === "missing") {
      el.createSpan({ text: "只用關鍵字搜尋。" });
      if (this.openSettings) {
        const a = el.createEl("a", { text: "打開語意搜尋", href: "#" });
        a.onclick = (ev) => { ev.preventDefault(); this.close(); this.openSettings?.(); };
      }
      el.createSpan({ text: "，意思相近的段落也找得到。" });
      return;
    }
    el.setText(e.state === "ready" ? "關鍵字＋意思相近" : stateText(e));
    el.toggleClass("is-busy", e.state === "indexing" || e.state === "loading");
  }
  private async load() {
    const files = this.app.vault.getMarkdownFiles();
    this.docs = await Promise.all(files.map(async (f: TFile) => ({ path: f.path, content: await this.app.vault.cachedRead(f) })));
  }
  async getSuggestions(query: string): Promise<CiteHit[]> {
    await this.ready;
    this.query = query;
    const kw = search(this.docs, query, 40, this.exclude);
    if (!this.engine?.isReady || query.trim().length < 2) return kw.slice(0, 30).map((h) => ({ ...h, kind: "keyword" as const }));
    let sem: SemanticHit[] = [];
    try { sem = await this.engine.search(query, 20, this.exclude); } catch { sem = []; }
    if (query !== this.query) return [];
    const byPath = new Map(this.docs.map((d) => [d.path, d]));
    return fuse(kw, sem, 30).flatMap((f): CiteHit[] => {
      if (f.keyword) return [{ ...f.keyword, kind: f.semantic ? "both" : "keyword" }];
      const doc = byPath.get(f.path);
      if (!doc) return [];
      const at = passageAt(doc.content, f.line);
      if (!at.snippet) return [];
      return [{ path: f.path, heading: at.heading, line: f.line, snippet: at.snippet, score: f.semantic?.score ?? 0, kind: "semantic" }];
    });
  }
  renderSuggestion(hit: CiteHit, el: HTMLElement) {
    el.addClass("ic-hit");
    const path = hit.path.replace(/\.md$/i, "");
    const name = path.split("/").pop() ?? path;
    const head = el.createDiv({ cls: "ic-hit-head" });
    head.createSpan({ cls: "ic-hit-name", text: name });
    if (hit.heading) head.createSpan({ cls: "ic-hit-heading", text: `› ${hit.heading}` });
    if (hit.kind === "semantic") head.createSpan({ cls: "ic-hit-sem", text: "意思相近" });
    const jump = head.createEl("button", { cls: "ic-hit-jump clickable-icon", attr: { "aria-label": "跳到這一段" } });
    setIcon(jump, "arrow-up-right");
    jump.onclick = (e) => { e.stopPropagation(); e.preventDefault(); this.close(); void this.jump(hit); };
    jump.onpointerdown = (e) => e.stopPropagation();
    const text = el.createDiv({ cls: "ic-hit-text" });
    for (const part of highlightParts(hit.snippet, this.query)) {
      if (part.hit) text.createEl("mark", { text: part.text });
      else text.appendText(part.text);
    }
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "根目錄";
    el.createDiv({ cls: "ic-hit-src", text: `${folder}・第 ${hit.line} 行` });
  }
  /** 打開筆記，捲到那一段 */
  private async jump(hit: SearchHit) {
    const f = this.app.vault.getAbstractFileByPath(hit.path);
    if (!(f instanceof TFile)) return;
    await this.app.workspace.getLeaf(false).openFile(f, { eState: { line: hit.line - 1 } });
  }
  onChooseSuggestion(hit: CiteHit) {
    const text = toCitation(hit);
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view) {
      view.editor.replaceSelection(text);
      new Notice("已插入引用");
    } else {
      void navigator.clipboard.writeText(text);
      new Notice("沒有開啟中的筆記，已複製引用到剪貼簿");
    }
  }
}

/** 快速記一則：寫完直接存進收件匣，手機上隨手記最方便 */
export class QuickCaptureModal extends Modal {
  constructor(app: App, private hand: boolean, private onSave: (title: string, body: string) => Promise<void>) {
    super(app);
  }
  onOpen() {
    const { contentEl, modalEl } = this;
    modalEl.addClass("ic-capture-modal");
    contentEl.addClass("ic-capture");
    contentEl.toggleClass("ic-hand", this.hand);
    contentEl.createDiv({ cls: "ic-kicker", text: "QUICK NOTE / 快速記一則" });
    const h3 = contentEl.createEl("h3", { cls: "ic-paper-title" });
    h3.appendText("想到什麼，");
    h3.createEl("br");
    h3.appendText("先寫下來。");
    const title = contentEl.createEl("input", { cls: "ic-cap-title", attr: { type: "text", placeholder: "標題（可以不寫）", "aria-label": "標題" } });
    const body = contentEl.createEl("textarea", { cls: "ic-cap-body", attr: { rows: "6", placeholder: "想到什麼就寫下來，整理的事交給羅盤", "aria-label": "內容" } });
    const foot = contentEl.createDiv({ cls: "ic-cap-foot" });
    foot.createSpan({ cls: "ic-cap-hint", text: "存進收件匣・Ctrl＋Enter 也能存" });
    const save = foot.createEl("button", { cls: "mod-cta", text: "存進收件匣" });
    const sync = () => save.toggleAttribute("disabled", !title.value.trim() && !body.value.trim());
    title.oninput = sync; body.oninput = sync; sync();
    const go = async () => {
      if (save.hasAttribute("disabled")) return;
      save.setAttr("disabled", "true");
      await this.onSave(title.value, body.value);
      this.close();
    };
    save.onclick = () => void go();
    contentEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void go(); } });
    window.setTimeout(() => body.focus(), 60);
  }
  onClose() { this.contentEl.empty(); }
}

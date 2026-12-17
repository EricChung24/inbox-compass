// 介面：待整理佇列側邊欄、預覽視窗、資料夾選擇器、帶引用搜尋。
import { App, FuzzySuggestModal, ItemView, MarkdownView, Modal, Notice, SuggestModal, TFile, TFolder, WorkspaceLeaf } from "obsidian";
import type InboxCompassPlugin from "./main.ts";
import { ROUTE_FIELDS } from "./organizer.ts";
import { isInFolder } from "./router.ts";
import { search, toCitation, type SearchDoc, type SearchHit } from "./search.ts";
import type { RouteDecision } from "./types.ts";

export const REVIEW_VIEW = "inbox-compass-review";

/** 選資料夾的小視窗 */
export class FolderPicker extends FuzzySuggestModal<TFolder> {
  onPick: (folder: TFolder) => void;
  constructor(app: App, onPick: (folder: TFolder) => void) {
    super(app);
    this.onPick = onPick;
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

/** 側邊欄：待整理佇列 */
export class ReviewView extends ItemView {
  plugin: InboxCompassPlugin;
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

  render() {
    const root = this.contentEl;
    root.empty();
    root.addClass("inbox-compass-review");
    const s = this.plugin.settings;
    const files = this.app.vault
      .getMarkdownFiles()
      .filter((f) => isInFolder(f.path, s.reviewFolder))
      .sort((a, b) => b.stat.mtime - a.stat.mtime);

    const head = root.createDiv({ cls: "ic-head" });
    head.createEl("h4", { text: `待整理（${files.length}）` });
    const btn = head.createEl("button", { text: "整理收件匣" });
    btn.onclick = () => this.plugin.openPreview();

    if (files.length === 0) {
      root.createEl("p", { cls: "ic-empty", text: "目前沒有需要你確認的筆記。" });
      return;
    }

    for (const file of files) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
      const suggestion = String(fm[ROUTE_FIELDS.suggestion] ?? "");
      const conf = Number(fm[ROUTE_FIELDS.confidence] ?? 0);
      const reason = String(fm[ROUTE_FIELDS.reason] ?? "");

      const card = root.createDiv({ cls: "ic-card" });
      const title = card.createEl("a", { cls: "ic-title", text: file.basename });
      title.onclick = () => this.app.workspace.getLeaf(false).openFile(file);
      const meta = card.createDiv({ cls: "ic-meta" });
      meta.createSpan({ text: suggestion ? `建議：${suggestion}` : "沒有建議的資料夾" });
      meta.createSpan({ cls: "ic-conf", text: `信心 ${conf.toFixed(2)}` });
      if (reason) card.createDiv({ cls: "ic-reason", text: reason });

      const actions = card.createDiv({ cls: "ic-actions" });
      if (suggestion) {
        const ok = actions.createEl("button", { cls: "mod-cta", text: "接受建議" });
        ok.onclick = () => this.plugin.resolve(file, suggestion);
      }
      const other = actions.createEl("button", { text: "放到別處…" });
      other.onclick = () => new FolderPicker(this.app, (f) => this.plugin.resolve(file, f.path)).open();
    }
  }
}

/** 預覽：先看結果，按下按鈕才真的搬 */
export class PreviewModal extends Modal {
  decisions: RouteDecision[];
  onConfirm: () => void;
  constructor(app: App, decisions: RouteDecision[], onConfirm: () => void) {
    super(app);
    this.decisions = decisions;
    this.onConfirm = onConfirm;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass("inbox-compass-preview");
    contentEl.createEl("h3", { text: "整理預覽" });
    const moves = this.decisions.filter((d) => d.kind === "move");
    const reviews = this.decisions.filter((d) => d.kind === "review");
    const skips = this.decisions.filter((d) => d.kind === "skip");
    contentEl.createEl("p", { text: `自動歸檔 ${moves.length} 則・待你確認 ${reviews.length} 則・略過 ${skips.length} 則` });

    if (this.decisions.length === 0) {
      contentEl.createEl("p", { text: "收件匣是空的。" });
      return;
    }

    const table = contentEl.createEl("table", { cls: "ic-table" });
    const hr = table.createEl("tr");
    ["筆記", "處理", "資料夾", "信心", "原因"].forEach((h) => hr.createEl("th", { text: h }));
    for (const d of this.decisions) {
      const tr = table.createEl("tr", { cls: `ic-row-${d.kind}` });
      tr.createEl("td", { text: d.note.basename });
      tr.createEl("td", { text: d.kind === "move" ? "自動歸檔" : d.kind === "review" ? "待整理" : "略過" });
      tr.createEl("td", { text: d.target ?? "—" });
      tr.createEl("td", { text: d.confidence.toFixed(2) });
      tr.createEl("td", { text: d.reasons.join("；") });
    }

    const footer = contentEl.createDiv({ cls: "ic-footer" });
    const cancel = footer.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const go = footer.createEl("button", { cls: "mod-cta", text: "開始整理" });
    go.onclick = () => {
      this.close();
      this.onConfirm();
    };
  }
  onClose() {
    this.contentEl.empty();
  }
}

/** 帶引用搜尋：選一筆結果，就把引用插進目前的筆記 */
export class CiteSearchModal extends SuggestModal<SearchHit> {
  docs: SearchDoc[] = [];
  ready: Promise<void>;
  constructor(app: App) {
    super(app);
    this.setPlaceholder("輸入關鍵字，用空白分開多個詞");
    this.ready = this.load();
  }
  private async load() {
    const files = this.app.vault.getMarkdownFiles();
    this.docs = await Promise.all(files.map(async (f: TFile) => ({ path: f.path, content: await this.app.vault.cachedRead(f) })));
  }
  async getSuggestions(query: string): Promise<SearchHit[]> {
    await this.ready;
    return search(this.docs, query);
  }
  renderSuggestion(hit: SearchHit, el: HTMLElement) {
    el.addClass("ic-hit");
    el.createDiv({ cls: "ic-hit-src", text: `${hit.path.replace(/\.md$/, "")}${hit.heading ? " › " + hit.heading : ""}（第 ${hit.line} 行）` });
    el.createDiv({ cls: "ic-hit-text", text: hit.snippet });
  }
  onChooseSuggestion(hit: SearchHit) {
    const text = toCitation(hit);
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view) {
      view.editor.replaceSelection(text);
      new Notice("已插入引用");
    } else {
      navigator.clipboard.writeText(text);
      new Notice("沒有開啟中的筆記，已複製引用到剪貼簿");
    }
  }
}

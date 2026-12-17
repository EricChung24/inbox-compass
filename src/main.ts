import { Notice, Plugin, TFile, TFolder } from "obsidian";
import { buildAgentsDoc } from "./agents.ts";
import { DEFAULT_SETTINGS } from "./defaults.ts";
import { ObsidianVault } from "./obsidianPort.ts";
import { apply, plan, resolveReview, undo } from "./organizer.ts";
import { decide, isInFolder } from "./router.ts";
import { CompassSettingTab } from "./settingsTab.ts";
import type { CompassSettings, MoveRecord } from "./types.ts";
import { CiteSearchModal, PreviewModal, REVIEW_VIEW, ReviewView } from "./views.ts";

interface StoredData {
  settings: CompassSettings;
  lastBatch: MoveRecord[];
}

export default class InboxCompassPlugin extends Plugin {
  settings: CompassSettings = structuredClone(DEFAULT_SETTINGS);
  lastBatch: MoveRecord[] = [];
  vaultPort!: ObsidianVault;
  private pending = new Map<string, number>();

  async onload() {
    await this.loadSettings();
    this.vaultPort = new ObsidianVault(this.app);

    this.registerView(REVIEW_VIEW, (leaf) => new ReviewView(leaf, this));
    this.addSettingTab(new CompassSettingTab(this.app, this));
    this.addRibbonIcon("compass", "Inbox Compass：整理收件匣", () => this.openPreview());

    this.addCommand({ id: "preview", name: "預覽並整理收件匣", callback: () => this.openPreview() });
    this.addCommand({ id: "organize-now", name: "立即整理收件匣（不預覽）", callback: () => this.organize() });
    this.addCommand({ id: "route-current", name: "整理目前這則筆記", checkCallback: (checking) => {
      const f = this.app.workspace.getActiveFile();
      if (!f || f.extension !== "md") return false;
      if (!checking) this.routeOne(f);
      return true;
    } });
    this.addCommand({ id: "open-review", name: "開啟待整理佇列", callback: () => this.openReview() });
    this.addCommand({ id: "undo", name: "復原上一次整理", callback: () => this.undoLast() });
    this.addCommand({ id: "cite-search", name: "搜尋並插入引用", callback: () => new CiteSearchModal(this.app).open() });
    this.addCommand({ id: "export-agents", name: "產生 AI 規則檔（AGENTS.md）", callback: () => this.exportAgents() });

    // 佇列有變動就重畫側邊欄
    const refresh = () => this.refreshViews();
    this.registerEvent(this.app.vault.on("rename", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.metadataCache.on("changed", refresh));

    // 新筆記自動整理：等 Obsidian 載入完才開始聽，避免開啟時把所有檔案當新檔
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.vault.on("create", (f) => this.scheduleAuto(f)));
      this.registerEvent(this.app.vault.on("modify", (f) => this.scheduleAuto(f, true)));
    });
  }

  onunload() {
    for (const t of this.pending.values()) window.clearTimeout(t);
  }

  async loadSettings() {
    const data = ((await this.loadData()) ?? {}) as Partial<StoredData>;
    this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(data.settings ?? {}) };
    this.lastBatch = data.lastBatch ?? [];
  }

  async saveSettings() {
    await this.saveData({ settings: this.settings, lastBatch: this.lastBatch } satisfies StoredData);
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(REVIEW_VIEW)) {
      const v = leaf.view;
      if (v instanceof ReviewView) v.render();
    }
  }

  async openReview() {
    const existing = this.app.workspace.getLeavesOfType(REVIEW_VIEW)[0];
    const leaf = existing ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: REVIEW_VIEW, active: true });
    this.app.workspace.revealLeaf(leaf);
  }

  async openPreview() {
    try {
      const decisions = await plan(this.vaultPort, this.settings);
      new PreviewModal(this.app, decisions, async () => {
        await this.runApply(decisions);
      }).open();
    } catch (e) {
      this.fail(e);
    }
  }

  async organize() {
    try {
      await this.runApply(await plan(this.vaultPort, this.settings));
    } catch (e) {
      this.fail(e);
    }
  }

  private async runApply(decisions: Parameters<typeof apply>[2]) {
    const records = await apply(this.vaultPort, this.settings, decisions);
    if (records.length) {
      this.lastBatch = records;
      await this.saveSettings();
    }
    const moved = records.filter((r) => r.kind === "move").length;
    const review = records.filter((r) => r.kind === "review").length;
    new Notice(`整理完成：自動歸檔 ${moved} 則，待你確認 ${review} 則`);
    if (review > 0) this.openReview();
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

  async resolve(file: TFile, folder: string) {
    try {
      const to = await resolveReview(this.vaultPort, file.path, folder);
      new Notice(`已放到 ${to}`);
      this.refreshViews();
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
      if (cur instanceof TFile && isInFolder(cur.path, this.settings.inboxFolder)) this.routeOne(cur);
    }, this.settings.autoRouteDelaySec * 1000);
    this.pending.set(f.path, t);
  }

  private fail(e: unknown) {
    console.error("[Inbox Compass]", e);
    new Notice(`Inbox Compass 出錯了：${e instanceof Error ? e.message : String(e)}`);
  }
}

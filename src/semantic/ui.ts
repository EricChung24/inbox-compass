// 語意搜尋的設定視窗：說明、下載前確認大小、下載進度、索引進度、暫停和刪除。
import { App, Modal, Notice } from "obsidian";
import { APPROX_MB, MODEL_LICENSE, type SemanticEngine } from "./engine.ts";

const fmt = (n: number) => n.toLocaleString("zh-TW");

export function stateText(e: SemanticEngine): string {
  switch (e.state) {
    case "missing": return "還沒下載模型。";
    case "downloading": return "下載中…";
    case "loading": return "載入模型中…";
    case "indexing": return `建立索引中：${fmt(e.done)}／${fmt(e.total)} 則筆記。可以先用關鍵字搜尋。`;
    case "paused": return `已暫停：${fmt(e.done)}／${fmt(e.total)} 則筆記。`;
    case "ready": return `可以用了：${fmt(e.index?.fileCount ?? 0)} 則筆記、${fmt(e.index?.passageCount ?? 0)} 個段落。`;
    case "error": return `出了問題：${e.error}`;
    default: return "關閉中。";
  }
}

export class SemanticModal extends Modal {
  private off: (() => void) | null = null;
  private confirming = false;
  private dl: { i: number; n: number; name: string } | null = null;

  constructor(app: App, private engine: SemanticEngine, private enabled: () => boolean, private setEnabled: (on: boolean) => Promise<void>) {
    super(app);
  }

  onOpen() {
    this.modalEl.addClass("ic-sem-modal");
    this.off = this.engine.onChange(() => void this.render());
    void this.render();
  }

  onClose() { this.off?.(); this.contentEl.empty(); }

  private async render() {
    const el = this.contentEl;
    const installed = await this.engine.installed();
    el.empty();
    el.addClass("ic-sem");
    el.createDiv({ cls: "ic-sem-kicker", text: "SEMANTIC SEARCH / 語意搜尋" });
    const h = el.createEl("h3", { cls: "ic-sem-title" });
    h.appendText("用意思找段落，");
    h.createEl("br");
    h.appendText("不只是比對字。");
    el.createDiv({ cls: "ic-sem-desc", text: "搜「專注」，寫著「深度工作」的段落也找得到。模型在你的裝置上跑：不連任何 AI 服務、不需要金鑰、不送出任何筆記內容。" });

    const box = el.createDiv({ cls: "ic-sem-box" });
    const st = this.dl ? `下載中：第 ${Math.min(this.dl.i + 1, this.dl.n)}／${this.dl.n} 個檔案${this.dl.name ? `（${this.dl.name}）` : ""}` : installed ? stateText(this.engine) : "還沒下載模型。";
    box.createDiv({ cls: "ic-sem-state", text: st });
    const pct = this.dl ? this.dl.i / Math.max(1, this.dl.n) : this.engine.total ? this.engine.done / this.engine.total : 0;
    if (this.dl || this.engine.state === "indexing" || this.engine.state === "paused") {
      const bar = box.createDiv({ cls: "ic-sem-bar" });
      bar.createDiv().style.width = `${Math.round(pct * 100)}%`;
    }

    const row = el.createDiv({ cls: "ic-sem-actions" });
    if (!installed) {
      if (this.confirming) { void this.renderConfirm(el); return; }
      const b = row.createEl("button", { cls: "mod-cta", text: "下載模型…" });
      b.onclick = () => { this.confirming = true; void this.render(); };
      el.createDiv({ cls: "ic-sem-fine", text: `模型：multilingual-e5-small（${MODEL_LICENSE} 授權，中英文都適用）。第一次約 ${APPROX_MB} MB，按下載前會顯示實際大小。` });
      return;
    }
    const on = this.enabled();
    const t = row.createEl("button", { cls: on ? "" : "mod-cta", text: on ? "關閉語意搜尋" : "打開語意搜尋" });
    t.onclick = () => { void this.setEnabled(!on).then(() => this.render()); };
    if (on && (this.engine.state === "indexing" || this.engine.state === "paused")) {
      const p = row.createEl("button", { text: this.engine.isPaused ? "繼續建立索引" : "暫停建立索引" });
      p.onclick = () => { if (this.engine.isPaused) this.engine.resume(); else this.engine.pause(); };
    }
    if (on && this.engine.state === "ready") {
      row.createEl("button", { text: "重建索引" }).onclick = () => void this.engine.rebuild();
    }
    const del = row.createEl("button", { cls: "mod-warning", text: "刪除模型和索引" });
    del.onclick = () => {
      del.disabled = true;
      void (async () => {
        await this.setEnabled(false);
        await this.engine.remove();
        new Notice("已刪除語意搜尋的模型和索引");
        await this.render();
      })();
    };
    const mb = await this.engine.diskMB();
    el.createDiv({ cls: "ic-sem-fine", text: `佔用空間約 ${mb.toFixed(0)} MB，放在外掛資料夾的 semantic 裡。` });
  }

  private async renderConfirm(el: HTMLElement) {
    const c = el.createDiv({ cls: "ic-sem-confirm" });
    const size = c.createDiv({ cls: "ic-sem-size", text: "正在查檔案大小…" });
    c.createDiv({ text: "會下載兩樣東西，只下載一次，之後存在這台裝置：" });
    const ul = c.createEl("ul");
    ul.createEl("li", { text: `語意模型 multilingual-e5-small（${MODEL_LICENSE} 授權），來源 huggingface.co` });
    ul.createEl("li", { text: "跑模型用的執行檔（WebAssembly），來源 cdn.jsdelivr.net" });
    c.createDiv({ cls: "ic-sem-fine", text: "下載時只會「拿檔案」，不會送出任何筆記內容。手機上建議連 Wi‑Fi 再下載。" });
    const row = c.createDiv({ cls: "ic-sem-actions" });
    const go = row.createEl("button", { cls: "mod-cta", text: "下載" });
    go.disabled = true;
    row.createEl("button", { text: "先不要" }).onclick = () => { this.confirming = false; void this.render(); };
    const s = await this.engine.downloadSize();
    size.setText(`${s.exact ? "" : "大約 "}${s.mb.toFixed(0)} MB`);
    go.disabled = false;
    go.onclick = () => void (async () => {
      go.disabled = true;
      this.confirming = false;
      this.dl = { i: 0, n: 1, name: "" };
      const ok = await this.engine.download((i, n, name) => { this.dl = { i, n, name }; void this.render(); });
      this.dl = null;
      if (ok) { await this.setEnabled(true); new Notice("語意模型下載好了，開始建立索引"); }
      await this.render();
    })();
  }
}

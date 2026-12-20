import { Modal, type App } from "obsidian";

interface Step { art: string; title: string; text: string }

const STEPS: Step[] = [
  { art: "inbox", title: "把新筆記丟進收件匣", text: "隨手記下的筆記都先放進 Inbox 資料夾，不用想它該放哪裡。" },
  { art: "compass", title: "按羅盤，先看預覽", text: "點左側的羅盤圖示，會列出每則筆記要去哪、信心幾分、為什麼。看清楚再按「開始整理」。" },
  { art: "review", title: "沒把握的，等你點一下", text: "分數不夠高、或和別的筆記可能重複的，會到「待整理」側欄，附上建議位置。按「接受建議」或「放到別處…」就好。" },
  { art: "undo", title: "搬錯了？一鍵復原", text: "命令面板（Ctrl＋P）輸入「復原上一次整理」，整批筆記會搬回收件匣。" },
  { art: "report", title: "每天看一眼小報", text: "待整理側欄最上面會告訴你：今天歸檔幾則、連續整理幾天、哪個資料夾最活躍。週末按「產生週回顧」，一週的整理自動寫成一篇筆記。" },
  { art: "rules", title: "照你的習慣調規則", text: "到「設定 → Inbox Compass」修改規則：目標資料夾、標籤、關鍵字、檔名格式都可以改。" },
];

/** 第一次啟用時的 6 步導覽 */
export class TourModal extends Modal {
  private i = 0;
  private hand: boolean;
  private onDone: () => void;
  constructor(app: App, hand: boolean, onDone: () => void) {
    super(app);
    this.hand = hand;
    this.onDone = onDone;
  }

  onOpen() {
    this.modalEl.addClass("ic-tour-modal");
    if (this.hand) this.modalEl.addClass("ic-hand");
    this.draw();
  }

  private draw() {
    const s = STEPS[this.i];
    const c = this.contentEl;
    c.empty();
    const art = c.createDiv({ cls: `ic-art ic-art-${s.art}` });
    for (let k = 0; k < 4; k++) art.createEl("i");
    c.createDiv({ cls: "ic-tour-step", text: `${String(this.i + 1).padStart(2, "0")} / ${String(STEPS.length).padStart(2, "0")}` });
    c.createEl("h3", { cls: "ic-tour-title", text: s.title });
    c.createEl("p", { cls: "ic-tour-text", text: s.text });
    const dots = c.createDiv({ cls: "ic-tour-dots" });
    STEPS.forEach((_, k) => dots.createSpan({ cls: k === this.i ? "is-on" : "" }));
    const row = c.createDiv({ cls: "ic-tour-actions" });
    row.createEl("button", { cls: "ic-tour-skip", text: "略過" }).onclick = () => this.close();
    if (this.i > 0) row.createEl("button", { text: "上一步" }).onclick = () => { this.i--; this.draw(); };
    const last = this.i === STEPS.length - 1;
    const next = row.createEl("button", { cls: "mod-cta", text: last ? "開始使用" : "下一步" });
    next.onclick = () => { if (last) this.close(); else { this.i++; this.draw(); } };
    c.removeClass("is-in");
    void c.offsetWidth;
    c.addClass("is-in");
    next.focus();
  }

  onClose() {
    this.contentEl.empty();
    this.onDone();
  }
}

import { App, PluginSettingTab, Setting } from "obsidian";
import { emptyRule } from "./defaults.ts";
import type InboxCompassPlugin from "./main.ts";
import type { RouteRule } from "./types.ts";

const splitList = (v: string) => v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
const joinList = (xs: string[]) => xs.join(", ");

export class CompassSettingTab extends PluginSettingTab {
  plugin: InboxCompassPlugin;
  constructor(app: App, plugin: InboxCompassPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();

    containerEl.createEl("h2", { text: "Inbox Compass 收件匣羅盤" });
    containerEl.toggleClass("ic-hand", s.handwriting);

    new Setting(containerEl).setName("收件匣資料夾").setDesc("新筆記先放這裡，整理時只看這個資料夾。")
      .addText((t) => t.setValue(s.inboxFolder).onChange(async (v) => { s.inboxFolder = v.trim(); await save(); }));
    new Setting(containerEl).setName("待整理資料夾").setDesc("信心不夠的筆記會搬來這裡等你確認。")
      .addText((t) => t.setValue(s.reviewFolder).onChange(async (v) => { s.reviewFolder = v.trim(); await save(); }));
    new Setting(containerEl).setName("信心門檻").setDesc("分數達到這個值才會自動歸檔。越高越保守（預設 0.92）。")
      .addSlider((sl) => sl.setLimits(0.5, 1, 0.01).setValue(s.threshold).setDynamicTooltip().onChange(async (v) => { s.threshold = v; await save(); }));
    new Setting(containerEl).setName("拿不準的差距").setDesc("前兩名規則分數差距小於這個值，就交給你決定。")
      .addSlider((sl) => sl.setLimits(0, 0.3, 0.01).setValue(s.ambiguityMargin).setDynamicTooltip().onChange(async (v) => { s.ambiguityMargin = v; await save(); }));
    new Setting(containerEl).setName("受保護資料夾").setDesc("用逗號分開。自動分類不會直接搬進這些資料夾，一定先問你。")
      .addText((t) => t.setValue(joinList(s.protectedFolders)).onChange(async (v) => { s.protectedFolders = splitList(v); await save(); }));
    new Setting(containerEl).setName("新筆記自動整理").setDesc("收件匣出現新筆記，等一段時間（讓你寫完）後自動整理。")
      .addToggle((t) => t.setValue(s.autoRoute).onChange(async (v) => { s.autoRoute = v; await save(); }));
    new Setting(containerEl).setName("自動整理前等待（秒）")
      .addText((t) => t.setValue(String(s.autoRouteDelaySec)).onChange(async (v) => { const n = Number(v); if (n >= 5) { s.autoRouteDelaySec = n; await save(); } }));
    new Setting(containerEl).setName("整理紀錄檔").setDesc("留空就不記錄。")
      .addText((t) => t.setValue(s.logFile).onChange(async (v) => { s.logFile = v.trim(); await save(); }));
    new Setting(containerEl).setName("AI 規則檔名稱").setDesc("「產生 AI 規則檔」指令會寫到這個檔案，例如 AGENTS.md 或 CLAUDE.md。")
      .addText((t) => t.setValue(s.agentsFile).onChange(async (v) => { s.agentsFile = v.trim() || "AGENTS.md"; await save(); }));

    containerEl.createEl("h3", { text: "分類規則" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "每條規則可以用 type、標籤、檔名、關鍵字判斷。符合越多項，信心越高。多個值用逗號分開。",
    });

    s.rules.forEach((rule, i) => this.renderRule(containerEl, rule, i));

    new Setting(containerEl).addButton((b) =>
      b.setButtonText("新增規則").setCta().onClick(async () => {
        s.rules.push(emptyRule());
        await save();
        this.display();
      }),
    );

    containerEl.createEl("h3", { text: "外觀與說明" });
    new Setting(containerEl).setName("手寫風字體").setDesc("待整理側欄、預覽視窗和導覽使用手寫風字體。關掉就用 Obsidian 原本的字體。")
      .addToggle((t) => t.setValue(s.handwriting).onChange(async (v) => { s.handwriting = v; await save(); this.plugin.refreshViews(); this.display(); }));
    new Setting(containerEl).setName("新手導覽").setDesc("再看一次 6 個步驟的使用說明。")
      .addButton((b) => b.setButtonText("顯示導覽").onClick(() => this.plugin.showTour()));

    const foot = containerEl.createDiv({ cls: "ic-copy" });
    foot.createDiv({ text: `Inbox Compass ${this.plugin.manifest.version} · page-369` });
    foot.createDiv({ text: "© 2026 page-369. 保留所有權利。All rights reserved." });
  }

  private renderRule(container: HTMLElement, rule: RouteRule, index: number) {
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();
    const box = container.createDiv({ cls: "ic-rule" });

    new Setting(box)
      .setName(`#${index + 1} ${rule.name}`)
      .addToggle((t) => t.setTooltip("啟用").setValue(rule.enabled).onChange(async (v) => { rule.enabled = v; await save(); }))
      .addExtraButton((b) => b.setIcon("arrow-up").setTooltip("上移").onClick(async () => {
        if (index === 0) return;
        [s.rules[index - 1], s.rules[index]] = [s.rules[index], s.rules[index - 1]];
        await save();
        this.display();
      }))
      .addExtraButton((b) => b.setIcon("trash").setTooltip("刪除").onClick(async () => {
        s.rules.splice(index, 1);
        await save();
        this.display();
      }));

    const field = (name: string, value: string, set: (v: string) => void, placeholder = "") =>
      new Setting(box).setName(name).addText((t) => t.setPlaceholder(placeholder).setValue(value).onChange(async (v) => { set(v); await save(); }));

    field("名稱", rule.name, (v) => (rule.name = v.trim() || "未命名"));
    field("目標資料夾", rule.target, (v) => (rule.target = v.trim()), "例如 Areas/會議");
    field("type（frontmatter）", joinList(rule.types), (v) => (rule.types = splitList(v)), "例如 meeting");
    field("標籤", joinList(rule.tags), (v) => (rule.tags = splitList(v)), "例如 meeting, 會議");
    field("關鍵字", joinList(rule.keywords), (v) => (rule.keywords = splitList(v)), "例如 議程, 決議");
    field("檔名正規式", rule.filePattern, (v) => (rule.filePattern = v.trim()), "例如 ^\\d{4}-\\d{2}-\\d{2}");
  }
}

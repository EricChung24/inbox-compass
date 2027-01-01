import { App, PluginSettingTab, Setting, SliderComponent, requireApiVersion, type SettingDefinitionItem, type SettingDefinitionPage } from "obsidian";
import { setBrandFonts } from "./fonts.ts";
import { emptyRule } from "./defaults.ts";
import type InboxCompassPlugin from "./main.ts";
import type { RouteRule } from "./types.ts";

const splitList = (v: string) => v.split(/[,，、]/).map((s) => s.trim()).filter(Boolean);
const joinList = (xs: string[]) => xs.join(", ");

/** 1.13 以後滑桿旁邊會直接顯示數值；舊版才需要開提示。 */
function showValue(sl: SliderComponent): void {
  if (!requireApiVersion("1.13.0")) (sl as unknown as { setDynamicTooltip?: () => void }).setDynamicTooltip?.();
}

export class CompassSettingTab extends PluginSettingTab {
  plugin: InboxCompassPlugin;
  constructor(app: App, plugin: InboxCompassPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // ---------- Obsidian 1.13 以後：宣告式設定（可以在設定裡搜尋） ----------

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    const rulePage = (rule: RouteRule): SettingDefinitionPage => {
      const k = (f: string) => `rule.${rule.id}.${f}`;
      return {
        type: "page", id: rule.id, name: rule.name || "未命名",
        desc: rule.target ? `搬到 ${rule.target}` : "還沒設定目標資料夾",
        displayValue: () => (rule.enabled ? "啟用" : "停用"),
        items: [{
          type: "group",
          items: [
            { name: "啟用這條規則", control: { type: "toggle", key: k("enabled") } },
            { name: "名稱", control: { type: "text", key: k("name") } },
            { name: "目標資料夾", desc: "符合時搬去哪裡。", control: { type: "folder", key: k("target"), placeholder: "例如 Areas/會議" } },
            { name: "type（frontmatter）", desc: "多個值用逗號分開。", control: { type: "text", key: k("types"), placeholder: "例如 meeting" } },
            { name: "標籤", desc: "不用加 #，符合任一個就算。", control: { type: "text", key: k("tags"), placeholder: "例如 meeting, 會議" } },
            { name: "關鍵字", desc: "標題或內文出現就算。", control: { type: "text", key: k("keywords"), placeholder: "例如 議程, 決議" } },
            {
              name: "檔名正規式", control: {
                type: "text", key: k("filePattern"), placeholder: "例如 ^\\d{4}-\\d{2}-\\d{2}",
                validate: (v: string) => { try { new RegExp(v); return; } catch { return "這不是有效的正規式"; } },
              },
            },
          ],
        }],
      };
    };
    return [
      {
        type: "group",
        items: [
          { name: "收件匣資料夾", desc: "新筆記先放這裡，整理時只看這個資料夾。", control: { type: "folder", key: "inboxFolder" } },
          { name: "待整理資料夾", desc: "信心不夠的筆記會搬來這裡等你確認。", control: { type: "folder", key: "reviewFolder" } },
          { name: "信心門檻", desc: "分數達到這個值才會自動歸檔。越高越保守（預設 0.92）。", control: { type: "slider", key: "threshold", min: 0.5, max: 1, step: 0.01 } },
          { name: "拿不準的差距", desc: "前兩名規則分數差距小於這個值，就交給你決定。", control: { type: "slider", key: "ambiguityMargin", min: 0, max: 0.3, step: 0.01 } },
          { name: "受保護資料夾", desc: "用逗號分開。自動分類不會直接搬進這些資料夾，一定先問你。", control: { type: "text", key: "protectedFolders" } },
          { name: "新筆記自動整理", desc: "收件匣出現新筆記，等一段時間（讓你寫完）後自動整理。", control: { type: "toggle", key: "autoRoute" } },
          {
            name: "自動整理前等待（秒）", visible: () => s.autoRoute,
            control: { type: "number", key: "autoRouteDelaySec", min: 5, step: 1, validate: (v: number) => (v >= 5 ? undefined : "至少 5 秒") },
          },
          {
            name: "開啟時提醒整理", desc: "打開 Obsidian 時，收件匣累積到這麼多則就跳出提醒。填 0 就不提醒。",
            control: { type: "number", key: "remindAt", min: 0, step: 1, validate: (v: number) => (v >= 0 ? undefined : "不能小於 0") },
          },
          { name: "整理紀錄檔", desc: "留空就不記錄。", control: { type: "text", key: "logFile" } },
          { name: "AI 規則檔名稱", desc: "「產生 AI 規則檔」指令會寫到這個檔案，例如 AGENTS.md 或 CLAUDE.md。", control: { type: "text", key: "agentsFile" } },
        ],
      },
      {
        type: "list", id: "rules", heading: "分類規則",
        emptyState: "還沒有規則。按「新增規則」加一條。",
        items: s.rules.map(rulePage),
        onReorder: (from, to) => {
          const [r] = s.rules.splice(from, 1);
          if (r) s.rules.splice(to, 0, r);
          void this.plugin.saveSettings();
        },
        onDelete: (i) => { s.rules.splice(i, 1); void this.plugin.saveSettings().then(() => this.update()); },
        addItem: { name: "新增規則", action: () => { s.rules.push(emptyRule()); void this.plugin.saveSettings().then(() => this.update()); } },
      },
      {
        type: "group", heading: "語意搜尋（本機）",
        items: [
          { name: this.plugin.settings.semanticSearch ? "語意搜尋：已打開" : "語意搜尋：關閉中", desc: "用意思找段落：搜「專注」也找得到寫著「深度工作」的段落。模型 multilingual-e5-small（MIT 授權）在你的裝置上跑，不連任何 AI 服務、不需要金鑰、不送出筆記內容。第一次要下載約 140 MB（模型來自 huggingface.co，執行檔來自 cdn.jsdelivr.net），下載前會先顯示大小、要你確認。", action: () => this.plugin.openSemantic() },
        ],
      },
      {
        type: "group", heading: "外觀與說明",
        items: [
          { name: "page-369 字體", desc: "待整理側欄、預覽視窗和導覽換成 page-369 的字：中文用蘋方（iPhone、iPad、Mac 內建；其他裝置從 Google Fonts 下載長得很像的思源黑體），英文和數字用外掛內附的 JetBrains Mono，不用連網。關掉就用 Obsidian 原本的字體。", control: { type: "toggle", key: "handwriting" } },
          { name: "類紙面板", desc: "待整理側欄和各個視窗用類紙外觀：淺灰底、白卡、細線和英文小標，暗色主題下也一樣。關掉就跟著 Obsidian 的亮色或暗色主題。", control: { type: "toggle", key: "paperPanels" } },
          { name: "新手導覽", desc: "再看一次 6 個步驟的使用說明。", action: () => this.plugin.showTour() },
          { name: `Inbox Compass ${this.plugin.manifest.version} · page-369`, desc: "© 2026 page-369. 保留所有權利。All rights reserved.", searchable: false },
        ],
      },
    ];
  }

  getControlValue(key: string): unknown {
    const s = this.plugin.settings;
    const m = /^rule\.(.+)\.(\w+)$/.exec(key);
    if (m) {
      const rule = s.rules.find((r) => r.id === m[1]);
      if (!rule) return undefined;
      const v = rule[m[2] as keyof RouteRule];
      return Array.isArray(v) ? joinList(v) : v;
    }
    if (key === "protectedFolders") return joinList(s.protectedFolders);
    return (s as unknown as Record<string, unknown>)[key];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const s = this.plugin.settings;
    const m = /^rule\.(.+)\.(\w+)$/.exec(key);
    if (m) {
      const rule = s.rules.find((r) => r.id === m[1]);
      if (!rule) return;
      const f = m[2];
      if (f === "enabled") rule.enabled = Boolean(value);
      else if (f === "types" || f === "tags" || f === "keywords") rule[f] = splitList(String(value));
      else if (f === "name") rule.name = String(value).trim() || "未命名";
      else if (f === "target" || f === "filePattern") rule[f] = String(value).trim();
      await this.plugin.saveSettings();
      return;
    }
    if (key === "protectedFolders") s.protectedFolders = splitList(String(value));
    else if (key === "handwriting") { s.handwriting = Boolean(value); setBrandFonts(s.handwriting); }
    else if (key === "paperPanels") { s.paperPanels = Boolean(value); this.plugin.applyPaper(); }
    else if (key === "inboxFolder" || key === "reviewFolder" || key === "logFile") s[key] = String(value).trim();
    else if (key === "agentsFile") s.agentsFile = String(value).trim() || "AGENTS.md";
    else if (key === "threshold" || key === "ambiguityMargin" || key === "autoRouteDelaySec") s[key] = Number(value);
    else if (key === "remindAt") s.remindAt = Math.max(0, Math.round(Number(value) || 0));
    else if (key === "autoRoute") { s.autoRoute = Boolean(value); this.refreshDomState(); }
    await this.plugin.saveSettings();
    if (key === "handwriting") this.plugin.refreshViews();
  }

  // ---------- Obsidian 1.13 以前：舊的設定畫面 ----------

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    const save = () => this.plugin.saveSettings();

    containerEl.toggleClass("ic-hand", s.handwriting);

    new Setting(containerEl).setName("收件匣資料夾").setDesc("新筆記先放這裡，整理時只看這個資料夾。")
      .addText((t) => t.setValue(s.inboxFolder).onChange(async (v) => { s.inboxFolder = v.trim(); await save(); }));
    new Setting(containerEl).setName("待整理資料夾").setDesc("信心不夠的筆記會搬來這裡等你確認。")
      .addText((t) => t.setValue(s.reviewFolder).onChange(async (v) => { s.reviewFolder = v.trim(); await save(); }));
    new Setting(containerEl).setName("信心門檻").setDesc("分數達到這個值才會自動歸檔。越高越保守（預設 0.92）。")
      .addSlider((sl) => sl.setLimits(0.5, 1, 0.01).setValue(s.threshold).then(showValue).onChange(async (v) => { s.threshold = v; await save(); }));
    new Setting(containerEl).setName("拿不準的差距").setDesc("前兩名規則分數差距小於這個值，就交給你決定。")
      .addSlider((sl) => sl.setLimits(0, 0.3, 0.01).setValue(s.ambiguityMargin).then(showValue).onChange(async (v) => { s.ambiguityMargin = v; await save(); }));
    new Setting(containerEl).setName("受保護資料夾").setDesc("用逗號分開。自動分類不會直接搬進這些資料夾，一定先問你。")
      .addText((t) => t.setValue(joinList(s.protectedFolders)).onChange(async (v) => { s.protectedFolders = splitList(v); await save(); }));
    new Setting(containerEl).setName("新筆記自動整理").setDesc("收件匣出現新筆記，等一段時間（讓你寫完）後自動整理。")
      .addToggle((t) => t.setValue(s.autoRoute).onChange(async (v) => { s.autoRoute = v; await save(); }));
    new Setting(containerEl).setName("自動整理前等待（秒）")
      .addText((t) => t.setValue(String(s.autoRouteDelaySec)).onChange(async (v) => { const n = Number(v); if (n >= 5) { s.autoRouteDelaySec = n; await save(); } }));
    new Setting(containerEl).setName("開啟時提醒整理").setDesc("打開 Obsidian 時，收件匣累積到這麼多則就跳出提醒。填 0 就不提醒。")
      .addText((t) => t.setValue(String(s.remindAt)).onChange(async (v) => { const n = Number(v); if (Number.isFinite(n) && n >= 0) { s.remindAt = Math.round(n); await save(); } }));
    new Setting(containerEl).setName("整理紀錄檔").setDesc("留空就不記錄。")
      .addText((t) => t.setValue(s.logFile).onChange(async (v) => { s.logFile = v.trim(); await save(); }));
    new Setting(containerEl).setName("AI 規則檔名稱").setDesc("「產生 AI 規則檔」指令會寫到這個檔案，例如 AGENTS.md 或 CLAUDE.md。")
      .addText((t) => t.setValue(s.agentsFile).onChange(async (v) => { s.agentsFile = v.trim() || "AGENTS.md"; await save(); }));

    new Setting(containerEl).setName("分類規則").setHeading();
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

    new Setting(containerEl).setName("語意搜尋（本機）").setHeading();
    new Setting(containerEl).setName(s.semanticSearch ? "語意搜尋：已打開" : "語意搜尋：關閉中").setDesc("用意思找段落：搜「專注」也找得到寫著「深度工作」的段落。模型 multilingual-e5-small（MIT 授權）在你的裝置上跑，不連任何 AI 服務、不需要金鑰、不送出筆記內容。第一次要下載約 140 MB（模型來自 huggingface.co，執行檔來自 cdn.jsdelivr.net），下載前會先顯示大小、要你確認。")
      .addButton((b) => b.setButtonText("下載與設定…").onClick(() => this.plugin.openSemantic()));

    new Setting(containerEl).setName("外觀與說明").setHeading();
    new Setting(containerEl).setName("page-369 字體").setDesc("待整理側欄、預覽視窗和導覽換成 page-369 的字：中文用蘋方（iPhone、iPad、Mac 內建；其他裝置從 Google Fonts 下載長得很像的思源黑體），英文和數字用外掛內附的 JetBrains Mono，不用連網。關掉就用 Obsidian 原本的字體。")
      .addToggle((t) => t.setValue(s.handwriting).onChange(async (v) => { s.handwriting = v; setBrandFonts(v); await save(); this.plugin.refreshViews(); this.display(); }));
    new Setting(containerEl).setName("類紙面板").setDesc("待整理側欄和各個視窗用類紙外觀：淺灰底、白卡、細線和英文小標，暗色主題下也一樣。關掉就跟著 Obsidian 的亮色或暗色主題。")
      .addToggle((t) => t.setValue(s.paperPanels).onChange(async (v) => { s.paperPanels = v; this.plugin.applyPaper(); await save(); }));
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

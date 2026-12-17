// 產生給 AI 讀的規則檔（AGENTS.md / CLAUDE.md）。
// Claude Code 或 Codex 在筆記庫資料夾裡開啟時，會先讀這份檔案，照著你的規則整理與回答。

import type { CompassSettings } from "./types.ts";

export function buildAgentsDoc(settings: CompassSettings, folders: string[]): string {
  const rules = settings.rules.filter((r) => r.enabled);
  const list = (xs: string[]) => (xs.length ? xs.join("、") : "—");
  const tableRows = rules
    .map((r) => `| ${r.name} | \`${r.target}\` | ${list(r.types)} | ${list(r.tags.map((t) => "#" + t))} | ${list(r.keywords)} | ${r.filePattern ? "`" + r.filePattern + "`" : "—"} |`)
    .join("\n");
  const tree = folders
    .filter((f) => f && !f.startsWith("."))
    .sort()
    .map((f) => `- \`${f}/\``)
    .join("\n");

  return `# 筆記庫規則（給 AI 代理讀）

> 這份檔案由 Inbox Compass 外掛自動產生。要改規則，請在 Obsidian 的外掛設定裡改，再重新產生。

## 你是誰、要做什麼

你在協助整理和查詢這個 Obsidian 筆記庫。請遵守下面的規則，不確定就問使用者，不要自己猜。

## 資料夾用途

- \`${settings.inboxFolder}/\`：收件匣。新筆記先放這裡。
- \`${settings.reviewFolder}/\`：待整理佇列。分類信心不夠的筆記在這裡等使用者確認。
${settings.protectedFolders.filter(Boolean).map((p) => `- \`${p}/\`：**受保護**。不要新增、修改或搬進這裡，除非使用者明確同意。`).join("\n")}

## 分類規則

信心門檻：**${settings.threshold}**。分數低於門檻、或兩條規則分數差距小於 ${settings.ambiguityMargin}，就放進 \`${settings.reviewFolder}/\`，並在 frontmatter 寫上 \`route_suggestion\`、\`route_confidence\`、\`route_reason\`。

| 規則 | 目標資料夾 | type | 標籤 | 關鍵字 | 檔名 |
| --- | --- | --- | --- | --- | --- |
${tableRows || "| （尚未設定規則） | | | | | |"}

其他約定：

- frontmatter 有 \`route: 資料夾\` 時，照它指定的位置放。
- frontmatter 有 \`compass: skip\` 或 \`route: stay\` 時，不要搬動。
- 搬動後寫上 \`routed_by\`（規則名稱）和 \`routed_at\`（時間）。

## 回答問題時

- 只根據筆記庫裡的內容回答。
- 每個重點都附上來源，格式：\`[[筆記名稱#標題]]\`。
- 找不到依據時，直接說找不到，不要編造。

## 目前的資料夾

${tree || "-（空）"}
`;
}

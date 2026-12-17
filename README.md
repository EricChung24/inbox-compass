# Inbox Compass 收件匣羅盤

page-369 出品的第一款 Obsidian 外掛。產品介紹頁在 `docs/index.html`。

一個 Obsidian 外掛：新筆記丟進收件匣，它依照你訂的規則算出「信心分數」，
有把握的自動歸檔，沒把握的放進「待整理」等你點一下確認。

可以把它想成郵局的分信員：地址寫得清楚的信直接投進信箱；字跡模糊的先放在櫃台，等你來看。

## 它會做什麼

| 功能 | 說明 |
| --- | --- |
| 自動分類 | 每條規則用 4 種線索打分數：frontmatter 的 `type`、標籤、檔名、關鍵字 |
| 信心門檻 | 分數 ≥ 0.92（可調）才自動搬，不夠就進「待整理」 |
| 拿不準就問 | 兩條規則分數太接近，也交給你決定 |
| 受保護資料夾 | 例如 `Core`：自動分類不會直接搬進去，一定先問你 |
| 待整理佇列 | 右側欄列出每則筆記的建議位置和原因，按「接受建議」或「放到別處…」 |
| 先預覽再搬 | 整理前先跳出表格，看清楚每則筆記會去哪 |
| 一鍵復原 | 搬錯了可以「復原上一次整理」 |
| 整理紀錄 | 每次搬了什麼都寫進 `_compass/整理紀錄.md` |
| 帶引用搜尋 | 搜尋筆記段落，選一筆就插入引用，附 `[[筆記#標題]]` 來源和行號 |
| AI 規則檔 | 一鍵產生 `AGENTS.md`，讓 Claude Code 或 Codex 照你的規則整理和回答 |

搬檔用的是 Obsidian 內建的改名功能，所以其他筆記指向它的連結會跟著更新，不會斷掉。

## 在 Windows 上安裝

1. 解壓縮 `inbox-compass-0.1.0.zip`，會得到一個 `inbox-compass` 資料夾，裡面有 `main.js`、`manifest.json`、`styles.css`。
2. 打開 Obsidian，到「設定 → 第三方外掛（Community plugins）」，按「開啟第三方外掛」（關閉限制模式）。
3. 在同一頁「已安裝的外掛」旁邊，按資料夾圖示，會用檔案總管開啟外掛資料夾。
   路徑長這樣：`C:\Users\你的名字\Documents\你的筆記庫\.obsidian\plugins\`
   （如果沒有 `plugins` 資料夾，自己新增一個。）
4. 把整個 `inbox-compass` 資料夾放進去，變成 `...\.obsidian\plugins\inbox-compass\main.js`。
5. 回到 Obsidian，按外掛清單旁的重新整理圖示，找到 **Inbox Compass**，打開開關。

想先試玩不弄亂自己的筆記：把 `demo-vault.zip` 解壓縮，在 Obsidian 選「開啟資料夾作為筆記庫」打開它，外掛已經裝好在裡面，只要做第 2 步和第 5 步。

## 怎麼用

按 `Ctrl + P` 打開指令面板，輸入「Inbox Compass」：

- **預覽並整理收件匣**：最常用。左側欄的羅盤圖示也是這個。
- **立即整理收件匣（不預覽）**
- **整理目前這則筆記**
- **開啟待整理佇列**
- **復原上一次整理**
- **搜尋並插入引用**
- **產生 AI 規則檔（AGENTS.md）**

### 在筆記裡直接指定

```yaml
---
type: meeting          # 對應規則的 type，信心最高
tags: [meeting]        # 標籤也算
route: Areas/健身      # 直接指定要放哪裡（信心 = 1）
compass: skip          # 這則不要動
---
```

## 信心分數怎麼算

每條規則各自算分，再取最高的一條：

| 線索 | 分數 |
| --- | --- |
| `type` 符合 | 0.97 |
| 標籤符合 | 0.93 |
| 檔名符合正規式 | 0.90 |
| 關鍵字 | 第 1 個 0.5，之後每多一個 +0.15，最多 0.85；出現在標題再 +0.1 |

多個線索一起出現時用「1 − 每個都沒中的機率相乘」合起來。
例如標籤 0.93 加上一個關鍵字 0.5：1 − (0.07 × 0.5) = 0.965，超過 0.92，自動歸檔。
只有一個關鍵字 0.5，就進待整理，並在 frontmatter 寫下 `route_suggestion`、`route_confidence`、`route_reason`。

規則在「設定 → Inbox Compass」裡新增、修改、排序。外掛附了 5 條範例規則（會議、讀書、專案、日記、想法），改成你自己的就好。

## 給 Claude Code / Codex 用

執行「產生 AI 規則檔」後，筆記庫根目錄會有 `AGENTS.md`（想給 Claude Code 讀可以在設定裡改成 `CLAUDE.md`）。
在 PowerShell 進入筆記庫資料夾，再開 Claude Code 或 Codex，它會先讀這份檔案，照你的分類規則做事，回答時附上 `[[筆記#標題]]` 來源。

## 自己改程式（開發者）

需要 Node.js 22 以上（到 nodejs.org 下載 LTS 版）。在 PowerShell：

```powershell
cd 你解壓縮的\inbox-compass-source
npm install
npm test          # 跑 22 項測試（用假的筆記庫，不會動到你的檔案）
npm run build     # 產生 main.js
```

改完把 `main.js`、`manifest.json`、`styles.css` 複製到筆記庫的 `.obsidian\plugins\inbox-compass\`，在 Obsidian 關掉再打開外掛就會載入新版。

程式結構：

| 檔案 | 做什麼 |
| --- | --- |
| `src/router.ts` | 算信心分數、做決定（不依賴 Obsidian，方便測試） |
| `src/organizer.ts` | 整理流程：預覽、搬檔、寫 frontmatter、紀錄、復原 |
| `src/search.ts` | 帶引用搜尋 |
| `src/agents.ts` | 產生 AGENTS.md |
| `src/obsidianPort.ts` | 把上面的流程接到 Obsidian API |
| `src/views.ts` | 待整理側欄、預覽視窗、搜尋視窗 |
| `src/settingsTab.ts` | 設定頁 |
| `src/main.ts` | 外掛進入點：註冊指令和事件 |

## 授權

MIT

// 整理紀錄的統計：每日小報、連續天數、週回顧、重複筆記提示。
// 不依賴 Obsidian，可以直接在 Node 測試。

export interface FiledEntry {
  /** 歸檔時間（毫秒） */
  at: number;
  /** 筆記最後放到的位置 */
  to: string;
  /** auto＝自動歸檔，you＝你在待整理確認的 */
  how: "auto" | "you";
}

const DAY = 86400000;
export const HISTORY_CAP = 3000;

/** 當地時間的日期鍵，例如 2026-12-17 */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function folderOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "（根目錄）" : path.slice(0, i);
}

const titleOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/i, "");

/** 加進紀錄，只留最近的 HISTORY_CAP 筆 */
export function addEntries(history: FiledEntry[], entries: FiledEntry[], cap = HISTORY_CAP): FiledEntry[] {
  const all = history.concat(entries);
  return all.length > cap ? all.slice(all.length - cap) : all;
}

/** 復原時把那批筆記的紀錄拿掉 */
export function removeEntries(history: FiledEntry[], tos: string[]): FiledEntry[] {
  const drop = new Set(tos);
  return history.filter((e) => !drop.has(e.to));
}

/** 連續幾天有整理：今天還沒整理的話，從昨天往回算（今天還有機會接上） */
export function streak(history: FiledEntry[], now: number): number {
  const days = new Set(history.map((e) => dayKey(e.at)));
  let t = now;
  if (!days.has(dayKey(t))) t -= DAY;
  let n = 0;
  while (days.has(dayKey(t))) { n++; t -= DAY; }
  return n;
}

function topFolders(entries: FiledEntry[], k: number): [string, number][] {
  const c = new Map<string, number>();
  for (const e of entries) c.set(folderOf(e.to), (c.get(folderOf(e.to)) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, k);
}

export interface DailyReport {
  today: number;
  auto: number;
  you: number;
  week: number;
  streak: number;
  topFolder: string | null;
  topCount: number;
}

export function dailyReport(history: FiledEntry[], now: number): DailyReport {
  const key = dayKey(now);
  const today = history.filter((e) => dayKey(e.at) === key);
  const week = history.filter((e) => e.at > now - 7 * DAY);
  const [top] = topFolders(today.length ? today : week, 1);
  return {
    today: today.length,
    auto: today.filter((e) => e.how === "auto").length,
    you: today.filter((e) => e.how === "you").length,
    week: week.length,
    streak: streak(history, now),
    topFolder: top ? top[0] : null,
    topCount: top ? top[1] : 0,
  };
}

/** ISO 週次，例如 2026-W51 */
export function isoWeek(ms: number): string {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const w = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / DAY + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
}

/** 一鍵產生週回顧筆記（最近 7 天） */
export function weeklyReview(
  history: FiledEntry[],
  now: number,
  left: { inbox: number; review: number },
  link: (path: string) => string = (p) => p.replace(/\.md$/i, ""),
): string {
  const week = history.filter((e) => e.at > now - 7 * DAY).sort((a, b) => a.at - b.at);
  const auto = week.filter((e) => e.how === "auto").length;
  const days = new Set(week.map((e) => dayKey(e.at))).size;
  const lines: string[] = [
    "---",
    "type: weekly-review",
    `week: ${isoWeek(now)}`,
    `created: ${dayKey(now)}`,
    "compass: skip",
    "---",
    "",
    // 不寫大標題：Obsidian 會把檔名當標題顯示，再寫一次會重複
    `> [!summary] ${dayKey(now - 6 * DAY)} 到 ${dayKey(now)}`,
    `> 歸檔 ${week.length} 則，收件匣還有 ${left.inbox} 則、待整理 ${left.review} 則。`,
    "",
    "## 這週的數字",
    "",
    `- 歸檔了 **${week.length}** 則筆記：自動 ${auto} 則，你確認 ${week.length - auto} 則`,
    `- 有整理的天數：${days} / 7 天`,
    `- 目前連續整理：${streak(history, now)} 天`,
    "",
  ];
  const tops = topFolders(week, 5);
  if (tops.length) {
    lines.push("## 最活躍的資料夾", "");
    tops.forEach(([f, n], i) => lines.push(`${i + 1}. ${f}：${n} 則`));
    lines.push("");
  }
  if (week.length) {
    lines.push("## 這週歸檔的筆記", "");
    const by = new Map<string, FiledEntry[]>();
    for (const e of week) {
      const f = folderOf(e.to);
      if (!by.has(f)) by.set(f, []);
      by.get(f)!.push(e);
    }
    let shown = 0;
    for (const [f, list] of [...by.entries()].sort((a, b) => b[1].length - a[1].length)) {
      if (shown >= 60) break;
      lines.push(`### ${f}`, "");
      for (const e of list) {
        if (shown >= 60) break;
        lines.push(`- [[${link(e.to)}|${titleOf(e.to)}]]${e.how === "you" ? "（你確認）" : ""}`);
        shown++;
      }
      lines.push("");
    }
    if (week.length > shown) lines.push(`還有 ${week.length - shown} 則沒列出來。`, "");
  } else {
    lines.push("這週還沒有歸檔任何筆記。", "");
  }
  lines.push("## 下週可以做", "");
  lines.push(left.inbox ? `- [ ] 收件匣還有 ${left.inbox} 則，找時間按羅盤整理` : "- 收件匣是空的");
  lines.push(left.review ? `- [ ] 待整理還有 ${left.review} 則等你確認` : "- 待整理也清空了");
  lines.push("- [ ] 看看上面的筆記，有沒有值得連在一起的", "");
  return lines.join("\n");
}

/** 比較用的名稱：忽略大小寫、空白、標點，以及「 1」「(1)」「副本」「copy」這類尾巴 */
export function normName(title: string): string {
  return title
    .toLowerCase()
    .replace(/\.md$/i, "")
    .replace(/(\s*[(（]\d+[)）]|\s+\d+|\s*(副本|拷貝|copy))$/i, "")
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

/**
 * 找收件匣裡可能重複的筆記：名稱（正規化後）和其他地方的筆記一樣。
 * 回傳「收件匣筆記 → 已存在的那一篇」。
 */
export function findDuplicates(inbox: string[], others: string[]): Map<string, string> {
  const seen = new Map<string, string>();
  for (const p of others) {
    const k = normName(titleOf(p));
    if (k.length >= 2 && !seen.has(k)) seen.set(k, p);
  }
  const out = new Map<string, string>();
  for (const p of inbox) {
    const hit = seen.get(normName(titleOf(p)));
    if (hit && hit !== p) out.set(p, hit);
  }
  return out;
}

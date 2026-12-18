import { test } from "node:test";
import assert from "node:assert/strict";
import { addEntries, dailyReport, dayKey, findDuplicates, isoWeek, normName, removeEntries, streak, weeklyReview, type FiledEntry } from "../src/stats.ts";

const D = 86400000;
const now = new Date(2026, 11, 17, 15, 0).getTime();
const e = (daysAgo: number, to: string, how: "auto" | "you" = "auto"): FiledEntry => ({ at: now - daysAgo * D, to, how });

test("連續天數：今天有整理就從今天算，沒有就從昨天算", () => {
  const h = [e(0, "A/1.md"), e(1, "A/2.md"), e(2, "B/3.md"), e(4, "B/4.md")];
  assert.equal(streak(h, now), 3);
  assert.equal(streak(h.slice(1), now), 2);
  assert.equal(streak([e(3, "x.md")], now), 0);
  assert.equal(streak([], now), 0);
});

test("每日小報：今天幾則、自動和你確認、最活躍資料夾", () => {
  const h = [e(0, "Areas/會議/a.md"), e(0, "Areas/會議/b.md", "you"), e(0, "Ideas/c.md"), e(3, "Ideas/d.md")];
  const r = dailyReport(h, now);
  assert.equal(r.today, 3);
  assert.equal(r.auto, 2);
  assert.equal(r.you, 1);
  assert.equal(r.week, 4);
  assert.equal(r.topFolder, "Areas/會議");
  assert.equal(r.topCount, 2);
  assert.equal(r.streak, 1);
  const empty = dailyReport([e(2, "Ideas/x.md")], now);
  assert.equal(empty.today, 0);
  assert.equal(empty.topFolder, "Ideas"); // 今天沒有，就看這週
});

test("紀錄上限與復原", () => {
  const h = addEntries([e(1, "a.md"), e(1, "b.md")], [e(0, "c.md")], 2);
  assert.deepEqual(h.map((x) => x.to), ["b.md", "c.md"]);
  assert.deepEqual(removeEntries(h, ["c.md"]).map((x) => x.to), ["b.md"]);
});

test("週回顧筆記：數字、資料夾、連結、待辦", () => {
  const h = [e(0, "Areas/會議/週會.md"), e(1, "Areas/會議/月會.md", "you"), e(2, "Ideas/點子.md"), e(9, "Old/舊.md")];
  const md = weeklyReview(h, now, { inbox: 2, review: 0 });
  assert.match(md, /^---\ntype: weekly-review\n/);
  assert.match(md, /compass: skip/);
  assert.match(md, new RegExp(`week: ${isoWeek(now)}`));
  assert.match(md, /> \[!summary\]/);
  assert.doesNotMatch(md, /^# /m);
  assert.match(md, /歸檔了 \*\*3\*\* 則筆記：自動 2 則，你確認 1 則/);
  assert.match(md, /1\. Areas\/會議：2 則/);
  assert.match(md, /\[\[Areas\/會議\/月會\|月會\]\]（你確認）/);
  assert.doesNotMatch(md, /舊/);
  assert.match(md, /- \[ \] 收件匣還有 2 則/);
  assert.match(md, /待整理也清空了/);
});

test("ISO 週次與日期鍵", () => {
  assert.equal(isoWeek(new Date(2026, 11, 17).getTime()), "2026-W51");
  assert.equal(isoWeek(new Date(2027, 0, 1).getTime()), "2026-W53");
  assert.equal(dayKey(new Date(2026, 0, 5, 23, 59).getTime()), "2026-01-05");
});

test("重複筆記：忽略大小寫、空白、標點和副本尾巴", () => {
  assert.equal(normName("週會 12-02 (1)"), normName("週會12-02"));
  assert.equal(normName("Reading List copy"), normName("reading-list"));
  const d = findDuplicates(
    ["Inbox/週會 12-02 (1).md", "Inbox/新點子.md", "Inbox/a.md"],
    ["Areas/會議/週會 12-02.md", "Ideas/舊點子.md", "Other/a.md"],
  );
  assert.equal(d.get("Inbox/週會 12-02 (1).md"), "Areas/會議/週會 12-02.md");
  assert.equal(d.has("Inbox/新點子.md"), false);
  assert.equal(d.has("Inbox/a.md"), false); // 太短的名稱不比
});

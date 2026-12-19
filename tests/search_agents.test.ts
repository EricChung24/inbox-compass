import { test } from "node:test";
import assert from "node:assert/strict";
import { search, highlightParts, toCitation } from "../src/search.ts";
import { buildAgentsDoc } from "../src/agents.ts";
import { DEFAULT_SETTINGS } from "../src/defaults.ts";

const docs = [
  { path: "Resources/閱讀/原子習慣.md", content: "---\ntype: book\n---\n# 原子習慣\n\n## 第一章\n習慣是複利。\n每天進步 1%。\n\n## 第二章\n身分認同改變行為。\n" },
  { path: "Ideas/健身.md", content: "健身房會員的習慣追蹤。\n" },
];

test("搜尋：找到段落、標題和正確行號", () => {
  const hits = search(docs, "複利");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].heading, "第一章");
  assert.equal(hits[0].line, 7); // 檔案的第 7 行
  assert.match(hits[0].snippet, /習慣是複利/);
});

test("搜尋：標題含關鍵字的筆記排前面", () => {
  const hits = search(docs, "習慣");
  assert.equal(hits[0].path, "Resources/閱讀/原子習慣.md");
});

test("引用格式：[[筆記#標題]]", () => {
  const c = toCitation(search(docs, "複利")[0]);
  assert.match(c, /\[\[Resources\/閱讀\/原子習慣#第一章\]\]/);
  assert.match(c, /第 7 行/);
});

test("空查詢不回傳結果", () => {
  assert.deepEqual(search(docs, "   "), []);
});

test("AI 規則檔包含門檻、受保護資料夾和每條規則", () => {
  const doc = buildAgentsDoc(DEFAULT_SETTINGS, ["Inbox", "Core", ".obsidian"]);
  assert.match(doc, /0\.92/);
  assert.match(doc, /`Core\/`：\*\*受保護\*\*/);
  for (const r of DEFAULT_SETTINGS.rules) assert.ok(doc.includes(r.name));
  assert.ok(!doc.includes(".obsidian/"));
});

test("搜尋可以排除資料夾（例如整理紀錄）", () => {
  const d = [{ path: "_compass/整理紀錄.md", content: "複利 複利" }, { path: "Notes/a.md", content: "複利的力量" }];
  assert.deepEqual(search(d, "複利", 30, ["_compass"]).map((h) => h.path), ["Notes/a.md"]);
});

test("長段落只截出關鍵字附近", () => {
  const long = "前言".repeat(150) + "關鍵句在這裡" + "後記".repeat(150);
  const h = search([{ path: "x.md", content: long }], "關鍵句")[0];
  assert.ok(h.snippet.includes("關鍵句"));
  assert.ok(h.snippet.startsWith("…") && h.snippet.endsWith("…"));
  assert.ok(h.snippet.length <= 224);
});

test("highlightParts 標出關鍵字", () => {
  assert.deepEqual(highlightParts("每週會議很重要", "會議"), [
    { text: "每週", hit: false }, { text: "會議", hit: true }, { text: "很重要", hit: false },
  ]);
  assert.deepEqual(highlightParts("abc", ""), [{ text: "abc", hit: false }]);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { search, toCitation } from "../src/search.ts";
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

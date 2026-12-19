import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_PER_NOTE, plain, splitPassages } from "../src/semantic/passages.ts";
import { planUpdate, quantize, VectorIndex } from "../src/semantic/vindex.ts";
import { fuse } from "../src/semantic/hybrid.ts";
import { passageAt } from "../src/search.ts";

const unit = (xs: number[]) => { const n = Math.hypot(...xs) || 1; return Float32Array.from(xs.map((x) => x / n)); };

test("切段落：標題放進第一塊、行號從 1 開始、跳過 frontmatter 和程式碼", () => {
  const md = "---\ntags: [a]\n---\n# 深度工作\n\n把一段完整的時間留給最難的工作，關掉通知，讓自己進入心流。\n\n```js\nconsole.log(1)\n```\n\n## 做法\n\n每天早上兩小時不開信箱，只做一件很重要的事情就好。\n";
  const ps = splitPassages("Resources/深度工作.md", md);
  assert.equal(ps.length, 2);
  assert.ok(ps[0].text.startsWith("深度工作："));
  assert.equal(ps[0].line, 6);
  assert.equal(ps[1].heading, "做法");
  assert.ok(!ps.some((p) => p.text.includes("console")));
});

test("太短的段落會和下一段併在一起", () => {
  const ps = splitPassages("a.md", "短\n\n這是一段比較長一點的文字，夠長就會自己成為一塊段落了。\n");
  assert.equal(ps.length, 1);
  assert.ok(ps[0].text.includes("短") && ps[0].text.includes("比較長"));
});

test("一篇筆記最多切成固定塊數；空筆記用標題當一塊", () => {
  const long = Array.from({ length: 40 }, (_, i) => `第 ${i} 段，這裡有足夠長的內容可以自成一塊段落喔。`).join("\n\n");
  assert.equal(splitPassages("x.md", long).length, MAX_PER_NOTE);
  assert.deepEqual(splitPassages("Ideas/空白.md", "").map((p) => p.text), ["空白"]);
});

test("去掉 Markdown 記號：連結留下顯示文字", () => {
  assert.equal(plain("看 [[深度工作|這本書]] 和 [網站](https://x.y) **重點**"), "看 這本書 和 網站 重點");
});

test("增量更新：只重算新的和改過的，拿掉刪掉的，新的先做", () => {
  const { todo, removed } = planUpdate(
    [{ path: "a.md", mtime: 1 }, { path: "b.md", mtime: 1 }, { path: "gone.md", mtime: 1 }],
    [{ path: "a.md", mtime: 1 }, { path: "b.md", mtime: 2 }, { path: "c.md", mtime: 9 }],
  );
  assert.deepEqual(todo.map((f) => f.path), ["c.md", "b.md"]);
  assert.deepEqual(removed, ["gone.md"]);
  assert.equal(planUpdate(null, [{ path: "a.md", mtime: 1 }]).todo.length, 1);
});

test("量化後的相似度和原本差不多", () => {
  const a = unit([1, 2, 3, 4]), b = unit([1, 2, 3, 5]);
  const exact = a.reduce((s, v, i) => s + v * b[i], 0);
  const qa = quantize(a), qb = quantize(b);
  const approx = qa.reduce((s, v, i) => s + v * qb[i], 0) / (127 * 127);
  assert.ok(Math.abs(exact - approx) < 0.02);
});

test("索引：找最像的段落，同一則筆記最多兩塊，可以排除資料夾", () => {
  const ix = new VectorIndex("m", 3);
  ix.put("focus.md", 1, [1, 5, 9], [unit([1, 0, 0]), unit([0.9, 0.1, 0]), unit([0.8, 0.2, 0])]);
  ix.put("trip.md", 1, [1], [unit([0, 1, 0])]);
  ix.put("_compass/log.md", 1, [1], [unit([1, 0, 0])]);
  const hits = ix.search(unit([1, 0, 0]), 10, 2, (p) => p.startsWith("_compass/"));
  assert.equal(hits[0].path, "focus.md");
  assert.equal(hits.filter((h) => h.path === "focus.md").length, 2);
  assert.ok(!hits.some((h) => h.path.startsWith("_compass/")));
  assert.equal(hits.at(-1)?.path, "trip.md");
});

test("索引存檔再讀回來一模一樣；改名和刪除會跟著變", () => {
  const ix = new VectorIndex("m", 3);
  ix.put("a.md", 5, [1, 4], [unit([1, 0, 0]), unit([0, 1, 0])]);
  ix.put("b.md", 7, [2], [unit([0, 0, 1])]);
  const { meta, vectors } = ix.serialize();
  const back = VectorIndex.load(JSON.parse(JSON.stringify(meta)), vectors);
  assert.deepEqual(back.serialize().meta, meta);
  assert.deepEqual(back.search(unit([0, 0, 1]), 1)[0], ix.search(unit([0, 0, 1]), 1)[0]);
  back.rename("a.md", "x/a.md");
  back.remove("b.md");
  assert.deepEqual(back.entries(), [{ path: "x/a.md", mtime: 5 }]);
  assert.equal(back.passageCount, 2);
});

test("讀到壞掉的索引檔不會當掉，只跳過那一筆", () => {
  const meta = { version: 1 as const, model: "m", dim: 3, files: [{ path: "a.md", mtime: 1, start: 0, count: 5, lines: [1, 2, 3, 4, 5] }] };
  assert.equal(VectorIndex.load(meta, new Int8Array(3)).fileCount, 0);
});

test("混合排序：兩邊都找到的排最前面，只有一邊找到的也會出現", () => {
  const kw = [{ path: "a.md", line: 3 }, { path: "b.md", line: 1 }];
  const sem = [{ path: "c.md", line: 2 }, { path: "a.md", line: 4 }];
  const out = fuse(kw, sem, 10);
  assert.equal(out[0].path, "a.md");
  assert.ok(out[0].keyword && out[0].semantic);
  assert.deepEqual(out.map((o) => o.path).sort(), ["a.md", "b.md", "c.md"]);
  assert.equal(out.find((o) => o.path === "c.md")?.keyword, null);
});

test("用行號找回段落文字和所在標題", () => {
  const md = "# 讀書\n\n## 深度工作\n\n關掉通知\n專心兩小時。\n\n下一段";
  assert.deepEqual(passageAt(md, 5), { heading: "深度工作", snippet: "關掉通知 專心兩小時。" });
  assert.equal(passageAt(md, 4).snippet, "關掉通知 專心兩小時。");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { combine, decide, scoreRule } from "../src/router.ts";
import { DEFAULT_SETTINGS } from "../src/defaults.ts";
import type { NoteInfo } from "../src/types.ts";

const S = structuredClone(DEFAULT_SETTINGS);
const note = (p: Partial<NoteInfo>): NoteInfo => ({ path: "Inbox/x.md", basename: "x", content: "", frontmatter: {}, tags: [], ...p });
const rule = (id: string) => S.rules.find((r) => r.id === id)!;

test("combine：多個訊號合併後分數變高，但不超過 1", () => {
  assert.equal(combine([]), 0);
  assert.ok(Math.abs(combine([0.5, 0.5]) - 0.75) < 1e-9);
  assert.ok(combine([0.97, 0.93, 0.9]) <= 1);
});

test("標籤符合 → 0.93，超過門檻 0.92 → 直接歸檔", () => {
  const d = decide(note({ tags: ["meeting"] }), S);
  assert.equal(d.kind, "move");
  assert.equal(d.target, "Areas/會議");
  assert.equal(d.confidence, 0.93);
});

test("只有一個關鍵字 → 信心低，進待整理並附上建議", () => {
  const d = decide(note({ content: "今天開了一個會議" }), S);
  assert.equal(d.kind, "review");
  assert.equal(d.target, "Areas/會議");
  assert.ok(d.confidence < 0.92);
  assert.ok(d.reasons.some((r) => r.includes("低於門檻")));
});

test("type + 關鍵字一起出現 → 信心很高", () => {
  const m = scoreRule(rule("reading"), note({ frontmatter: { type: "book" }, content: "作者 說…" }));
  assert.ok(m.score > 0.98);
});

test("日記檔名規則：2026-12-17 會被認出來", () => {
  const d = decide(note({ basename: "2026-12-17", path: "Inbox/2026-12-17.md" }), S);
  assert.equal(d.target, "Journal");
  assert.equal(d.kind, "review"); // 只有檔名 0.9，不到門檻
  const d2 = decide(note({ basename: "2026-12-17", tags: ["日記"] }), S);
  assert.equal(d2.kind, "move");
});

test("兩條規則分數一樣高 → 拿不準，交給使用者", () => {
  const d = decide(note({ tags: ["meeting", "project"] }), S);
  assert.equal(d.kind, "review");
  assert.ok(d.reasons.some((r) => r.includes("太接近")));
});

test("沒有任何規則符合 → 待整理、沒有建議", () => {
  const d = decide(note({ content: "隨便寫寫" }), S);
  assert.equal(d.kind, "review");
  assert.equal(d.target, null);
});

test("frontmatter route 指定位置 → 信心 1，直接搬", () => {
  const d = decide(note({ frontmatter: { route: "Areas/健身" } }), S);
  assert.deepEqual([d.kind, d.target, d.confidence], ["move", "Areas/健身", 1]);
});

test("compass: skip → 不整理", () => {
  assert.equal(decide(note({ frontmatter: { compass: "skip" }, tags: ["meeting"] }), S).kind, "skip");
});

test("受保護資料夾：就算信心 1 也要先問", () => {
  const d = decide(note({ frontmatter: { route: "Core/policies" } }), S);
  assert.equal(d.kind, "review");
  assert.ok(d.reasons.some((r) => r.includes("受保護")));
});

test("停用的規則不參與", () => {
  const s = structuredClone(S);
  s.rules.find((r) => r.id === "meeting")!.enabled = false;
  assert.equal(decide(note({ tags: ["meeting"] }), s).target, null);
});

test("寫錯的正規式不會讓外掛壞掉", () => {
  const r = { ...rule("journal"), filePattern: "([" };
  const m = scoreRule(r, note({ basename: "x" }));
  assert.equal(m.score, 0);
});

test("子標籤也算：#meeting/weekly 符合 meeting", () => {
  assert.equal(decide(note({ tags: ["meeting/weekly"] }), S).kind, "move");
});

test("低信心又打平時，原因裡會寫出另一個候選", () => {
  const d = decide(note({ content: "今天想到一個點子" }), S);
  assert.equal(d.kind, "review");
  assert.ok(d.reasons.some((r) => r.includes("太接近")));
});

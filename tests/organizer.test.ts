import { test } from "node:test";
import assert from "node:assert/strict";
import { apply, plan, resolveReview, undo } from "../src/organizer.ts";
import { DEFAULT_SETTINGS } from "../src/defaults.ts";
import { FakeVault, splitFrontmatter } from "./fakeVault.ts";

const S = structuredClone(DEFAULT_SETTINGS);

function sampleVault() {
  return new FakeVault({
    "Inbox/週會.md": "---\ntags: [meeting]\n---\n# 週會\n議程：上線時程\n",
    "Inbox/原子習慣.md": "---\ntype: book\n---\n作者 James Clear，第一章重點。\n",
    "Inbox/隨手記.md": "想到一個點子。\n",
    "Inbox/core 想法.md": "---\nroute: Core/policies\n---\n要放進核心的規範\n",
    "Inbox/私人.md": "---\ncompass: skip\n---\n別動我\n",
    "Areas/會議/週會.md": "已經有一份同名的週會\n",
  });
}

test("整理收件匣：高信心歸檔、低信心進待整理、略過的不動", async () => {
  const v = sampleVault();
  try {
    const decisions = await plan(v, S);
    assert.equal(decisions.length, 5);
    const records = await apply(v, S, decisions);
    const files = v.all();

    // 同名衝突自動改名
    assert.ok(files.includes("Areas/會議/週會 (2).md"));
    assert.ok(files.includes("Areas/會議/週會.md"));
    assert.ok(files.includes("Resources/閱讀/原子習慣.md"));
    assert.ok(files.includes("待整理/隨手記.md"));
    assert.ok(files.includes("待整理/core 想法.md"));
    assert.ok(files.includes("Inbox/私人.md"));
    assert.equal(records.length, 4);

    const moved = splitFrontmatter(v.read("Areas/會議/週會 (2).md")).fm;
    assert.equal(moved.routed_by, "會議紀錄");
    assert.equal(moved.routed_at, "2026-12-17 09:00");

    const review = splitFrontmatter(v.read("待整理/隨手記.md")).fm;
    assert.ok(Number(review.route_confidence) < 0.92);
    assert.equal(review.route_suggestion, "Ideas");

    const log = v.read("_compass/整理紀錄.md");
    assert.match(log, /✅/);
    assert.match(log, /⏸/);

    // 第二次整理：紀錄檔不會被當成筆記搬走
    const again = await plan(v, S);
    assert.equal(again.length, 1); // 只剩「私人」
  } finally {
    v.cleanup();
  }
});

test("待整理佇列：接受建議後搬到目標，建議欄位清掉", async () => {
  const v = sampleVault();
  try {
    await apply(v, S, await plan(v, S));
    const to = await resolveReview(v, "待整理/隨手記.md", "Ideas");
    assert.equal(to, "Ideas/隨手記.md");
    const fm = splitFrontmatter(v.read(to)).fm;
    assert.equal(fm.routed_by, "manual");
    assert.equal(fm.route_suggestion, undefined);
    assert.equal(fm.route_reason, undefined);
  } finally {
    v.cleanup();
  }
});

test("復原：全部搬回收件匣，路由欄位清掉，內容不變", async () => {
  const v = sampleVault();
  try {
    const before = v.read("Inbox/原子習慣.md");
    const records = await apply(v, S, await plan(v, S));
    const n = await undo(v, records);
    assert.equal(n, 4);
    for (const p of ["Inbox/週會.md", "Inbox/原子習慣.md", "Inbox/隨手記.md", "Inbox/core 想法.md"]) {
      assert.ok(v.all().includes(p), p);
    }
    assert.equal(v.read("Inbox/原子習慣.md"), before);
  } finally {
    v.cleanup();
  }
});

test("整理時回報進度：略過的不算", async () => {
  const v = sampleVault();
  const seen: string[] = [];
  await apply(v, S, await plan(v, S), (done, total) => seen.push(`${done}/${total}`));
  assert.deepEqual(seen, ["1/4", "2/4", "3/4", "4/4"]);
});

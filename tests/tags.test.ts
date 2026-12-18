import { test } from "node:test";
import assert from "node:assert/strict";
import { confidenceLevel, previewOrder, reasonTag } from "../src/tags.ts";

test("reasonTag 把原因濃縮成標籤", () => {
  assert.equal(reasonTag(["關鍵字：點子", "信心 0.50 低於門檻 0.92"])?.label, "信心不夠");
  assert.equal(reasonTag("frontmatter 有 route 欄位；目標在受保護資料夾，需要你確認")?.label, "受保護資料夾");
  assert.equal(reasonTag(["和「專案」(0.93，Projects) 分數太接近，請你決定"])?.label, "兩個資料夾很接近");
  assert.equal(reasonTag(["可能和「Areas/週會」重複", "信心 0.5 低於門檻 0.9"])?.label, "可能重複");
  assert.equal(reasonTag(["沒有任何規則符合"])?.label, "找不到規則");
  assert.equal(reasonTag(["標籤 #meeting"]), null);
  assert.equal(reasonTag(""), null);
});

test("confidenceLevel 分三級", () => {
  assert.equal(confidenceLevel(0.96), "high");
  assert.equal(confidenceLevel(0.7), "mid");
  assert.equal(confidenceLevel(0.2), "low");
});

test("previewOrder 待確認在前、同組信心低的在前", () => {
  const rows = [
    { id: "a", kind: "move" as const, confidence: 0.9 },
    { id: "b", kind: "skip" as const, confidence: 1 },
    { id: "c", kind: "review" as const, confidence: 0.8 },
    { id: "d", kind: "review" as const, confidence: 0.3 },
    { id: "e", kind: "move" as const, confidence: 0.95 },
  ];
  assert.deepEqual(previewOrder(rows).map((r) => r.id), ["d", "c", "a", "e", "b"]);
});

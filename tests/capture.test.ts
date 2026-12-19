import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCapture, safeName } from "../src/capture.ts";

const now = new Date(2026, 11, 19, 9, 5);

test("有標題就用標題當檔名", () => {
  assert.deepEqual(buildCapture("週會 #重點", "議程：上線", now), { name: "週會 重點", content: "議程：上線\n" });
});

test("沒標題就用第一行，內文不重複", () => {
  assert.deepEqual(buildCapture("", "買書清單\n原子習慣\n深度工作", now), { name: "買書清單", content: "原子習慣\n深度工作\n" });
});

test("什麼都沒寫就用日期時間", () => {
  assert.equal(buildCapture("", "  ", now).name, "隨手記 2026-12-19 0905");
});

test("檔名去掉不能用的字元、太長會截短", () => {
  assert.equal(safeName('a/b:c*?"d'), "a b c d");
  assert.equal([...safeName("字".repeat(60))].length, 40);
});

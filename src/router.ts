// 分類核心：算出每條規則的信心分數，決定「直接搬」還是「進待整理」。
// 這個檔案是純函式，沒有用到 Obsidian，方便測試。

import type { CompassSettings, NoteInfo, RouteDecision, RouteRule, RuleMatch } from "./types.ts";

/** 各種訊號的強度（0~1）。越接近 1 代表越有把握。 */
export const SIGNAL = {
  type: 0.97, // frontmatter 的 type 完全符合
  tag: 0.93, // 標籤符合
  filePattern: 0.9, // 檔名符合正規式
  keywordFirst: 0.5, // 第一個關鍵字
  keywordEach: 0.15, // 之後每多一個不同的關鍵字
  keywordMax: 0.85,
  keywordInTitle: 0.1, // 關鍵字出現在標題，再加一點
};

const norm = (s: string) => s.trim().toLowerCase().replace(/^#/, "");

export function normalizeFolder(p: string): string {
  return p.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

export function isInFolder(path: string, folder: string): boolean {
  const f = normalizeFolder(folder);
  if (!f) return true;
  return path === f || path.startsWith(f + "/");
}

/** 把多個獨立訊號合成一個分數：1 - (1-a)(1-b)...，任何一個強訊號就能把分數拉高。 */
export function combine(scores: number[]): number {
  let miss = 1;
  for (const s of scores) miss *= 1 - Math.max(0, Math.min(1, s));
  return 1 - miss;
}

export function scoreRule(rule: RouteRule, note: NoteInfo): RuleMatch {
  const signals: number[] = [];
  const reasons: string[] = [];

  const fmType = note.frontmatter["type"];
  const noteTypes = (Array.isArray(fmType) ? fmType : fmType != null ? [fmType] : []).map((t) => norm(String(t)));
  const typeHit = rule.types.map(norm).find((t) => t && noteTypes.includes(t));
  if (typeHit) {
    signals.push(SIGNAL.type);
    reasons.push(`type = ${typeHit}`);
  }

  const noteTags = note.tags.map(norm);
  const tagHit = rule.tags.map(norm).find((t) => t && noteTags.some((nt) => nt === t || nt.startsWith(t + "/")));
  if (tagHit) {
    signals.push(SIGNAL.tag);
    reasons.push(`標籤 #${tagHit}`);
  }

  if (rule.filePattern.trim()) {
    try {
      if (new RegExp(rule.filePattern).test(note.basename)) {
        signals.push(SIGNAL.filePattern);
        reasons.push(`檔名符合 /${rule.filePattern}/`);
      }
    } catch {
      reasons.push(`（檔名規則寫錯了，已略過）`);
    }
  }

  const title = note.basename.toLowerCase();
  const body = note.content.toLowerCase();
  const kwHits = rule.keywords.map(norm).filter((k) => k && (title.includes(k) || body.includes(k)));
  const uniqueHits = [...new Set(kwHits)];
  if (uniqueHits.length > 0) {
    let s = Math.min(SIGNAL.keywordMax, SIGNAL.keywordFirst + SIGNAL.keywordEach * (uniqueHits.length - 1));
    if (uniqueHits.some((k) => title.includes(k))) s = Math.min(SIGNAL.keywordMax, s + SIGNAL.keywordInTitle);
    signals.push(s);
    reasons.push(`關鍵字：${uniqueHits.join("、")}`);
  }

  return { rule, score: round(combine(signals)), reasons };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** 決定一則筆記要怎麼處理。 */
export function decide(note: NoteInfo, settings: CompassSettings): RouteDecision {
  const fm = note.frontmatter;

  // 1. 使用者自己標了不要動
  const skip = fm["compass"];
  if (skip === "skip" || fm["route"] === "stay") {
    return { kind: "skip", note, target: null, confidence: 1, ruleName: null, reasons: ["筆記標記為不整理"] };
  }

  // 2. 使用者在 frontmatter 直接指定 route: 資料夾
  let best: { target: string; score: number; ruleName: string | null; reasons: string[] } | null = null;
  let runnerUp: { target: string; score: number; ruleName: string | null } | null = null;

  if (typeof fm["route"] === "string" && fm["route"].trim()) {
    best = { target: normalizeFolder(fm["route"]), score: 1, ruleName: "手動指定 route", reasons: ["frontmatter 有 route 欄位"] };
  } else {
    // 3. 逐條規則打分數，同一個資料夾只留最高分
    const byTarget = new Map<string, RuleMatch>();
    for (const rule of settings.rules) {
      if (!rule.enabled || !normalizeFolder(rule.target)) continue;
      const m = scoreRule(rule, note);
      if (m.score <= 0) continue;
      const key = normalizeFolder(rule.target);
      const prev = byTarget.get(key);
      if (!prev || m.score > prev.score) byTarget.set(key, m);
    }
    const ranked = [...byTarget.values()].sort((a, b) => b.score - a.score);
    if (ranked[0]) {
      best = { target: normalizeFolder(ranked[0].rule.target), score: ranked[0].score, ruleName: ranked[0].rule.name, reasons: ranked[0].reasons };
    }
    if (ranked[1]) {
      runnerUp = { target: normalizeFolder(ranked[1].rule.target), score: ranked[1].score, ruleName: ranked[1].rule.name };
    }
  }

  if (!best) {
    return { kind: "review", note, target: null, confidence: 0, ruleName: null, reasons: ["沒有任何規則符合"] };
  }

  const reasons = [...best.reasons];
  let kind: "move" | "review" = best.score >= settings.threshold ? "move" : "review";

  if (kind === "review") {
    reasons.push(`信心 ${best.score.toFixed(2)} 低於門檻 ${settings.threshold}`);
  }

  if (runnerUp && best.score - runnerUp.score < settings.ambiguityMargin) {
    kind = "review";
    reasons.push(`和「${runnerUp.ruleName}」(${runnerUp.score.toFixed(2)}，${runnerUp.target}) 分數太接近，請你決定`);
  }

  if (kind === "move" && settings.protectedFolders.some((p) => normalizeFolder(p) && isInFolder(best!.target, p))) {
    kind = "review";
    reasons.push(`目標在受保護資料夾，需要你確認`);
  }

  return { kind, note, target: best.target, confidence: best.score, ruleName: best.ruleName, reasons };
}

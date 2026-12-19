// 混合排序：把「關鍵字」和「意思相近」兩份名次合在一起（互惠排名融合）。
// 兩邊都排前面的段落最前面；只有一邊找到的也會出現。

export interface Ranked { path: string; line: number }

export interface Fused<K extends Ranked, S extends Ranked> {
  path: string;
  line: number;
  keyword: K | null;
  semantic: S | null;
  score: number;
}

const K = 60;

/** 同一則筆記、行號很近（同一段附近）的結果算同一筆 */
function near(a: Ranked, b: Ranked): boolean { return a.path === b.path && Math.abs(a.line - b.line) <= 2; }

export function fuse<KH extends Ranked, SH extends Ranked>(keyword: KH[], semantic: SH[], limit = 30, semanticWeight = 1): Fused<KH, SH>[] {
  const out: Fused<KH, SH>[] = [];
  keyword.forEach((h, r) => out.push({ path: h.path, line: h.line, keyword: h, semantic: null, score: 1 / (K + r + 1) }));
  semantic.forEach((h, r) => {
    const s = semanticWeight / (K + r + 1);
    const same = out.find((o) => near(o, h));
    if (same) { same.score += s; if (!same.semantic) same.semantic = h; }
    else out.push({ path: h.path, line: h.line, keyword: null, semantic: h, score: s });
  });
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

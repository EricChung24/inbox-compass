// 把「為什麼要你確認」濃縮成一個看得懂的小標籤，給預覽和待整理卡片用。

export type TagTone = "warn" | "info" | "muted";
export interface ReasonTag {
  label: string;
  tone: TagTone;
}

/** reasons 可以是陣列，也可以是存在 frontmatter 裡、用「；」接起來的字串 */
export function reasonTag(reasons: string[] | string): ReasonTag | null {
  const text = Array.isArray(reasons) ? reasons.join("；") : reasons;
  if (!text) return null;
  if (text.includes("可能和「")) return { label: "可能重複", tone: "warn" };
  if (text.includes("受保護資料夾")) return { label: "受保護資料夾", tone: "info" };
  if (text.includes("分數太接近")) return { label: "兩個資料夾很接近", tone: "info" };
  if (text.includes("低於門檻")) return { label: "信心不夠", tone: "warn" };
  if (text.includes("沒有任何規則符合")) return { label: "找不到規則", tone: "muted" };
  if (text.includes("標記為不整理")) return { label: "不整理", tone: "muted" };
  return null;
}

/** 信心分數對應的顏色等級：高、中、低 */
export function confidenceLevel(c: number): "high" | "mid" | "low" {
  if (c >= 0.85) return "high";
  if (c >= 0.6) return "mid";
  return "low";
}

/** 預覽表的排序：要你確認的先看，再看自動歸檔，略過的放最後；同組內照信心由低到高 */
export function previewOrder<T extends { kind: "move" | "review" | "skip"; confidence: number }>(rows: T[]): T[] {
  const rank = { review: 0, move: 1, skip: 2 } as const;
  return [...rows].sort((a, b) => rank[a.kind] - rank[b.kind] || a.confidence - b.confidence);
}

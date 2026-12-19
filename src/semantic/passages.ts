// 把筆記切成「段落塊」給語意搜尋用：太短的段落併在一起，太長的截掉。
// 這個檔案不依賴 Obsidian，可以直接在 Node 測試。

export interface Passage {
  /** 從 1 開始的行號（和關鍵字搜尋一樣，點了可以跳到那一行） */
  line: number;
  heading: string | null;
  text: string;
}

const MIN = 24; // 比這短就和下一段併在一起
const MAX = 420; // 一塊最多幾個字（模型一次讀不了太長）
export const MAX_PER_NOTE = 16; // 一則筆記最多幾塊，避免一篇超長筆記佔掉整個索引

export function stripFrontmatter(content: string): { body: string; offset: number } {
  if (!content.startsWith("---")) return { body: content, offset: 0 };
  const end = content.indexOf("\n---", 3);
  if (end === -1) return { body: content, offset: 0 };
  const after = content.indexOf("\n", end + 4);
  const cut = after === -1 ? content.length : after + 1;
  const offset = content.slice(0, cut).split("\n").length - 1;
  return { body: content.slice(cut), offset };
}

/** 去掉 Markdown 記號，留下讀得懂的文字 */
export function plain(text: string): string {
  return text
    .replace(/!\[\[[^\]]*\]\]/g, " ")
    .replace(/\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, a: string, b?: string) => b || a)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`{1,3}/g, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[.\]\s+)?/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/[*_~=]{1,3}/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** 標題也放進第一塊，模型才知道這篇在講什麼 */
export function splitPassages(path: string, content: string): Passage[] {
  const title = (path.split("/").pop() ?? "").replace(/\.md$/i, "");
  const { body, offset } = stripFrontmatter(content);
  const lines = body.split("\n");
  const out: Passage[] = [];
  let heading: string | null = null;
  let buf: string[] = [], start = -1, bufHeading: string | null = null;
  let inCode = false;

  const push = () => {
    if (start < 0) return;
    let text = plain(buf.join(" "));
    buf = [];
    const line = start + 1 + offset;
    start = -1;
    if (!text) return;
    if (text.length > MAX) text = text.slice(0, MAX);
    out.push({ line, heading: bufHeading, text });
  };

  lines.forEach((raw, i) => {
    if (/^\s*```/.test(raw)) { inCode = !inCode; return; }
    if (inCode) return;
    const h = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (h) {
      push();
      heading = h[2].trim();
      return;
    }
    if (raw.trim() === "") {
      // 段落結束；太短就先留著，和下一段併成一塊
      if (start >= 0 && plain(buf.join(" ")).length >= MIN) push();
      return;
    }
    if (start < 0) { start = i; bufHeading = heading; }
    buf.push(raw);
  });
  push();

  if (!out.length) return title ? [{ line: 1 + offset, heading: null, text: title }] : [];
  out[0] = { ...out[0], text: `${title}：${out[0].text}`.slice(0, MAX) };
  return out.slice(0, MAX_PER_NOTE);
}

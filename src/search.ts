// 帶引用的搜尋：找出含有關鍵字的段落，並附上 [[筆記#標題]] 來源，方便貼進文章或給 AI 當依據。

export interface SearchDoc {
  path: string;
  content: string;
}

export interface SearchHit {
  path: string;
  heading: string | null;
  line: number; // 從 1 開始
  snippet: string;
  score: number;
}

/** 把查詢拆成詞：空白分開；中文連續字串整段當一個詞 */
export function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

function stripFrontmatter(content: string): { body: string; offset: number } {
  if (!content.startsWith("---")) return { body: content, offset: 0 };
  const end = content.indexOf("\n---", 3);
  if (end === -1) return { body: content, offset: 0 };
  const after = content.indexOf("\n", end + 4);
  const cut = after === -1 ? content.length : after + 1;
  const offset = content.slice(0, cut).split("\n").length - 1;
  return { body: content.slice(cut), offset };
}

/** 段落太長時，截出第一個關鍵字附近的一段，前後用「…」表示還有 */
function windowAround(text: string, terms: string[], max = 220): string {
  if (text.length <= max) return text;
  const lower = text.toLowerCase();
  const found = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0);
  const pos = found.length ? Math.min(...found) : 0;
  const start = Math.max(0, Math.min(pos - 60, text.length - max));
  const end = Math.min(text.length, start + max);
  return (start > 0 ? "…" : "") + text.slice(start, end).trim() + (end < text.length ? "…" : "");
}

/** 把文字切成一段段，標出哪些是關鍵字（給畫面標亮用） */
export function highlightParts(text: string, query: string): { text: string; hit: boolean }[] {
  const terms = tokenize(query).sort((a, b) => b.length - a.length);
  if (!terms.length || !text) return text ? [{ text, hit: false }] : [];
  const lower = text.toLowerCase();
  const out: { text: string; hit: boolean }[] = [];
  let i = 0, plain = "";
  while (i < text.length) {
    const t = terms.find((term) => lower.startsWith(term, i));
    if (t) {
      if (plain) { out.push({ text: plain, hit: false }); plain = ""; }
      out.push({ text: text.slice(i, i + t.length), hit: true });
      i += t.length;
    } else {
      plain += text[i];
      i++;
    }
  }
  if (plain) out.push({ text: plain, hit: false });
  return out;
}

/** exclude：不搜的資料夾（例如整理紀錄所在的 _compass），避免紀錄檔洗版 */
export function search(docs: SearchDoc[], query: string, limit = 30, exclude: string[] = []): SearchHit[] {
  const terms = tokenize(query);
  if (terms.length === 0) return [];
  const hits: SearchHit[] = [];
  const skip = exclude.map((f) => f.replace(/^\/+|\/+$/g, "")).filter(Boolean).map((f) => f + "/");

  for (const doc of docs) {
    if (skip.some((f) => doc.path.startsWith(f))) continue;
    const { body, offset } = stripFrontmatter(doc.content);
    const lines = body.split("\n");
    const title = (doc.path.split("/").pop() ?? "").replace(/\.md$/i, "").toLowerCase();
    let heading: string | null = null;

    // 以「段落」為單位：連續的非空白行算一段
    let paraStart = -1;
    const flush = (endExclusive: number) => {
      if (paraStart < 0) return;
      const text = lines.slice(paraStart, endExclusive).join(" ").trim();
      const lower = text.toLowerCase();
      const matched = terms.filter((t) => lower.includes(t));
      if (matched.length > 0) {
        let score = matched.length / terms.length;
        for (const t of matched) score += Math.min(3, lower.split(t).length - 1) * 0.1;
        if (terms.some((t) => title.includes(t))) score += 0.3;
        if (heading && terms.some((t) => heading!.toLowerCase().includes(t))) score += 0.2;
        hits.push({
          path: doc.path,
          heading,
          line: paraStart + 1 + offset,
          snippet: windowAround(text, terms),
          score: Math.round(score * 100) / 100,
        });
      }
      paraStart = -1;
    };

    lines.forEach((raw, i) => {
      const h = /^(#{1,6})\s+(.*)$/.exec(raw);
      if (h) {
        flush(i);
        heading = h[2].trim();
        return;
      }
      if (raw.trim() === "") flush(i);
      else if (paraStart < 0) paraStart = i;
    });
    flush(lines.length);
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** 把搜尋結果轉成可貼上的引用區塊 */
export function toCitation(hit: SearchHit): string {
  const link = hit.path.replace(/\.md$/i, "") + (hit.heading ? `#${hit.heading}` : "");
  return `> ${hit.snippet}\n> — 來源：[[${link}]]（第 ${hit.line} 行）\n`;
}

/** 語意搜尋只知道「第幾行」，這裡把那一段的文字和所在標題找回來 */
export function passageAt(content: string, line: number, max = 220): { heading: string | null; snippet: string } {
  const lines = content.split("\n");
  let heading: string | null = null;
  for (let i = Math.min(line - 1, lines.length - 1); i >= 0; i--) {
    const h = /^(#{1,6})\s+(.*)$/.exec(lines[i]);
    if (h) { heading = h[2].trim(); break; }
  }
  const out: string[] = [];
  for (let i = Math.max(0, line - 1); i < lines.length && out.join(" ").length < max; i++) {
    const t = lines[i].trim();
    if (!t) { if (out.length) break; continue; }
    if (/^#{1,6}\s/.test(t)) { if (out.length) break; continue; }
    out.push(t);
  }
  let snippet = out.join(" ").replace(/\s+/g, " ").trim();
  if (snippet.length > max) snippet = snippet.slice(0, max).trim() + "…";
  return { heading, snippet };
}

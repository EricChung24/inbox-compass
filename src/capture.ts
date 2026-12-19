// 快速記一則：把輸入的文字變成收件匣裡的一則筆記（純函式，方便測試）。

const pad = (n: number) => String(n).padStart(2, "0");

/** 檔名不能用的字元換成空白，太長就截短 */
export function safeName(text: string, max = 40): string {
  const clean = text.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
  return [...clean].slice(0, max).join("").trim();
}

/**
 * 標題有寫就用標題當檔名；沒寫就用內文第一行；都沒有就用「隨手記 日期 時間」。
 * 內文開頭和標題一樣時，那一行不重複寫進筆記。
 */
export function buildCapture(title: string, body: string, now: Date): { name: string; content: string } {
  const t = title.trim();
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const first = lines.find((l) => l.trim())?.trim() ?? "";
  const stamp = `隨手記 ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`;
  const name = safeName(t) || safeName(first) || stamp;
  let content = body.trim();
  if (!t && first && safeName(first) === name && first.length <= 40) {
    // 第一行已經當成檔名，內文從第二行開始
    content = lines.slice(lines.findIndex((l) => l.trim()) + 1).join("\n").trim();
  }
  return { name, content: content ? content + "\n" : "" };
}

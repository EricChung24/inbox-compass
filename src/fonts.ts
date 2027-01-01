import { requestUrl } from "obsidian";

/**
 * 英文和數字：外掛內附 JetBrains Mono 子集（SIL OFL 1.1，寫在 styles.css 裡，不用連網）。
 * 中文介面字體：iPhone、iPad、Mac 直接用系統內建的蘋方（PingFang TC），外掛不附、也不下載蘋方。
 * 其他裝置沒有蘋方，就用長得很像的思源黑體 Noto Sans TC（SIL OFL 1.1），從 Google Fonts 載入。
 * 字體清單把蘋方排在前面，所以 Apple 裝置用不到思源黑體，瀏覽器也就不會去下載它；
 * 其他裝置只下載畫面上真的用到的字元分段，不會一次抓整套。
 * 只有「page-369 字體」打開時才會連網；關掉或停用外掛時把字體拿掉。
 */
const CSS_URL = "https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700&display=swap";

let faces: FontFace[] = [];
let faceDoc: Document | null = null;
let loading = false;
let ticket = 0;

/** 把 Google Fonts 的 CSS 拆成 FontFace 需要的資料（只認 @font-face 區塊）。 */
export function parseFontCss(css: string): { family: string; src: string; desc: FontFaceDescriptors }[] {
  const out: { family: string; src: string; desc: FontFaceDescriptors }[] = [];
  for (const block of css.match(/@font-face\s*{[^}]*}/g) ?? []) {
    const get = (k: string) => new RegExp(`${k}\\s*:\\s*([^;]+);`).exec(block)?.[1]?.trim();
    const family = get("font-family")?.replace(/^['"]|['"]$/g, "");
    const src = get("src");
    if (!family || !src || !/url\(https:\/\/fonts\.gstatic\.com\//.test(src)) continue;
    const desc: FontFaceDescriptors = { display: "swap" };
    const style = get("font-style"); if (style) desc.style = style;
    const weight = get("font-weight"); if (weight) desc.weight = weight;
    const range = get("unicode-range"); if (range) desc.unicodeRange = range;
    out.push({ family, src, desc });
  }
  return out;
}

export function setBrandFonts(on: boolean, doc: Document = activeDocument): void {
  if (!on) {
    for (const f of faces) faceDoc?.fonts.delete(f);
    faceDoc = null;
    faces = [];
    loading = false;
    ticket++;
    return;
  }
  if (faces.length || loading) return;
  loading = true;
  const mine = ++ticket;
  void (async () => {
    try {
      const res = await requestUrl({ url: CSS_URL, throw: false });
      if (res.status !== 200 || mine !== ticket) return;
      for (const f of parseFontCss(res.text)) {
        const face = new FontFace(f.family, f.src, f.desc);
        doc.fonts.add(face);
        faceDoc = doc;
        faces.push(face);
      }
    } catch {
      // 沒有網路：照樣用 Obsidian 原本的字體
    } finally {
      if (mine === ticket) loading = false;
    }
  })();
}

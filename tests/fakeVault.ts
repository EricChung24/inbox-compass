// 測試用的假筆記庫：用真的資料夾和檔案模擬 Obsidian 的筆記庫。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import type { VaultPort } from "../src/organizer.ts";
import type { NoteInfo } from "../src/types.ts";

export function splitFrontmatter(text: string): { fm: Record<string, unknown>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m) return { fm: {}, body: text };
  return { fm: (YAML.parse(m[1]) ?? {}) as Record<string, unknown>, body: text.slice(m[0].length) };
}

export class FakeVault implements VaultPort {
  root: string;
  constructor(files: Record<string, string>) {
    this.root = fs.mkdtempSync(path.join(os.tmpdir(), "compass-vault-"));
    for (const [p, c] of Object.entries(files)) this.write(p, c);
  }
  abs(p: string) { return path.join(this.root, ...p.split("/")); }
  write(p: string, c: string) { fs.mkdirSync(path.dirname(this.abs(p)), { recursive: true }); fs.writeFileSync(this.abs(p), c); }
  read(p: string) { return fs.readFileSync(this.abs(p), "utf8"); }
  all(): string[] {
    const out: string[] = [];
    const walk = (dir: string, rel: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) walk(path.join(dir, e.name), r); else out.push(r);
      }
    };
    walk(this.root, "");
    return out.sort();
  }
  async listMarkdown(folder: string) {
    return this.all().filter((p) => p.endsWith(".md") && (!folder || p.startsWith(folder + "/")));
  }
  async readNote(p: string): Promise<NoteInfo> {
    const text = this.read(p);
    const { fm, body } = splitFrontmatter(text);
    const fmTags = fm.tags == null ? [] : Array.isArray(fm.tags) ? fm.tags.map(String) : String(fm.tags).split(/[,\s]+/);
    const inline = [...body.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)].map((m) => m[1]);
    return { path: p, basename: path.basename(p, ".md"), content: text, frontmatter: fm, tags: [...fmTags, ...inline].filter(Boolean) };
  }
  async exists(p: string) { return fs.existsSync(this.abs(p)); }
  async ensureFolder(f: string) { if (f) fs.mkdirSync(this.abs(f), { recursive: true }); }
  async move(from: string, to: string) {
    if (fs.existsSync(this.abs(to))) throw new Error("目標已存在 " + to);
    fs.mkdirSync(path.dirname(this.abs(to)), { recursive: true });
    fs.renameSync(this.abs(from), this.abs(to));
  }
  async updateFrontmatter(p: string, patch: Record<string, unknown>) {
    const { fm, body } = splitFrontmatter(this.read(p));
    for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete fm[k]; else fm[k] = v; }
    const head = Object.keys(fm).length ? `---\n${YAML.stringify(fm)}---\n` : "";
    fs.writeFileSync(this.abs(p), head + body);
  }
  async appendText(p: string, t: string) { fs.mkdirSync(path.dirname(this.abs(p)), { recursive: true }); fs.appendFileSync(this.abs(p), t); }
  now() { return new Date("2026-12-17T09:00:00"); }
  cleanup() { fs.rmSync(this.root, { recursive: true, force: true }); }
}

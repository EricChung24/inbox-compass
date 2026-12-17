// 把 VaultPort 接到真正的 Obsidian API。
import { App, TFile, TFolder, getAllTags, normalizePath } from "obsidian";
import { isInFolder, normalizeFolder } from "./router.ts";
import type { VaultPort } from "./organizer.ts";
import type { NoteInfo } from "./types.ts";

export class ObsidianVault implements VaultPort {
  app: App;
  constructor(app: App) {
    this.app = app;
  }

  private file(path: string): TFile {
    const f = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(f instanceof TFile)) throw new Error(`找不到筆記：${path}`);
    return f;
  }

  async listMarkdown(folder: string): Promise<string[]> {
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => isInFolder(f.path, folder))
      .map((f) => f.path);
  }

  async readNote(path: string): Promise<NoteInfo> {
    const file = this.file(path);
    const content = await this.app.vault.cachedRead(file);
    const cache = this.app.metadataCache.getFileCache(file);
    const tags = (cache ? getAllTags(cache) ?? [] : []).map((t) => t.replace(/^#/, ""));
    return { path: file.path, basename: file.basename, content, frontmatter: { ...(cache?.frontmatter ?? {}) }, tags };
  }

  linkText(path: string, from: string): string {
    const f = this.app.vault.getAbstractFileByPath(normalizePath(path));
    if (!(f instanceof TFile)) return path.replace(/\.md$/i, "");
    return this.app.metadataCache.fileToLinktext(f, normalizePath(from), true);
  }

  async exists(path: string): Promise<boolean> {
    return this.app.vault.getAbstractFileByPath(normalizePath(path)) != null;
  }

  async ensureFolder(folder: string): Promise<void> {
    const parts = normalizeFolder(folder).split("/").filter(Boolean);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(cur);
      if (existing instanceof TFolder) continue;
      if (existing) throw new Error(`「${cur}」已經是檔案，不能當資料夾`);
      await this.app.vault.createFolder(cur);
    }
  }

  async move(from: string, to: string): Promise<void> {
    // renameFile 會一併更新其他筆記裡指向它的連結
    await this.app.fileManager.renameFile(this.file(from), normalizePath(to));
  }

  async updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void> {
    await this.app.fileManager.processFrontMatter(this.file(path), (fm: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete fm[k];
        else fm[k] = v;
      }
    });
  }

  async appendText(path: string, text: string): Promise<void> {
    const p = normalizePath(path);
    const f = this.app.vault.getAbstractFileByPath(p);
    if (f instanceof TFile) await this.app.vault.append(f, text);
    else await this.app.vault.create(p, `# Inbox Compass 整理紀錄\n\n${text}`);
  }

  now(): Date {
    return new Date();
  }
}

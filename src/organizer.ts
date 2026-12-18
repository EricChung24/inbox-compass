// 整理流程：讀收件匣 → 每則筆記算出決定 → 搬檔、寫入 frontmatter、記錄。
// 透過 VaultPort 操作檔案，所以同一套流程可以跑在 Obsidian 裡，也可以跑在測試用的假筆記庫。

import { decide, isInFolder, normalizeFolder } from "./router.ts";
import type { CompassSettings, MoveRecord, NoteInfo, RouteDecision } from "./types.ts";

export interface VaultPort {
  /** 列出某資料夾（含子資料夾）裡所有 .md 筆記的路徑 */
  listMarkdown(folder: string): Promise<string[]>;
  readNote(path: string): Promise<NoteInfo>;
  exists(path: string): Promise<boolean>;
  ensureFolder(folder: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  /** 修改 frontmatter；value 是 undefined 代表刪掉那個欄位 */
  updateFrontmatter(path: string, patch: Record<string, unknown>): Promise<void>;
  appendText(path: string, text: string): Promise<void>;
  /** 寫進紀錄時用的連結文字；預設用完整路徑。Obsidian 版用最短連結，搬檔時才不會跳出「更新連結」詢問 */
  linkText?(path: string, from: string): string;
  now(): Date;
}

function linkOf(vault: VaultPort, path: string, from: string): string {
  return vault.linkText?.(path, from) ?? path.replace(/\.md$/i, "");
}

export const ROUTE_FIELDS = {
  suggestion: "route_suggestion",
  confidence: "route_confidence",
  reason: "route_reason",
  routedBy: "routed_by",
  routedAt: "routed_at",
};

function basenameOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  return name.replace(/\.md$/i, "");
}

/** 目標資料夾已經有同名檔案時，自動加上 (2)、(3)… */
export async function freePath(vault: VaultPort, folder: string, base: string): Promise<string> {
  const dir = normalizeFolder(folder);
  const join = (name: string) => (dir ? `${dir}/${name}.md` : `${name}.md`);
  let candidate = join(base);
  let i = 2;
  while (await vault.exists(candidate)) {
    candidate = join(`${base} (${i})`);
    i++;
  }
  return candidate;
}

/** 只計算，不搬檔（給「預覽」用） */
export async function plan(vault: VaultPort, settings: CompassSettings): Promise<RouteDecision[]> {
  const inbox = normalizeFolder(settings.inboxFolder);
  const review = normalizeFolder(settings.reviewFolder);
  const own = [settings.logFile, settings.agentsFile].map((f) => normalizeFolder(f));
  const paths = (await vault.listMarkdown(inbox)).filter((p) => !(review && isInFolder(p, review)) && !own.includes(p));
  const decisions: RouteDecision[] = [];
  for (const p of paths) decisions.push(decide(await vault.readNote(p), settings));
  return decisions;
}

function stamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 依決定實際搬檔。回傳搬移紀錄（可用來復原）。 */
export async function apply(
  vault: VaultPort,
  settings: CompassSettings,
  decisions: RouteDecision[],
  onProgress?: (done: number, total: number) => void,
): Promise<MoveRecord[]> {
  const records: MoveRecord[] = [];
  const total = decisions.filter((d) => d.kind !== "skip").length;
  const time = stamp(vault.now());
  const logLines: string[] = [];

  for (const d of decisions) {
    if (d.kind === "skip") continue;
    const from = d.note.path;

    if (d.kind === "move" && d.target) {
      await vault.ensureFolder(d.target);
      const to = await freePath(vault, d.target, basenameOf(from));
      await vault.updateFrontmatter(from, {
        [ROUTE_FIELDS.routedBy]: d.ruleName ?? "rule",
        [ROUTE_FIELDS.routedAt]: time,
        [ROUTE_FIELDS.confidence]: d.confidence,
        [ROUTE_FIELDS.suggestion]: undefined,
        [ROUTE_FIELDS.reason]: undefined,
      });
      await vault.move(from, to);
      records.push({ from, to, kind: "move" });
      logLines.push(`- ${time} ✅ [[${linkOf(vault, to, settings.logFile)}]] ← ${from}（${d.ruleName}，信心 ${d.confidence.toFixed(2)}）`);
    } else {
      const review = normalizeFolder(settings.reviewFolder);
      await vault.ensureFolder(review);
      const to = await freePath(vault, review, basenameOf(from));
      await vault.updateFrontmatter(from, {
        [ROUTE_FIELDS.suggestion]: d.target ?? "",
        [ROUTE_FIELDS.confidence]: d.confidence,
        [ROUTE_FIELDS.reason]: d.reasons.join("；"),
      });
      await vault.move(from, to);
      records.push({ from, to, kind: "review" });
      logLines.push(`- ${time} ⏸ [[${linkOf(vault, to, settings.logFile)}]] 待整理（建議：${d.target ?? "無"}，信心 ${d.confidence.toFixed(2)}）`);
    }
    onProgress?.(records.length, total);
  }

  if (logLines.length && settings.logFile.trim()) {
    const folder = settings.logFile.includes("/") ? settings.logFile.slice(0, settings.logFile.lastIndexOf("/")) : "";
    if (folder) await vault.ensureFolder(folder);
    await vault.appendText(settings.logFile, logLines.join("\n") + "\n");
  }
  return records;
}

/** 使用者在待整理佇列按「接受」或「改放別處」 */
export async function resolveReview(vault: VaultPort, path: string, targetFolder: string, now: Date = vault.now()): Promise<string> {
  const target = normalizeFolder(targetFolder);
  await vault.ensureFolder(target);
  const to = await freePath(vault, target, basenameOf(path));
  await vault.updateFrontmatter(path, {
    [ROUTE_FIELDS.suggestion]: undefined,
    [ROUTE_FIELDS.reason]: undefined,
    [ROUTE_FIELDS.routedBy]: "manual",
    [ROUTE_FIELDS.routedAt]: stamp(now),
  });
  await vault.move(path, to);
  return to;
}

/** 復原：把上一次整理搬過的筆記搬回原位（跳過已經不在原處的） */
export async function undo(vault: VaultPort, records: MoveRecord[]): Promise<number> {
  let restored = 0;
  for (const r of [...records].reverse()) {
    if (!(await vault.exists(r.to)) || (await vault.exists(r.from))) continue;
    const folder = r.from.includes("/") ? r.from.slice(0, r.from.lastIndexOf("/")) : "";
    if (folder) await vault.ensureFolder(folder);
    await vault.move(r.to, r.from);
    await vault.updateFrontmatter(r.from, {
      [ROUTE_FIELDS.suggestion]: undefined,
      [ROUTE_FIELDS.reason]: undefined,
      [ROUTE_FIELDS.routedBy]: undefined,
      [ROUTE_FIELDS.routedAt]: undefined,
      [ROUTE_FIELDS.confidence]: undefined,
    });
    restored++;
  }
  return restored;
}

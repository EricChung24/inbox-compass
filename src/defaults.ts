import type { CompassSettings, RouteRule } from "./types.ts";

let counter = 0;
export function newRuleId(): string {
  counter++;
  return `r${Date.now().toString(36)}${counter}`;
}

export function emptyRule(): RouteRule {
  return { id: newRuleId(), name: "新規則", target: "", tags: [], keywords: [], types: [], filePattern: "", enabled: true };
}

/** 第一次安裝時的範例規則，可以在設定裡改或刪 */
export const DEFAULT_RULES: RouteRule[] = [
  { id: "meeting", name: "會議紀錄", target: "Areas/會議", tags: ["meeting", "會議"], keywords: ["會議", "議程", "出席", "決議"], types: ["meeting"], filePattern: "", enabled: true },
  { id: "reading", name: "讀書筆記", target: "Resources/閱讀", tags: ["book", "reading", "讀書"], keywords: ["作者", "章節", "書摘", "讀後"], types: ["book"], filePattern: "", enabled: true },
  { id: "project", name: "專案", target: "Projects", tags: ["project", "專案"], keywords: ["里程碑", "待辦", "需求"], types: ["project"], filePattern: "", enabled: true },
  { id: "journal", name: "日記", target: "Journal", tags: ["journal", "日記"], keywords: ["今天"], types: ["journal"], filePattern: "^\\d{4}-\\d{2}-\\d{2}", enabled: true },
  { id: "idea", name: "想法", target: "Ideas", tags: ["idea", "靈感"], keywords: ["想法", "點子", "如果可以"], types: ["idea"], filePattern: "", enabled: true },
];

export const DEFAULT_SETTINGS: CompassSettings = {
  inboxFolder: "Inbox",
  reviewFolder: "待整理",
  threshold: 0.92,
  ambiguityMargin: 0.05,
  protectedFolders: ["Core"],
  rules: DEFAULT_RULES,
  autoRoute: false,
  autoRouteDelaySec: 30,
  logFile: "_compass/整理紀錄.md",
  agentsFile: "AGENTS.md",
  handwriting: true,
  seenTour: false,
  remindAt: 10,
  semanticSearch: false,
  paperPanels: true,
};

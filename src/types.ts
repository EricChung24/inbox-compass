// 共用型別：這裡完全不依賴 Obsidian，所以能在測試裡直接使用。

/** 一條分類規則：符合條件越多，信心分數越高。 */
export interface RouteRule {
  id: string;
  /** 規則名稱，例如「會議紀錄」 */
  name: string;
  /** 符合時要搬去的資料夾，例如 "Areas/會議" */
  target: string;
  /** 筆記標籤（不用加 #），符合任一個就算 */
  tags: string[];
  /** 內文或標題出現的關鍵字 */
  keywords: string[];
  /** frontmatter 裡 type 欄位的值，例如 meeting */
  types: string[];
  /** 檔名正規表示式，例如 ^\d{4}-\d{2}-\d{2} */
  filePattern: string;
  enabled: boolean;
}

/** 分類器看得到的筆記資訊 */
export interface NoteInfo {
  path: string;
  basename: string;
  content: string;
  frontmatter: Record<string, unknown>;
  tags: string[];
}

export interface RuleMatch {
  rule: RouteRule;
  score: number;
  reasons: string[];
}

export type DecisionKind = "move" | "review" | "skip";

export interface RouteDecision {
  kind: DecisionKind;
  note: NoteInfo;
  /** 建議的目標資料夾（review 時是「建議」，move 時是「確定」） */
  target: string | null;
  confidence: number;
  ruleName: string | null;
  reasons: string[];
}

export interface CompassSettings {
  inboxFolder: string;
  reviewFolder: string;
  threshold: number;
  /** 前兩名規則分數差距小於這個值，就當作「拿不準」 */
  ambiguityMargin: number;
  /** 受保護資料夾：自動分類不會直接搬進去，一定先進待整理 */
  protectedFolders: string[];
  rules: RouteRule[];
  autoRoute: boolean;
  autoRouteDelaySec: number;
  logFile: string;
  agentsFile: string;
  handwriting: boolean;
  seenTour: boolean;
  /** 打開 Obsidian 時，收件匣累積到幾則就提醒；0 = 不提醒 */
  remindAt: number;
  /** 本機語意搜尋（模型下載好才會真的打開） */
  semanticSearch: boolean;
  /** 紙感面板：側欄和視窗用米白紙色、細線、小標（關掉就跟著 Obsidian 主題） */
  paperPanels: boolean;
}

/** 一次整理裡的一筆搬移，用來「復原」 */
export interface MoveRecord {
  from: string;
  to: string;
  kind: DecisionKind;
}

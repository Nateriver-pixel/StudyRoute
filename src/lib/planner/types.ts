// src/lib/planner/types.ts

/**
 * 第1層：絶対優先ティア (CATEGORY_TIER)
 * 数値が小さいほど高優先
 */
export const CATEGORY_TIER = {
  fixed: 0, // T0: 復習枠(reviewPicker.ts)・手動固定予定
  homework: 1, // T1: 冬休みの宿題（締切厳守）
  paired_input: 2, // T2: 宿題の前提インプット（T1と紐付く場合は実行時にT1相当へ昇格）
  eiken: 3, // T3: 英検対策
  mock_exam: 4, // T4: 模試対策
  other: 5, // T5: その他（容量が余った日のみ配置）
} as const;

export type PlanCategory = keyof typeof CATEGORY_TIER;
export type TierValue = (typeof CATEGORY_TIER)[PlanCategory];
export type LinkMode = "pair_ratio" | "frontload_before_homework";
export type PlanUnderstanding = "perfect" | "ok" | "shaky" | "ng";

/**
 * 第2層：教科ウェイト (SUBJECT_WEIGHT)
 * 数値が大きいほど高優先
 */
export const SUBJECT_WEIGHT: Record<string, number> = {
  english: 100,
  math: 100,
  science: 70,
  physics: 70,
  chemistry: 70,
  biology: 50,
  japanese: 40,
  kobun: 40,
  kanbun: 40,
  other: 20,
};

/**
 * 確定済みパラメータ・デフォルト定数（冬休み版）
 */
export const PLANNER_DEFAULTS = {
  bufferRatio: 0.1, // バッファ率 10%（上限480分の場合、バッファ50分・通常配分の上限430分）
  defaultChartMinutesPerPage: 10, // チャート基準時間（5〜15分の真ん中）
  maxPagesPerChunk: 50, // 1タスクあたりの最大ページ数
  maxChunkMinutes: 60, // 1タスクあたりの最大所要時間（分）
  roundStepMinutes: 5, // 5分単位切り上げ
  minTaskMinutes: 5, // 最小タスク時間
  subjectDailyCapRatio: 0.5, // 同日・同教科の上限（日別容量の50%、T1/T2は例外）
  maxSameMaterialChunksPerDay: 1, // 同一教材の1日あたり最大チャンク数（第1パスの基本分散制約）
  maxPairedInputRatioPerDay: 0.35, // 同日の前提インプット（paired_input）上限比率（実効キャパの35%、残り65%は宿題や他教科に確保）
  maxPairedInputMinutesPerDay: 120, // 同日の前提インプット（paired_input）最大分数（120分）
  frontPhaseRatio: 1.0, // 前半（1/3）のソフト上限比率（前・中・後 = 5:3:2）
  middlePhaseRatio: 0.6, // 中盤（1/3）のソフト上限比率
  backPhaseRatio: 0.4, // 後半（1/3）のソフト上限比率
  initialPaceFactor: 1.0, // 教材別補正係数の初期値
  defaultDurationFactor: 1.0, // 単元別時間係数の初期値（読むだけ=0.5等）
  durationFactorMin: 0.25, // 時間係数の下限ガード
  durationFactorMax: 2.0, // 時間係数の上限ガード
  paceFactorMin: 0.6,
  paceFactorMax: 1.8,
  clampedRatioMin: 0.5,
  clampedRatioMax: 2.0,
  emaAlpha: 0.3, // EMA更新率 (old * 0.7 + clamped * 0.3)
} as const;

/**
 * 診断コード
 */
export type DiagnosticCode =
  | "CAPACITY_EXCEEDED"
  | "DEADLINE_MISSED"
  | "PAIRING_RELAXED"
  | "PREREQUISITE_BLOCKED";

export interface PlanDiagnostic {
  code: DiagnosticCode;
  message: string;
  date?: string;
  itemId?: string;
  materialId?: string;
}

/**
 * タスク評価（◎・○・△・□）
 */
export type TaskRating = "double_circle" | "circle" | "triangle" | "square";

export interface TaskFeedback {
  rating: TaskRating;
  actualMinutes?: number;
  commentChips?: string[]; // 定型チップ（「思ったより難しかった」など）
  freeComment?: string; // 自由入力
  reviewIntervalDays?: number; // △のときの任意復習間隔（例: 2, 3, 7）
}

/**
 * エンジン入力用の正規化前アイテム
 */
export interface PlannerInputItem {
  id: string;
  materialId: string;
  sectionId?: string;
  homeworkId?: string;
  title: string;
  subject: string; // english | math | physics | chemistry | biology | japanese | kobun | kanbun | other
  category: PlanCategory;
  deadlineDate?: string; // YYYY-MM-DD（未指定は最後）
  rangeText?: string; // 例: "P.12-30"
  startUnit?: number;
  endUnit?: number;
  completedUnits?: number[]; // 差し引く完了済み整数区間
  minutesPerUnit?: number; // 未指定時はデフォルト基準
  estimatedMinutesTotal?: number; // 明示的な合計見積もりがある場合
  durationFactor?: number; // 単元別の所要時間係数（例: 読むだけ=0.5、デフォルト1.0）
  paceFactor?: number; // 教材別補正係数（未指定時は 1.0）
  prerequisiteItemId?: string; // 前提となるアイテムID（例：国語宿題→富井・早覚え）
  dependsOnSectionId?: string; // 前提となる単元ID（この単元の全チャンク終了後に開始）
  round?: number; // 表示用の周数（例: 1, 2）
  linkedHomeworkId?: string; // T2がどのT1宿題に紐付くか
  linkMode?: LinkMode; // セット紐付け時の配分モード（デフォルト "pair_ratio"）
  pairRatio?: 1 | 2 | 3; // 宿題1チャンクに対するインプット教材のセットチャンク数（デフォルト1）
  isPairedInput?: boolean;
  understanding?: PlanUnderstanding; // 単元理解度（ng / shaky を優先配置）
}

export interface PlanPriorityBoosts {
  subjects?: string[];
  materialIds?: string[];
  homeworkIds?: string[];
  prioritizePairedTasks?: boolean;
}

/**
 * 特定日の汎用制約
 */
export interface DayConstraint {
  allowedSubjects?: string[]; // 許可する教科（japanese は kobun/kanbun も含む）
  excludedSubjects?: string[]; // 除外する教科（japanese は kobun/kanbun も含む）
  onlyPaired?: boolean; // true ならセット課題（端数含む）のみ対象
  fillRemaining?: boolean; // デフォルト true（空き枠があれば他教科で埋める）。false なら余白を残す
}

/**
 * Chunker で分割された最小割り当て単位（チャンク）
 */
export interface PlanChunk {
  chunkId: string;
  itemId: string;
  materialId: string;
  sectionId?: string;
  homeworkId?: string;
  title: string; // 重複のない一意ラベル（例: "青チャート p.12-30"）
  subject: string;
  category: PlanCategory;
  effectiveTier: TierValue;
  subjectWeight: number;
  deadlineDate?: string;
  startUnit: number;
  endUnit: number;
  units: number[];
  estimatedMinutes: number; // 5分単位切り上げ済み（最低5分）
  prerequisiteItemId?: string;
  dependsOnSectionId?: string;
  round?: number;
  linkedHomeworkId?: string;
  hasPairLink?: boolean;
  isPriorityBoosted?: boolean;
  chunkIndex: number;
  understanding?: PlanUnderstanding;
}

/**
 * 日別容量マップ（1日分）
 */
export interface DayCapacitySlot {
  date: string; // YYYY-MM-DD
  rawMaxMinutes: number; // 設定上の日別上限（例: 390）
  bufferMinutes: number; // 天引きバッファ枠（例: 60）
  fixedMinutes: number; // 天引きT0枠（復習枠・手動固定予定）
  usableMinutes: number; // 通常配分に使える残り上限（例: 330 - fixedMinutes）
  assignedMinutes: number; // 配分済み合計
  subjectMinutes: Record<string, number>; // 教科別の配分済み分数
}

/**
 * 確定割り当て済みタスク
 */
export interface AllocatedTask {
  chunkId: string;
  itemId: string;
  materialId: string;
  sectionId?: string;
  homeworkId?: string;
  date: string;
  title: string;
  subject: string;
  category: PlanCategory;
  effectiveTier: TierValue;
  estimatedMinutes: number;
  orderInDay: number;
  isPairedLocked?: boolean; // 宿題とペアロック配置された場合 true
  isRelaxedPairing?: boolean; // デッドロック解除弁でロック緩和された場合 true
  understanding?: PlanUnderstanding;
}

/**
 * 溢れた未配置チャンク
 */
export interface UnscheduledChunk {
  chunk: PlanChunk;
  reason: DiagnosticCode;
  message: string;
}

/**
 * 決定論的配分エンジンの最終出力
 */
export interface AllocateScheduleOutput {
  tasks: AllocatedTask[];
  unscheduled: UnscheduledChunk[];
  diagnostics: PlanDiagnostic[];
  capacitySummary: Record<string, DayCapacitySlot>;
}

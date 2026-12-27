// src/lib/planner/dateAndTypes.ts
import type {
  DayCapacity,
  Homework,
  Material,
  PlannerOverrides,
  StudyBreak,
  StudyEvent,
  StudyTask,
} from "../../types/schemas";
import type { PlanMode, WeekdayKey } from "../../store/useStudyStore";

const WEEKDAY_KEYS: WeekdayKey[] = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
];
const DAY_MS = 86_400_000;

function parseDateKey(key: string): Date {
  return new Date(`${key}T00:00:00`);
}

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getWeekdayKey(dateKey: string): WeekdayKey {
  return WEEKDAY_KEYS[parseDateKey(dateKey).getDay()];
}

/**
 * YYYY-MM-DD 形式の日付キーに指定日数を加算した日付キーを返す
 */
export function addDays(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return formatDateKey(d);
}

/**
 * 2つの YYYY-MM-DD 形式の日付キー間の日数差（toKey - fromKey）を返す
 */
export function diffDays(fromKey: string, toKey: string): number {
  return Math.round(
    (parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime()) / DAY_MS,
  );
}

/**
 * 指定日が breaks（長期休暇・学校休み）のいずれかの期間内かを判定する
 */
export function isDateInBreaks(
  breaks: StudyBreak[] = [],
  dateKey: string,
): boolean {
  if (!breaks || breaks.length === 0) return false;
  for (const brk of breaks) {
    const startDate = normalizeEventDateKey(brk.startDate);
    if (!startDate) continue;
    const rawEnd = normalizeEventDateKey(brk.endDate);
    const endDate = rawEnd && rawEnd >= startDate ? rawEnd : startDate;
    if (dateKey >= startDate && dateKey <= endDate) {
      return true;
    }
  }
  return false;
}

/**
 * 指定日の生のキャパシティ（分数）を取得する
 * - overrides[dateKey] が最優先
 * - breaks 期間中かつ vacationCapacity が渡されている場合は vacation プロファイルのキャパを適用
 */
export function getRawDayCapacity(
  capacity: DayCapacity,
  dateKey: string,
  breaks: StudyBreak[] = [],
  vacationCapacity?: DayCapacity,
): number {
  const override = capacity.overrides[dateKey];
  if (typeof override === "number") return Math.max(0, override);
  if (vacationCapacity && isDateInBreaks(breaks, dateKey)) {
    const vacOverride = vacationCapacity.overrides[dateKey];
    if (typeof vacOverride === "number") return Math.max(0, vacOverride);
    return Math.max(
      0,
      vacationCapacity.weekdayMinutes[getWeekdayKey(dateKey)] ?? 0,
    );
  }
  return Math.max(0, capacity.weekdayMinutes[getWeekdayKey(dateKey)] ?? 0);
}

/**
 * 日付文字列を YYYY-MM-DD 形式へ正規化する
 */
function normalizeEventDateKey(raw: string | undefined | null): string {
  if (!raw) return "";
  const match = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match
    ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`
    : raw.trim();
}

/**
 * "HH:MM" 形式の時刻文字列を 0時からの経過分数へ変換する（"24:00" = 1440 を許容）
 */
export function parseTimeToMinutes(time?: string): number | null {
  if (!time) return null;
  const match = time.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours === 24 && minutes === 0) return 1440;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

/**
 * イベントの開始日・終了日（YYYY-MM-DD）を解決する（endDate 未指定・逆転時は単日扱い）
 */
export function getEventDateRange(
  event: Pick<StudyEvent, "targetDate" | "endDate">,
): { startDate: string; endDate: string } {
  const startDate = normalizeEventDateKey(event.targetDate);
  const rawEnd = normalizeEventDateKey(event.endDate);
  const endDate = rawEnd && rawEnd >= startDate ? rawEnd : startDate;
  return { startDate, endDate };
}

/**
 * 指定日にイベントが該当するかを判定する（アーカイブ済みは除外対象外）
 */
export function isEventActiveOnDate(
  event: StudyEvent,
  dateKey: string,
): boolean {
  if (event.isArchived) return false;
  const { startDate, endDate } = getEventDateRange(event);
  if (!startDate) return false;
  return dateKey >= startDate && dateKey <= endDate;
}

/**
 * 指定日にイベントによって勉強可能時間から除外される分数（および終日フラグ）を計算する
 * - 時間未設定（timeBlockMode 未指定 / "none"）は後方互換として 0分（除外なし）
 * - "all_day" が1件でもあれば基本勉強可能時間をすべて除外（isAllDay: true）
 * - 複数の "time_range" イベントが同日に存在する場合は区間マージして二重除外を防ぐ
 * - 最終値は 0 〜 baseMinutes の範囲にクランプする
 */
export function computeEventExcludedMinutesOnDate(
  events: StudyEvent[],
  dateKey: string,
  baseMinutes: number,
): { excludedMinutes: number; isAllDay: boolean } {
  const safeBase = Math.max(0, Math.floor(baseMinutes));
  if (safeBase <= 0 || events.length === 0) {
    return { excludedMinutes: 0, isAllDay: false };
  }

  const intervals: Array<[number, number]> = [];

  for (const ev of events) {
    if (!isEventActiveOnDate(ev, dateKey)) continue;
    const mode = ev.timeBlockMode ?? "none";
    if (mode === "all_day") {
      return { excludedMinutes: safeBase, isAllDay: true };
    }
    if (mode === "time_range") {
      const startMin = parseTimeToMinutes(ev.startTime);
      const endMin = parseTimeToMinutes(ev.endTime);
      if (startMin !== null && endMin !== null && endMin > startMin) {
        intervals.push([startMin, endMin]);
      }
    }
  }

  if (intervals.length === 0) {
    return { excludedMinutes: 0, isAllDay: false };
  }

  // 時間帯を昇順ソートして重複区間をマージ
  intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let totalExcluded = 0;
  let curStart = intervals[0][0];
  let curEnd = intervals[0][1];

  for (let i = 1; i < intervals.length; i++) {
    const [nextStart, nextEnd] = intervals[i];
    if (nextStart <= curEnd) {
      if (nextEnd > curEnd) curEnd = nextEnd;
    } else {
      totalExcluded += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  totalExcluded += curEnd - curStart;

  return {
    excludedMinutes: Math.min(safeBase, Math.max(0, totalExcluded)),
    isAllDay: false,
  };
}

/**
 * イベント除外時間を差し引いた指定日の実効勉強可能時間（分数）を返す
 */
export function getEffectiveDayCapacity(
  capacity: DayCapacity,
  dateKey: string,
  events: StudyEvent[] = [],
  breaks: StudyBreak[] = [],
  vacationCapacity?: DayCapacity,
): number {
  const baseMinutes = getRawDayCapacity(
    capacity,
    dateKey,
    breaks,
    vacationCapacity,
  );
  if (baseMinutes <= 0 || events.length === 0) return baseMinutes;
  const { excludedMinutes } = computeEventExcludedMinutesOnDate(
    events,
    dateKey,
    baseMinutes,
  );
  return Math.max(0, baseMinutes - excludedMinutes);
}

export interface UnallocatedItem {
  kind: "homework" | "material" | "section" | "mini_goal";
  id: string;
  materialId?: string;
  sectionId?: string;
  homeworkId?: string;
  title: string;
  totalMinutes: number;
  allocatedMinutes: number;
  unallocatedMinutes: number;
  deadlineKey: string;
  unallocatedUnits?: number[];
  unallocatedRangeText?: string;
}

export type PlanDiffUnscheduledReason =
  | "all_day_event_excluded"
  | "deadline_exceeded"
  | "capacity_shortage"
  | "other";

export interface PlanDiffMovedItem {
  id: string;
  title: string;
  fromDate: string;
  toDate: string;
  estimatedMinutes: number;
}

export interface PlanDiffUnscheduledItem {
  id: string;
  title: string;
  estimatedMinutes: number;
  deadlineKey: string;
  reason: PlanDiffUnscheduledReason;
  reasonLabel: string;
  message: string;
}

export interface PlanDiffSummary {
  /** 新規配置された件数（前回計画に対応タスクなし） */
  allocated: number;
  /** 前回計画から日付が移動した件数 */
  moved: number;
  /** 前回計画と同じ日付で維持された件数 */
  unchanged: number;
  /** 未配置となった件数 */
  unscheduled: number;
  /** 宿題タスクの最終完了予定日（宿題タスクがない場合は null） */
  homeworkFinalDate: string | null;
  /** 移動したタスクの詳細リスト */
  movedItems: PlanDiffMovedItem[];
  /** 未配置タスクの詳細リスト（理由付き） */
  unscheduledItems: PlanDiffUnscheduledItem[];
}

export interface GenerateStudyPlanInput {
  materials: Material[];
  events: StudyEvent[];
  breaks?: StudyBreak[];
  homeworks: Homework[];
  capacity: DayCapacity;
  vacationCapacity?: DayCapacity;
  planMode: PlanMode;
  todayKey: string;
  startDateKey?: string;
  plannerOverrides?: PlannerOverrides;
  unallocatedPool?: StudyTask[];
  /** 差分サマリー算出用の前回タスク一覧（任意） */
  previousTasks?: StudyTask[];
}

export interface GenerateStudyPlanOutput {
  tasks: StudyTask[];
  warnings: string[];
  unallocated: UnallocatedItem[];
  diffSummary?: PlanDiffSummary;
}

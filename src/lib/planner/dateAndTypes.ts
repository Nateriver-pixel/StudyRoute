// src/lib/planner/dateAndTypes.ts
import type {
  DayCapacity,
  Homework,
  Material,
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
 * 指定日の生のキャパシティ（分数）を取得する
 */
export function getRawDayCapacity(
  capacity: DayCapacity,
  dateKey: string,
): number {
  const override = capacity.overrides[dateKey];
  if (typeof override === "number") return Math.max(0, override);
  return Math.max(0, capacity.weekdayMinutes[getWeekdayKey(dateKey)] ?? 0);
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

export interface GenerateStudyPlanInput {
  materials: Material[];
  events: StudyEvent[];
  homeworks: Homework[];
  capacity: DayCapacity;
  planMode: PlanMode;
  todayKey: string;
  startDateKey?: string;
  unallocatedPool?: StudyTask[];
}

export interface GenerateStudyPlanOutput {
  tasks: StudyTask[];
  warnings: string[];
  unallocated: UnallocatedItem[];
}

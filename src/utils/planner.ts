import type { DayCapacity, Homework, Material, StudyEvent, StudyTask } from "../types/schemas";
import type { PlanMode, WeekdayKey } from "../store/useStudyStore";

const WEEKDAY_KEYS: WeekdayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_MS = 86_400_000;

export interface GenerateStudyPlanInput {
  materials: Material[];
  events: StudyEvent[];
  homeworks: Homework[];
  capacity: DayCapacity;
  planMode: PlanMode;
  todayKey: string;
}

export interface GenerateStudyPlanOutput {
  tasks: StudyTask[];
  warnings: string[];
}

interface PlanItem {
  key: string;
  title: string;
  subject: StudyTask["subject"];
  materialId?: string;
  homeworkId?: string;
  unit?: StudyTask["unit"];
  totalMinutes: number;
  minutesPerUnit?: number;
  targetEndKey: string;
  deadlineKey: string;
  priorityScore: number;
  kind: "homework" | "material";
}

function parseDateKey(key: string): Date {
  return new Date(`${key}T00:00:00`);
}

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDays(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return formatDateKey(d);
}

function diffDays(fromKey: string, toKey: string): number {
  return Math.round((parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime()) / DAY_MS);
}

function getWeekdayKey(dateKey: string): WeekdayKey {
  return WEEKDAY_KEYS[parseDateKey(dateKey).getDay()];
}

function getRawDayCapacity(capacity: DayCapacity, dateKey: string): number {
  const override = capacity.overrides[dateKey];
  if (typeof override === "number") return Math.max(0, override);
  return Math.max(0, capacity.weekdayMinutes[getWeekdayKey(dateKey)] ?? 0);
}

function priorityWeight(priority: "high" | "medium" | "low"): number {
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  return 1;
}

/**
 * 締切日から目標完了日を算出する。
 * minimum: 3日前 / balanced: 7日前
 * todayKey より前の場合は todayKey〜締切当日の範囲に丸める。
 */
function resolveTargetEndKey(deadlineKey: string, todayKey: string, bufferDays: number): string {
  const clampedDeadline = deadlineKey < todayKey ? todayKey : deadlineKey;
  const idealEnd = addDays(clampedDeadline, -bufferDays);
  if (idealEnd < todayKey) return todayKey;

  return idealEnd;
}

export function generateStudyPlan(input: GenerateStudyPlanInput): GenerateStudyPlanOutput {
  const { materials, events, homeworks, capacity, planMode, todayKey } = input;
  const isMin = planMode === "minimum";
  const bufferDays = isMin ? 3 : 7;
  const capRatio = isMin ? 0.75 : 1.0;

  const activeEvents = events.filter((e) => !e.isArchived && e.targetDate >= todayKey).sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const eventMap = new Map(activeEvents.map((e) => [e.id, e]));
  const defaultDeadline = activeEvents[0]?.targetDate ?? addDays(todayKey, isMin ? 14 : 21);
  const items: PlanItem[] = [];

  for (const hw of homeworks) {
    if (hw.isDone || (isMin && hw.priority !== "high")) continue;
    const deadlineKey = hw.dueDate >= todayKey ? hw.dueDate : todayKey;
    items.push({
      key: `hw_${hw.id}`,
      title: `宿題: ${hw.title}${hw.rangeText ? ` (${hw.rangeText})` : ""}`,
      subject: hw.subject,
      materialId: hw.materialId,
      homeworkId: hw.id,
      totalMinutes: Math.max(1, Math.round(hw.estimatedMinutes)),
      targetEndKey: resolveTargetEndKey(deadlineKey, todayKey, bufferDays),
      deadlineKey,
      priorityScore: 100 + priorityWeight(hw.priority) * 10 - Math.min(50, Math.max(0, diffDays(todayKey, deadlineKey))),
      kind: "homework",
    });
  }

  for (const mat of materials) {
    const remaining = Math.max(0, mat.totalAmount - mat.completedAmount);
    if (remaining <= 0 || (isMin && mat.priority !== "high")) continue;
    const nearestEvent = mat.eventIds
      .map((id) => eventMap.get(id))
      .filter((e): e is StudyEvent => Boolean(e))
      .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
    const deadlineKey = nearestEvent?.targetDate ?? defaultDeadline;
    const effectivePriority = nearestEvent?.manualPriority ?? mat.priority;
    items.push({
      key: `mat_${mat.id}`,
      title: mat.name,
      subject: mat.subject,
      materialId: mat.id,
      unit: mat.unit,
      totalMinutes: Math.max(1, Math.round(remaining * mat.minutesPerUnit)),
      minutesPerUnit: mat.minutesPerUnit,
      targetEndKey: resolveTargetEndKey(deadlineKey, todayKey, bufferDays),
      deadlineKey,
      priorityScore: 50 + priorityWeight(effectivePriority) * 10 - Math.min(50, Math.max(0, diffDays(todayKey, deadlineKey))),
      kind: "material",
    });
  }

  items.sort((a, b) => (a.targetEndKey !== b.targetEndKey ? a.targetEndKey.localeCompare(b.targetEndKey) : b.priorityScore - a.priorityScore));

  const capMap = new Map<string, number>();
  const getCap = (d: string) => {
    if (!capMap.has(d)) capMap.set(d, Math.floor(getRawDayCapacity(capacity, d) * capRatio));
    return capMap.get(d) ?? 0;
  };
  const takeCap = (d: string, m: number) => capMap.set(d, Math.max(0, getCap(d) - m));
  const range = (s: string, e: string) => {
    const out: string[] = [];
    for (let i = 0, n = Math.max(0, diffDays(s, e)); i <= n; i++) out.push(addDays(s, i));
    return out;
  };

  const tasks: StudyTask[] = [];
  const warnings: string[] = [];
  let seq = 1;

  const push = (item: PlanItem, date: string, mins: number, isBufferSlot: boolean) => {
    const plannedAmount = item.kind === "material" && item.minutesPerUnit && item.minutesPerUnit > 0 ? Math.max(1, Math.round((mins / item.minutesPerUnit) * 10) / 10) : undefined;
    tasks.push({
      id: `plan_${todayKey}_${seq++}`,
      date,
      title: item.title,
      subject: item.subject,
      materialId: item.materialId,
      homeworkId: item.homeworkId,
      plannedAmount,
      unit: item.unit,
      estimatedMinutes: Math.max(1, Math.round(mins)),
      isCompleted: false,
      isBufferSlot,
    });
  };

  for (const item of items) {
    let left = item.totalMinutes;
    const ideal = range(todayKey, item.targetEndKey);
    const allocate = (dates: string[], asBuf: boolean) => {
      for (const d of dates) {
        if (left <= 0) break;
        const avail = getCap(d);
        if (avail <= 0) continue;
        const alloc = Math.min(left, avail);
        push(item, d, alloc, asBuf || capacity.bufferWeekdays.includes(getWeekdayKey(d)));
        takeCap(d, alloc);
        left -= alloc;
      }
    };
    allocate(
      ideal.filter((d) => !capacity.bufferWeekdays.includes(getWeekdayKey(d))),
      false,
    );
    if (left > 0)
      allocate(
        ideal.filter((d) => capacity.bufferWeekdays.includes(getWeekdayKey(d))),
        true,
      );
    if (left > 0 && item.deadlineKey > item.targetEndKey) {
      allocate(range(addDays(item.targetEndKey, 1), item.deadlineKey), false);
    }
    if (left > 0) warnings.push(`「${item.title}」が約${left}分ぶんキャパから溢れました（締切: ${item.deadlineKey}）。`);
  }

  return { tasks, warnings };
}

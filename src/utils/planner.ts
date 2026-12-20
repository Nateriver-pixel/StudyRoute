import type {
  DayCapacity,
  Homework,
  Material,
  StudyEvent,
  StudyTask,
  Understanding,
} from "../types/schemas";
import type { PlanMode, WeekdayKey } from "../store/useStudyStore";
import { normalizeSubjectName } from "./subjects";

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
const DEFAULT_SECTION_MINUTES = 30;
const MAX_CHUNK_MINUTES = 60;

/**
 * イベント種別ごとの階層優先度（数値が小さいほど高優先）
 * 1. homework: 宿題・提出物
 * 2. mock_exam: 模試（例: 1月の河合模試など）
 * 3. regular_exam: 定期考査（Phase 1〜5の先行度ルールを適用）
 * 4. common_test: 共通テスト・長期ゴール（未指定やその他イベントを含む）
 */
export type EventPriorityLevel = 1 | 2 | 3 | 4;

export const EVENT_PRIORITY = {
  HOMEWORK: 1,
  MOCK_EXAM: 2,
  REGULAR_EXAM: 3,
  COMMON_TEST: 4,
} as const satisfies Record<string, EventPriorityLevel>;

/**
 * StudyEvent の type（および未指定）から階層優先度（1〜4）を解決する。
 */
export function resolveEventPriority(
  event?: StudyEvent | null,
): EventPriorityLevel {
  if (!event) return EVENT_PRIORITY.COMMON_TEST;
  switch (event.type) {
    case "mock":
      return EVENT_PRIORITY.MOCK_EXAM;
    case "exam":
      return EVENT_PRIORITY.REGULAR_EXAM;
    case "admission":
    case "eiken":
    case "vacation_end":
    case "other":
    default:
      return EVENT_PRIORITY.COMMON_TEST;
  }
}

/**
 * 考査先行度 Phase 1〜5（同一イベント内の教科順。数値が小さいほど先行）
 * - Phase 1: 数C
 * - Phase 2: 数IIB探求, 物理基礎, 化学
 * - Phase 3: 生物基礎
 * - Phase 4: 論国, 保健, 古典, 論表
 * - Phase 5: 公共, 英コミュ
 * ※未定義・その他は安全側の中間値（3）にフォールバック
 */
export function resolveExamPhaseRank(rawSubjectName?: string | null): number {
  const normalized = normalizeSubjectName(rawSubjectName);
  switch (normalized) {
    case "数C":
      return 1;
    case "数IIB探求":
    case "物理基礎":
    case "化学":
      return 2;
    case "生物基礎":
      return 3;
    case "論国":
    case "保健":
    case "古典":
    case "論表":
      return 4;
    case "公共":
    case "英コミュ":
      return 5;
    default:
      return 3;
  }
}

/**
 * 単元理解度の順位（ng ＞ shaky ＞ ok ＞ perfect。数値が小さいほど高優先）
 */
export function resolveUnderstandingRank(u?: Understanding): number {
  switch (u) {
    case "ng":
      return 1;
    case "shaky":
      return 2;
    case "ok":
      return 3;
    case "perfect":
      return 4;
    default:
      return 2.5;
  }
}

function understandingWeight(u?: Understanding): number {
  if (u === "ng") return 4;
  if (u === "shaky") return 3;
  if (u === "ok") return 2;
  if (u === "perfect") return 1;
  return 2.5;
}

export interface GenerateStudyPlanInput {
  materials: Material[];
  events: StudyEvent[];
  homeworks: Homework[];
  capacity: DayCapacity;
  planMode: PlanMode;
  todayKey: string;
  startDateKey?: string;
}

export interface GenerateStudyPlanOutput {
  tasks: StudyTask[];
  warnings: string[];
}

export interface ParsedRange {
  prefix: string;
  units: number[];
  originalText: string;
}

/**
 * rangeText（例: P.10-103, P24~45, P26~37、60・61, 1~800 など）から
 * 接頭辞（P.、P、問、No. 等）と数値配列を展開するヘルパー。
 * パースできない場合は null を返す。
 */
export function parseRangeUnits(text: string): ParsedRange | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 先頭の接頭辞（数字および区間記号の手前まで）を抽出
  const match = trimmed.match(/^([^0-9~〜\-ー–—]+)?(.*)$/);
  if (!match) return null;

  const prefix = match[1] ?? "";
  const rawBody = match[2] ?? "";
  if (!rawBody || !/\d/.test(rawBody)) return null;

  // 区間記号前後の空白を詰める（例: "10 - 20" -> "10-20"）
  const normalizedBody = rawBody.replace(/\s*([~〜\-ー–—]|to)\s*/gi, "$1");

  // 区切り文字（カンマ, 読点, 中黒, セミコロン, 空白）で分割
  const rawSegments = normalizedBody.split(/[,、・;\s]+/);
  const units: number[] = [];

  for (const seg of rawSegments) {
    const s = seg.trim();
    if (!s) continue;

    // 区間: 10-20, 10~20, 10〜20, 10ー20, 10to20
    const rangeMatch = s.match(/^(\d+)(?:[~〜\-ー–—]|to)(\d+)$/i);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
      const from = Math.min(start, end);
      const to = Math.max(start, end);
      if (to - from > 50000) return null; // 異常な巨大レンジはパース不可扱い
      for (let u = from; u <= to; u++) {
        units.push(u);
      }
    } else {
      // 単一数値: 10
      const singleMatch = s.match(/^(\d+)$/);
      if (singleMatch) {
        units.push(parseInt(singleMatch[1], 10));
      } else {
        // パースできないトークンが含まれる場合は無理に分割せず null
        return null;
      }
    }
  }

  if (units.length === 0) return null;

  // 重複排除（元の出現順を維持）
  const uniqueUnits: number[] = [];
  const seen = new Set<number>();
  for (const u of units) {
    if (!seen.has(u)) {
      seen.add(u);
      uniqueUnits.push(u);
    }
  }

  return {
    prefix,
    units: uniqueUnits,
    originalText: trimmed,
  };
}

/**
 * MaterialSection の rangeText を優先し、未指定またはパース不可時は
 * startUnit / endUnit（1 <= startUnit <= endUnit）をフォールバックとして展開する。
 */
export function parseSectionRange(
  rangeText?: string,
  startUnit?: number,
  endUnit?: number,
): ParsedRange | null {
  if (rangeText && rangeText.trim()) {
    const parsed = parseRangeUnits(rangeText);
    if (parsed) return parsed;
  }
  if (
    typeof startUnit === "number" &&
    typeof endUnit === "number" &&
    startUnit >= 1 &&
    endUnit >= startUnit
  ) {
    if (endUnit - startUnit > 50000) return null;
    const units: number[] = [];
    for (let u = startUnit; u <= endUnit; u++) {
      units.push(u);
    }
    return {
      prefix: "",
      units,
      originalText: `${startUnit}〜${endUnit}`,
    };
  }
  return null;
}

/**
 * 切り出された単位リストを連続区間ごとにまとめ、接頭辞を付与して整形する。
 * 連番は「〜」、飛び飛びは「、」で接続する。
 * 例: prefix "P.", units [26..37, 60, 61] -> "P.26〜37、60〜61"
 */
export function formatUnitsToRange(
  units: number[],
  prefix: string = "",
): string {
  if (units.length === 0) return "";

  const chunks: string[] = [];
  let start = units[0];
  let prev = units[0];

  for (let i = 1; i < units.length; i++) {
    const cur = units[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      chunks.push(start === prev ? `${start}` : `${start}〜${prev}`);
      start = cur;
      prev = cur;
    }
  }
  chunks.push(start === prev ? `${start}` : `${start}〜${prev}`);

  return `${prefix}${chunks.join("、")}`;
}

interface PlanItem {
  key: string;
  baseTitle: string;
  defaultTitle: string;
  parsedRange: ParsedRange | null;
  subject: StudyTask["subject"];
  materialId?: string;
  sectionId?: string;
  homeworkId?: string;
  unit?: StudyTask["unit"];
  totalMinutes: number;
  minutesPerUnit?: number;
  targetEndKey: string;
  deadlineKey: string;
  priorityScore: number;
  kind: "homework" | "material";
  eventPriority: EventPriorityLevel;
  daysUntilDeadline: number;
  examPhaseRank: number;
  understandingRank: number;
}

interface AllocatedSlot {
  date: string;
  minutes: number;
  isBufferSlot: boolean;
  order: number;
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
  return Math.round(
    (parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime()) / DAY_MS,
  );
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
function resolveTargetEndKey(
  deadlineKey: string,
  todayKey: string,
  bufferDays: number,
): string {
  const clampedDeadline = deadlineKey < todayKey ? todayKey : deadlineKey;
  const idealEnd = addDays(clampedDeadline, -bufferDays);
  if (idealEnd < todayKey) return todayKey;

  return idealEnd;
}

export function generateStudyPlan(
  input: GenerateStudyPlanInput,
): GenerateStudyPlanOutput {
  const {
    materials,
    events,
    homeworks,
    capacity,
    planMode,
    todayKey,
    startDateKey,
  } = input;
  const effectiveStartKey =
    startDateKey && startDateKey > todayKey ? startDateKey : todayKey;
  const isMin = planMode === "minimum";
  const bufferDays = isMin ? 3 : 7;
  const capRatio = isMin ? 0.75 : 1.0;

  const activeEvents = events
    .filter((e) => !e.isArchived && e.targetDate >= effectiveStartKey)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const eventMap = new Map(activeEvents.map((e) => [e.id, e]));
  const defaultDeadline =
    activeEvents[0]?.targetDate ?? addDays(effectiveStartKey, isMin ? 14 : 21);
  const items: PlanItem[] = [];

  for (const hw of homeworks) {
    if (hw.isDone || (isMin && hw.priority !== "high")) continue;
    const deadlineKey =
      hw.dueDate >= effectiveStartKey ? hw.dueDate : effectiveStartKey;
    const linkedMat = hw.materialId
      ? materials.find((m) => m.id === hw.materialId)
      : undefined;
    const examPhaseRank = resolveExamPhaseRank(
      linkedMat?.subjectName ?? linkedMat?.name ?? hw.title,
    );
    const daysUntilDeadline = Math.max(
      0,
      diffDays(effectiveStartKey, deadlineKey),
    );

    const trimmedTitle = hw.title.trim();
    const trimmedRange = hw.rangeText?.trim() ?? "";
    let baseTitle = `宿題: ${trimmedTitle}`;
    if (trimmedRange && baseTitle.endsWith(`(${trimmedRange})`)) {
      baseTitle = baseTitle.slice(0, -`(${trimmedRange})`.length).trim();
    }
    const parsedRange = trimmedRange ? parseRangeUnits(trimmedRange) : null;
    const hasRangeInTitle =
      Boolean(trimmedRange) && trimmedTitle.includes(trimmedRange);
    const defaultTitle =
      trimmedRange && !hasRangeInTitle
        ? `宿題: ${trimmedTitle} (${trimmedRange})`
        : `宿題: ${trimmedTitle}`;

    items.push({
      key: `hw_${hw.id}`,
      baseTitle,
      defaultTitle,
      parsedRange,
      subject: hw.subject,
      materialId: hw.materialId,
      homeworkId: hw.id,
      totalMinutes: Math.max(1, Math.round(hw.estimatedMinutes)),
      targetEndKey: resolveTargetEndKey(
        deadlineKey,
        effectiveStartKey,
        bufferDays,
      ),
      deadlineKey,
      priorityScore:
        100 +
        priorityWeight(hw.priority) * 10 -
        Math.min(50, daysUntilDeadline),
      kind: "homework",
      eventPriority: EVENT_PRIORITY.HOMEWORK,
      daysUntilDeadline,
      examPhaseRank,
      understandingRank: resolveUnderstandingRank(undefined),
    });
  }

  for (const mat of materials) {
    const examSections = mat.sections.filter(
      (s) => s.isExamScope || s.isMiniGoal,
    );
    if (examSections.length > 0) {
      for (const sec of examSections) {
        if (
          isMin &&
          mat.priority !== "high" &&
          sec.understanding !== "ng" &&
          sec.understanding !== "shaky"
        )
          continue;
        const isMiniGoalOnly = !sec.isExamScope && Boolean(sec.isMiniGoal);
        const secEventIds =
          sec.eventIds.length > 0 ? sec.eventIds : mat.eventIds;
        const nearestEvent = secEventIds
          .map((id) => eventMap.get(id))
          .filter((e): e is StudyEvent => Boolean(e))
          .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
        const miniGoalEventDate = sec.miniGoalEventId
          ? eventMap.get(sec.miniGoalEventId)?.targetDate
          : undefined;
        const deadlineKey = isMiniGoalOnly
          ? miniGoalEventDate ||
            sec.miniGoalTargetDate?.trim() ||
            nearestEvent?.targetDate ||
            defaultDeadline
          : (nearestEvent?.targetDate ?? defaultDeadline);
        const effectivePriority = nearestEvent?.manualPriority ?? mat.priority;
        const baseTitle = `${mat.name}: ${sec.title}`;
        const rangeLabel =
          sec.rangeText?.trim() ||
          (sec.startUnit > 0 || sec.endUnit > 0
            ? `${sec.startUnit}〜${sec.endUnit}`
            : "");
        const defaultTitle = `${baseTitle}${rangeLabel ? ` (${rangeLabel})` : ""}`;
        const parsedRange = parseSectionRange(
          sec.rangeText,
          sec.startUnit,
          sec.endUnit,
        );
        const secMinutes =
          typeof sec.estimatedMinutes === "number" &&
          Number.isFinite(sec.estimatedMinutes) &&
          sec.estimatedMinutes > 0
            ? Math.round(sec.estimatedMinutes)
            : DEFAULT_SECTION_MINUTES;
        const daysUntilDeadline = Math.max(
          0,
          diffDays(effectiveStartKey, deadlineKey),
        );
        const eventPriority = isMiniGoalOnly
          ? EVENT_PRIORITY.COMMON_TEST
          : resolveEventPriority(nearestEvent);
        const examPhaseRank = resolveExamPhaseRank(mat.subjectName ?? mat.name);
        const understandingRank = resolveUnderstandingRank(sec.understanding);

        items.push({
          key: `sec_${mat.id}_${sec.id}`,
          baseTitle,
          defaultTitle,
          parsedRange,
          subject: mat.subject,
          materialId: mat.id,
          sectionId: sec.id,
          unit: mat.unit,
          totalMinutes: Math.max(1, secMinutes),
          targetEndKey: resolveTargetEndKey(
            deadlineKey,
            effectiveStartKey,
            bufferDays,
          ),
          deadlineKey,
          priorityScore:
            60 +
            priorityWeight(effectivePriority) * 10 -
            Math.min(50, daysUntilDeadline) +
            understandingWeight(sec.understanding) * 2,
          kind: "material",
          eventPriority,
          daysUntilDeadline,
          examPhaseRank,
          understandingRank,
        });
      }
      continue;
    }

    const remaining = Math.max(0, mat.totalAmount - mat.completedAmount);
    if (remaining <= 0 || (isMin && mat.priority !== "high")) continue;
    const nearestEvent = mat.eventIds
      .map((id) => eventMap.get(id))
      .filter((e): e is StudyEvent => Boolean(e))
      .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
    const deadlineKey = nearestEvent?.targetDate ?? defaultDeadline;
    const effectivePriority = nearestEvent?.manualPriority ?? mat.priority;
    const daysUntilDeadline = Math.max(
      0,
      diffDays(effectiveStartKey, deadlineKey),
    );
    const eventPriority = resolveEventPriority(nearestEvent);
    const examPhaseRank = resolveExamPhaseRank(mat.subjectName ?? mat.name);

    items.push({
      key: `mat_${mat.id}`,
      baseTitle: mat.name,
      defaultTitle: mat.name,
      parsedRange: null,
      subject: mat.subject,
      materialId: mat.id,
      unit: mat.unit,
      totalMinutes: Math.max(1, Math.round(remaining * mat.minutesPerUnit)),
      minutesPerUnit: mat.minutesPerUnit,
      targetEndKey: resolveTargetEndKey(
        deadlineKey,
        effectiveStartKey,
        bufferDays,
      ),
      deadlineKey,
      priorityScore:
        50 +
        priorityWeight(effectivePriority) * 10 -
        Math.min(50, daysUntilDeadline),
      kind: "material",
      eventPriority,
      daysUntilDeadline,
      examPhaseRank,
      understandingRank: resolveUnderstandingRank(undefined),
    });
  }

  // 競合時のソート順:
  // 1. イベント種別の優先度（宿題 ＞ 模試 ＞ 考査 ＞ 共通テスト）
  // 2. 期限の近さ（残り日数）
  // 3. 考査先行度（Phase 1〜5、同一イベント内の教科順）
  // 4. 単元理解度（ng ＞ shaky ＞ ok ＞ perfect）
  items.sort((a, b) => {
    if (a.eventPriority !== b.eventPriority) {
      return a.eventPriority - b.eventPriority;
    }
    if (a.daysUntilDeadline !== b.daysUntilDeadline) {
      return a.daysUntilDeadline - b.daysUntilDeadline;
    }
    if (a.examPhaseRank !== b.examPhaseRank) {
      return a.examPhaseRank - b.examPhaseRank;
    }
    if (a.understandingRank !== b.understandingRank) {
      return a.understandingRank - b.understandingRank;
    }
    return b.priorityScore - a.priorityScore;
  });

  const capMap = new Map<string, number>();
  const getCap = (d: string) => {
    if (!capMap.has(d))
      capMap.set(d, Math.floor(getRawDayCapacity(capacity, d) * capRatio));
    return capMap.get(d) ?? 0;
  };
  const takeCap = (d: string, m: number) =>
    capMap.set(d, Math.max(0, getCap(d) - m));
  const range = (s: string, e: string) => {
    const out: string[] = [];
    for (let i = 0, n = Math.max(0, diffDays(s, e)); i <= n; i++)
      out.push(addDays(s, i));
    return out;
  };

  const tasks: StudyTask[] = [];
  const warnings: string[] = [];
  let seq = 1;

  const dayMinutesMap = new Map<string, number>();
  const daySubjectCountMap = new Map<string, number>();
  const dayHomeworkCountMap = new Map<string, number>();
  const dayMaterialCountMap = new Map<string, number>();

  const incMap = (map: Map<string, number>, key: string, delta = 1) => {
    map.set(key, (map.get(key) ?? 0) + delta);
  };

  for (const item of items) {
    let left = item.totalMinutes;
    const ideal = range(effectiveStartKey, item.targetEndKey);
    const itemSlots: AllocatedSlot[] = [];
    let slotOrder = 0;

    const allocate = (dates: string[], asBuf: boolean) => {
      while (left > 0) {
        const candidates = dates.filter((d) => getCap(d) > 0);
        if (candidates.length === 0) break;

        candidates.sort((a, b) => {
          if (item.homeworkId) {
            const ah = dayHomeworkCountMap.get(`${a}|${item.homeworkId}`) ?? 0;
            const bh = dayHomeworkCountMap.get(`${b}|${item.homeworkId}`) ?? 0;
            if (ah !== bh) return ah - bh;
          }
          if (item.materialId) {
            const am = dayMaterialCountMap.get(`${a}|${item.materialId}`) ?? 0;
            const bm = dayMaterialCountMap.get(`${b}|${item.materialId}`) ?? 0;
            if (am !== bm) return am - bm;
          }
          const as = daySubjectCountMap.get(`${a}|${item.subject}`) ?? 0;
          const bs = daySubjectCountMap.get(`${b}|${item.subject}`) ?? 0;
          if (as !== bs) return as - bs;

          const aMin = dayMinutesMap.get(a) ?? 0;
          const bMin = dayMinutesMap.get(b) ?? 0;
          if (aMin !== bMin) return aMin - bMin;

          return a.localeCompare(b);
        });

        const d = candidates[0];
        const avail = getCap(d);
        const alloc = Math.min(left, avail, MAX_CHUNK_MINUTES);

        itemSlots.push({
          date: d,
          minutes: alloc,
          isBufferSlot:
            asBuf || capacity.bufferWeekdays.includes(getWeekdayKey(d)),
          order: slotOrder++,
        });

        takeCap(d, alloc);
        incMap(dayMinutesMap, d, alloc);
        incMap(daySubjectCountMap, `${d}|${item.subject}`);
        if (item.homeworkId) {
          incMap(dayHomeworkCountMap, `${d}|${item.homeworkId}`);
        }
        if (item.materialId) {
          incMap(dayMaterialCountMap, `${d}|${item.materialId}`);
        }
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
    if (left > 0)
      warnings.push(
        `「${item.defaultTitle}」が約${left}分ぶんキャパから溢れました（締切: ${item.deadlineKey}）。`,
      );

    // 確定したスロットを日付昇順（同日の場合は生成順）にソート
    itemSlots.sort((a, b) => {
      const cmp = a.date.localeCompare(b.date);
      if (cmp !== 0) return cmp;
      return a.order - b.order;
    });

    if (item.parsedRange && item.parsedRange.units.length > 0) {
      const units = item.parsedRange.units;
      const totalAllocatedMinutes = itemSlots.reduce(
        (sum, s) => sum + s.minutes,
        0,
      );
      let cumMinutes = 0;
      let startIdx = 0;

      for (let i = 0; i < itemSlots.length; i++) {
        const slot = itemSlots[i];
        cumMinutes += slot.minutes;
        const isLast = i === itemSlots.length - 1;
        const endIdx =
          isLast || totalAllocatedMinutes === 0
            ? units.length
            : Math.min(
                units.length,
                Math.round((units.length * cumMinutes) / totalAllocatedMinutes),
              );

        const slice = units.slice(startIdx, Math.max(startIdx, endIdx));
        startIdx = Math.max(startIdx, endIdx);

        let title: string;
        let plannedAmount: number | undefined;

        if (slice.length > 0) {
          const rangeStr = formatUnitsToRange(slice, item.parsedRange.prefix);
          title = `${item.baseTitle} (${rangeStr})`;
          plannedAmount = slice.length;
        } else {
          title = item.baseTitle;
          plannedAmount = undefined;
        }

        tasks.push({
          id: `plan_${todayKey}_${seq++}`,
          date: slot.date,
          title,
          subject: item.subject,
          materialId: item.materialId,
          sectionId: item.sectionId,
          homeworkId: item.homeworkId,
          plannedAmount,
          unit: item.unit,
          estimatedMinutes: Math.max(1, Math.round(slot.minutes)),
          isCompleted: false,
          isBufferSlot: slot.isBufferSlot,
        });
      }
    } else {
      for (const slot of itemSlots) {
        const plannedAmount =
          item.kind === "material" &&
          item.minutesPerUnit &&
          item.minutesPerUnit > 0
            ? Math.max(
                1,
                Math.round((slot.minutes / item.minutesPerUnit) * 10) / 10,
              )
            : undefined;

        tasks.push({
          id: `plan_${todayKey}_${seq++}`,
          date: slot.date,
          title: item.defaultTitle,
          subject: item.subject,
          materialId: item.materialId,
          sectionId: item.sectionId,
          homeworkId: item.homeworkId,
          plannedAmount,
          unit: item.unit,
          estimatedMinutes: Math.max(1, Math.round(slot.minutes)),
          isCompleted: false,
          isBufferSlot: slot.isBufferSlot,
        });
      }
    }
  }

  return { tasks, warnings };
}

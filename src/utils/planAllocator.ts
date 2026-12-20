import type { DayCapacity, StudyTask } from "../types/schemas";
import type { WeekdayKey } from "../store/useStudyStore";

export const WEEKDAY_KEYS: WeekdayKey[] = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
];
export const DAY_MS = 86_400_000;
export const MAX_CHUNK_MINUTES = 60;

export function parseDateKey(key: string): Date {
  return new Date(`${key}T00:00:00`);
}

export function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function addDays(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return formatDateKey(d);
}

export function diffDays(fromKey: string, toKey: string): number {
  return Math.round(
    (parseDateKey(toKey).getTime() - parseDateKey(fromKey).getTime()) / DAY_MS,
  );
}

export function getWeekdayKey(dateKey: string): WeekdayKey {
  return WEEKDAY_KEYS[parseDateKey(dateKey).getDay()];
}

export function getRawDayCapacity(
  capacity: DayCapacity,
  dateKey: string,
): number {
  const override = capacity.overrides[dateKey];
  if (typeof override === "number") return Math.max(0, override);
  return Math.max(0, capacity.weekdayMinutes[getWeekdayKey(dateKey)] ?? 0);
}

/**
 * 締切日から目標完了日を算出する。
 * minimum: 3日前 / balanced: 7日前
 * todayKey より前の場合は todayKey〜締切当日の範囲に丸める。
 */
export function resolveTargetEndKey(
  deadlineKey: string,
  todayKey: string,
  bufferDays: number,
): string {
  const clampedDeadline = deadlineKey < todayKey ? todayKey : deadlineKey;
  const idealEnd = addDays(clampedDeadline, -bufferDays);
  if (idealEnd < todayKey) return todayKey;
  return idealEnd;
}

export function getDateRange(startKey: string, endKey: string): string[] {
  const out: string[] = [];
  const n = Math.max(0, diffDays(startKey, endKey));
  for (let i = 0; i <= n; i++) {
    out.push(addDays(startKey, i));
  }
  return out;
}

export interface AllocatableItem {
  key: string;
  totalMinutes: number;
  targetEndKey: string;
  deadlineKey: string;
  subject: StudyTask["subject"];
  materialId?: string;
  sectionId?: string;
  homeworkId?: string;
  unit?: StudyTask["unit"];
  units?: number[];
  prefix?: string;
  minutesPerUnit?: number;
  baseTitle: string;
  defaultTitle: string;
  kind: "homework" | "material" | "section" | "mini_goal";
  isMiniGoal?: boolean;
}

export interface AllocatedSlot {
  date: string;
  minutes: number;
  isBufferSlot: boolean;
  order: number;
  units?: number[];
}

export interface ItemAllocationResult {
  item: AllocatableItem;
  slots: AllocatedSlot[];
  allocatedMinutes: number;
  unallocatedMinutes: number;
  unallocatedUnits: number[];
}

export interface AllocatorOptions {
  capacity: DayCapacity;
  effectiveStartKey: string;
  capRatio: number;
}

/**
 * 複数アイテムのキャパシティ配分、負荷分散、スロット確保、溢れ分抽出を行う。
 */
export function allocateStudyPlanSlots(
  items: AllocatableItem[],
  options: AllocatorOptions,
): ItemAllocationResult[] {
  const { capacity, effectiveStartKey, capRatio } = options;

  const capMap = new Map<string, number>();
  const getCap = (d: string) => {
    if (!capMap.has(d)) {
      capMap.set(d, Math.floor(getRawDayCapacity(capacity, d) * capRatio));
    }
    return capMap.get(d) ?? 0;
  };
  const takeCap = (d: string, m: number) => {
    capMap.set(d, Math.max(0, getCap(d) - m));
  };

  const dayMinutesMap = new Map<string, number>();
  const daySubjectCountMap = new Map<string, number>();
  const dayHomeworkCountMap = new Map<string, number>();
  const dayMaterialCountMap = new Map<string, number>();

  const incMap = (map: Map<string, number>, key: string, delta = 1) => {
    map.set(key, (map.get(key) ?? 0) + delta);
  };

  const results: ItemAllocationResult[] = [];

  for (const item of items) {
    let left = item.totalMinutes;
    const ideal = getDateRange(effectiveStartKey, item.targetEndKey);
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

    // Phase 1: 理想期間内の非バッファ日
    allocate(
      ideal.filter((d) => !capacity.bufferWeekdays.includes(getWeekdayKey(d))),
      false,
    );

    // Phase 2: 理想期間内のバッファ日
    if (left > 0) {
      allocate(
        ideal.filter((d) => capacity.bufferWeekdays.includes(getWeekdayKey(d))),
        true,
      );
    }

    // Phase 3: 理想終了日翌日〜締切当日
    if (left > 0 && item.deadlineKey > item.targetEndKey) {
      allocate(
        getDateRange(addDays(item.targetEndKey, 1), item.deadlineKey),
        false,
      );
    }

    // 確定したスロットを日付昇順（同日の場合は生成順）にソート
    itemSlots.sort((a, b) => {
      const cmp = a.date.localeCompare(b.date);
      if (cmp !== 0) return cmp;
      return a.order - b.order;
    });

    const allocatedMinutes = itemSlots.reduce((sum, s) => sum + s.minutes, 0);
    const unallocatedMinutes = Math.max(
      0,
      item.totalMinutes - allocatedMinutes,
    );

    // ユニットの割り当てと溢れ分の分離
    const itemUnits = item.units ?? [];
    let unallocatedUnits: number[] = [];

    if (itemUnits.length > 0) {
      // 確保できた時間比率に応じて消化可能なユニット数を決定
      const allocableUnitsCount =
        item.totalMinutes > 0
          ? Math.min(
              itemUnits.length,
              Math.round(
                (itemUnits.length * allocatedMinutes) / item.totalMinutes,
              ),
            )
          : 0;

      const allocatedUnits = itemUnits.slice(0, allocableUnitsCount);
      unallocatedUnits = itemUnits.slice(allocableUnitsCount);

      // 各スロットに消化ユニットを均等・比例配分
      let startIdx = 0;
      let cumMinutes = 0;

      for (let i = 0; i < itemSlots.length; i++) {
        const slot = itemSlots[i];
        cumMinutes += slot.minutes;
        const isLast = i === itemSlots.length - 1;
        const endIdx =
          isLast || allocatedMinutes === 0
            ? allocatedUnits.length
            : Math.min(
                allocatedUnits.length,
                Math.round(
                  (allocatedUnits.length * cumMinutes) / allocatedMinutes,
                ),
              );

        const slice = allocatedUnits.slice(
          startIdx,
          Math.max(startIdx, endIdx),
        );
        startIdx = Math.max(startIdx, endIdx);
        slot.units = slice;
      }
    }

    results.push({
      item,
      slots: itemSlots,
      allocatedMinutes,
      unallocatedMinutes,
      unallocatedUnits,
    });
  }

  return results;
}

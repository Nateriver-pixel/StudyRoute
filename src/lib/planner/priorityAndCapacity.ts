// src/lib/planner/priorityAndCapacity.ts
import {
  CATEGORY_TIER,
  PLANNER_DEFAULTS,
  type DayCapacitySlot,
  type PlanChunk,
  type PlanUnderstanding,
} from "./types";

/**
 * 単元理解度の優先順位（ng ＞ shaky ＞ 未設定 ＞ ok ＞ perfect。数値が小さいほど高優先）
 */
export function resolveUnderstandingRank(
  understanding?: PlanUnderstanding,
): number {
  switch (understanding) {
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

/**
 * 完全タイブレーク順序（Canonical Comparator）
 * 1. effectiveTier ASC (T0 -> T1 -> T3 -> T4 -> T5)
 *   ※ ただし T0(fixed) 以外のとき、isPriorityBoosted が指定されているチャンクは最優先で先行させる
 * 2. deadlineDate ASC (締切が早い順、締切なしは最後)
 * 3. hasPairLink DESC (セット課題＝linkedHomeworkIdを持つインプットおよびペア紐づきのある宿題を単体タスクより優先)
 * 4. subjectWeight DESC (英数100 -> 物化70 -> 生50 -> 国40 -> 他20)
 * 5. understandingRank ASC (ng -> shaky -> 未設定 -> ok -> perfect)
 * 6. materialId ASC
 * 7. startUnit ASC
 * 8. chunkIndex ASC
 */
export function comparePlanChunks(a: PlanChunk, b: PlanChunk): number {
  const aIsFixed = a.effectiveTier === CATEGORY_TIER.fixed;
  const bIsFixed = b.effectiveTier === CATEGORY_TIER.fixed;
  if (aIsFixed !== bIsFixed) {
    return aIsFixed ? -1 : 1;
  }

  const aBoost = a.isPriorityBoosted ? 1 : 0;
  const bBoost = b.isPriorityBoosted ? 1 : 0;
  if (aBoost !== bBoost) {
    return bBoost - aBoost;
  }

  if (a.effectiveTier !== b.effectiveTier) {
    return a.effectiveTier - b.effectiveTier;
  }

  const aDeadline = a.deadlineDate ?? "9999-12-31";
  const bDeadline = b.deadlineDate ?? "9999-12-31";
  if (aDeadline !== bDeadline) {
    return aDeadline.localeCompare(bDeadline);
  }

  const aPaired = a.hasPairLink ? 1 : 0;
  const bPaired = b.hasPairLink ? 1 : 0;
  if (aPaired !== bPaired) {
    return bPaired - aPaired;
  }

  if (a.subjectWeight !== b.subjectWeight) {
    return b.subjectWeight - a.subjectWeight;
  }

  const aUnderstanding = resolveUnderstandingRank(a.understanding);
  const bUnderstanding = resolveUnderstandingRank(b.understanding);
  if (aUnderstanding !== bUnderstanding) {
    return aUnderstanding - bUnderstanding;
  }

  const matCmp = a.materialId.localeCompare(b.materialId);
  if (matCmp !== 0) {
    return matCmp;
  }

  if (a.startUnit !== b.startUnit) {
    return a.startUnit - b.startUnit;
  }

  return a.chunkIndex - b.chunkIndex;
}

/**
 * チャンク配列を決定論的順序でソートして返す（非破壊）
 */
export function sortPlanChunks(chunks: PlanChunk[]): PlanChunk[] {
  return [...chunks].sort(comparePlanChunks);
}

/**
 * 日別上限からバッファ枠（15%）を天引きし、通常配分の上限を算出する
 * 例: rawMaxMinutes = 390, bufferRatio = 0.15
 * -> bufferMinutes = 60 (5分単位切り上げ相当), usable = 330
 */
export function computeBufferMinutes(
  rawMaxMinutes: number,
  bufferRatio: number = PLANNER_DEFAULTS.bufferRatio,
): number {
  if (rawMaxMinutes <= 0) return 0;
  const rawBuffer = rawMaxMinutes * bufferRatio;
  // 5分単位で切り上げ（390 * 0.15 = 58.5 -> 60分、残り330分）
  const step = PLANNER_DEFAULTS.roundStepMinutes;
  return Math.min(rawMaxMinutes, Math.ceil(rawBuffer / step) * step);
}

/**
 * 日別容量マップ（Capacity Map）を構築する
 * バッファ枠（15%）と T0（固定・復習枠）を先に天引きする
 */
export function buildCapacityMap(params: {
  dates: string[];
  getRawMaxMinutes: (date: string) => number;
  fixedMinutesByDate?: Record<string, number>;
  bufferRatio?: number;
}): Record<string, DayCapacitySlot> {
  const {
    dates,
    getRawMaxMinutes,
    fixedMinutesByDate = {},
    bufferRatio = PLANNER_DEFAULTS.bufferRatio,
  } = params;

  const capacityMap: Record<string, DayCapacitySlot> = {};

  for (const date of dates) {
    const rawMaxMinutes = Math.max(0, Math.floor(getRawMaxMinutes(date)));
    const bufferMinutes = computeBufferMinutes(rawMaxMinutes, bufferRatio);
    const fixedMinutes = Math.max(0, Math.floor(fixedMinutesByDate[date] ?? 0));
    const usableMinutes = Math.max(
      0,
      rawMaxMinutes - bufferMinutes - fixedMinutes,
    );

    capacityMap[date] = {
      date,
      rawMaxMinutes,
      bufferMinutes,
      fixedMinutes,
      usableMinutes,
      assignedMinutes: 0,
      subjectMinutes: {},
    };
  }

  return capacityMap;
}

/**
 * 科目分散キャップ判定
 * 同日・同教科の上限は日別通常容量の50%まで（T0 固定枠のみ例外解除）
 * 第1パスでは T1・T2 も基本制約として適用し、締切内に他に入れる日がない第2パスで ignoreSubjectCap: true により緩和する
 */
export function canFitSubjectCap(
  slot: DayCapacitySlot,
  chunk: PlanChunk,
  subjectCapRatio: number = PLANNER_DEFAULTS.subjectDailyCapRatio,
): boolean {
  // T0(fixed) のみ例外解除
  if (chunk.effectiveTier === CATEGORY_TIER.fixed) {
    return true;
  }

  const baseCap = Math.max(0, slot.usableMinutes);
  const maxForSubject = Math.floor(baseCap * subjectCapRatio);
  const currentForSubject = slot.subjectMinutes[chunk.subject] ?? 0;

  return currentForSubject + chunk.estimatedMinutes <= maxForSubject;
}

/**
 * 指定された日にチャンクを配置できるか（空き容量チェック）
 */
export function canFitCapacity(
  slot: DayCapacitySlot,
  minutes: number,
): boolean {
  return slot.assignedMinutes + minutes <= slot.usableMinutes;
}

/**
 * 容量マップにチャンク分の時間を計上する
 */
export function consumeCapacity(slot: DayCapacitySlot, chunk: PlanChunk): void {
  slot.assignedMinutes += chunk.estimatedMinutes;
  slot.subjectMinutes[chunk.subject] =
    (slot.subjectMinutes[chunk.subject] ?? 0) + chunk.estimatedMinutes;
}

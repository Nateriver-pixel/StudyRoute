// src/lib/planner/evaluator.ts
import {
  CATEGORY_TIER,
  PLANNER_DEFAULTS,
  type AllocatedTask,
  type DayCapacitySlot,
  type UnscheduledChunk,
} from "./types";

export interface ScoreBreakdown {
  total: number;
  unscheduledPenalty: number;
  overflowPenalty: number;
  pairSplitPenalty: number;
  homeworkLatePenalty: number;
  materialClusterPenalty: number;
  subjectImbalancePenalty: number;
  loadVariancePenalty: number;
  understandingPriorityPenalty: number;
}

export interface EvaluateScheduleInput {
  tasks: AllocatedTask[];
  unscheduled: UnscheduledChunk[];
  capacitySummary: Record<string, DayCapacitySlot>;
  sortedDates: string[];
  /** paired_input の itemId -> linkedHomeworkId */
  linkedHomeworkByItemId?: Map<string, string>;
  /** frontload_before_homework チャンクの上限日（対応宿題の配置日） */
  frontloadMaxDateByChunkId?: Map<string, string>;
  /** itemId -> deadlineDate */
  deadlineByItemId?: Map<string, string>;
  /** 宿題の早期完了目標（締切の何日前までか） */
  homeworkEarlyFinishDays?: number;
}

const WEIGHTS = {
  unscheduledPerChunk: 10000,
  overflowPerMinute: 100,
  pairSplitPerTask: 500,
  homeworkLatePerTask: 400,
  materialClusterBase: 200,
  subjectImbalancePerMinute: 10,
  loadVarianceScale: 500,
  understandingNgPerDay: 12,
  understandingShakyPerDay: 6,
} as const;

export function evaluateSchedule(input: EvaluateScheduleInput): ScoreBreakdown {
  const {
    tasks,
    unscheduled,
    capacitySummary,
    sortedDates,
    linkedHomeworkByItemId = new Map<string, string>(),
    frontloadMaxDateByChunkId = new Map<string, string>(),
    deadlineByItemId = new Map<string, string>(),
    homeworkEarlyFinishDays = 2,
  } = input;

  // 1. 未配置ペナルティ
  const unscheduledPenalty = unscheduled.length * WEIGHTS.unscheduledPerChunk;

  // 2. 日別集計（容量超過・教科偏り・負荷バラつき）
  let overflowPenalty = 0;
  let subjectImbalancePenalty = 0;
  const utilizations: number[] = [];

  for (const date of sortedDates) {
    const slot = capacitySummary[date];
    if (!slot) continue;

    if (slot.assignedMinutes > slot.usableMinutes) {
      overflowPenalty +=
        (slot.assignedMinutes - slot.usableMinutes) * WEIGHTS.overflowPerMinute;
    }

    if (slot.usableMinutes > 0) {
      utilizations.push(slot.assignedMinutes / slot.usableMinutes);
    }

    const subjectCap = Math.floor(
      slot.usableMinutes * PLANNER_DEFAULTS.subjectDailyCapRatio,
    );
    // T0 (fixed) を除いた教科別合計で判定
    const nonFixedBySubject = new Map<string, number>();
    for (const task of tasks) {
      if (task.date !== date || task.effectiveTier === CATEGORY_TIER.fixed) {
        continue;
      }
      nonFixedBySubject.set(
        task.subject,
        (nonFixedBySubject.get(task.subject) ?? 0) + task.estimatedMinutes,
      );
    }
    for (const minutes of nonFixedBySubject.values()) {
      if (minutes > subjectCap) {
        subjectImbalancePenalty +=
          (minutes - subjectCap) * WEIGHTS.subjectImbalancePerMinute;
      }
    }
  }

  // 3. 負荷バラつき（稼働率の分散）
  let loadVariancePenalty = 0;
  if (utilizations.length > 1) {
    const mean =
      utilizations.reduce((sum, u) => sum + u, 0) / utilizations.length;
    const variance =
      utilizations.reduce((sum, u) => sum + (u - mean) ** 2, 0) /
      utilizations.length;
    loadVariancePenalty = Math.round(variance * WEIGHTS.loadVarianceScale);
  }

  // 4. 同一教材の固まり（2コマ目以降を2乗ペナルティ）
  const materialCountsByDate = new Map<string, number>();
  for (const task of tasks) {
    const key = `${task.date}__${task.materialId}`;
    materialCountsByDate.set(key, (materialCountsByDate.get(key) ?? 0) + 1);
  }
  let materialClusterPenalty = 0;
  for (const count of materialCountsByDate.values()) {
    if (count > 1) {
      materialClusterPenalty += WEIGHTS.materialClusterBase * (count - 1) ** 2;
    }
  }

  // 5. 宿題の締切ギリギリ配置ペナルティ
  let homeworkLatePenalty = 0;
  for (const task of tasks) {
    if (task.category !== "homework") continue;
    const deadline = deadlineByItemId.get(task.itemId);
    if (!deadline) continue;
    const windowDates = sortedDates.filter((d) => d <= deadline);
    if (windowDates.length <= homeworkEarlyFinishDays) continue;
    const earlyGoalDate =
      windowDates[windowDates.length - 1 - homeworkEarlyFinishDays];
    if (task.date > earlyGoalDate) {
      homeworkLatePenalty += WEIGHTS.homeworkLatePerTask;
    }
  }

  // 6. ペア分離ペナルティ（paired_input と同じ日に紐づく homework がない）
  let pairSplitPenalty = 0;
  const homeworkDatesById = new Map<string, Set<string>>();
  for (const task of tasks) {
    if (task.category !== "homework") continue;
    const keys = [task.itemId];
    if (task.homeworkId && task.homeworkId !== task.itemId) {
      keys.push(task.homeworkId);
    }
    for (const key of keys) {
      const set = homeworkDatesById.get(key) ?? new Set<string>();
      set.add(task.date);
      homeworkDatesById.set(key, set);
    }
  }
  for (const task of tasks) {
    if (task.category !== "paired_input") continue;
    const frontloadMaxDate = frontloadMaxDateByChunkId.get(task.chunkId);
    if (frontloadMaxDate) {
      // 前倒しモードでは宿題配置日より後に置かれた場合のみペナルティ
      if (task.date > frontloadMaxDate) {
        pairSplitPenalty += WEIGHTS.pairSplitPerTask;
      }
      continue;
    }
    const linkedHwId = linkedHomeworkByItemId.get(task.itemId);
    if (!linkedHwId) continue;
    const hwDates = homeworkDatesById.get(linkedHwId);
    if (!hwDates || hwDates.size === 0) continue;
    if (!hwDates.has(task.date)) {
      pairSplitPenalty += WEIGHTS.pairSplitPerTask;
    }
  }

  // 7. 理解度が低い単元（ng / shaky）が後ろの日付に置かれるペナルティ
  const dateIndexMap = new Map<string, number>();
  sortedDates.forEach((d, idx) => dateIndexMap.set(d, idx));
  let understandingPriorityPenalty = 0;
  for (const task of tasks) {
    const dayIdx = dateIndexMap.get(task.date) ?? 0;
    if (task.understanding === "ng") {
      understandingPriorityPenalty += dayIdx * WEIGHTS.understandingNgPerDay;
    } else if (task.understanding === "shaky") {
      understandingPriorityPenalty += dayIdx * WEIGHTS.understandingShakyPerDay;
    }
  }

  const total =
    unscheduledPenalty +
    overflowPenalty +
    pairSplitPenalty +
    homeworkLatePenalty +
    materialClusterPenalty +
    subjectImbalancePenalty +
    loadVariancePenalty +
    understandingPriorityPenalty;

  return {
    total,
    unscheduledPenalty,
    overflowPenalty,
    pairSplitPenalty,
    homeworkLatePenalty,
    materialClusterPenalty,
    subjectImbalancePenalty,
    loadVariancePenalty,
    understandingPriorityPenalty,
  };
}

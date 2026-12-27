// src/lib/planner/index.ts
// 決定論的TS配分エンジン（src/lib/planner）の公開エントリーポイント

export {
  CATEGORY_TIER,
  SUBJECT_WEIGHT,
  PLANNER_DEFAULTS,
  type PlanCategory,
  type TierValue,
  type LinkMode,
  type DiagnosticCode,
  type PlanDiagnostic,
  type TaskRating,
  type TaskFeedback,
  type PlannerInputItem,
  type PlanPriorityBoosts,
  type PlanChunk,
  type DayCapacitySlot,
  type AllocatedTask,
  type UnscheduledChunk,
  type AllocateScheduleOutput,
} from "./types";

export {
  ceilToStepMinutes,
  sanitizeTitle,
  updatePaceFactor,
  getSubjectWeight,
  resolveEffectiveTier,
  buildPlanChunks,
} from "./chunker";

export {
  comparePlanChunks,
  sortPlanChunks,
  computeBufferMinutes,
  buildCapacityMap,
  canFitSubjectCap,
  canFitCapacity,
  consumeCapacity,
} from "./priorityAndCapacity";

export { allocateSchedule, type AllocateScheduleInput } from "./planAllocator";

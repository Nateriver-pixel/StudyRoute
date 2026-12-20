import type {
  DayCapacity,
  Homework,
  Material,
  StudyEvent,
  StudyTask,
  Understanding,
} from "../types/schemas";
import type { PlanMode } from "../store/useStudyStore";
import { normalizeSubjectName } from "./subjects";
import {
  parseRangeUnits,
  parseSectionRange,
  formatUnitsToRange,
  resolveMaxUnitsPerSlot,
  type ParsedRange,
} from "./rangeParser";
import {
  allocateStudyPlanSlots,
  resolveTargetEndKey,
  diffDays,
  addDays,
  type AllocatableItem,
} from "./planAllocator";

// re-export range parser utilities for backwards compatibility
export {
  parseRangeUnits,
  parseSectionRange,
  formatUnitsToRange,
  type ParsedRange,
};

const DEFAULT_SECTION_MINUTES = 30;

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

function priorityWeight(priority: "high" | "medium" | "low"): number {
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  return 1;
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
}

export interface GenerateStudyPlanOutput {
  tasks: StudyTask[];
  warnings: string[];
  unallocated: UnallocatedItem[];
}

interface InternalPlanItem extends AllocatableItem {
  parentKey: string;
  chunkIndex: number;
  priorityScore: number;
  eventPriority: EventPriorityLevel;
  daysUntilDeadline: number;
  examPhaseRank: number;
  understandingRank: number;
}

/**
 * ユニット配列を指定の最大ユニット数で分割し、時間を按分する
 */
function splitUnitsIntoChunks(
  units: number[],
  maxUnits: number,
  totalMinutes: number,
): { unitsChunk: number[]; chunkMinutes: number }[] {
  if (units.length <= maxUnits) {
    return [{ unitsChunk: units, chunkMinutes: totalMinutes }];
  }
  const chunks: { unitsChunk: number[]; chunkMinutes: number }[] = [];
  const numChunks = Math.ceil(units.length / maxUnits);
  let remainingMinutes = totalMinutes;
  let startIdx = 0;

  for (let c = 0; c < numChunks; c++) {
    const isLast = c === numChunks - 1;
    const endIdx = isLast
      ? units.length
      : Math.min(units.length, startIdx + maxUnits);
    const slice = units.slice(startIdx, endIdx);
    startIdx = endIdx;

    let chunkMin = isLast
      ? remainingMinutes
      : Math.max(1, Math.round((totalMinutes * slice.length) / units.length));
    chunkMin = Math.min(chunkMin, remainingMinutes);
    remainingMinutes -= chunkMin;

    chunks.push({ unitsChunk: slice, chunkMinutes: Math.max(1, chunkMin) });
  }

  return chunks;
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

  const internalItems: InternalPlanItem[] = [];

  // --- 1. 宿題 (Homework) ---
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

    // 時間設定: ユーザー指定があれば尊重、なければユニットから補完
    const userMinutes =
      typeof hw.estimatedMinutes === "number" && hw.estimatedMinutes > 0
        ? Math.round(hw.estimatedMinutes)
        : 0;
    let hwMinutes = userMinutes;
    if (hwMinutes <= 0) {
      if (parsedRange && parsedRange.units.length > 0) {
        const mpu =
          linkedMat?.minutesPerUnit || (linkedMat?.unit === "word" ? 0.5 : 2);
        hwMinutes = Math.max(15, Math.round(parsedRange.units.length * mpu));
      } else {
        hwMinutes = DEFAULT_SECTION_MINUTES;
      }
    }

    const maxUnits = resolveMaxUnitsPerSlot(
      linkedMat?.unit,
      parsedRange?.prefix,
    );
    const units = parsedRange?.units ?? [];

    if (units.length > maxUnits) {
      // チャンク分割
      const chunks = splitUnitsIntoChunks(units, maxUnits, hwMinutes);
      for (let ci = 0; ci < chunks.length; ci++) {
        const { unitsChunk, chunkMinutes } = chunks[ci];
        const chunkRangeStr = formatUnitsToRange(
          unitsChunk,
          parsedRange?.prefix,
        );
        const chunkDefaultTitle = `${baseTitle} (${chunkRangeStr})`;

        internalItems.push({
          key: `hw_${hw.id}_c${ci}`,
          parentKey: `hw_${hw.id}`,
          chunkIndex: ci,
          baseTitle,
          defaultTitle: chunkDefaultTitle,
          totalMinutes: chunkMinutes,
          targetEndKey: resolveTargetEndKey(
            deadlineKey,
            effectiveStartKey,
            bufferDays,
          ),
          deadlineKey,
          subject: hw.subject,
          materialId: hw.materialId,
          homeworkId: hw.id,
          unit: linkedMat?.unit,
          units: unitsChunk,
          prefix: parsedRange?.prefix,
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
    } else {
      const hasRangeInTitle =
        Boolean(trimmedRange) && trimmedTitle.includes(trimmedRange);
      const defaultTitle =
        trimmedRange && !hasRangeInTitle
          ? `宿題: ${trimmedTitle} (${trimmedRange})`
          : `宿題: ${trimmedTitle}`;

      internalItems.push({
        key: `hw_${hw.id}`,
        parentKey: `hw_${hw.id}`,
        chunkIndex: 0,
        baseTitle,
        defaultTitle,
        totalMinutes: Math.max(1, hwMinutes),
        targetEndKey: resolveTargetEndKey(
          deadlineKey,
          effectiveStartKey,
          bufferDays,
        ),
        deadlineKey,
        subject: hw.subject,
        materialId: hw.materialId,
        homeworkId: hw.id,
        unit: linkedMat?.unit,
        units: units.length > 0 ? units : undefined,
        prefix: parsedRange?.prefix,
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
  }
  // --- 2. 教材セクション (MaterialSection) ---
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
        ) {
          continue;
        }

        const rawTitle = sec.title?.trim() ?? "";
        const rangeLabel =
          sec.rangeText?.trim() ||
          (sec.startUnit > 0 || sec.endUnit > 0
            ? `${sec.startUnit}〜${sec.endUnit}`
            : "");
        const parsedRange = parseSectionRange(
          sec.rangeText,
          sec.startUnit,
          sec.endUnit,
        );
        const isGenericTitle =
          !rawTitle ||
          rawTitle === "ミニ目標" ||
          rawTitle === "目標" ||
          rawTitle === "セクション";
        const hasValidEstimatedMinutes =
          typeof sec.estimatedMinutes === "number" && sec.estimatedMinutes > 0;

        // タイトルや範囲が空の無意味なセクションはスキップ
        if (
          isGenericTitle &&
          !rangeLabel &&
          !parsedRange &&
          !hasValidEstimatedMinutes &&
          !sec.memo?.trim()
        ) {
          continue;
        }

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

        // タイトルの具体化
        const trimmedMatName = mat.name.trim();
        const isMatNameGeneric =
          trimmedMatName === "ミニ目標" ||
          trimmedMatName === "目標" ||
          trimmedMatName === "セクション";
        const isSameName = trimmedMatName === rawTitle;

        let baseTitle: string;
        if (!isGenericTitle) {
          if (isSameName || isMatNameGeneric) {
            baseTitle = rawTitle;
          } else {
            baseTitle = `${mat.name}: ${rawTitle}`;
          }
        } else if (parsedRange) {
          baseTitle = `${mat.name}: ${formatUnitsToRange(parsedRange.units, parsedRange.prefix)}`;
        } else if (rangeLabel) {
          baseTitle = `${mat.name}: ${rangeLabel}`;
        } else if (sec.memo?.trim()) {
          baseTitle = `${mat.name}: ${sec.memo.trim()}`;
        } else {
          baseTitle = `${mat.name}の学習`;
        }

        // 時間設定: ユーザー指定があれば尊重、なければユニットから補完
        let secMinutes = hasValidEstimatedMinutes
          ? Math.round(sec.estimatedMinutes!)
          : 0;
        if (secMinutes <= 0) {
          if (parsedRange && parsedRange.units.length > 0) {
            const mpu =
              sec.minutesPerUnit ||
              mat.minutesPerUnit ||
              (mat.unit === "word" ? 0.5 : 2);
            secMinutes = Math.max(
              15,
              Math.round(parsedRange.units.length * mpu),
            );
          } else if (sec.unitCount && sec.minutesPerUnit) {
            secMinutes = Math.max(
              15,
              Math.round(sec.unitCount * sec.minutesPerUnit),
            );
          } else {
            secMinutes = DEFAULT_SECTION_MINUTES;
          }
        }

        const daysUntilDeadline = Math.max(
          0,
          diffDays(effectiveStartKey, deadlineKey),
        );
        const eventPriority = isMiniGoalOnly
          ? EVENT_PRIORITY.COMMON_TEST
          : resolveEventPriority(nearestEvent);
        const examPhaseRank = resolveExamPhaseRank(mat.subjectName ?? mat.name);
        const understandingRank = resolveUnderstandingRank(sec.understanding);
        const kind = isMiniGoalOnly
          ? ("mini_goal" as const)
          : ("section" as const);

        const maxUnits = resolveMaxUnitsPerSlot(mat.unit, parsedRange?.prefix);
        const units = parsedRange?.units ?? [];
        if (units.length > maxUnits) {
          // チャンク分割
          const chunks = splitUnitsIntoChunks(units, maxUnits, secMinutes);
          for (let ci = 0; ci < chunks.length; ci++) {
            const { unitsChunk, chunkMinutes } = chunks[ci];
            const chunkRangeStr = formatUnitsToRange(
              unitsChunk,
              parsedRange?.prefix,
            );
            const chunkDefaultTitle = `${baseTitle} (${chunkRangeStr})`;

            internalItems.push({
              key: `sec_${mat.id}_${sec.id}_c${ci}`,
              parentKey: `sec_${mat.id}_${sec.id}`,
              chunkIndex: ci,
              baseTitle,
              defaultTitle: chunkDefaultTitle,
              totalMinutes: chunkMinutes,
              targetEndKey: resolveTargetEndKey(
                deadlineKey,
                effectiveStartKey,
                bufferDays,
              ),
              deadlineKey,
              subject: mat.subject,
              materialId: mat.id,
              sectionId: sec.id,
              unit: mat.unit,
              units: unitsChunk,
              prefix: parsedRange?.prefix,
              priorityScore:
                60 +
                priorityWeight(effectivePriority) * 10 -
                Math.min(50, daysUntilDeadline) +
                understandingWeight(sec.understanding) * 2,
              kind,
              isMiniGoal: sec.isMiniGoal,
              eventPriority,
              daysUntilDeadline,
              examPhaseRank,
              understandingRank,
            });
          }
        } else {
          const defaultTitle =
            rangeLabel && !baseTitle.includes(rangeLabel)
              ? `${baseTitle} (${rangeLabel})`
              : baseTitle;

          internalItems.push({
            key: `sec_${mat.id}_${sec.id}`,
            parentKey: `sec_${mat.id}_${sec.id}`,
            chunkIndex: 0,
            baseTitle,
            defaultTitle,
            totalMinutes: Math.max(1, secMinutes),
            targetEndKey: resolveTargetEndKey(
              deadlineKey,
              effectiveStartKey,
              bufferDays,
            ),
            deadlineKey,
            subject: mat.subject,
            materialId: mat.id,
            sectionId: sec.id,
            unit: mat.unit,
            units: units.length > 0 ? units : undefined,
            prefix: parsedRange?.prefix,
            priorityScore:
              60 +
              priorityWeight(effectivePriority) * 10 -
              Math.min(50, daysUntilDeadline) +
              understandingWeight(sec.understanding) * 2,
            kind,
            isMiniGoal: sec.isMiniGoal,
            eventPriority,
            daysUntilDeadline,
            examPhaseRank,
            understandingRank,
          });
        }
      }
      continue;
    }

    // --- 3. 教材本体（セクションなし） ---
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

    internalItems.push({
      key: `mat_${mat.id}`,
      parentKey: `mat_${mat.id}`,
      chunkIndex: 0,
      baseTitle: mat.name,
      defaultTitle: mat.name,
      totalMinutes: Math.max(1, Math.round(remaining * mat.minutesPerUnit)),
      minutesPerUnit: mat.minutesPerUnit,
      targetEndKey: resolveTargetEndKey(
        deadlineKey,
        effectiveStartKey,
        bufferDays,
      ),
      deadlineKey,
      subject: mat.subject,
      materialId: mat.id,
      unit: mat.unit,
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

  // --- ソート ---
  // 1. 同一親のチャンク同士は chunkIndex 昇順
  // 2. イベント種別の優先度（宿題 ＞ 模試 ＞ 考査 ＞ 共通テスト）
  // 3. 期限の近さ（残り日数）
  // 4. 考査先行度（Phase 1〜5、同一イベント内の教科順）
  // 5. 単元理解度（ng ＞ shaky ＞ ok ＞ perfect）
  // 6. priorityScore
  internalItems.sort((a, b) => {
    if (a.parentKey === b.parentKey) {
      return a.chunkIndex - b.chunkIndex;
    }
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

  // --- スロット配分の実行 ---
  const allocationResults = allocateStudyPlanSlots(internalItems, {
    capacity,
    effectiveStartKey,
    capRatio,
  });

  // --- 最終タスク生成と溢れ分集約 ---
  const tasks: StudyTask[] = [];
  let seq = 1;

  // 親アイテムごとの溢れ分集約用マップ
  const parentOverflowMap = new Map<
    string,
    {
      item: InternalPlanItem;
      totalMinutes: number;
      allocatedMinutes: number;
      unallocatedMinutes: number;
      unallocatedUnits: number[];
    }
  >();

  for (let i = 0; i < allocationResults.length; i++) {
    const res = allocationResults[i];
    const internalItem = internalItems[i];
    const {
      item,
      slots,
      allocatedMinutes,
      unallocatedMinutes,
      unallocatedUnits,
    } = res;

    // タスクの組み立て
    for (const slot of slots) {
      let title: string;
      let plannedAmount: number | undefined;

      if (slot.units && slot.units.length > 0) {
        const rangeStr = formatUnitsToRange(slot.units, item.prefix);
        title = `${item.baseTitle} (${rangeStr})`;
        plannedAmount = slot.units.length;
      } else {
        title = item.defaultTitle;
        if (
          item.kind === "material" &&
          item.minutesPerUnit &&
          item.minutesPerUnit > 0
        ) {
          plannedAmount = Math.max(
            1,
            Math.round((slot.minutes / item.minutesPerUnit) * 10) / 10,
          );
        }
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

    // 溢れ分集約
    const parentKey = internalItem.parentKey;
    if (!parentOverflowMap.has(parentKey)) {
      parentOverflowMap.set(parentKey, {
        item: internalItem,
        totalMinutes: 0,
        allocatedMinutes: 0,
        unallocatedMinutes: 0,
        unallocatedUnits: [],
      });
    }
    const agg = parentOverflowMap.get(parentKey)!;
    agg.totalMinutes += item.totalMinutes;
    agg.allocatedMinutes += allocatedMinutes;
    agg.unallocatedMinutes += unallocatedMinutes;
    if (unallocatedUnits && unallocatedUnits.length > 0) {
      agg.unallocatedUnits.push(...unallocatedUnits);
    }
  }

  const unallocated: UnallocatedItem[] = [];
  const warnings: string[] = [];

  for (const [, agg] of parentOverflowMap) {
    if (agg.unallocatedMinutes > 0) {
      const item = agg.item;
      const unallocatedRangeText =
        agg.unallocatedUnits.length > 0
          ? formatUnitsToRange(agg.unallocatedUnits, item.prefix)
          : undefined;

      unallocated.push({
        kind: item.kind,
        id: item.homeworkId ?? item.sectionId ?? item.materialId ?? item.key,
        materialId: item.materialId,
        sectionId: item.sectionId,
        homeworkId: item.homeworkId,
        title: item.defaultTitle,
        totalMinutes: agg.totalMinutes,
        allocatedMinutes: agg.allocatedMinutes,
        unallocatedMinutes: agg.unallocatedMinutes,
        deadlineKey: item.deadlineKey,
        unallocatedUnits:
          agg.unallocatedUnits.length > 0 ? agg.unallocatedUnits : undefined,
        unallocatedRangeText,
      });

      warnings.push(
        `「${item.defaultTitle}」が約${agg.unallocatedMinutes}分ぶんキャパから溢れました（締切: ${item.deadlineKey}）。`,
      );
    }
  }

  return { tasks, warnings, unallocated };
}

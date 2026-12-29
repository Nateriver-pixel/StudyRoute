// src/lib/planner/planAllocator.ts
import { buildPlanChunks } from "./chunker";
import { addDays } from "./dateAndTypes";
import { evaluateSchedule } from "./evaluator";
import {
  buildCapacityMap,
  canFitCapacity,
  canFitSubjectCap,
  comparePlanChunks,
  consumeCapacity,
  resolveUnderstandingRank,
  sortPlanChunks,
} from "./priorityAndCapacity";
import {
  CATEGORY_TIER,
  PLANNER_DEFAULTS,
  type AllocatedTask,
  type AllocateScheduleOutput,
  type DayCapacitySlot,
  type DayConstraint,
  type PlanChunk,
  type PlanDiagnostic,
  type PlannerInputItem,
  type PlanPriorityBoosts,
  type UnscheduledChunk,
} from "./types";

export interface AllocateScheduleInput {
  items: PlannerInputItem[];
  dates: string[]; // 対象日付リスト（昇順、例: ["2026-12-24", ..., "2027-01-07"]）
  getRawMaxMinutes: (date: string) => number;
  fixedMinutesByDate?: Record<string, number>;
  bufferRatio?: number;
  ignoreBuffer?: boolean; // true の場合はバッファ枠を天引きせず 0 として詰める
  priorityBoosts?: PlanPriorityBoosts; // 指定された教科・教材・宿題・セット課題を最優先配置する
  pairRatioOverrides?: Record<string, 1 | 2 | 3>; // セット課題（linkedHomeworkId）ごとの比率上書き
  dayConstraints?: Record<string, DayConstraint>; // 特定日の汎用制約（過去日は呼び出し元で除外）
  completedItemIds?: string[]; // すでに完了している前提アイテムID
  completedSectionIds?: string[]; // すでに完了している前提単元ID
  completedSectionLastDates?: Record<string, string>; // 完了済み単元の最終完了日（YYYY-MM-DD）
}

/**
 * 教科グループを展開する（japanese は kobun / kanbun も同一扱い）
 */
function expandConstraintSubjects(subjects: string[]): Set<string> {
  const expanded = new Set(subjects);
  if (expanded.has("japanese")) {
    expanded.add("kobun");
    expanded.add("kanbun");
  }
  return expanded;
}

/**
 * 単一チャンクが指定日の DayConstraint にマッチするかを判定する共通ヘルパー
 */
export function matchesDayConstraint(
  chunk: Pick<PlanChunk, "subject" | "category" | "hasPairLink" | "linkedHomeworkId" | "homeworkId" | "itemId">,
  constraint: DayConstraint | undefined,
  hwIdsWithPairedLink?: Set<string>,
): boolean {
  if (!constraint) return true;
  if (constraint.onlyPaired) {
    const isPaired =
      Boolean(chunk.hasPairLink) ||
      Boolean(chunk.linkedHomeworkId) ||
      (chunk.category === "homework" &&
        hwIdsWithPairedLink !== undefined &&
        ((chunk.homeworkId !== undefined &&
          hwIdsWithPairedLink.has(chunk.homeworkId)) ||
          hwIdsWithPairedLink.has(chunk.itemId)));
    if (!isPaired) return false;
  }
  if (constraint.allowedSubjects && constraint.allowedSubjects.length > 0) {
    const allowed = expandConstraintSubjects(constraint.allowedSubjects);
    if (!allowed.has(chunk.subject)) return false;
  }
  if (constraint.excludedSubjects && constraint.excludedSubjects.length > 0) {
    const excluded = expandConstraintSubjects(constraint.excludedSubjects);
    if (excluded.has(chunk.subject)) return false;
  }
  return true;
}

/** 締切内に収めるために許容する1日あたりの最大オーバー時間（分） */
const MAX_DEADLINE_OVERFLOW_MINUTES = 60;
/** 宿題の早期完了目標（締切の何日前までか） */
const HOMEWORK_EARLY_FINISH_DAYS = 2;
/** 局所改善ループの最大反復回数 */
const MAX_IMPROVEMENT_ITERATIONS = 50;

/**
 * 決定論的TS配分エンジン（宿題前倒し＋ペア保護＋評価関数改善ループ版）
 */
export function allocateSchedule(
  input: AllocateScheduleInput,
): AllocateScheduleOutput {
  const {
    items,
    dates,
    getRawMaxMinutes,
    fixedMinutesByDate = {},
    bufferRatio = PLANNER_DEFAULTS.bufferRatio,
    ignoreBuffer = false,
    priorityBoosts,
    pairRatioOverrides,
    dayConstraints,
    completedItemIds = [],
    completedSectionIds = [],
    completedSectionLastDates = {},
  } = input;

  const effectiveBufferRatio = ignoreBuffer ? 0 : bufferRatio;
  const sortedDates = [...dates].sort((a, b) => a.localeCompare(b));
  const rawChunks = buildPlanChunks(items);

  const capacityMap: Record<string, DayCapacitySlot> = buildCapacityMap({
    dates: sortedDates,
    getRawMaxMinutes,
    fixedMinutesByDate,
    bufferRatio: effectiveBufferRatio,
  });

  const tasks: AllocatedTask[] = [];
  const unscheduled: UnscheduledChunk[] = [];
  const diagnostics: PlanDiagnostic[] = [];
  const placedChunkIds = new Set<string>();

  // 事前実現可能性チェック（総時間 vs 総利用可能時間）
  const totalRequiredMinutes = rawChunks.reduce(
    (sum, c) => sum + c.estimatedMinutes,
    0,
  );
  const totalUsableMinutes = sortedDates.reduce(
    (sum, d) => sum + (capacityMap[d]?.usableMinutes ?? 0),
    0,
  );
  if (totalRequiredMinutes > totalUsableMinutes) {
    const deficit = totalRequiredMinutes - totalUsableMinutes;
    diagnostics.push({
      code: "CAPACITY_EXCEEDED",
      message: `期間内の総学習時間（${totalRequiredMinutes}分）が利用可能時間（${totalUsableMinutes}分）を ${deficit}分 上回っています。一部タスクがオーバー配置または未配置になる可能性があります。`,
    });
  }

  const compareByUnitAsc = (a: PlanChunk, b: PlanChunk): number => {
    if (a.startUnit !== b.startUnit) return a.startUnit - b.startUnit;
    if (a.endUnit !== b.endUnit) return a.endUnit - b.endUnit;
    if (a.chunkIndex !== b.chunkIndex) return a.chunkIndex - b.chunkIndex;
    return a.itemId.localeCompare(b.itemId);
  };

  // itemId -> deadlineDate
  const deadlineByItemId = new Map<string, string>();
  for (const item of items) {
    if (item.deadlineDate) {
      deadlineByItemId.set(item.id, item.deadlineDate);
    }
  }

  // データ上でセット紐づき（linkedHomeworkId）を持つ宿題ID集合（端数・余りチャンクも onlyPaired 対象に含める）
  const hwIdsWithPairedLink = new Set<string>();
  for (const item of items) {
    if (item.category === "paired_input" && item.linkedHomeworkId) {
      hwIdsWithPairedLink.add(item.linkedHomeworkId);
    }
  }

  // 有効な dayConstraints（対象期間内の日付のみ）
  const activeDayConstraints = new Map<string, DayConstraint>();
  if (dayConstraints) {
    const firstDate = sortedDates[0];
    for (const [d, c] of Object.entries(dayConstraints)) {
      if (firstDate && d < firstDate) continue; // 過去日は自動無視
      if (
        c &&
        (c.onlyPaired ||
          (c.allowedSubjects && c.allowedSubjects.length > 0) ||
          (c.excludedSubjects && c.excludedSubjects.length > 0))
      ) {
        activeDayConstraints.set(d, c);
      }
    }
  }

  // 対象タスク優先配置後に空き枠を通常タスクで埋めるフェーズかどうか
  let isDayConstraintFillPass = false;

  const isChunkAllowedByDayConstraint = (
    chunk: PlanChunk,
    date: string,
  ): boolean => {
    if (chunk.effectiveTier === CATEGORY_TIER.fixed) return true;
    const constraint = activeDayConstraints.get(date);
    if (!constraint) return true;
    if (isDayConstraintFillPass && constraint.fillRemaining !== false) {
      if (
        constraint.excludedSubjects &&
        constraint.excludedSubjects.length > 0 &&
        expandConstraintSubjects(constraint.excludedSubjects).has(chunk.subject)
      ) {
        return false;
      }
      return true;
    }
    return matchesDayConstraint(chunk, constraint, hwIdsWithPairedLink);
  };

  const isGroupAllowedByDayConstraint = (
    chunks: PlanChunk[],
    date: string,
  ): boolean => chunks.every((c) => isChunkAllowedByDayConstraint(c, date));

  // paired_input の itemId -> 紐づく homeworkId (または itemId)
  const linkedHomeworkByItemId = new Map<string, string>();
  // paired_input の itemId -> linkMode ("pair_ratio" | "frontload_before_homework")
  const linkModeByItemId = new Map<
    string,
    "pair_ratio" | "frontload_before_homework"
  >();
  // linkedHomeworkId -> セット比率 N (1, 2, 3)（pair_ratio モードのみ）
  const pairRatioByHwId = new Map<string, 1 | 2 | 3>();
  for (const item of items) {
    if (item.category === "paired_input" && item.linkedHomeworkId) {
      linkedHomeworkByItemId.set(item.id, item.linkedHomeworkId);
      const mode =
        item.linkMode === "frontload_before_homework"
          ? "frontload_before_homework"
          : "pair_ratio";
      linkModeByItemId.set(item.id, mode);
      if (mode === "pair_ratio") {
        const overrideRatio = pairRatioOverrides?.[item.linkedHomeworkId];
        const ratio: 1 | 2 | 3 =
          overrideRatio === 1 || overrideRatio === 2 || overrideRatio === 3
            ? overrideRatio
            : item.pairRatio === 2 || item.pairRatio === 3
              ? item.pairRatio
              : 1;
        const prevRatio = pairRatioByHwId.get(item.linkedHomeworkId) ?? 1;
        if (overrideRatio !== undefined || ratio > prevRatio) {
          pairRatioByHwId.set(item.linkedHomeworkId, ratio);
        }
      }
    }
  }

  const isFrontloadPairedInput = (chunk: PlanChunk): boolean =>
    chunk.category === "paired_input" &&
    linkModeByItemId.get(chunk.itemId) === "frontload_before_homework";

  // frontload_before_homework チャンクの上限日（対応する宿題チャンクの配置日）
  const frontloadMaxDateByChunkId = new Map<string, string>();
  // frontload_before_homework チャンクが紐づく宿題チャンクの chunkId
  const frontloadHwChunkIdByInputChunkId = new Map<string, string>();
  // 宿題チャンクID -> その宿題より前に終わらせるべき frontload インプットチャンクID群
  const frontloadInputChunkIdsByHwChunkId = new Map<string, string[]>();

  const getEffectiveDeadlineDate = (chunk: PlanChunk): string | undefined => {
    const frontloadMax = frontloadMaxDateByChunkId.get(chunk.chunkId);
    if (frontloadMax && chunk.deadlineDate) {
      return frontloadMax < chunk.deadlineDate
        ? frontloadMax
        : chunk.deadlineDate;
    }
    return frontloadMax ?? chunk.deadlineDate;
  };

  // homeworkId ごとの宿題チャンク数を集計
  const hwChunkCountById = new Map<string, number>();
  for (const c of rawChunks) {
    if (c.category === "homework") {
      const hwKey = c.homeworkId ?? c.itemId;
      hwChunkCountById.set(hwKey, (hwChunkCountById.get(hwKey) ?? 0) + 1);
      if (c.homeworkId && c.homeworkId !== c.itemId) {
        hwChunkCountById.set(
          c.itemId,
          (hwChunkCountById.get(c.itemId) ?? 0) + 1,
        );
      }
    }
  }

  // 同一教材・同一カテゴリ・同一周数レイヤー内でページ/チャンク順序を保証するシーケンスグループキー
  const getSequenceGroupKey = (chunk: PlanChunk): string => {
    if (chunk.units.length > 0) {
      const linkKey =
        chunk.category === "paired_input"
          ? (linkedHomeworkByItemId.get(chunk.itemId) ?? "")
          : "";
      const depKey = `${chunk.round ?? ""}__${chunk.dependsOnSectionId ?? ""}`;
      return `ranged__${chunk.materialId}__${chunk.category}__${linkKey}__${depKey}`;
    }
    return `item__${chunk.itemId}`;
  };

  // 宿題チャンクごとに最大 比率N チャンクまで先頭からペア編成し（インプットが不足する場合は後続の宿題チャンクにも最低1チャンク行き渡るよう配分）、
  // 全宿題チャンクへの割り当て完了後に余った超過チャンクのみ単体扱いにする
  // 複数セクションが同一宿題に紐づく場合も startUnit 昇順で先頭からペア対象を抽出する
  // （frontload_before_homework モードのチャンクは別ステップで前倒し配置するため対象外）
  const pairedChunksByHwId = new Map<string, PlanChunk[]>();
  const frontloadChunksByHwId = new Map<string, PlanChunk[]>();
  for (const c of rawChunks) {
    if (c.category === "paired_input" && linkedHomeworkByItemId.has(c.itemId)) {
      const linkedHwId = linkedHomeworkByItemId.get(c.itemId)!;
      if (isFrontloadPairedInput(c)) {
        const fList = frontloadChunksByHwId.get(linkedHwId) ?? [];
        fList.push(c);
        frontloadChunksByHwId.set(linkedHwId, fList);
      } else {
        const list = pairedChunksByHwId.get(linkedHwId) ?? [];
        list.push(c);
        pairedChunksByHwId.set(linkedHwId, list);
      }
    }
  }
  for (const fList of frontloadChunksByHwId.values()) {
    fList.sort(compareByUnitAsc);
  }
  const unpairedChunkIds = new Set<string>();
  const pairGroupByChunkId = new Map<string, PlanChunk[]>();
  for (const [linkedHwId, list] of pairedChunksByHwId.entries()) {
    list.sort(compareByUnitAsc);
    const hwCount = hwChunkCountById.get(linkedHwId) ?? 0;
    const ratio = pairRatioByHwId.get(linkedHwId) ?? 1;
    let cursor = 0;
    for (let g = 0; g < hwCount && cursor < list.length; g++) {
      const remainingInput = list.length - cursor;
      const remainingHwAfter = hwCount - 1 - g;
      const groupSize = Math.min(
        ratio,
        Math.max(1, remainingInput - remainingHwAfter),
      );
      const group = list.slice(cursor, cursor + groupSize);
      cursor += groupSize;
      for (const c of group) {
        pairGroupByChunkId.set(c.chunkId, group);
      }
    }
    for (let i = cursor; i < list.length; i++) {
      unpairedChunkIds.add(list[i].chunkId);
      // ペア枠から溢れて単体扱いになる超過チャンクは単体タスクと同列に戻す
      list[i].hasPairLink = false;
    }
  }

  const isActivePairedInput = (chunk: PlanChunk): boolean =>
    chunk.category === "paired_input" &&
    !isFrontloadPairedInput(chunk) &&
    !unpairedChunkIds.has(chunk.chunkId);

  // priorityBoosts が指定されている場合、該当するチャンク（および紐づくペア相方）に isPriorityBoosted を付与する
  if (priorityBoosts) {
    const boostSubjects = new Set(priorityBoosts.subjects ?? []);
    const boostMaterialIds = new Set(priorityBoosts.materialIds ?? []);
    const boostHomeworkIds = new Set(priorityBoosts.homeworkIds ?? []);
    const boostPaired = Boolean(priorityBoosts.prioritizePairedTasks);

    const boostedHwKeys = new Set<string>(boostHomeworkIds);
    for (const c of rawChunks) {
      const hitDirect =
        boostSubjects.has(c.subject) ||
        boostMaterialIds.has(c.materialId) ||
        (c.homeworkId !== undefined && boostHomeworkIds.has(c.homeworkId)) ||
        boostHomeworkIds.has(c.itemId) ||
        (boostPaired && Boolean(c.hasPairLink));
      if (hitDirect) {
        c.isPriorityBoosted = true;
        if (c.category === "homework") {
          boostedHwKeys.add(c.itemId);
          if (c.homeworkId) boostedHwKeys.add(c.homeworkId);
        } else if (c.linkedHomeworkId && c.hasPairLink) {
          boostedHwKeys.add(c.linkedHomeworkId);
        }
      }
    }
    // ペアの片方がブーストされた場合、もう片方（ペア対象のチャンクのみ）も連動してブーストする
    if (boostedHwKeys.size > 0) {
      for (const c of rawChunks) {
        if (!c.hasPairLink) continue;
        if (
          (c.category === "homework" &&
            (boostedHwKeys.has(c.itemId) ||
              (c.homeworkId !== undefined &&
                boostedHwKeys.has(c.homeworkId)))) ||
          (c.linkedHomeworkId !== undefined &&
            boostedHwKeys.has(c.linkedHomeworkId))
        ) {
          c.isPriorityBoosted = true;
        }
      }
    }
  }

  const sortedChunks = sortPlanChunks(rawChunks);

  const chunkById = new Map<string, PlanChunk>();
  const chunksBySeqGroup = new Map<string, PlanChunk[]>();
  for (const c of sortedChunks) {
    chunkById.set(c.chunkId, c);
    if (c.effectiveTier !== CATEGORY_TIER.fixed) {
      const seqKey = getSequenceGroupKey(c);
      const list = chunksBySeqGroup.get(seqKey) ?? [];
      list.push(c);
      chunksBySeqGroup.set(seqKey, list);
    }
  }
  for (const list of chunksBySeqGroup.values()) {
    list.sort(compareByUnitAsc);
  }

  // materialId ごとの全チャンク（startUnit 昇順）
  const chunksByMaterialId = new Map<string, PlanChunk[]>();
  for (const c of sortedChunks) {
    const matId = c.materialId ?? c.itemId;
    const list = chunksByMaterialId.get(matId) ?? [];
    list.push(c);
    chunksByMaterialId.set(matId, list);
  }
  for (const list of chunksByMaterialId.values()) {
    list.sort(compareByUnitAsc);
  }

  // 宿題および紐づく paired_input の目標ウィンドウ（最大2日前倒し）
  const getEarlyWindowDates = (
    deadlineDate: string | undefined,
    isHomeworkOrPaired: boolean,
  ): string[] => {
    const fullWindow = deadlineDate
      ? sortedDates.filter((d) => d <= deadlineDate)
      : sortedDates;
    if (
      isHomeworkOrPaired &&
      deadlineDate &&
      fullWindow.length > HOMEWORK_EARLY_FINISH_DAYS
    ) {
      return fullWindow.slice(
        0,
        fullWindow.length - HOMEWORK_EARLY_FINISH_DAYS,
      );
    }
    return fullWindow;
  };

  // 教材ごとの日別「目標コマ数」マップを事前計算（均等配分）
  const targetCountByMaterialDate = new Map<string, number>();
  const baseCapByMaterialId = new Map<string, number>();
  for (const [matId, list] of chunksByMaterialId.entries()) {
    const deadlines = list
      .map((c) => c.deadlineDate)
      .filter((d): d is string => Boolean(d))
      .sort();
    const effectiveEnd =
      deadlines.length > 0 ? deadlines[deadlines.length - 1] : undefined;
    const isHomeworkOrPaired = list.some(
      (c) => c.category === "homework" || c.category === "paired_input",
    );
    const windowDates = getEarlyWindowDates(effectiveEnd, isHomeworkOrPaired);
    const dayCount = windowDates.length;
    if (dayCount === 0) {
      baseCapByMaterialId.set(
        matId,
        PLANNER_DEFAULTS.maxSameMaterialChunksPerDay,
      );
      continue;
    }

    const base = Math.floor(list.length / dayCount);
    const remainder = list.length % dayCount;
    baseCapByMaterialId.set(
      matId,
      Math.max(
        PLANNER_DEFAULTS.maxSameMaterialChunksPerDay,
        Math.ceil(list.length / dayCount),
      ),
    );

    for (let i = 0; i < dayCount; i++) {
      const target = base + (i < remainder ? 1 : 0);
      targetCountByMaterialDate.set(`${windowDates[i]}__${matId}`, target);
    }
  }

  // homeworkId ごとの宿題チャンク（startUnit 昇順）
  const homeworkGroupsByHwId = new Map<string, PlanChunk[]>();
  for (const c of sortedChunks) {
    if (c.category === "homework") {
      const hwKey = c.homeworkId ?? c.itemId;
      const list = homeworkGroupsByHwId.get(hwKey) ?? [];
      list.push(c);
      homeworkGroupsByHwId.set(hwKey, list);
      if (c.homeworkId && c.homeworkId !== c.itemId) {
        const byItem = homeworkGroupsByHwId.get(c.itemId) ?? [];
        byItem.push(c);
        homeworkGroupsByHwId.set(c.itemId, byItem);
      }
    }
  }
  for (const list of homeworkGroupsByHwId.values()) {
    list.sort(compareByUnitAsc);
  }

  const findPairedGroupAndHomework = (
    pairedChunk: PlanChunk,
  ): { pairedChunks: PlanChunk[]; hwChunk: PlanChunk } | null => {
    if (!isActivePairedInput(pairedChunk)) return null;
    const linkedHwId = linkedHomeworkByItemId.get(pairedChunk.itemId);
    if (!linkedHwId) return null;
    const group = pairGroupByChunkId.get(pairedChunk.chunkId);
    if (!group || group.length === 0) return null;
    if (group.some((c) => placedChunkIds.has(c.chunkId))) return null;
    const list = homeworkGroupsByHwId.get(linkedHwId);
    if (!list) return null;
    const hwChunk = list.find((c) => !placedChunkIds.has(c.chunkId)) ?? null;
    if (!hwChunk) return null;
    return { pairedChunks: group, hwChunk };
  };

  const hasUnplacedLinkedPairedInput = (hwChunk: PlanChunk): boolean => {
    if (hwChunk.category !== "homework") return false;
    for (const [itemId, hwId] of linkedHomeworkByItemId.entries()) {
      if (hwId === hwChunk.homeworkId || hwId === hwChunk.itemId) {
        const hasRemaining = sortedChunks.some(
          (c) =>
            c.itemId === itemId &&
            isActivePairedInput(c) &&
            !placedChunkIds.has(c.chunkId),
        );
        if (hasRemaining) return true;
      }
    }
    return false;
  };

  const itemFirstScheduledDate = new Map<string, string>();
  const completedItemSet = new Set(completedItemIds);
  const completedSectionSet = new Set(completedSectionIds);
  const dayOrderCounter = new Map<string, number>();

  // sectionId -> dependsOnSectionId マップ（循環参照・自己参照は安全に無効化）
  const rawDepBySectionId = new Map<string, string>();
  for (const item of items) {
    if (item.sectionId && item.dependsOnSectionId) {
      rawDepBySectionId.set(item.sectionId, item.dependsOnSectionId);
    }
  }
  const safeDepBySectionId = new Map<string, string>();
  const ignoredCircularSections = new Set<string>();
  for (const [secId, depId] of rawDepBySectionId.entries()) {
    if (secId === depId) {
      ignoredCircularSections.add(secId);
      diagnostics.push({
        code: "PREREQUISITE_BLOCKED",
        message: `単元「${secId}」の前提単元が自分自身を参照しているため、依存設定を無視して配置しました。`,
      });
      continue;
    }
    const visited = new Set<string>([secId]);
    let cur: string | undefined = depId;
    let isCycle = false;
    while (cur) {
      if (visited.has(cur)) {
        isCycle = true;
        break;
      }
      visited.add(cur);
      cur = rawDepBySectionId.get(cur);
    }
    if (isCycle) {
      ignoredCircularSections.add(secId);
      diagnostics.push({
        code: "PREREQUISITE_BLOCKED",
        message: `単元「${secId}」の前提単元設定に循環参照が見つかったため、依存設定を無視して配置しました。`,
      });
      continue;
    }
    safeDepBySectionId.set(secId, depId);
  }

  // sectionId -> 全チャンク（今回配置対象）
  const chunksBySectionId = new Map<string, PlanChunk[]>();
  for (const c of rawChunks) {
    if (!c.sectionId) continue;
    const list = chunksBySectionId.get(c.sectionId) ?? [];
    list.push(c);
    chunksBySectionId.set(c.sectionId, list);
  }

  // sectionId -> その単元に依存している単元ID一覧（改善ループ用）
  const dependentSectionIdsByDep = new Map<string, string[]>();
  for (const [secId, depId] of safeDepBySectionId.entries()) {
    const list = dependentSectionIdsByDep.get(depId) ?? [];
    list.push(secId);
    dependentSectionIdsByDep.set(depId, list);
  }

  /**
   * dependsOnSectionId による解禁日（YYYY-MM-DD）を算出する
   * - null: 依存なし（または循環/自己参照で無効化済み）
   * - undefined: 前提単元の全チャンクがまだ配置完了していない
   * - string: 解禁日（この日以降のみ配置可能）
   */
  const getSectionDependencyUnlockDate = (
    chunk: PlanChunk,
  ): string | null | undefined => {
    const depSectionId =
      chunk.sectionId && safeDepBySectionId.has(chunk.sectionId)
        ? safeDepBySectionId.get(chunk.sectionId)
        : chunk.dependsOnSectionId &&
            (!chunk.sectionId || !ignoredCircularSections.has(chunk.sectionId))
          ? chunk.dependsOnSectionId
          : undefined;
    if (!depSectionId) return null;

    const depChunks = chunksBySectionId.get(depSectionId) ?? [];
    if (depChunks.length === 0) {
      // 今回配置対象に前提単元のチャンクがない（全完了済み等）
      const completedLast = completedSectionLastDates[depSectionId];
      const firstDate = sortedDates[0];
      if (!completedLast) return firstDate ?? null;
      if (completedSectionSet.has(depSectionId) && firstDate && completedLast < firstDate) {
        return firstDate;
      }
      if (firstDate && completedLast < firstDate) {
        return firstDate;
      }
      return addDays(completedLast, 1);
    }

    // 前提単元の全チャンクが配置済みであること
    for (const dc of depChunks) {
      if (!placedChunkIds.has(dc.chunkId)) {
        return undefined;
      }
    }

    let maxDate = completedSectionLastDates[depSectionId] ?? "";
    for (const t of tasks) {
      if (t.sectionId === depSectionId && t.date > maxDate) {
        maxDate = t.date;
      }
    }
    if (!maxDate) return sortedDates[0] ?? null;
    return addDays(maxDate, 1);
  };

  const isSectionDependencySatisfied = (
    chunk: PlanChunk,
    targetDate: string,
  ): boolean => {
    const unlockDate = getSectionDependencyUnlockDate(chunk);
    if (unlockDate === null) return true;
    if (unlockDate === undefined) return false;
    return targetDate >= unlockDate;
  };
  const usedMaterialCountByDate = new Map<string, number>();
  const pairedLockedChunkIds = new Set<string>();

  const getMaterialCountOnDate = (date: string, materialId: string): number => {
    return usedMaterialCountByDate.get(`${date}__${materialId}`) ?? 0;
  };

  const getMaterialTargetOnDate = (
    date: string,
    materialId: string,
  ): number => {
    return (
      targetCountByMaterialDate.get(`${date}__${materialId}`) ??
      baseCapByMaterialId.get(materialId) ??
      1
    );
  };

  const canFitMaterialCap = (date: string, chunk: PlanChunk): boolean => {
    const cap = Math.max(
      PLANNER_DEFAULTS.maxSameMaterialChunksPerDay,
      getMaterialTargetOnDate(date, chunk.materialId),
    );
    return getMaterialCountOnDate(date, chunk.materialId) < cap;
  };

  const nextOrder = (date: string): number => {
    const cur = dayOrderCounter.get(date) ?? 0;
    dayOrderCounter.set(date, cur + 1);
    return cur;
  };

  const isPrerequisiteSatisfied = (
    chunk: PlanChunk,
    targetDate: string,
  ): boolean => {
    const prereqId = chunk.prerequisiteItemId;
    if (!prereqId) return true;
    if (completedItemSet.has(prereqId)) return true;
    const prereqDate = itemFirstScheduledDate.get(prereqId);
    if (!prereqDate) return false;
    return prereqDate <= targetDate;
  };

  const getCandidateDatesForChunk = (
    chunk: PlanChunk,
    preferEarlyFinish: boolean,
  ): string[] => {
    const isHwOrPaired =
      chunk.category === "homework" || chunk.category === "paired_input";
    if (preferEarlyFinish) {
      return getEarlyWindowDates(chunk.deadlineDate, isHwOrPaired);
    }
    return chunk.deadlineDate
      ? sortedDates.filter((d) => d <= chunk.deadlineDate!)
      : sortedDates;
  };

  // 均等化優先で候補日を並べ替え（理解度が ng / shaky の単元は教材分散を守りつつ早い日を優先）
  const sortDatesBalanced = (
    candidateDates: string[],
    materialId: string,
    preferEarlierDate = false,
  ): string[] => {
    return [...candidateDates].sort((a, b) => {
      const countA = getMaterialCountOnDate(a, materialId);
      const countB = getMaterialCountOnDate(b, materialId);
      const underTargetA =
        countA < getMaterialTargetOnDate(a, materialId) ? 0 : 1;
      const underTargetB =
        countB < getMaterialTargetOnDate(b, materialId) ? 0 : 1;
      if (underTargetA !== underTargetB) return underTargetA - underTargetB;
      if (countA !== countB) return countA - countB;

      if (preferEarlierDate) {
        const dateCmp = a.localeCompare(b);
        if (dateCmp !== 0) return dateCmp;
      }

      const loadA = capacityMap[a]?.assignedMinutes ?? 0;
      const loadB = capacityMap[b]?.assignedMinutes ?? 0;
      if (loadA !== loadB) return loadA - loadB;

      return a.localeCompare(b);
    });
  };

  // capacitySummary の再集計ヘルパー
  const recalculateCapacity = () => {
    for (const date of sortedDates) {
      const slot = capacityMap[date];
      if (!slot) continue;
      slot.assignedMinutes = 0;
      slot.subjectMinutes = {};
    }
    for (const task of tasks) {
      const slot = capacityMap[task.date];
      if (!slot) continue;
      slot.assignedMinutes += task.estimatedMinutes;
      slot.subjectMinutes[task.subject] =
        (slot.subjectMinutes[task.subject] ?? 0) + task.estimatedMinutes;
    }
  };

  // itemFirstScheduledDate の再集計ヘルパー（シーケンス正規化後の整合性維持）
  const recalculateItemFirstScheduledDates = () => {
    itemFirstScheduledDate.clear();
    for (const task of tasks) {
      const prevFirst = itemFirstScheduledDate.get(task.itemId);
      if (!prevFirst || task.date < prevFirst) {
        itemFirstScheduledDate.set(task.itemId, task.date);
      }
    }
  };

  // 後続の軽い端数チャンクが先行チャンクより前の日に配置される場合、
  // 順序正規化で先行チャンクがその日へシフトしても容量超過しないよう必要分数を算出する
  // （配置済みの先行チャンクだけでなく、未配置の先行チャンクも参照する）
  const getRequiredMinutesForSequenceOnDate = (
    chunk: PlanChunk,
    targetDate: string,
  ): number => {
    if (chunk.effectiveTier === CATEGORY_TIER.fixed)
      return chunk.estimatedMinutes;
    const groupKey = getSequenceGroupKey(chunk);
    const groupChunks = chunksBySeqGroup.get(groupKey);
    if (!groupChunks || groupChunks.length <= 1) return chunk.estimatedMinutes;

    const placedDateByChunkId = new Map<string, string>();
    for (const t of tasks) {
      const c = chunkById.get(t.chunkId);
      if (c && getSequenceGroupKey(c) === groupKey) {
        placedDateByChunkId.set(t.chunkId, t.date);
      }
    }

    let required = chunk.estimatedMinutes;
    for (const candidate of groupChunks) {
      if (compareByUnitAsc(candidate, chunk) >= 0) break;
      const placedDate = placedDateByChunkId.get(candidate.chunkId);
      if (!placedDate || placedDate > targetDate) {
        if (candidate.estimatedMinutes > required) {
          required = candidate.estimatedMinutes;
        }
      }
    }
    return required;
  };

  // 同一シーケンスグループ内で「日付昇順」と「startUnit / chunkIndex 昇順」を即座に対応付け直す
  const normalizeSequenceGroup = (
    groupKey: string,
    extraAllowedByDate?: Map<string, number>,
  ): void => {
    const list: AllocatedTask[] = [];
    for (const task of tasks) {
      if (task.effectiveTier === CATEGORY_TIER.fixed) continue;
      const c = chunkById.get(task.chunkId);
      if (c && getSequenceGroupKey(c) === groupKey) {
        list.push(task);
      }
    }
    if (list.length <= 1) return;

    const sortedTasksByUnit = [...list].sort((a, b) => {
      const chunkA = chunkById.get(a.chunkId);
      const chunkB = chunkById.get(b.chunkId);
      if (chunkA && chunkB) {
        return compareByUnitAsc(chunkA, chunkB);
      }
      return a.chunkId.localeCompare(b.chunkId);
    });

    // 既に日付昇順なら何もしない
    let hasInversion = false;
    for (let i = 1; i < sortedTasksByUnit.length; i++) {
      if (sortedTasksByUnit[i - 1].date > sortedTasksByUnit[i].date) {
        hasInversion = true;
        break;
      }
    }
    if (!hasInversion) return;

    recalculateCapacity();
    const maxAllowedByDate = new Map<string, number>();
    for (const date of sortedDates) {
      const slot = capacityMap[date];
      if (!slot) continue;
      const extra = extraAllowedByDate?.get(date) ?? 0;
      maxAllowedByDate.set(
        date,
        Math.max(slot.usableMinutes + extra, slot.assignedMinutes),
      );
    }

    const slots = list
      .map((t) => ({
        date: t.date,
        isPairedLocked: pairedLockedChunkIds.has(t.chunkId),
        isRelaxedPairing: t.isRelaxedPairing,
      }))
      .sort((a, b) => {
        const cmp = a.date.localeCompare(b.date);
        if (cmp !== 0) return cmp;
        return (a.isPairedLocked ? 0 : 1) - (b.isPairedLocked ? 0 : 1);
      });

    const prevState = list.map((t) => ({
      task: t,
      date: t.date,
      wasLocked: pairedLockedChunkIds.has(t.chunkId),
      wasRelaxed: t.isRelaxedPairing,
    }));

    let valid = true;
    for (let i = 0; i < sortedTasksByUnit.length; i++) {
      const t = sortedTasksByUnit[i];
      const targetSlot = slots[i];
      const chunk = chunkById.get(t.chunkId);
      const effectiveDeadline = chunk
        ? getEffectiveDeadlineDate(chunk)
        : undefined;
      if (effectiveDeadline && targetSlot.date > effectiveDeadline) {
        valid = false;
        break;
      }
      if (
        chunk &&
        !isChunkAllowedByDayConstraint(chunk, targetSlot.date)
      ) {
        valid = false;
        break;
      }
      if (
        chunk &&
        !targetSlot.isRelaxedPairing &&
        !isPrerequisiteSatisfied(chunk, targetSlot.date)
      ) {
        valid = false;
        break;
      }
      if (chunk && !isSectionDependencySatisfied(chunk, targetSlot.date)) {
        valid = false;
        break;
      }
      t.date = targetSlot.date;
      t.isRelaxedPairing = targetSlot.isRelaxedPairing;
    }

    if (valid) {
      recalculateCapacity();
      for (const date of sortedDates) {
        const slot = capacityMap[date];
        const allowed = maxAllowedByDate.get(date) ?? 0;
        if (slot && slot.assignedMinutes > allowed) {
          valid = false;
          break;
        }
      }
    }

    if (valid) {
      for (const s of prevState) {
        if (s.wasLocked) {
          pairedLockedChunkIds.delete(s.task.chunkId);
        }
      }
      for (let i = 0; i < sortedTasksByUnit.length; i++) {
        if (slots[i].isPairedLocked) {
          pairedLockedChunkIds.add(sortedTasksByUnit[i].chunkId);
        }
      }
      recalculateItemFirstScheduledDates();
      return;
    }

    for (const s of prevState) {
      s.task.date = s.date;
      s.task.isRelaxedPairing = s.wasRelaxed;
    }
    recalculateCapacity();

    // 特殊ケース（セクションごとに逆転した締切がある場合など）でも制約を満たす範囲で逆転を解消する
    let swapped = false;
    for (let i = 0; i < sortedTasksByUnit.length; i++) {
      for (let j = i + 1; j < sortedTasksByUnit.length; j++) {
        const earlierUnitTask = sortedTasksByUnit[i];
        const laterUnitTask = sortedTasksByUnit[j];
        if (earlierUnitTask.date <= laterUnitTask.date) continue;

        const chunkEarlier = chunkById.get(earlierUnitTask.chunkId);
        const chunkLater = chunkById.get(laterUnitTask.chunkId);
        const dateEarly = laterUnitTask.date;
        const dateLate = earlierUnitTask.date;

        const earlierDeadline = chunkEarlier
          ? getEffectiveDeadlineDate(chunkEarlier)
          : undefined;
        const laterDeadline = chunkLater
          ? getEffectiveDeadlineDate(chunkLater)
          : undefined;
        if (earlierDeadline && dateEarly > earlierDeadline) continue;
        if (laterDeadline && dateLate > laterDeadline) continue;
        if (
          chunkEarlier &&
          !isChunkAllowedByDayConstraint(chunkEarlier, dateEarly)
        )
          continue;
        if (
          chunkLater &&
          !isChunkAllowedByDayConstraint(chunkLater, dateLate)
        )
          continue;
        if (
          chunkEarlier &&
          !earlierUnitTask.isRelaxedPairing &&
          !isPrerequisiteSatisfied(chunkEarlier, dateEarly)
        )
          continue;
        if (
          chunkEarlier &&
          !isSectionDependencySatisfied(chunkEarlier, dateEarly)
        )
          continue;
        if (
          chunkLater &&
          !laterUnitTask.isRelaxedPairing &&
          !isPrerequisiteSatisfied(chunkLater, dateLate)
        )
          continue;
        if (chunkLater && !isSectionDependencySatisfied(chunkLater, dateLate))
          continue;

        const slotEarly = capacityMap[dateEarly];
        const slotLate = capacityMap[dateLate];
        const allowedEarly = maxAllowedByDate.get(dateEarly) ?? 0;
        const allowedLate = maxAllowedByDate.get(dateLate) ?? 0;
        if (!slotEarly || !slotLate) continue;

        const nextEarlyMins =
          slotEarly.assignedMinutes -
          laterUnitTask.estimatedMinutes +
          earlierUnitTask.estimatedMinutes;
        const nextLateMins =
          slotLate.assignedMinutes -
          earlierUnitTask.estimatedMinutes +
          laterUnitTask.estimatedMinutes;
        if (nextEarlyMins > allowedEarly || nextLateMins > allowedLate)
          continue;

        const wasEarlierLocked = pairedLockedChunkIds.has(
          earlierUnitTask.chunkId,
        );
        const wasLaterLocked = pairedLockedChunkIds.has(laterUnitTask.chunkId);
        earlierUnitTask.date = dateEarly;
        laterUnitTask.date = dateLate;
        if (wasEarlierLocked !== wasLaterLocked) {
          if (wasEarlierLocked) {
            pairedLockedChunkIds.delete(earlierUnitTask.chunkId);
            pairedLockedChunkIds.add(laterUnitTask.chunkId);
          } else {
            pairedLockedChunkIds.delete(laterUnitTask.chunkId);
            pairedLockedChunkIds.add(earlierUnitTask.chunkId);
          }
        }
        recalculateCapacity();
        swapped = true;
      }
    }
    if (swapped) {
      recalculateItemFirstScheduledDates();
    }
  };

  const findBestDate = (
    chunk: PlanChunk,
    candidateDates: string[],
    options: {
      ignorePrerequisite: boolean;
      ignoreSubjectCap: boolean;
      ignoreMaterialCap: boolean;
      overflowMinutes?: number;
    },
  ): string | null => {
    const overflow = options.overflowMinutes ?? 0;
    for (const date of candidateDates) {
      const slot = capacityMap[date];
      if (!slot || slot.rawMaxMinutes <= 0) continue;
      if (!isChunkAllowedByDayConstraint(chunk, date)) continue;
      const requiredMinutes = getRequiredMinutesForSequenceOnDate(chunk, date);
      if (overflow > 0) {
        if (
          slot.assignedMinutes + requiredMinutes >
          slot.usableMinutes + overflow
        ) {
          continue;
        }
      } else {
        if (!canFitCapacity(slot, requiredMinutes)) continue;
      }
      if (!options.ignoreMaterialCap && !canFitMaterialCap(date, chunk)) {
        continue;
      }
      if (
        !options.ignorePrerequisite &&
        !isPrerequisiteSatisfied(chunk, date)
      ) {
        continue;
      }
      if (!isSectionDependencySatisfied(chunk, date)) {
        continue;
      }
      if (!options.ignoreSubjectCap && !canFitSubjectCap(slot, chunk)) {
        continue;
      }
      return date;
    }
    return null;
  };

  const getEarliestDeadline = (chunks: PlanChunk[]): string | undefined => {
    let earliest: string | undefined;
    for (const c of chunks) {
      if (!c.deadlineDate) continue;
      if (!earliest || c.deadlineDate < earliest) {
        earliest = c.deadlineDate;
      }
    }
    return earliest;
  };

  const findBestPairGroupDate = (
    pairedChunks: PlanChunk[],
    hwChunk: PlanChunk,
    candidateDates: string[],
    options: {
      ignoreMaterialCap: boolean;
      overflowMinutes?: number;
    },
  ): string | null => {
    const overflow = options.overflowMinutes ?? 0;
    const neededByMaterial = new Map<string, number>();
    for (const c of [...pairedChunks, hwChunk]) {
      neededByMaterial.set(
        c.materialId,
        (neededByMaterial.get(c.materialId) ?? 0) + 1,
      );
    }

    for (const date of candidateDates) {
      const slot = capacityMap[date];
      if (!slot || slot.rawMaxMinutes <= 0) continue;
      if (!isGroupAllowedByDayConstraint([...pairedChunks, hwChunk], date)) {
        continue;
      }
      if (
        ![...pairedChunks, hwChunk].every((c) =>
          isSectionDependencySatisfied(c, date),
        )
      ) {
        continue;
      }
      let combinedMinutes = getRequiredMinutesForSequenceOnDate(hwChunk, date);
      for (const p of pairedChunks) {
        combinedMinutes += getRequiredMinutesForSequenceOnDate(p, date);
      }
      if (overflow > 0) {
        if (
          slot.assignedMinutes + combinedMinutes >
          slot.usableMinutes + overflow
        ) {
          continue;
        }
      } else {
        if (!canFitCapacity(slot, combinedMinutes)) continue;
      }
      if (!options.ignoreMaterialCap) {
        let materialOk = true;
        for (const [matId, needed] of neededByMaterial.entries()) {
          const cap = Math.max(
            PLANNER_DEFAULTS.maxSameMaterialChunksPerDay,
            getMaterialTargetOnDate(date, matId),
            needed,
          );
          if (getMaterialCountOnDate(date, matId) + needed > cap) {
            materialOk = false;
            break;
          }
        }
        if (!materialOk) continue;
      }
      return date;
    }
    return null;
  };

  const placeChunk = (
    chunk: PlanChunk,
    date: string,
    isRelaxedPairing: boolean,
  ) => {
    const slot = capacityMap[date];
    consumeCapacity(slot, chunk);
    placedChunkIds.add(chunk.chunkId);

    const materialKey = `${date}__${chunk.materialId}`;
    usedMaterialCountByDate.set(
      materialKey,
      (usedMaterialCountByDate.get(materialKey) ?? 0) + 1,
    );

    const prevFirst = itemFirstScheduledDate.get(chunk.itemId);
    if (!prevFirst || date < prevFirst) {
      itemFirstScheduledDate.set(chunk.itemId, date);
    }

    tasks.push({
      chunkId: chunk.chunkId,
      itemId: chunk.itemId,
      materialId: chunk.materialId,
      sectionId: chunk.sectionId,
      homeworkId: chunk.homeworkId,
      date,
      title: chunk.title,
      subject: chunk.subject,
      category: chunk.category,
      effectiveTier: chunk.effectiveTier,
      estimatedMinutes: chunk.estimatedMinutes,
      orderInDay: nextOrder(date),
      isRelaxedPairing: isRelaxedPairing || undefined,
      understanding: chunk.understanding,
    });
  };

  const deferredForRetry: PlanChunk[] = [];
  // 先行チャンクが第1パスで配置失敗したシーケンスグループ（後続チャンクの先回り配置を防ぐ）
  const deferredSeqGroups = new Set<string>();

  // 第0.5パス：dayConstraints がある日付に対象タスク（ペア単位）を優先配置する
  // 前提単元・前提アイテム制約および当日の usableMinutes 上限を守り、超過分は後続パスへ回す
  if (activeDayConstraints.size > 0) {
    const tryPopulateConstrainedDate = (
      targetDate: string,
      constraint: DayConstraint,
      relaxCaps: boolean,
    ) => {
      const slot = capacityMap[targetDate];
      if (!slot || slot.rawMaxMinutes <= 0 || slot.usableMinutes <= 0) return;
      const skippedSeqGroupsOnDate = new Set<string>();

      for (const chunk of sortedChunks) {
        if (placedChunkIds.has(chunk.chunkId)) continue;
        if (chunk.effectiveTier === CATEGORY_TIER.fixed) continue;
        if (isFrontloadPairedInput(chunk)) continue;

        const seqKey = getSequenceGroupKey(chunk);
        if (skippedSeqGroupsOnDate.has(seqKey)) continue;

        if (chunk.deadlineDate && targetDate > chunk.deadlineDate) {
          skippedSeqGroupsOnDate.add(seqKey);
          continue;
        }
        if (!matchesDayConstraint(chunk, constraint, hwIdsWithPairedLink)) {
          continue;
        }

        if (isActivePairedInput(chunk)) {
          const pairBundle = findPairedGroupAndHomework(chunk);
          if (pairBundle) {
            const { pairedChunks, hwChunk: linkedHw } = pairBundle;
            const bundleChunks = [...pairedChunks, linkedHw];
            const pairDeadline = getEarliestDeadline(bundleChunks);
            if (pairDeadline && targetDate > pairDeadline) {
              for (const bc of bundleChunks) {
                skippedSeqGroupsOnDate.add(getSequenceGroupKey(bc));
              }
              continue;
            }
            if (
              !isGroupAllowedByDayConstraint(bundleChunks, targetDate)
            ) {
              continue;
            }
            const pairedItemIds = new Set(pairedChunks.map((p) => p.itemId));
            const prereqOk =
              pairedChunks.every((p) =>
                isPrerequisiteSatisfied(p, targetDate),
              ) &&
              (!linkedHw.prerequisiteItemId ||
                pairedItemIds.has(linkedHw.prerequisiteItemId) ||
                isPrerequisiteSatisfied(linkedHw, targetDate));
            const secDepOk = bundleChunks.every((bc) =>
              isSectionDependencySatisfied(bc, targetDate),
            );
            if (!prereqOk || !secDepOk) {
              for (const bc of bundleChunks) {
                skippedSeqGroupsOnDate.add(getSequenceGroupKey(bc));
              }
              continue;
            }

            let requiredMinutes = getRequiredMinutesForSequenceOnDate(
              linkedHw,
              targetDate,
            );
            for (const p of pairedChunks) {
              requiredMinutes += getRequiredMinutesForSequenceOnDate(
                p,
                targetDate,
              );
            }
            if (!canFitCapacity(slot, requiredMinutes)) {
              for (const bc of bundleChunks) {
                skippedSeqGroupsOnDate.add(getSequenceGroupKey(bc));
              }
              continue;
            }

            if (!relaxCaps) {
              const neededByMaterial = new Map<string, number>();
              for (const bc of bundleChunks) {
                neededByMaterial.set(
                  bc.materialId,
                  (neededByMaterial.get(bc.materialId) ?? 0) + 1,
                );
              }
              let materialOk = true;
              for (const [matId, needed] of neededByMaterial.entries()) {
                const cap = Math.max(
                  PLANNER_DEFAULTS.maxSameMaterialChunksPerDay,
                  getMaterialTargetOnDate(targetDate, matId),
                  needed,
                );
                if (getMaterialCountOnDate(targetDate, matId) + needed > cap) {
                  materialOk = false;
                  break;
                }
              }
              if (!materialOk) {
                for (const bc of bundleChunks) {
                  skippedSeqGroupsOnDate.add(getSequenceGroupKey(bc));
                }
                continue;
              }
            }

            for (const p of pairedChunks) {
              placeChunk(p, targetDate, false);
              pairedLockedChunkIds.add(p.chunkId);
            }
            placeChunk(linkedHw, targetDate, false);
            pairedLockedChunkIds.add(linkedHw.chunkId);
            const seqKeysToNormalize = new Set<string>(
              bundleChunks.map((bc) => getSequenceGroupKey(bc)),
            );
            for (const k of seqKeysToNormalize) {
              normalizeSequenceGroup(k);
            }
            continue;
          }
        }

        if (
          chunk.category === "homework" &&
          hasUnplacedLinkedPairedInput(chunk)
        ) {
          skippedSeqGroupsOnDate.add(seqKey);
          continue;
        }

        if (
          !isPrerequisiteSatisfied(chunk, targetDate) ||
          !isSectionDependencySatisfied(chunk, targetDate)
        ) {
          skippedSeqGroupsOnDate.add(seqKey);
          continue;
        }

        const requiredMinutes = getRequiredMinutesForSequenceOnDate(
          chunk,
          targetDate,
        );
        if (!canFitCapacity(slot, requiredMinutes)) {
          skippedSeqGroupsOnDate.add(seqKey);
          continue;
        }

        if (
          !relaxCaps &&
          (!canFitMaterialCap(targetDate, chunk) ||
            !canFitSubjectCap(slot, chunk))
        ) {
          skippedSeqGroupsOnDate.add(seqKey);
          continue;
        }

        placeChunk(chunk, targetDate, false);
        normalizeSequenceGroup(seqKey);
      }
    };

    const constrainedDates = [...activeDayConstraints.keys()].sort((a, b) =>
      a.localeCompare(b),
    );
    for (const targetDate of constrainedDates) {
      const constraint = activeDayConstraints.get(targetDate)!;
      // まず教材・教科キャップを守りながら usableMinutes 内で配置
      tryPopulateConstrainedDate(targetDate, constraint, false);
      // 特定教科限定・セット課題限定でまだ usableMinutes に余白がある場合、usableMinutes 上限内でキャップを緩和して埋める
      if (
        constraint.onlyPaired ||
        (constraint.allowedSubjects && constraint.allowedSubjects.length > 0)
      ) {
        tryPopulateConstrainedDate(targetDate, constraint, true);
      }
    }
    // 対象タスク配置後、fillRemaining !== false の日は空き枠に通常タスクを配置できるよう開放する
    isDayConstraintFillPass = true;
  }

  // 第1パス：Canonical Comparator 順＆均等化優先で配置（宿題は締切2日前までを目標）
  for (const chunk of sortedChunks) {
    if (placedChunkIds.has(chunk.chunkId)) continue;
    // frontload_before_homework 対象は宿題配置日確定後の専用パスで前倒し配置する
    if (isFrontloadPairedInput(chunk)) continue;

    const seqKey =
      chunk.effectiveTier !== CATEGORY_TIER.fixed
        ? getSequenceGroupKey(chunk)
        : null;
    if (seqKey && deferredSeqGroups.has(seqKey)) {
      deferredForRetry.push(chunk);
      continue;
    }

    if (isActivePairedInput(chunk)) {
      const pairBundle = findPairedGroupAndHomework(chunk);
      if (pairBundle) {
        const { pairedChunks, hwChunk: linkedHw } = pairBundle;
        const pairDeadline = getEarliestDeadline([...pairedChunks, linkedHw]);
        const earlyDates = getEarlyWindowDates(pairDeadline, true);
        const preferEarlierPair =
          Boolean(chunk.isPriorityBoosted) ||
          Boolean(linkedHw.isPriorityBoosted);
        const orderedDates = sortDatesBalanced(
          earlyDates,
          chunk.materialId,
          preferEarlierPair,
        );

        const pairDate = findBestPairGroupDate(
          pairedChunks,
          linkedHw,
          orderedDates,
          {
            ignoreMaterialCap: false,
          },
        );

        if (pairDate) {
          for (const p of pairedChunks) {
            placeChunk(p, pairDate, false);
            pairedLockedChunkIds.add(p.chunkId);
          }
          placeChunk(linkedHw, pairDate, false);
          pairedLockedChunkIds.add(linkedHw.chunkId);
          const seqKeysToNormalize = new Set<string>(
            pairedChunks.map((p) => getSequenceGroupKey(p)),
          );
          seqKeysToNormalize.add(getSequenceGroupKey(linkedHw));
          for (const k of seqKeysToNormalize) {
            normalizeSequenceGroup(k);
          }
        } else {
          deferredForRetry.push(chunk);
          if (seqKey) deferredSeqGroups.add(seqKey);
        }
        continue;
      }
    }

    if (chunk.category === "homework" && hasUnplacedLinkedPairedInput(chunk)) {
      deferredForRetry.push(chunk);
      if (seqKey) deferredSeqGroups.add(seqKey);
      continue;
    }

    const earlyDates = getCandidateDatesForChunk(chunk, true);
    const preferEarlier =
      Boolean(chunk.isPriorityBoosted) ||
      chunk.understanding === "ng" ||
      chunk.understanding === "shaky";
    const orderedDates = sortDatesBalanced(
      earlyDates,
      chunk.materialId,
      preferEarlier,
    );
    const chosenDate = findBestDate(chunk, orderedDates, {
      ignorePrerequisite: false,
      ignoreSubjectCap: false,
      ignoreMaterialCap: false,
    });

    if (chosenDate) {
      placeChunk(chunk, chosenDate, false);
      if (seqKey) normalizeSequenceGroup(seqKey);
    } else {
      deferredForRetry.push(chunk);
      if (seqKey) deferredSeqGroups.add(seqKey);
    }
  }

  // 第2パス：保留分を段階緩和して配置（最初は早期ウィンドウ、無理なら締切当日まで解放）
  // dependsOnSectionId の依存元が後から配置されるケースに備え、配置が進む限り複数ラウンド再試行する
  deferredForRetry.sort(comparePlanChunks);
  const splitPairChunkIds = new Set<string>();
  const unscheduledChunkIds = new Set<string>();

  for (let retryRound = 0; retryRound < 5; retryRound++) {
    const isFinalRound = retryRound === 4;
    for (const chunk of deferredForRetry) {
      if (placedChunkIds.has(chunk.chunkId)) continue;
      // 依存元が未配置の間は最終ラウンドまで見送る
      if (!isFinalRound && getSectionDependencyUnlockDate(chunk) === undefined) {
        continue;
      }

    if (isActivePairedInput(chunk) && !splitPairChunkIds.has(chunk.chunkId)) {
      const pairBundle = findPairedGroupAndHomework(chunk);
      if (pairBundle) {
        const { pairedChunks, hwChunk: linkedHw } = pairBundle;
        const preferEarlierPair =
          Boolean(chunk.isPriorityBoosted) ||
          Boolean(linkedHw.isPriorityBoosted);
        const findPairDateNormal = (
          candidatePaired: PlanChunk[],
        ): string | null => {
          const deadline = getEarliestDeadline([...candidatePaired, linkedHw]);
          const earlyDates = sortDatesBalanced(
            getEarlyWindowDates(deadline, true),
            chunk.materialId,
            preferEarlierPair,
          );
          const fullDates = sortDatesBalanced(
            deadline ? sortedDates.filter((d) => d <= deadline) : sortedDates,
            chunk.materialId,
            preferEarlierPair,
          );
          return (
            findBestPairGroupDate(candidatePaired, linkedHw, earlyDates, {
              ignoreMaterialCap: false,
            }) ??
            findBestPairGroupDate(candidatePaired, linkedHw, earlyDates, {
              ignoreMaterialCap: true,
            }) ??
            findBestPairGroupDate(candidatePaired, linkedHw, fullDates, {
              ignoreMaterialCap: false,
            }) ??
            findBestPairGroupDate(candidatePaired, linkedHw, fullDates, {
              ignoreMaterialCap: true,
            })
          );
        };

        const findPairDateOverflow = (
          candidatePaired: PlanChunk[],
        ): string | null => {
          const deadline = getEarliestDeadline([...candidatePaired, linkedHw]);
          if (!deadline) return null;
          const fullDates = sortDatesBalanced(
            sortedDates.filter((d) => d <= deadline),
            chunk.materialId,
          );
          return findBestPairGroupDate(candidatePaired, linkedHw, fullDates, {
            ignoreMaterialCap: true,
            overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
          });
        };

        // 1. 指定比率のまま通常容量で試行
        // 2. 収まらない場合（比率 1:2 / 1:3）は、いきなり解除せず比率 1:1 に縮小して通常容量で試行
        // 3. それでも収まらない場合は +60分オーバーフロー込みで（指定比率 → 1:1 縮小の順に）試行
        const reducedPaired =
          pairedChunks.length > 1 ? [pairedChunks[0]] : null;
        let activePairedChunks = pairedChunks;
        let pairDate = findPairDateNormal(pairedChunks);
        if (!pairDate && reducedPaired) {
          const reducedNormalDate = findPairDateNormal(reducedPaired);
          if (reducedNormalDate) {
            activePairedChunks = reducedPaired;
            pairDate = reducedNormalDate;
          }
        }
        if (!pairDate) {
          pairDate = findPairDateOverflow(pairedChunks);
        }
        if (!pairDate && reducedPaired) {
          const reducedOverflowDate = findPairDateOverflow(reducedPaired);
          if (reducedOverflowDate) {
            activePairedChunks = reducedPaired;
            pairDate = reducedOverflowDate;
          }
        }

        if (pairDate) {
          // 1:1 へ縮小して配置できた場合、グループから外れた残りのチャンクは単体扱いに戻して後続ループで配置する
          if (activePairedChunks.length < pairedChunks.length) {
            for (const rest of pairedChunks.slice(activePairedChunks.length)) {
              pairGroupByChunkId.delete(rest.chunkId);
              unpairedChunkIds.add(rest.chunkId);
            }
          }
          const slot = capacityMap[pairDate];
          const groupMinutes =
            activePairedChunks.reduce((sum, p) => sum + p.estimatedMinutes, 0) +
            linkedHw.estimatedMinutes;
          const overMinutes =
            slot.assignedMinutes + groupMinutes - slot.usableMinutes;
          for (const p of activePairedChunks) {
            placeChunk(p, pairDate, false);
            pairedLockedChunkIds.add(p.chunkId);
          }
          placeChunk(linkedHw, pairDate, false);
          pairedLockedChunkIds.add(linkedHw.chunkId);
          const extraAllowed =
            overMinutes > 0
              ? new Map([[pairDate, MAX_DEADLINE_OVERFLOW_MINUTES]])
              : undefined;
          const seqKeysToNormalize = new Set<string>(
            activePairedChunks.map((p) => getSequenceGroupKey(p)),
          );
          seqKeysToNormalize.add(getSequenceGroupKey(linkedHw));
          for (const k of seqKeysToNormalize) {
            normalizeSequenceGroup(k, extraAllowed);
          }
          if (overMinutes > 0) {
            diagnostics.push({
              code: "CAPACITY_EXCEEDED",
              message: `締切遵守のため、${pairDate} に通常容量を ${overMinutes}分 超えてペア配置しました（${activePairedChunks.map((p) => p.title).join("・")} / ${linkedHw.title}）。`,
              date: pairDate,
              itemId: chunk.itemId,
              materialId: chunk.materialId,
            });
          }
          continue;
        }

        for (const p of pairedChunks) {
          splitPairChunkIds.add(p.chunkId);
        }
        splitPairChunkIds.add(linkedHw.chunkId);
        diagnostics.push({
          code: "PAIRING_RELAXED",
          message: `「${pairedChunks.map((p) => p.title).join("・")}」と「${linkedHw.title}」の同日ペア配置が容量・締切制約により困難だったため、分割配置を許可しました。`,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
      }
    }

    const preferEarlier =
      Boolean(chunk.isPriorityBoosted) ||
      chunk.understanding === "ng" ||
      chunk.understanding === "shaky";
    const earlyDates = sortDatesBalanced(
      getCandidateDatesForChunk(chunk, true),
      chunk.materialId,
      preferEarlier,
    );
    const fullDates = sortDatesBalanced(
      getCandidateDatesForChunk(chunk, false),
      chunk.materialId,
      preferEarlier,
    );
    const allowOverflow = Boolean(chunk.deadlineDate);
    const isSplitPair = splitPairChunkIds.has(chunk.chunkId);

    // 1. 通常容量（まず早期ウィンドウ、次に締切当日までのフルウィンドウ）
    const singleDate =
      findBestDate(chunk, earlyDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: false,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, earlyDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, fullDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: false,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, fullDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, fullDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: true,
      });

    if (singleDate) {
      placeChunk(chunk, singleDate, isSplitPair);
      if (chunk.effectiveTier !== CATEGORY_TIER.fixed) {
        normalizeSequenceGroup(getSequenceGroupKey(chunk));
      }
      continue;
    }

    // 2. 締切ありのタスク限定：最も負荷の軽い日に +60分 まで緩和
    if (allowOverflow) {
      const overflowDate = findBestDate(chunk, fullDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: true,
        overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
      });
      if (overflowDate) {
        const slot = capacityMap[overflowDate];
        const overMinutes =
          slot.assignedMinutes + chunk.estimatedMinutes - slot.usableMinutes;
        placeChunk(chunk, overflowDate, isSplitPair);
        if (chunk.effectiveTier !== CATEGORY_TIER.fixed) {
          normalizeSequenceGroup(
            getSequenceGroupKey(chunk),
            new Map([[overflowDate, MAX_DEADLINE_OVERFLOW_MINUTES]]),
          );
        }
        diagnostics.push({
          code: "CAPACITY_EXCEEDED",
          message: `締切遵守のため、${overflowDate} に通常容量を ${Math.max(1, overMinutes)}分 超えて配置しました（${chunk.title}）。`,
          date: overflowDate,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
        continue;
      }
    }

    // 3. 依存ゲートでブロックされている場合のみ解除（締切日は厳守）
    if (chunk.prerequisiteItemId) {
      const dateRelaxed = findBestDate(chunk, fullDates, {
        ignorePrerequisite: true,
        ignoreSubjectCap: true,
        ignoreMaterialCap: true,
        overflowMinutes: allowOverflow ? MAX_DEADLINE_OVERFLOW_MINUTES : 0,
      });
      if (dateRelaxed) {
        placeChunk(chunk, dateRelaxed, true);
        if (chunk.effectiveTier !== CATEGORY_TIER.fixed) {
          const extraAllowed = allowOverflow
            ? new Map([[dateRelaxed, MAX_DEADLINE_OVERFLOW_MINUTES]])
            : undefined;
          normalizeSequenceGroup(getSequenceGroupKey(chunk), extraAllowed);
        }
        diagnostics.push({
          code: "PREREQUISITE_BLOCKED",
          message: `「${chunk.title}」は前提インプットの配置が間に合わなかったため、依存ロックを緩和して配置しました。`,
          date: dateRelaxed,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
        diagnostics.push({
          code: "PAIRING_RELAXED",
          message: `「${chunk.title}」のペア配置ロックを締切遵守のため解除しました（${dateRelaxed}）。`,
          date: dateRelaxed,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
        continue;
      }
    }

    // 4. 締切日以降へは流さず unscheduled へ入れ、警告を出す
    if (unscheduledChunkIds.has(chunk.chunkId)) continue;
    if (!isFinalRound && getSectionDependencyUnlockDate(chunk) === undefined) {
      continue;
    }
    unscheduledChunkIds.add(chunk.chunkId);
    const message = chunk.deadlineDate
      ? `「${chunk.title}」（${chunk.estimatedMinutes}分）は締切（${chunk.deadlineDate}）までに物理的に収まらなかったため未配置になりました。`
      : `「${chunk.title}」（${chunk.estimatedMinutes}分）は対象期間の容量上限を超えたため配置できませんでした。`;
    unscheduled.push({
      chunk,
      reason: chunk.deadlineDate ? "DEADLINE_MISSED" : "CAPACITY_EXCEEDED",
      message,
    });
    diagnostics.push({
      code: chunk.deadlineDate ? "DEADLINE_MISSED" : "CAPACITY_EXCEEDED",
      message,
      itemId: chunk.itemId,
      materialId: chunk.materialId,
    });
    }
    if (placedChunkIds.size === rawChunks.length) break;
  }

  // 第2.5パス：frontload_before_homework モードのインプットチャンクを、
  // 対応する宿題チャンクの配置日までに均等割りして前倒し配置する
  if (frontloadChunksByHwId.size > 0) {
    recalculateCapacity();
    for (const [linkedHwId, fChunks] of frontloadChunksByHwId.entries()) {
      const placedHwTasks = tasks
        .filter(
          (t) =>
            t.category === "homework" &&
            (t.homeworkId === linkedHwId || t.itemId === linkedHwId),
        )
        .sort((a, b) => {
          const dCmp = a.date.localeCompare(b.date);
          if (dCmp !== 0) return dCmp;
          const cA = chunkById.get(a.chunkId);
          const cB = chunkById.get(b.chunkId);
          if (cA && cB) return compareByUnitAsc(cA, cB);
          return a.chunkId.localeCompare(b.chunkId);
        });

      const hwCount = placedHwTasks.length;
      const totalFrontload = fChunks.length;

      // 宿題チャンク数に応じてインプットチャンクを均等割りし、各チャンクの上限日を決定
      if (hwCount > 0) {
        const basePerHw = Math.floor(totalFrontload / hwCount);
        const remPerHw = totalFrontload % hwCount;
        let cursor = 0;
        for (let g = 0; g < hwCount; g++) {
          const groupSize = basePerHw + (g < remPerHw ? 1 : 0);
          const hwTask = placedHwTasks[g];
          for (let k = 0; k < groupSize && cursor < totalFrontload; k++) {
            const fc = fChunks[cursor++];
            const capDate =
              fc.deadlineDate && fc.deadlineDate < hwTask.date
                ? fc.deadlineDate
                : hwTask.date;
            frontloadMaxDateByChunkId.set(fc.chunkId, capDate);
            frontloadHwChunkIdByInputChunkId.set(fc.chunkId, hwTask.chunkId);
            const list =
              frontloadInputChunkIdsByHwChunkId.get(hwTask.chunkId) ?? [];
            list.push(fc.chunkId);
            frontloadInputChunkIdsByHwChunkId.set(hwTask.chunkId, list);
          }
        }
      }

      // 均等割りされた各チャンクを、対応宿題の配置日以前（前日以前を優先、不可能なら同日）に前倒し配置
      for (const chunk of fChunks) {
        if (placedChunkIds.has(chunk.chunkId)) continue;
        const maxDate = getEffectiveDeadlineDate(chunk);
        const strictBeforeDates = sortDatesBalanced(
          maxDate ? sortedDates.filter((d) => d < maxDate) : sortedDates,
          chunk.materialId,
        );
        const upToMaxDates = sortDatesBalanced(
          maxDate ? sortedDates.filter((d) => d <= maxDate) : sortedDates,
          chunk.materialId,
        );

        const chosenDate =
          findBestDate(chunk, strictBeforeDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: false,
            ignoreMaterialCap: false,
          }) ??
          findBestDate(chunk, strictBeforeDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: true,
            ignoreMaterialCap: false,
          }) ??
          findBestDate(chunk, strictBeforeDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: true,
            ignoreMaterialCap: true,
          }) ??
          findBestDate(chunk, upToMaxDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: false,
            ignoreMaterialCap: false,
          }) ??
          findBestDate(chunk, upToMaxDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: true,
            ignoreMaterialCap: false,
          }) ??
          findBestDate(chunk, upToMaxDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: true,
            ignoreMaterialCap: true,
          });

        if (chosenDate) {
          placeChunk(chunk, chosenDate, false);
          normalizeSequenceGroup(getSequenceGroupKey(chunk));
          continue;
        }

        // 宿題配置日までに収めるため +60分 オーバーフロー緩和
        if (maxDate) {
          const overflowDate = findBestDate(chunk, upToMaxDates, {
            ignorePrerequisite: false,
            ignoreSubjectCap: true,
            ignoreMaterialCap: true,
            overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
          });
          if (overflowDate) {
            const slot = capacityMap[overflowDate];
            const overMinutes =
              slot.assignedMinutes +
              chunk.estimatedMinutes -
              slot.usableMinutes;
            placeChunk(chunk, overflowDate, false);
            normalizeSequenceGroup(
              getSequenceGroupKey(chunk),
              new Map([[overflowDate, MAX_DEADLINE_OVERFLOW_MINUTES]]),
            );
            diagnostics.push({
              code: "CAPACITY_EXCEEDED",
              message: `宿題前倒し配置のため、${overflowDate} に通常容量を ${Math.max(1, overMinutes)}分 超えて配置しました（${chunk.title}）。`,
              date: overflowDate,
              itemId: chunk.itemId,
              materialId: chunk.materialId,
            });
            continue;
          }
        }

        const message = maxDate
          ? `「${chunk.title}」（${chunk.estimatedMinutes}分）は対応する宿題の配置日（${maxDate}）までに収まらなかったため未配置になりました。`
          : `「${chunk.title}」（${chunk.estimatedMinutes}分）は対象期間の容量上限を超えたため配置できませんでした。`;
        unscheduled.push({
          chunk,
          reason: maxDate ? "DEADLINE_MISSED" : "CAPACITY_EXCEEDED",
          message,
        });
        diagnostics.push({
          code: maxDate ? "DEADLINE_MISSED" : "CAPACITY_EXCEEDED",
          message,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
      }
    }
  }

  // 最終安全網：全シーケンスグループについて日付昇順・ページ昇順を保証
  recalculateCapacity();
  for (const groupKey of chunksBySeqGroup.keys()) {
    normalizeSequenceGroup(groupKey);
  }
  recalculateCapacity();

  // 軽い改善ループ：ペア非ロック・非固定のタスクを1件ずつ動かして評価スコアが下がるなら採用
  // （ただし同一シーケンスグループ内の startUnit / chunkIndex 昇順を壊す移動は禁止）
  let currentScore = evaluateSchedule({
    tasks,
    unscheduled,
    capacitySummary: capacityMap,
    sortedDates,
    linkedHomeworkByItemId,
    frontloadMaxDateByChunkId,
    deadlineByItemId,
    homeworkEarlyFinishDays: HOMEWORK_EARLY_FINISH_DAYS,
  }).total;

  for (let iter = 0; iter < MAX_IMPROVEMENT_ITERATIONS; iter++) {
    let bestMove: {
      task: AllocatedTask;
      toDate: string;
      score: number;
    } | null = null;

    for (const task of tasks) {
      if (
        task.effectiveTier === CATEGORY_TIER.fixed ||
        pairedLockedChunkIds.has(task.chunkId)
      ) {
        continue;
      }
      const chunk = chunkById.get(task.chunkId);
      if (!chunk || chunk.prerequisiteItemId) continue;

      const fromDate = task.date;
      const deadline = getEffectiveDeadlineDate(chunk);
      const seqKey = getSequenceGroupKey(chunk);
      let minSeqDate = "";
      let maxSeqDate = "9999-12-31";
      // このタスクが宿題で、前倒しインプットチャンク群に参照されている場合は、それらの最大配置日より前には動かさない
      const linkedFrontloadIds = frontloadInputChunkIdsByHwChunkId.get(
        task.chunkId,
      );
      if (linkedFrontloadIds && linkedFrontloadIds.length > 0) {
        for (const fid of linkedFrontloadIds) {
          const fTask = tasks.find((t) => t.chunkId === fid);
          if (fTask && fTask.date > minSeqDate) {
            minSeqDate = fTask.date;
          }
        }
      }
      // このタスクが frontload インプットの場合、対応宿題の現在配置日を超えないようにする
      const linkedHwChunkId = frontloadHwChunkIdByInputChunkId.get(
        task.chunkId,
      );
      if (linkedHwChunkId) {
        const hwTask = tasks.find((t) => t.chunkId === linkedHwChunkId);
        if (hwTask && hwTask.date < maxSeqDate) {
          maxSeqDate = hwTask.date;
        }
      }
      // このタスク自身の前提単元（dependsOnSectionId）の解禁日より前には動かさない
      const depUnlockDate = getSectionDependencyUnlockDate(chunk);
      if (depUnlockDate && depUnlockDate > minSeqDate) {
        minSeqDate = depUnlockDate;
      }
      // このタスクが他の単元の前提単元になっている場合、依存先タスクの配置日より後（同日含む）には動かさない
      if (task.sectionId) {
        const depSecIds = dependentSectionIdsByDep.get(task.sectionId);
        if (depSecIds && depSecIds.length > 0) {
          for (const other of tasks) {
            if (!other.sectionId || !depSecIds.includes(other.sectionId)) continue;
            const prevDay = addDays(other.date, -1);
            if (prevDay < maxSeqDate) {
              maxSeqDate = prevDay;
            }
          }
        }
      }
      for (const other of tasks) {
        if (other === task) continue;
        const otherChunk = chunkById.get(other.chunkId);
        if (!otherChunk || getSequenceGroupKey(otherChunk) !== seqKey) continue;
        const cmp = compareByUnitAsc(otherChunk, chunk);
        if (cmp < 0 && other.date > minSeqDate) {
          minSeqDate = other.date;
        } else if (cmp > 0 && other.date < maxSeqDate) {
          maxSeqDate = other.date;
        }
      }

      for (const toDate of sortedDates) {
        if (toDate === fromDate) continue;
        if (deadline && toDate > deadline) continue;
        if (toDate < minSeqDate || toDate > maxSeqDate) continue;
        if (!isChunkAllowedByDayConstraint(chunk, toDate)) continue;

        const targetSlot = capacityMap[toDate];
        if (
          !targetSlot ||
          targetSlot.assignedMinutes + task.estimatedMinutes >
            targetSlot.usableMinutes
        ) {
          continue;
        }

        task.date = toDate;
        recalculateCapacity();
        const nextScore = evaluateSchedule({
          tasks,
          unscheduled,
          capacitySummary: capacityMap,
          sortedDates,
          linkedHomeworkByItemId,
          frontloadMaxDateByChunkId,
          deadlineByItemId,
          homeworkEarlyFinishDays: HOMEWORK_EARLY_FINISH_DAYS,
        }).total;
        task.date = fromDate;

        if (
          nextScore < currentScore &&
          (!bestMove || nextScore < bestMove.score)
        ) {
          bestMove = { task, toDate, score: nextScore };
        }
      }
    }

    recalculateCapacity();
    if (!bestMove) break;

    bestMove.task.date = bestMove.toDate;
    // 宿題が移動した場合、紐づく frontload チャンクの上限日も同期する
    const movedFrontloadIds = frontloadInputChunkIdsByHwChunkId.get(
      bestMove.task.chunkId,
    );
    if (movedFrontloadIds) {
      for (const fid of movedFrontloadIds) {
        const fChunk = chunkById.get(fid);
        const nextCap =
          fChunk?.deadlineDate && fChunk.deadlineDate < bestMove.toDate
            ? fChunk.deadlineDate
            : bestMove.toDate;
        frontloadMaxDateByChunkId.set(fid, nextCap);
      }
    }
    currentScore = bestMove.score;
    recalculateCapacity();
  }

  // 最終ソート：日付昇順 → 同日内は紐づく paired_input を homework より前 → 同一教材は startUnit 昇順
  const isPairedBeforeHomework = (
    a: AllocatedTask,
    b: AllocatedTask,
  ): boolean => {
    if (a.category !== "paired_input" || b.category !== "homework")
      return false;
    const linkedHwId = linkedHomeworkByItemId.get(a.itemId);
    if (!linkedHwId) return false;
    return linkedHwId === b.homeworkId || linkedHwId === b.itemId;
  };

  tasks.sort((a, b) => {
    const dateCmp = a.date.localeCompare(b.date);
    if (dateCmp !== 0) return dateCmp;

    if (isPairedBeforeHomework(a, b)) return -1;
    if (isPairedBeforeHomework(b, a)) return 1;

    if (a.materialId === b.materialId) {
      const chunkA = chunkById.get(a.chunkId);
      const chunkB = chunkById.get(b.chunkId);
      if (chunkA && chunkB) {
        return compareByUnitAsc(chunkA, chunkB);
      }
    }

    const uCmp =
      resolveUnderstandingRank(a.understanding) -
      resolveUnderstandingRank(b.understanding);
    if (uCmp !== 0) return uCmp;

    return a.orderInDay - b.orderInDay;
  });

  let prevDate = "";
  let currentOrder = 0;
  for (const task of tasks) {
    if (task.date !== prevDate) {
      prevDate = task.date;
      currentOrder = 0;
    }
    task.orderInDay = currentOrder++;
    if (pairedLockedChunkIds.has(task.chunkId)) {
      task.isPairedLocked = true;
    }
  }

  return {
    tasks,
    unscheduled,
    diagnostics,
    capacitySummary: capacityMap,
  };
}

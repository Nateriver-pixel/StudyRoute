// src/lib/planner/planAllocator.ts
import { buildPlanChunks } from "./chunker";
import {
  buildCapacityMap,
  canFitCapacity,
  canFitSubjectCap,
  consumeCapacity,
  sortPlanChunks,
} from "./priorityAndCapacity";
import {
  CATEGORY_TIER,
  PLANNER_DEFAULTS,
  type AllocatedTask,
  type AllocateScheduleOutput,
  type DayCapacitySlot,
  type PlanChunk,
  type PlanDiagnostic,
  type PlannerInputItem,
  type UnscheduledChunk,
} from "./types";

export interface AllocateScheduleInput {
  items: PlannerInputItem[];
  dates: string[]; // 対象日付リスト（昇順、例: ["2026-12-24", ..., "2027-01-07"]）
  getRawMaxMinutes: (date: string) => number;
  fixedMinutesByDate?: Record<string, number>;
  bufferRatio?: number;
  completedItemIds?: string[]; // すでに完了している前提アイテムID
}

/**
 * 決定論的TS配分エンジン（メイン純粋関数）
 * 1. Normalize & Chunk (buildPlanChunks)
 * 2. Capacity Map (buildCapacityMap: 15%バッファ & T0天引き)
 * 3. Canonical Sort (sortPlanChunks)
 * 4. Deterministic Allocation (依存ゲート・科目分散キャップ・締切デッドロック解除弁)
 * 5. Reconcile & Diagnostics (unscheduled / diagnostics の返却)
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
    completedItemIds = [],
  } = input;

  // 日付を昇順に正規化
  const sortedDates = [...dates].sort((a, b) => a.localeCompare(b));

  // 1. 正規化・チャンク分割
  const rawChunks = buildPlanChunks(items);

  // 2. 容量確定（バッファ15%・T0天引き）
  const capacityMap: Record<string, DayCapacitySlot> = buildCapacityMap({
    dates: sortedDates,
    getRawMaxMinutes,
    fixedMinutesByDate,
    bufferRatio,
  });

  // 2.5 前・中・後 = 5:3:2 のソフト上限マップを算出
  // ※ 平日など usableMinutes が少ない日に後半のソフト上限が 1チャンク分(60分)未満になって
  //    第1パスで全滅するのを防ぐため、min(usableMinutes, maxChunkMinutes) を下限として保証する。
  const softCapByDate = new Map<string, number>();
  const totalDays = sortedDates.length;
  const frontEnd = Math.ceil(totalDays / 3);
  const middleEnd = Math.ceil((totalDays * 2) / 3);
  const roundStep = PLANNER_DEFAULTS.roundStepMinutes;
  const roundToStep = (minutes: number): number =>
    Math.round(minutes / roundStep) * roundStep;

  for (let i = 0; i < totalDays; i++) {
    const date = sortedDates[i];
    const slot = capacityMap[date];
    if (!slot) continue;

    let rawSoftCap: number;
    if (totalDays < 3 || i < frontEnd) {
      rawSoftCap = slot.usableMinutes * PLANNER_DEFAULTS.frontPhaseRatio;
    } else if (i < middleEnd) {
      rawSoftCap = roundToStep(
        slot.usableMinutes * PLANNER_DEFAULTS.middlePhaseRatio,
      );
    } else {
      rawSoftCap = roundToStep(
        slot.usableMinutes * PLANNER_DEFAULTS.backPhaseRatio,
      );
    }

    const minFloor = Math.min(
      slot.usableMinutes,
      PLANNER_DEFAULTS.maxChunkMinutes,
    );
    const clampedSoftCap = Math.min(
      slot.usableMinutes,
      Math.max(rawSoftCap, minFloor),
    );
    softCapByDate.set(date, clampedSoftCap);
  }

  // 3. 完全タイブレーク順でソート
  const sortedChunks = sortPlanChunks(rawChunks);

  // 割り当て済みチャンクの追跡用
  const tasks: AllocatedTask[] = [];
  const unscheduled: UnscheduledChunk[] = [];
  const diagnostics: PlanDiagnostic[] = [];
  const placedChunkIds = new Set<string>();

  // chunkId -> PlanChunk の参照マップ（最終出力ソート用）
  const chunkById = new Map<string, PlanChunk>();
  for (const c of sortedChunks) {
    chunkById.set(c.chunkId, c);
  }

  // paired_input の itemId -> 紐づく homeworkId (または itemId) の対応マップ
  const linkedHomeworkByItemId = new Map<string, string>();
  for (const item of items) {
    if (item.category === "paired_input" && item.linkedHomeworkId) {
      linkedHomeworkByItemId.set(item.id, item.linkedHomeworkId);
    }
  }

  const compareByUnitAsc = (a: PlanChunk, b: PlanChunk): number => {
    if (a.startUnit !== b.startUnit) return a.startUnit - b.startUnit;
    return a.chunkIndex - b.chunkIndex;
  };

  // materialId ごとのチャンク一覧（startUnit / chunkIndex 昇順）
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

  const findFirstUnplacedChunkForMaterial = (
    materialId: string,
  ): PlanChunk | null => {
    const list = chunksByMaterialId.get(materialId);
    if (!list) return null;
    return list.find((c) => !placedChunkIds.has(c.chunkId)) ?? null;
  };

  const findFirstUnplacedChunk = (chunk: PlanChunk): PlanChunk | null => {
    if (chunk.category === "paired_input") {
      const linkedHwId = linkedHomeworkByItemId.get(chunk.itemId);
      if (linkedHwId) {
        return findFirstUnplacedPairedInput(linkedHwId);
      }
    }
    const matId = chunk.materialId ?? chunk.itemId;
    return findFirstUnplacedChunkForMaterial(matId);
  };

  // 前提アイテム（prerequisiteItemId）がいつ配置されたかを記録するマップ
  // key: itemId -> 最も早い配置日 (YYYY-MM-DD)
  const itemFirstScheduledDate = new Map<string, string>();
  const completedItemSet = new Set(completedItemIds);
  const dayOrderCounter = new Map<string, number>();
  // 日ごとの paired_input 割り当て合計時間（分）
  const usedPairedInputMinutes = new Map<string, number>();
  // 日ごとの教材別チャンク数（key: `${date}__${materialId}`）
  const usedMaterialCountByDate = new Map<string, number>();
  // 日ごとの配置済みペアの教科（同じ日に同じ教科のペアを複数置かないため）
  const usedPairSubjectsByDate = new Map<string, Set<string>>();

  const recordPairSubject = (date: string, subject: string) => {
    let set = usedPairSubjectsByDate.get(date);
    if (!set) {
      set = new Set<string>();
      usedPairSubjectsByDate.set(date, set);
    }
    set.add(subject);
  };

  /**
   * 同一教材のチャンクが対象日の上限（1日あたり maxSameMaterialChunksPerDay）内に収まるか判定
   */
  const canFitMaterialCap = (date: string, chunk: PlanChunk): boolean => {
    const key = `${date}__${chunk.materialId}`;
    const count = usedMaterialCountByDate.get(key) ?? 0;
    return count < PLANNER_DEFAULTS.maxSameMaterialChunksPerDay;
  };

  /**
   * 対象日の paired_input 割り当て上限（分）を返す（5分単位切り捨て）
   * 平日など usableMinutes が少ない日でも最低1チャンク分（maxChunkMinutes、ただし usableMinutes 以内）は許可する
   */
  const getDailyPairedInputCap = (slot: DayCapacitySlot): number => {
    const baseCap = Math.min(
      Math.floor(
        slot.usableMinutes * PLANNER_DEFAULTS.maxPairedInputRatioPerDay,
      ),
      PLANNER_DEFAULTS.maxPairedInputMinutesPerDay,
    );
    const rawCap = Math.min(
      slot.usableMinutes,
      Math.max(baseCap, PLANNER_DEFAULTS.maxChunkMinutes),
    );
    const step = PLANNER_DEFAULTS.roundStepMinutes;
    return Math.floor(rawCap / step) * step;
  };

  /**
   * paired_input チャンクが対象日の上限内に収まるか判定
   */
  const canFitPairedInputCap = (
    slot: DayCapacitySlot,
    chunk: PlanChunk,
  ): boolean => {
    if (chunk.category !== "paired_input") return true;
    const used = usedPairedInputMinutes.get(slot.date) ?? 0;
    const cap = getDailyPairedInputCap(slot);
    return used + chunk.estimatedMinutes <= cap;
  };

  const nextOrder = (date: string): number => {
    const cur = dayOrderCounter.get(date) ?? 0;
    dayOrderCounter.set(date, cur + 1);
    return cur;
  };

  /**
   * 依存ゲート判定（same_day_ok）
   * 前提アイテムが未指定、すでに完了済み、または対象日以前に配置済みなら true
   */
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

  /**
   * 候補日のうち最初に配置できる日を探す
   */
  const findBestDate = (
    chunk: PlanChunk,
    candidateDates: string[],
    options: {
      ignoreSoftCap: boolean;
      ignorePrerequisite: boolean;
      ignoreSubjectCap: boolean;
      ignorePairedInputCap: boolean;
      ignoreMaterialCap: boolean;
    },
  ): string | null => {
    for (const date of candidateDates) {
      const slot = capacityMap[date];
      if (!slot) continue;

      if (!canFitCapacity(slot, chunk.estimatedMinutes)) continue;
      if (!options.ignoreSoftCap) {
        const softCap = softCapByDate.get(date) ?? slot.usableMinutes;
        if (slot.assignedMinutes + chunk.estimatedMinutes > softCap) continue;
      }
      if (
        !options.ignorePrerequisite &&
        !isPrerequisiteSatisfied(chunk, date)
      ) {
        continue;
      }
      if (!options.ignoreMaterialCap && !canFitMaterialCap(date, chunk)) {
        continue;
      }
      if (!options.ignoreSubjectCap && !canFitSubjectCap(slot, chunk)) {
        continue;
      }
      if (!options.ignorePairedInputCap && !canFitPairedInputCap(slot, chunk)) {
        continue;
      }

      return date;
    }
    return null;
  };

  // linkedHomeworkId ごとに paired_input のチャンク群を startUnit 昇順で管理
  const pairedInputGroupsByHwId = new Map<string, PlanChunk[]>();
  const homeworkGroupsByHwId = new Map<string, PlanChunk[]>();
  const compareForRetry = (a: PlanChunk, b: PlanChunk): number => {
    if (a.effectiveTier !== b.effectiveTier) {
      return a.effectiveTier - b.effectiveTier;
    }
    if (a.deadlineDate && b.deadlineDate && a.deadlineDate !== b.deadlineDate) {
      return a.deadlineDate.localeCompare(b.deadlineDate);
    }
    if (a.deadlineDate && !b.deadlineDate) return -1;
    if (!a.deadlineDate && b.deadlineDate) return 1;
    if (a.materialId === b.materialId) {
      return compareByUnitAsc(a, b);
    }
    return compareByUnitAsc(a, b);
  };

  for (const c of sortedChunks) {
    if (c.category === "paired_input") {
      const linkedHwId = linkedHomeworkByItemId.get(c.itemId);
      if (linkedHwId) {
        const list = pairedInputGroupsByHwId.get(linkedHwId) ?? [];
        list.push(c);
        pairedInputGroupsByHwId.set(linkedHwId, list);
      }
    } else if (c.category === "homework") {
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
  for (const list of pairedInputGroupsByHwId.values()) {
    list.sort(compareByUnitAsc);
  }
  for (const list of homeworkGroupsByHwId.values()) {
    list.sort(compareByUnitAsc);
  }

  /**
   * linkedHomeworkId に紐づく未配置の paired_input のうち一番若いページ（先頭チャンク）を返す
   */
  const findFirstUnplacedPairedInput = (
    linkedHwId: string,
  ): PlanChunk | null => {
    const list = pairedInputGroupsByHwId.get(linkedHwId);
    if (!list) return null;
    return list.find((c) => !placedChunkIds.has(c.chunkId)) ?? null;
  };

  /**
   * paired_input チャンクに紐づく未配置の homework のうち一番若いチャンクを返す
   */
  const findPairedHomeworkChunk = (
    pairedChunk: PlanChunk,
  ): PlanChunk | null => {
    if (pairedChunk.category !== "paired_input") return null;
    const linkedHwId = linkedHomeworkByItemId.get(pairedChunk.itemId);
    if (!linkedHwId) return null;
    const list = homeworkGroupsByHwId.get(linkedHwId);
    if (!list) return null;
    return list.find((c) => !placedChunkIds.has(c.chunkId)) ?? null;
  };

  /**
   * homework チャンクを参照している未配置の paired_input チャンクが存在するか判定
   */
  const hasUnplacedLinkedPairedInput = (hwChunk: PlanChunk): boolean => {
    if (hwChunk.category !== "homework") return false;
    const byHwId = hwChunk.homeworkId
      ? findFirstUnplacedPairedInput(hwChunk.homeworkId)
      : null;
    if (byHwId) return true;
    return findFirstUnplacedPairedInput(hwChunk.itemId) !== null;
  };

  /**
   * paired_input と紐づく homework の2チャンクが同じ日にセットで収まる最初の日を探す
   */
  const findBestPairDate = (
    pairedChunk: PlanChunk,
    hwChunk: PlanChunk,
    candidateDates: string[],
    options: {
      ignoreSoftCap: boolean;
      ignoreSubjectCap: boolean;
      ignorePairedInputCap: boolean;
      ignoreMaterialCap: boolean;
    },
  ): string | null => {
    const combinedMinutes =
      pairedChunk.estimatedMinutes + hwChunk.estimatedMinutes;
    for (const date of candidateDates) {
      const slot = capacityMap[date];
      if (!slot) continue;

      if (!canFitCapacity(slot, combinedMinutes)) continue;
      if (!options.ignoreSoftCap) {
        const softCap = softCapByDate.get(date) ?? slot.usableMinutes;
        if (slot.assignedMinutes + combinedMinutes > softCap) continue;
      }
      if (!options.ignoreMaterialCap) {
        if (
          !canFitMaterialCap(date, pairedChunk) ||
          !canFitMaterialCap(date, hwChunk)
        ) {
          continue;
        }
      }
      if (
        !options.ignorePairedInputCap &&
        !canFitPairedInputCap(slot, pairedChunk)
      ) {
        continue;
      }
      if (!options.ignoreSubjectCap) {
        // 同じ教科のペアは1日1組までに制限し、1組分であれば科目上限（50%）超過を許可する
        if (usedPairSubjectsByDate.get(date)?.has(pairedChunk.subject)) {
          continue;
        }
      }

      return date;
    }
    return null;
  };

  // 4. 割り当てループ
  const deferredForRetry: PlanChunk[] = [];
  // 宿題がすべて配置済みで残った paired_input（本来の T2 ティアとして順繰りに配置）
  const deferredForRemainingPairedInput: PlanChunk[] = [];

  const placeChunk = (
    chunk: PlanChunk,
    date: string,
    isRelaxedPairing: boolean,
  ) => {
    const slot = capacityMap[date];
    consumeCapacity(slot, chunk);
    placedChunkIds.add(chunk.chunkId);

    if (chunk.category === "paired_input") {
      usedPairedInputMinutes.set(
        date,
        (usedPairedInputMinutes.get(date) ?? 0) + chunk.estimatedMinutes,
      );
    }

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
    });
  };

  // 第1パス：締切内・依存ゲート遵守・科目分散キャップ遵守で配置（paired_input は紐づく homework と同日アトミック配置）
  for (const chunk of sortedChunks) {
    if (placedChunkIds.has(chunk.chunkId)) continue;

    if (chunk.category === "paired_input") {
      const linkedHwId = linkedHomeworkByItemId.get(chunk.itemId);
      if (linkedHwId) {
        // 常に startUnit 昇順で一番若い未配置チャンクを先頭として扱う
        const firstPaired = findFirstUnplacedPairedInput(linkedHwId);
        if (!firstPaired || placedChunkIds.has(firstPaired.chunkId)) continue;

        const linkedHw = findPairedHomeworkChunk(firstPaired);
        if (linkedHw) {
          const pairDeadline =
            firstPaired.deadlineDate && linkedHw.deadlineDate
              ? firstPaired.deadlineDate < linkedHw.deadlineDate
                ? firstPaired.deadlineDate
                : linkedHw.deadlineDate
              : (firstPaired.deadlineDate ?? linkedHw.deadlineDate);
          const deadlineDates = pairDeadline
            ? sortedDates.filter((d) => d <= pairDeadline)
            : sortedDates;

          const chosenPairDate = findBestPairDate(
            firstPaired,
            linkedHw,
            deadlineDates,
            {
              ignoreSoftCap: false,
              ignoreSubjectCap: false,
              ignorePairedInputCap: false,
              ignoreMaterialCap: false,
            },
          );

          if (chosenPairDate) {
            placeChunk(firstPaired, chosenPairDate, false);
            placeChunk(linkedHw, chosenPairDate, false);
            recordPairSubject(chosenPairDate, firstPaired.subject);
          } else {
            // 片方だけ先に流さず、第2パスで再試行する
            deferredForRetry.push(firstPaired);
          }
          continue;
        }

        // homework 側がすべて配置済みで paired_input だけが残った場合は、
        // T1 相当で最優先配置せず本来のティア（T2）のまま順繰りに配置する
        deferredForRemainingPairedInput.push({
          ...chunk,
          effectiveTier: CATEGORY_TIER.paired_input,
        });
        continue;
      }
    }

    // 紐づく前提教材（paired_input）がまだ未配置なら、homework 単体では先に流さない
    if (chunk.category === "homework" && hasUnplacedLinkedPairedInput(chunk)) {
      deferredForRetry.push(chunk);
      continue;
    }

    const deadlineDates = chunk.deadlineDate
      ? sortedDates.filter((d) => d <= chunk.deadlineDate!)
      : sortedDates;

    const chosenDate = findBestDate(chunk, deadlineDates, {
      ignoreSoftCap: false,
      ignorePrerequisite: false,
      ignoreSubjectCap: false,
      ignorePairedInputCap: false,
      ignoreMaterialCap: false,
    });

    if (chosenDate) {
      placeChunk(chunk, chosenDate, false);
    } else {
      deferredForRetry.push(chunk);
    }
  }

  // 第1.5パス：homework が配置済みで残った paired_input を本来の T2 ティアとして startUnit 昇順で配置
  deferredForRemainingPairedInput.sort(compareByUnitAsc);
  for (const rawChunk of deferredForRemainingPairedInput) {
    const chunk = findFirstUnplacedChunk(rawChunk) ?? rawChunk;
    if (placedChunkIds.has(chunk.chunkId)) continue;
    const deadlineDates = chunk.deadlineDate
      ? sortedDates.filter((d) => d <= chunk.deadlineDate!)
      : sortedDates;
    const chosenDate = findBestDate(chunk, deadlineDates, {
      ignoreSoftCap: false,
      ignorePrerequisite: false,
      ignoreSubjectCap: false,
      ignorePairedInputCap: false,
      ignoreMaterialCap: false,
    });
    if (chosenDate) {
      placeChunk(chunk, chosenDate, false);
    } else {
      deferredForRetry.push(chunk);
    }
  }

  // 第2パス前に、ティア・締切・ページ番号（startUnit）昇順で再整列して割り込みを防ぐ
  deferredForRetry.sort(compareForRetry);

  // 第2パス：保留分を緩和して再試行
  for (const rawChunk of deferredForRetry) {
    let chunk = findFirstUnplacedChunk(rawChunk) ?? rawChunk;
    if (chunk.category === "paired_input") {
      const linkedHwId = linkedHomeworkByItemId.get(chunk.itemId);
      if (linkedHwId) {
        const firstPaired = findFirstUnplacedPairedInput(linkedHwId);
        if (!firstPaired || placedChunkIds.has(firstPaired.chunkId)) continue;
        // 紐づく homework がすでに配置済みなら本来の T2 ティアとして扱う
        const hasRemainingHw = findPairedHomeworkChunk(firstPaired) !== null;
        chunk = hasRemainingHw
          ? firstPaired
          : { ...firstPaired, effectiveTier: CATEGORY_TIER.paired_input };
      }
    }
    if (placedChunkIds.has(chunk.chunkId)) continue;

    // paired_input と紐づく homework がまだ両方とも未配置なら、まず同日ペア配置を緩和して再試行
    if (chunk.category === "paired_input") {
      const linkedHw = findPairedHomeworkChunk(chunk);
      if (linkedHw) {
        const pairDeadline =
          chunk.deadlineDate && linkedHw.deadlineDate
            ? chunk.deadlineDate < linkedHw.deadlineDate
              ? chunk.deadlineDate
              : linkedHw.deadlineDate
            : (chunk.deadlineDate ?? linkedHw.deadlineDate);
        const deadlineDates = pairDeadline
          ? sortedDates.filter((d) => d <= pairDeadline)
          : sortedDates;

        const pairRelaxAttempts: Array<{
          ignoreSoftCap: boolean;
          ignoreMaterialCap: boolean;
          ignoreSubjectCap: boolean;
          ignorePairedInputCap: boolean;
        }> = [
          // 緩和レベル0: 5:3:2 ソフト上限のみ解除
          {
            ignoreSoftCap: true,
            ignoreMaterialCap: false,
            ignoreSubjectCap: false,
            ignorePairedInputCap: false,
          },
          // まず別日に逃がす（ignoreMaterialCap: false）
          {
            ignoreSoftCap: true,
            ignoreMaterialCap: false,
            ignoreSubjectCap: true,
            ignorePairedInputCap: false,
          },
          {
            ignoreSoftCap: true,
            ignoreMaterialCap: false,
            ignoreSubjectCap: true,
            ignorePairedInputCap: true,
          },
          // 最後の手段（ignoreMaterialCap: true）
          {
            ignoreSoftCap: true,
            ignoreMaterialCap: true,
            ignoreSubjectCap: false,
            ignorePairedInputCap: false,
          },
          {
            ignoreSoftCap: true,
            ignoreMaterialCap: true,
            ignoreSubjectCap: true,
            ignorePairedInputCap: false,
          },
          {
            ignoreSoftCap: true,
            ignoreMaterialCap: true,
            ignoreSubjectCap: true,
            ignorePairedInputCap: true,
          },
        ];

        let placedPair = false;
        for (const attempt of pairRelaxAttempts) {
          const pairDate = findBestPairDate(
            chunk,
            linkedHw,
            deadlineDates,
            attempt,
          );
          if (pairDate) {
            placeChunk(chunk, pairDate, false);
            placeChunk(linkedHw, pairDate, false);
            recordPairSubject(pairDate, chunk.subject);
            placedPair = true;
            break;
          }
        }
        if (placedPair) continue;

        // すべてで失敗した場合のみ、デッドロック緩和として分割配置（単体フォールバック）を許可し警告を出す
        diagnostics.push({
          code: "PAIRING_RELAXED",
          message: `「${chunk.title}」と「${linkedHw.title}」の同日ペア配置が容量・締切制約により困難だったため、分割配置を許可しました。`,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
      }
    }

    const deadlineDates = chunk.deadlineDate
      ? sortedDates.filter((d) => d <= chunk.deadlineDate!)
      : sortedDates;

    // 単体配置の緩和順：
    // 1. ソフト上限のみ解除（科目上限・同一教材上限・paired_input上限を厳守）
    // 2. 同一教材上限のみ解除（科目上限は可能な限り維持）
    // 3. 科目上限を解除（同一教材上限は維持して別日に分散）
    // 4. 両方解除
    const singleRelaxAttempts: Array<{
      ignoreSoftCap: boolean;
      ignoreMaterialCap: boolean;
      ignoreSubjectCap: boolean;
      ignorePairedInputCap: boolean;
    }> = [
      {
        ignoreSoftCap: true,
        ignoreMaterialCap: false,
        ignoreSubjectCap: false,
        ignorePairedInputCap: false,
      },
      {
        ignoreSoftCap: true,
        ignoreMaterialCap: false,
        ignoreSubjectCap: true,
        ignorePairedInputCap: false,
      },
      ...(chunk.category === "paired_input"
        ? [
            {
              ignoreSoftCap: true,
              ignoreMaterialCap: false,
              ignoreSubjectCap: true,
              ignorePairedInputCap: true,
            },
          ]
        : []),
      {
        ignoreSoftCap: true,
        ignoreMaterialCap: true,
        ignoreSubjectCap: false,
        ignorePairedInputCap: false,
      },
      {
        ignoreSoftCap: true,
        ignoreMaterialCap: true,
        ignoreSubjectCap: true,
        ignorePairedInputCap: false,
      },
      ...(chunk.category === "paired_input"
        ? [
            {
              ignoreSoftCap: true,
              ignoreMaterialCap: true,
              ignoreSubjectCap: true,
              ignorePairedInputCap: true,
            },
          ]
        : []),
    ];

    let placedSingle = false;
    for (const attempt of singleRelaxAttempts) {
      const date = findBestDate(chunk, deadlineDates, {
        ignorePrerequisite: false,
        ...attempt,
      });
      if (date) {
        placeChunk(chunk, date, false);
        placedSingle = true;
        break;
      }
    }
    if (placedSingle) continue;

    // ② 締切内に空きはあるが依存ゲートでブロックされている場合 → 解除弁を発動
    if (chunk.prerequisiteItemId) {
      const dateRelaxed = findBestDate(chunk, deadlineDates, {
        ignoreSoftCap: true,
        ignorePrerequisite: true,
        ignoreSubjectCap: true,
        ignorePairedInputCap: true,
        ignoreMaterialCap: true,
      });
      if (dateRelaxed) {
        placeChunk(chunk, dateRelaxed, true);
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

    // ③ 締切を過ぎてでも期間内に空きがあれば配置（DEADLINE_MISSED を記録）
    if (chunk.deadlineDate) {
      const anyDate = findBestDate(chunk, sortedDates, {
        ignoreSoftCap: true,
        ignorePrerequisite: true,
        ignoreSubjectCap: true,
        ignorePairedInputCap: true,
        ignoreMaterialCap: true,
      });
      if (anyDate) {
        placeChunk(chunk, anyDate, Boolean(chunk.prerequisiteItemId));
        diagnostics.push({
          code: "DEADLINE_MISSED",
          message: `「${chunk.title}」は締切（${chunk.deadlineDate}）に間に合わず、${anyDate} に配置されました。`,
          date: anyDate,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
        continue;
      }
    }

    // ④ どこにも入らない場合は黙って捨てず unscheduled へ
    const message = `「${chunk.title}」（${chunk.estimatedMinutes}分）は対象期間の容量上限を超えたため配置できませんでした。`;
    unscheduled.push({
      chunk,
      reason: "CAPACITY_EXCEEDED",
      message,
    });
    diagnostics.push({
      code: "CAPACITY_EXCEEDED",
      message,
      itemId: chunk.itemId,
      materialId: chunk.materialId,
    });
  }

  // 5. 最終出力を日付昇順 → 同日内は
  //    (1) paired_input を紐づく homework より前（先→後）
  //    (2) 同じ materialId が複数ある場合は startUnit（ページ番号）昇順
  //    (3) それ以外は割り当て順（orderInDay）
  //    で整列し、orderInDay を振り直す
  const isPairedBeforeHomework = (
    a: AllocatedTask,
    b: AllocatedTask,
  ): boolean => {
    if (a.category !== "paired_input" || b.category !== "homework") {
      return false;
    }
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
        if (chunkA.startUnit !== chunkB.startUnit) {
          return chunkA.startUnit - chunkB.startUnit;
        }
        if (chunkA.chunkIndex !== chunkB.chunkIndex) {
          return chunkA.chunkIndex - chunkB.chunkIndex;
        }
      }
    }

    return a.orderInDay - b.orderInDay;
  });

  // 日付ごとに orderInDay を 0 から振り直す
  let prevDate = "";
  let currentOrder = 0;
  for (const task of tasks) {
    if (task.date !== prevDate) {
      prevDate = task.date;
      currentOrder = 0;
    }
    task.orderInDay = currentOrder++;
  }

  return {
    tasks,
    unscheduled,
    diagnostics,
    capacitySummary: capacityMap,
  };
}

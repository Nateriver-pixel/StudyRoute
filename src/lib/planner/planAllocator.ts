// src/lib/planner/planAllocator.ts
import { buildPlanChunks } from "./chunker";
import { buildCapacityMap, canFitCapacity, canFitSubjectCap, comparePlanChunks, consumeCapacity, sortPlanChunks } from "./priorityAndCapacity";
import { PLANNER_DEFAULTS, type AllocatedTask, type AllocateScheduleOutput, type DayCapacitySlot, type PlanChunk, type PlanDiagnostic, type PlannerInputItem, type UnscheduledChunk } from "./types";

export interface AllocateScheduleInput {
  items: PlannerInputItem[];
  dates: string[]; // 対象日付リスト（昇順、例: ["2026-12-24", ..., "2027-01-07"]）
  getRawMaxMinutes: (date: string) => number;
  fixedMinutesByDate?: Record<string, number>;
  bufferRatio?: number;
  completedItemIds?: string[]; // すでに完了している前提アイテムID
}

/** 締切内に収めるために許容する1日あたりの最大オーバー時間（分） */
const MAX_DEADLINE_OVERFLOW_MINUTES = 60;

/**
 * 決定論的TS配分エンジン（均等配分＋日付昇順再割り当て版）
 * 1. 優先順位は priorityAndCapacity.ts の Canonical Comparator に従う
 * 2. 教材ごとに期間全体の目標コマ数/日を事前計算し、特定の日への偏りを防ぐ
 * 3. paired_input は紐づく homework チャンク数分だけ同日ペア対象とし、残りは category / effectiveTier を変えず通常配置する
 * 4. 締切ありのタスクは締切日以降へはみ出さず、収まらない場合は unscheduled ＋ 警告を返す
 * 5. 配置完了後、同一 materialId のチャンクを日付昇順で当てはめ直して逆転を防止する
 */
export function allocateSchedule(input: AllocateScheduleInput): AllocateScheduleOutput {
  const { items, dates, getRawMaxMinutes, fixedMinutesByDate = {}, bufferRatio = PLANNER_DEFAULTS.bufferRatio, completedItemIds = [] } = input;

  const sortedDates = [...dates].sort((a, b) => a.localeCompare(b));
  const rawChunks = buildPlanChunks(items);

  const capacityMap: Record<string, DayCapacitySlot> = buildCapacityMap({
    dates: sortedDates,
    getRawMaxMinutes,
    fixedMinutesByDate,
    bufferRatio,
  });

  const tasks: AllocatedTask[] = [];
  const unscheduled: UnscheduledChunk[] = [];
  const diagnostics: PlanDiagnostic[] = [];
  const placedChunkIds = new Set<string>();

  // 事前実現可能性チェック（総時間 vs 総利用可能時間）
  const totalRequiredMinutes = rawChunks.reduce((sum, c) => sum + c.estimatedMinutes, 0);
  const totalUsableMinutes = sortedDates.reduce((sum, d) => sum + (capacityMap[d]?.usableMinutes ?? 0), 0);
  if (totalRequiredMinutes > totalUsableMinutes) {
    const deficit = totalRequiredMinutes - totalUsableMinutes;
    diagnostics.push({
      code: "CAPACITY_EXCEEDED",
      message: `期間内の総学習時間（${totalRequiredMinutes}分）が利用可能時間（${totalUsableMinutes}分）を ${deficit}分 上回っています。一部タスクがオーバー配置または未配置になる可能性があります。`,
    });
  }

  const compareByUnitAsc = (a: PlanChunk, b: PlanChunk): number => {
    if (a.startUnit !== b.startUnit) return a.startUnit - b.startUnit;
    return a.chunkIndex - b.chunkIndex;
  };

  // paired_input の itemId -> 紐づく homeworkId (または itemId)
  const linkedHomeworkByItemId = new Map<string, string>();
  for (const item of items) {
    if (item.category === "paired_input" && item.linkedHomeworkId) {
      linkedHomeworkByItemId.set(item.id, item.linkedHomeworkId);
    }
  }

  // homeworkId ごとの宿題チャンク数を集計
  const hwChunkCountById = new Map<string, number>();
  for (const c of rawChunks) {
    if (c.category === "homework") {
      const hwKey = c.homeworkId ?? c.itemId;
      hwChunkCountById.set(hwKey, (hwChunkCountById.get(hwKey) ?? 0) + 1);
      if (c.homeworkId && c.homeworkId !== c.itemId) {
        hwChunkCountById.set(c.itemId, (hwChunkCountById.get(c.itemId) ?? 0) + 1);
      }
    }
  }

  // 宿題チャンク数を超えた paired_input チャンクはペアロックのみ外す（category / effectiveTier は維持）
  const pairedChunksByItem = new Map<string, PlanChunk[]>();
  for (const c of rawChunks) {
    if (c.category === "paired_input" && linkedHomeworkByItemId.has(c.itemId)) {
      const list = pairedChunksByItem.get(c.itemId) ?? [];
      list.push(c);
      pairedChunksByItem.set(c.itemId, list);
    }
  }
  const unpairedChunkIds = new Set<string>();
  for (const [itemId, list] of pairedChunksByItem.entries()) {
    list.sort(compareByUnitAsc);
    const linkedHwId = linkedHomeworkByItemId.get(itemId)!;
    const hwCount = hwChunkCountById.get(linkedHwId) ?? 0;
    for (let i = hwCount; i < list.length; i++) {
      unpairedChunkIds.add(list[i].chunkId);
    }
  }

  const isActivePairedInput = (chunk: PlanChunk): boolean => chunk.category === "paired_input" && !unpairedChunkIds.has(chunk.chunkId);

  const sortedChunks = sortPlanChunks(rawChunks);

  const chunkById = new Map<string, PlanChunk>();
  for (const c of sortedChunks) {
    chunkById.set(c.chunkId, c);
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

  // 教材ごとの日別「目標コマ数」マップを事前計算（均等配分）
  const targetCountByMaterialDate = new Map<string, number>();
  const baseCapByMaterialId = new Map<string, number>();
  for (const [matId, list] of chunksByMaterialId.entries()) {
    const deadlines = list
      .map((c) => c.deadlineDate)
      .filter((d): d is string => Boolean(d))
      .sort();
    const effectiveEnd = deadlines.length > 0 ? deadlines[deadlines.length - 1] : sortedDates[sortedDates.length - 1];
    const windowDates = sortedDates.filter((d) => d <= effectiveEnd);
    const dayCount = windowDates.length;
    if (dayCount === 0) {
      baseCapByMaterialId.set(matId, PLANNER_DEFAULTS.maxSameMaterialChunksPerDay);
      continue;
    }

    const base = Math.floor(list.length / dayCount);
    const remainder = list.length % dayCount;
    baseCapByMaterialId.set(matId, Math.max(PLANNER_DEFAULTS.maxSameMaterialChunksPerDay, Math.ceil(list.length / dayCount)));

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

  const findPairedHomeworkChunk = (pairedChunk: PlanChunk): PlanChunk | null => {
    if (!isActivePairedInput(pairedChunk)) return null;
    const linkedHwId = linkedHomeworkByItemId.get(pairedChunk.itemId);
    if (!linkedHwId) return null;
    const list = homeworkGroupsByHwId.get(linkedHwId);
    if (!list) return null;
    return list.find((c) => !placedChunkIds.has(c.chunkId)) ?? null;
  };

  const hasUnplacedLinkedPairedInput = (hwChunk: PlanChunk): boolean => {
    if (hwChunk.category !== "homework") return false;
    for (const [itemId, hwId] of linkedHomeworkByItemId.entries()) {
      if (hwId === hwChunk.homeworkId || hwId === hwChunk.itemId) {
        const hasRemaining = sortedChunks.some((c) => c.itemId === itemId && isActivePairedInput(c) && !placedChunkIds.has(c.chunkId));
        if (hasRemaining) return true;
      }
    }
    return false;
  };

  const itemFirstScheduledDate = new Map<string, string>();
  const completedItemSet = new Set(completedItemIds);
  const dayOrderCounter = new Map<string, number>();
  const usedMaterialCountByDate = new Map<string, number>();

  const getMaterialCountOnDate = (date: string, materialId: string): number => {
    return usedMaterialCountByDate.get(`${date}__${materialId}`) ?? 0;
  };

  const getMaterialTargetOnDate = (date: string, materialId: string): number => {
    return targetCountByMaterialDate.get(`${date}__${materialId}`) ?? baseCapByMaterialId.get(materialId) ?? 1;
  };

  const canFitMaterialCap = (date: string, chunk: PlanChunk): boolean => {
    const cap = Math.max(PLANNER_DEFAULTS.maxSameMaterialChunksPerDay, getMaterialTargetOnDate(date, chunk.materialId));
    return getMaterialCountOnDate(date, chunk.materialId) < cap;
  };

  const nextOrder = (date: string): number => {
    const cur = dayOrderCounter.get(date) ?? 0;
    dayOrderCounter.set(date, cur + 1);
    return cur;
  };

  const isPrerequisiteSatisfied = (chunk: PlanChunk, targetDate: string): boolean => {
    const prereqId = chunk.prerequisiteItemId;
    if (!prereqId) return true;
    if (completedItemSet.has(prereqId)) return true;
    const prereqDate = itemFirstScheduledDate.get(prereqId);
    if (!prereqDate) return false;
    return prereqDate <= targetDate;
  };

  const getCandidateDatesForChunk = (chunk: PlanChunk): string[] => {
    return chunk.deadlineDate ? sortedDates.filter((d) => d <= chunk.deadlineDate!) : sortedDates;
  };

  // 均等化優先で候補日を並べ替え：
  // 1. 目標コマ数未満の日を優先
  // 2. 同一教材の配置済みコマ数が少ない日を優先
  // 3. 当日の合計負荷が軽い日を優先
  // 4. 日付昇順
  const sortDatesBalanced = (candidateDates: string[], materialId: string): string[] => {
    return [...candidateDates].sort((a, b) => {
      const countA = getMaterialCountOnDate(a, materialId);
      const countB = getMaterialCountOnDate(b, materialId);
      const underTargetA = countA < getMaterialTargetOnDate(a, materialId) ? 0 : 1;
      const underTargetB = countB < getMaterialTargetOnDate(b, materialId) ? 0 : 1;
      if (underTargetA !== underTargetB) return underTargetA - underTargetB;
      if (countA !== countB) return countA - countB;

      const loadA = capacityMap[a]?.assignedMinutes ?? 0;
      const loadB = capacityMap[b]?.assignedMinutes ?? 0;
      if (loadA !== loadB) return loadA - loadB;

      return a.localeCompare(b);
    });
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
      if (!slot) continue;
      if (overflow > 0) {
        if (slot.assignedMinutes + chunk.estimatedMinutes > slot.usableMinutes + overflow) continue;
      } else {
        if (!canFitCapacity(slot, chunk.estimatedMinutes)) continue;
      }
      if (!options.ignoreMaterialCap && !canFitMaterialCap(date, chunk)) continue;
      if (!options.ignorePrerequisite && !isPrerequisiteSatisfied(chunk, date)) continue;
      if (!options.ignoreSubjectCap && !canFitSubjectCap(slot, chunk)) continue;
      return date;
    }
    return null;
  };

  const findBestPairDate = (
    pairedChunk: PlanChunk,
    hwChunk: PlanChunk,
    candidateDates: string[],
    options: {
      ignoreMaterialCap: boolean;
      overflowMinutes?: number;
    },
  ): string | null => {
    const combinedMinutes = pairedChunk.estimatedMinutes + hwChunk.estimatedMinutes;
    const overflow = options.overflowMinutes ?? 0;
    for (const date of candidateDates) {
      const slot = capacityMap[date];
      if (!slot) continue;
      if (overflow > 0) {
        if (slot.assignedMinutes + combinedMinutes > slot.usableMinutes + overflow) continue;
      } else {
        if (!canFitCapacity(slot, combinedMinutes)) continue;
      }
      if (!options.ignoreMaterialCap) {
        if (!canFitMaterialCap(date, pairedChunk) || !canFitMaterialCap(date, hwChunk)) continue;
      }
      return date;
    }
    return null;
  };

  const placeChunk = (chunk: PlanChunk, date: string, isRelaxedPairing: boolean) => {
    const slot = capacityMap[date];
    consumeCapacity(slot, chunk);
    placedChunkIds.add(chunk.chunkId);

    const materialKey = `${date}__${chunk.materialId}`;
    usedMaterialCountByDate.set(materialKey, (usedMaterialCountByDate.get(materialKey) ?? 0) + 1);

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

  const deferredForRetry: PlanChunk[] = [];

  // 第1パス：Canonical Comparator 順＆均等化優先で配置
  for (const chunk of sortedChunks) {
    if (placedChunkIds.has(chunk.chunkId)) continue;

    if (isActivePairedInput(chunk)) {
      const linkedHw = findPairedHomeworkChunk(chunk);
      if (linkedHw) {
        const pairDeadline =
          chunk.deadlineDate && linkedHw.deadlineDate ? (chunk.deadlineDate < linkedHw.deadlineDate ? chunk.deadlineDate : linkedHw.deadlineDate) : (chunk.deadlineDate ?? linkedHw.deadlineDate);
        const deadlineDates = pairDeadline ? sortedDates.filter((d) => d <= pairDeadline) : sortedDates;
        const orderedDates = sortDatesBalanced(deadlineDates, chunk.materialId);

        const pairDate = findBestPairDate(chunk, linkedHw, orderedDates, {
          ignoreMaterialCap: false,
        });

        if (pairDate) {
          placeChunk(chunk, pairDate, false);
          placeChunk(linkedHw, pairDate, false);
        } else {
          deferredForRetry.push(chunk);
        }
        continue;
      }
    }

    if (chunk.category === "homework" && hasUnplacedLinkedPairedInput(chunk)) {
      deferredForRetry.push(chunk);
      continue;
    }

    const deadlineDates = getCandidateDatesForChunk(chunk);
    const orderedDates = sortDatesBalanced(deadlineDates, chunk.materialId);
    const chosenDate = findBestDate(chunk, orderedDates, {
      ignorePrerequisite: false,
      ignoreSubjectCap: false,
      ignoreMaterialCap: false,
    });

    if (chosenDate) {
      placeChunk(chunk, chosenDate, false);
    } else {
      deferredForRetry.push(chunk);
    }
  }

  // 第2パス：保留分を段階緩和して締切内に均等配置（締切日以降にはみ出さない）
  deferredForRetry.sort(comparePlanChunks);

  for (const chunk of deferredForRetry) {
    if (placedChunkIds.has(chunk.chunkId)) continue;

    if (isActivePairedInput(chunk)) {
      const linkedHw = findPairedHomeworkChunk(chunk);
      if (linkedHw) {
        const pairDeadline =
          chunk.deadlineDate && linkedHw.deadlineDate ? (chunk.deadlineDate < linkedHw.deadlineDate ? chunk.deadlineDate : linkedHw.deadlineDate) : (chunk.deadlineDate ?? linkedHw.deadlineDate);
        const deadlineDates = pairDeadline ? sortedDates.filter((d) => d <= pairDeadline) : sortedDates;
        const orderedDates = sortDatesBalanced(deadlineDates, chunk.materialId);

        const pairDate =
          findBestPairDate(chunk, linkedHw, orderedDates, {
            ignoreMaterialCap: false,
          }) ??
          findBestPairDate(chunk, linkedHw, orderedDates, {
            ignoreMaterialCap: true,
          }) ??
          (pairDeadline
            ? findBestPairDate(chunk, linkedHw, orderedDates, {
                ignoreMaterialCap: true,
                overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
              })
            : null);

        if (pairDate) {
          const slot = capacityMap[pairDate];
          const overMinutes = slot.assignedMinutes + chunk.estimatedMinutes + linkedHw.estimatedMinutes - slot.usableMinutes;
          placeChunk(chunk, pairDate, false);
          placeChunk(linkedHw, pairDate, false);
          if (overMinutes > 0) {
            diagnostics.push({
              code: "CAPACITY_EXCEEDED",
              message: `締切遵守のため、${pairDate} に通常容量を ${overMinutes}分 超えてペア配置しました（${chunk.title} / ${linkedHw.title}）。`,
              date: pairDate,
              itemId: chunk.itemId,
              materialId: chunk.materialId,
            });
          }
          continue;
        }

        diagnostics.push({
          code: "PAIRING_RELAXED",
          message: `「${chunk.title}」と「${linkedHw.title}」の同日ペア配置が容量・締切制約により困難だったため、分割配置を許可しました。`,
          itemId: chunk.itemId,
          materialId: chunk.materialId,
        });
      }
    }

    const deadlineDates = getCandidateDatesForChunk(chunk);
    const orderedDates = sortDatesBalanced(deadlineDates, chunk.materialId);
    const allowOverflow = Boolean(chunk.deadlineDate);

    // 1. 通常容量（目標上限 → 科目上限緩和 → 同一教材上限緩和）
    const singleDate =
      findBestDate(chunk, orderedDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: false,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, orderedDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, orderedDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: true,
      });

    if (singleDate) {
      placeChunk(chunk, singleDate, false);
      continue;
    }

    // 2. 締切ありのタスク限定：最も負荷の軽い日に +60分 まで緩和
    if (allowOverflow) {
      const overflowDate = findBestDate(chunk, orderedDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: true,
        overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
      });
      if (overflowDate) {
        const slot = capacityMap[overflowDate];
        const overMinutes = slot.assignedMinutes + chunk.estimatedMinutes - slot.usableMinutes;
        placeChunk(chunk, overflowDate, false);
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
      const dateRelaxed = findBestDate(chunk, orderedDates, {
        ignorePrerequisite: true,
        ignoreSubjectCap: true,
        ignoreMaterialCap: true,
        overflowMinutes: allowOverflow ? MAX_DEADLINE_OVERFLOW_MINUTES : 0,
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

    // 4. 締切日以降へは流さず unscheduled へ入れ、警告を出す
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

  // 配置後、同一 materialId ごとに「日付昇順」と「startUnit 昇順」を対応付け直して日付逆転を防止
  const tasksByMaterialId = new Map<string, AllocatedTask[]>();
  for (const task of tasks) {
    const list = tasksByMaterialId.get(task.materialId) ?? [];
    list.push(task);
    tasksByMaterialId.set(task.materialId, list);
  }
  for (const list of tasksByMaterialId.values()) {
    if (list.length <= 1) continue;
    const sortedDatesForMaterial = list.map((t) => t.date).sort((a, b) => a.localeCompare(b));
    const sortedTasksByUnit = [...list].sort((a, b) => {
      const chunkA = chunkById.get(a.chunkId);
      const chunkB = chunkById.get(b.chunkId);
      if (chunkA && chunkB) {
        return compareByUnitAsc(chunkA, chunkB);
      }
      return a.chunkId.localeCompare(b.chunkId);
    });
    for (let i = 0; i < sortedTasksByUnit.length; i++) {
      sortedTasksByUnit[i].date = sortedDatesForMaterial[i];
    }
  }

  // 再割り当て後の日付で capacitySummary を正確に再集計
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
    slot.subjectMinutes[task.subject] = (slot.subjectMinutes[task.subject] ?? 0) + task.estimatedMinutes;
  }

  // 最終ソート：日付昇順 → 同日内は active paired_input を homework より前 → 同一教材は startUnit 昇順
  const isPairedBeforeHomework = (a: AllocatedTask, b: AllocatedTask): boolean => {
    if (a.category !== "paired_input" || b.category !== "homework") return false;
    if (unpairedChunkIds.has(a.chunkId)) return false;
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
  }

  return {
    tasks,
    unscheduled,
    diagnostics,
    capacitySummary: capacityMap,
  };
}

// src/lib/planner/planAllocator.ts
import { buildPlanChunks } from "./chunker";
import { buildCapacityMap, canFitCapacity, canFitSubjectCap, consumeCapacity, sortPlanChunks } from "./priorityAndCapacity";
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
 * 決定論的TS配分エンジン（シンプル＆締切優先・日付逆転防止版）
 * 1. 同一教材は必ず startUnit 昇順（一番若い未配置チャンク）から配置
 * 2. 同一教材は1日1チャンクまで（maxSameMaterialChunksPerDay）
 * 3. 同一教材のチャンクは、直前のチャンクを置いた日付より後の日にのみ配置（過去日への逆転を防止）
 * 4. paired_input は紐づく宿題チャンク数だけペア扱いし、余りは demotedChunkIds で通常配置に分離（category 型は維持）
 * 5. 同じ教科のペア1日1組制限（usedPairSubjectsByDate）は撤廃
 * 6. 締切ありのタスクに限り、容量オーバー時は最も軽い日に +60分 まで緩和して締切内に収める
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

  // 「宿題とセットの分」と「余りの自習分」を内部Setで分離（categoryの型は変更しない）
  const pairedChunksByItem = new Map<string, PlanChunk[]>();
  for (const c of rawChunks) {
    if (c.category === "paired_input" && linkedHomeworkByItemId.has(c.itemId)) {
      const list = pairedChunksByItem.get(c.itemId) ?? [];
      list.push(c);
      pairedChunksByItem.set(c.itemId, list);
    }
  }
  const demotedChunkIds = new Set<string>();
  for (const [itemId, list] of pairedChunksByItem.entries()) {
    list.sort(compareByUnitAsc);
    const linkedHwId = linkedHomeworkByItemId.get(itemId)!;
    const hwCount = hwChunkCountById.get(linkedHwId) ?? 0;
    for (let i = hwCount; i < list.length; i++) {
      demotedChunkIds.add(list[i].chunkId);
    }
  }

  const isActivePairedInput = (chunk: PlanChunk): boolean => chunk.category === "paired_input" && !demotedChunkIds.has(chunk.chunkId);

  const sortedChunks = sortPlanChunks(rawChunks);

  const tasks: AllocatedTask[] = [];
  const unscheduled: UnscheduledChunk[] = [];
  const diagnostics: PlanDiagnostic[] = [];
  const placedChunkIds = new Set<string>();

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

  const findFirstUnplacedChunkForMaterial = (materialId: string): PlanChunk | null => {
    const list = chunksByMaterialId.get(materialId);
    if (!list) return null;
    return list.find((c) => !placedChunkIds.has(c.chunkId)) ?? null;
  };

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
  const lastDateByMaterialId = new Map<string, string>(); // 同一教材の直前チャンクを置いた日付

  const canFitMaterialCap = (date: string, chunk: PlanChunk): boolean => {
    const key = `${date}__${chunk.materialId}`;
    const count = usedMaterialCountByDate.get(key) ?? 0;
    return count < PLANNER_DEFAULTS.maxSameMaterialChunksPerDay;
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
    const minDate = lastDateByMaterialId.get(chunk.materialId);
    for (const date of candidateDates) {
      if (minDate && date <= minDate) continue;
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
    const minPairedDate = lastDateByMaterialId.get(pairedChunk.materialId);
    const minHwDate = lastDateByMaterialId.get(hwChunk.materialId);
    for (const date of candidateDates) {
      if (minPairedDate && date <= minPairedDate) continue;
      if (minHwDate && date <= minHwDate) continue;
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

  const sortByLightestLoad = (candidateDates: string[]): string[] => {
    return [...candidateDates].sort((a, b) => {
      const loadA = capacityMap[a]?.assignedMinutes ?? 0;
      const loadB = capacityMap[b]?.assignedMinutes ?? 0;
      if (loadA !== loadB) return loadA - loadB;
      return a.localeCompare(b);
    });
  };

  const placeChunk = (chunk: PlanChunk, date: string, isRelaxedPairing: boolean) => {
    const slot = capacityMap[date];
    consumeCapacity(slot, chunk);
    placedChunkIds.add(chunk.chunkId);

    const materialKey = `${date}__${chunk.materialId}`;
    usedMaterialCountByDate.set(materialKey, (usedMaterialCountByDate.get(materialKey) ?? 0) + 1);

    const prevLastDate = lastDateByMaterialId.get(chunk.materialId);
    if (!prevLastDate || date > prevLastDate) {
      lastDateByMaterialId.set(chunk.materialId, date);
    }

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
  const blockedItemIds = new Set<string>(); // itemId 単位でブロック（同一 materialId の別アイテムを巻き込まない）

  // 第1パス：常に materialId ごとの一番若い未配置チャンクから配置
  for (const rawChunk of sortedChunks) {
    if (placedChunkIds.has(rawChunk.chunkId)) continue;

    if (blockedItemIds.has(rawChunk.itemId)) {
      deferredForRetry.push(rawChunk);
      continue;
    }

    const chunk = findFirstUnplacedChunkForMaterial(rawChunk.materialId ?? rawChunk.itemId) ?? rawChunk;
    if (placedChunkIds.has(chunk.chunkId)) continue;

    if (blockedItemIds.has(chunk.itemId)) {
      deferredForRetry.push(rawChunk);
      continue;
    }

    if (isActivePairedInput(chunk)) {
      const linkedHw = findPairedHomeworkChunk(chunk);
      if (linkedHw) {
        const pairDeadline =
          chunk.deadlineDate && linkedHw.deadlineDate ? (chunk.deadlineDate < linkedHw.deadlineDate ? chunk.deadlineDate : linkedHw.deadlineDate) : (chunk.deadlineDate ?? linkedHw.deadlineDate);
        const deadlineDates = pairDeadline ? sortedDates.filter((d) => d <= pairDeadline) : sortedDates;

        const pairDate = findBestPairDate(chunk, linkedHw, deadlineDates, {
          ignoreMaterialCap: false,
        });

        if (pairDate) {
          placeChunk(chunk, pairDate, false);
          placeChunk(linkedHw, pairDate, false);
        } else {
          blockedItemIds.add(chunk.itemId);
          deferredForRetry.push(chunk);
        }
        continue;
      }
    }

    if (chunk.category === "homework" && hasUnplacedLinkedPairedInput(chunk)) {
      deferredForRetry.push(chunk);
      continue;
    }

    const deadlineDates = chunk.deadlineDate ? sortedDates.filter((d) => d <= chunk.deadlineDate!) : sortedDates;
    const chosenDate = findBestDate(chunk, deadlineDates, {
      ignorePrerequisite: false,
      ignoreSubjectCap: false,
      ignoreMaterialCap: false,
    });

    if (chosenDate) {
      placeChunk(chunk, chosenDate, false);
    } else {
      blockedItemIds.add(chunk.itemId);
      deferredForRetry.push(chunk);
    }
  }

  // 第2パス：保留分を緩和して再試行（通常容量＋同一教材1日1個＋日付昇順を厳守）
  deferredForRetry.sort((a, b) => {
    if (a.effectiveTier !== b.effectiveTier) return a.effectiveTier - b.effectiveTier;
    if (a.deadlineDate && b.deadlineDate && a.deadlineDate !== b.deadlineDate) {
      return a.deadlineDate.localeCompare(b.deadlineDate);
    }
    return compareByUnitAsc(a, b);
  });

  for (const rawChunk of deferredForRetry) {
    const chunk = findFirstUnplacedChunkForMaterial(rawChunk.materialId ?? rawChunk.itemId) ?? rawChunk;
    if (placedChunkIds.has(chunk.chunkId)) continue;

    if (isActivePairedInput(chunk)) {
      const linkedHw = findPairedHomeworkChunk(chunk);
      if (linkedHw) {
        const pairDeadline =
          chunk.deadlineDate && linkedHw.deadlineDate ? (chunk.deadlineDate < linkedHw.deadlineDate ? chunk.deadlineDate : linkedHw.deadlineDate) : (chunk.deadlineDate ?? linkedHw.deadlineDate);
        const deadlineDates = pairDeadline ? sortedDates.filter((d) => d <= pairDeadline) : sortedDates;

        const pairDate =
          findBestPairDate(chunk, linkedHw, deadlineDates, {
            ignoreMaterialCap: false,
          }) ??
          (pairDeadline
            ? findBestPairDate(chunk, linkedHw, sortByLightestLoad(deadlineDates), {
                ignoreMaterialCap: false,
                overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
              })
            : null);

        if (pairDate) {
          placeChunk(chunk, pairDate, false);
          placeChunk(linkedHw, pairDate, false);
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

    const deadlineDates = chunk.deadlineDate ? sortedDates.filter((d) => d <= chunk.deadlineDate!) : sortedDates;
    const allowOverflow = Boolean(chunk.deadlineDate);

    // 1. 通常容量（科目上限のみ緩和可）
    const singleDate =
      findBestDate(chunk, deadlineDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: false,
        ignoreMaterialCap: false,
      }) ??
      findBestDate(chunk, deadlineDates, {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
      });

    if (singleDate) {
      placeChunk(chunk, singleDate, false);
      continue;
    }

    // 2. 締切ありのタスク限定：最も負荷が軽い日に +60分 まで緩和して収める
    if (allowOverflow) {
      const overflowDate = findBestDate(chunk, sortByLightestLoad(deadlineDates), {
        ignorePrerequisite: false,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
        overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
      });
      if (overflowDate) {
        placeChunk(chunk, overflowDate, false);
        continue;
      }
    }

    // 3. 依存ゲートでブロックされている場合のみ解除
    if (chunk.prerequisiteItemId) {
      const dateRelaxed = findBestDate(chunk, allowOverflow ? sortByLightestLoad(deadlineDates) : deadlineDates, {
        ignorePrerequisite: true,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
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

    // 4. 締切を過ぎてでも期間内の最も軽い日に配置
    if (chunk.deadlineDate) {
      const anyDate = findBestDate(chunk, sortByLightestLoad(sortedDates), {
        ignorePrerequisite: true,
        ignoreSubjectCap: true,
        ignoreMaterialCap: false,
        overflowMinutes: MAX_DEADLINE_OVERFLOW_MINUTES,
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

    // 5. それでも入らない場合は黙って捨てず unscheduled へ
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

  // 最終ソート：日付昇順 → 同日内は active paired_input を homework より前 → 同一教材は startUnit 昇順
  const isPairedBeforeHomework = (a: AllocatedTask, b: AllocatedTask): boolean => {
    if (a.category !== "paired_input" || b.category !== "homework") return false;
    if (demotedChunkIds.has(a.chunkId)) return false;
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
        if (chunkA.startUnit !== chunkB.startUnit) return chunkA.startUnit - chunkB.startUnit;
        if (chunkA.chunkIndex !== chunkB.chunkIndex) return chunkA.chunkIndex - chunkB.chunkIndex;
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

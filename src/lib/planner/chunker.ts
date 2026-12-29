// src/lib/planner/chunker.ts
import { formatUnitsToRange, parseSectionRange } from "../../utils/rangeParser";
import {
  CATEGORY_TIER,
  PLANNER_DEFAULTS,
  SUBJECT_WEIGHT,
  type PlanChunk,
  type PlannerInputItem,
  type TierValue,
} from "./types";

/**
 * 端数時間を5分単位に切り上げる（最低5分）
 */
export function ceilToStepMinutes(
  minutes: number,
  step: number = PLANNER_DEFAULTS.roundStepMinutes,
): number {
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return PLANNER_DEFAULTS.minTaskMinutes;
  }
  const rounded = Math.ceil(minutes / step) * step;
  return Math.max(PLANNER_DEFAULTS.minTaskMinutes, rounded);
}

/**
 * タイトルから分数表記（例: (10/11), （1/3））や末尾の重複括弧を除去する
 */
export function sanitizeTitle(rawTitle: string): string {
  return rawTitle
    .replace(/\s*[(（]\s*[0-9０-９]+\s*[/／]\s*[0-9０-９]+\s*[)）]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 教材別ペース補正係数（paceFactor）を EMA（指数移動平均）で更新する
 * rawRatio = actual / estimated -> [0.5, 2.0] にクランプ
 * next = old * 0.7 + clamped * 0.3 -> [0.6, 1.8] にクランプ
 */
export function updatePaceFactor(
  oldPaceFactor: number,
  estimatedMinutes: number,
  actualMinutes: number,
): number {
  if (estimatedMinutes <= 0 || actualMinutes <= 0) {
    return oldPaceFactor;
  }
  const rawRatio = actualMinutes / estimatedMinutes;
  const clampedRatio = Math.min(
    PLANNER_DEFAULTS.clampedRatioMax,
    Math.max(PLANNER_DEFAULTS.clampedRatioMin, rawRatio),
  );
  const nextPaceFactor =
    oldPaceFactor * (1 - PLANNER_DEFAULTS.emaAlpha) +
    clampedRatio * PLANNER_DEFAULTS.emaAlpha;

  return Number(
    Math.min(
      PLANNER_DEFAULTS.paceFactorMax,
      Math.max(PLANNER_DEFAULTS.paceFactorMin, nextPaceFactor),
    ).toFixed(3),
  );
}

/**
 * 教科キーを正規化してウェイトを返す
 */
export function getSubjectWeight(subject: string): number {
  return SUBJECT_WEIGHT[subject] ?? SUBJECT_WEIGHT.other;
}

/**
 * 実効ティアを算出する
 * T2 (paired_input) が T1 (homework) と紐付く場合は実行時に T1 相当へ自動昇格
 */
export function resolveEffectiveTier(item: PlannerInputItem): TierValue {
  if (item.category === "paired_input" && item.linkedHomeworkId) {
    return CATEGORY_TIER.homework;
  }
  return CATEGORY_TIER[item.category];
}

/**
 * 単元別時間係数（durationFactor）を安全範囲にクランプして解決する
 * 未指定・不正値はデフォルト 1.0 を返す
 */
export function resolveDurationFactor(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    return PLANNER_DEFAULTS.defaultDurationFactor;
  }
  return Math.min(
    PLANNER_DEFAULTS.durationFactorMax,
    Math.max(PLANNER_DEFAULTS.durationFactorMin, raw),
  );
}

/**
 * 範囲なし単発タスクのチャンク所要時間配列（5分単位切り上げ済み）を算出する
 */
export function computeSingleItemChunkMinutes(params: {
  estimatedMinutesTotal?: number;
  paceFactor?: number;
  durationFactor?: number;
}): number[] {
  const paceFactor = params.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor;
  const durationFactor = resolveDurationFactor(params.durationFactor);
  const rawMinutes =
    (params.estimatedMinutesTotal !== undefined
      ? params.estimatedMinutesTotal
      : PLANNER_DEFAULTS.defaultChartMinutesPerPage) *
    paceFactor *
    durationFactor;
  const totalRounded = ceilToStepMinutes(rawMinutes);
  const maxMinutes = PLANNER_DEFAULTS.maxChunkMinutes;
  const numChunks = Math.max(1, Math.ceil(totalRounded / maxMinutes));

  if (numChunks === 1) {
    return [totalRounded];
  }

  const step = PLANNER_DEFAULTS.roundStepMinutes;
  const result: number[] = [];
  let remaining = totalRounded;
  for (let i = 0; i < numChunks; i++) {
    const isLast = i === numChunks - 1;
    const chunkMinutes = isLast
      ? Math.max(
          PLANNER_DEFAULTS.minTaskMinutes,
          Math.ceil(remaining / step) * step,
        )
      : Math.min(
          maxMinutes,
          Math.max(
            PLANNER_DEFAULTS.minTaskMinutes,
            Math.ceil(remaining / (numChunks - i) / step) * step,
          ),
        );
    remaining = Math.max(0, remaining - chunkMinutes);
    result.push(chunkMinutes);
  }
  return result;
}

/**
 * 範囲ありタスクのチャンクごとのユニット数と所要時間（5分単位切り上げ済み）を算出する
 */
export function computeRangedChunkPlan(params: {
  unitCount: number;
  minutesPerUnit: number;
  paceFactor?: number;
  durationFactor?: number;
}): Array<{ size: number; estimatedMinutes: number }> {
  const { unitCount, minutesPerUnit } = params;
  if (unitCount <= 0) return [];
  const paceFactor = params.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor;
  const durationFactor = resolveDurationFactor(params.durationFactor);
  const maxPages = PLANNER_DEFAULTS.maxPagesPerChunk;
  const maxMinutes = PLANNER_DEFAULTS.maxChunkMinutes;

  const totalRawMinutes =
    unitCount * minutesPerUnit * paceFactor * durationFactor;
  const chunksByPages = Math.ceil(unitCount / maxPages);
  const chunksByMinutes = Math.ceil(totalRawMinutes / maxMinutes);
  const numChunks = Math.max(1, chunksByPages, chunksByMinutes);
  const baseUnitsPerChunk = Math.floor(unitCount / numChunks);
  const remainderUnits = unitCount % numChunks;

  const plan: Array<{ size: number; estimatedMinutes: number }> = [];
  for (let i = 0; i < numChunks; i++) {
    // 余りを先頭側のチャンクに1ページずつ均等配分して端数チャンクを防ぐ
    const size = baseUnitsPerChunk + (i < remainderUnits ? 1 : 0);
    if (size <= 0) continue;
    const rawChunkMinutes = size * minutesPerUnit * paceFactor * durationFactor;
    plan.push({
      size,
      estimatedMinutes: ceilToStepMinutes(rawChunkMinutes),
    });
  }
  return plan;
}

/**
 * 計画エンジン（buildPlanChunks）と同一のチャンク分割・5分単位切り上げルールで合計所要時間（分）を算出する
 */
export function computeTotalChunkedMinutes(params: {
  unitCount: number;
  minutesPerUnit?: number;
  estimatedMinutesTotal?: number;
  paceFactor?: number;
  durationFactor?: number;
}): number {
  if (params.unitCount > 0) {
    const minutesPerUnit =
      params.minutesPerUnit ??
      (params.estimatedMinutesTotal !== undefined
        ? params.estimatedMinutesTotal / Math.max(1, params.unitCount)
        : PLANNER_DEFAULTS.defaultChartMinutesPerPage);
    return computeRangedChunkPlan({
      unitCount: params.unitCount,
      minutesPerUnit,
      paceFactor: params.paceFactor,
      durationFactor: params.durationFactor,
    }).reduce((sum, c) => sum + c.estimatedMinutes, 0);
  }
  return computeSingleItemChunkMinutes({
    estimatedMinutesTotal: params.estimatedMinutesTotal,
    paceFactor: params.paceFactor,
    durationFactor: params.durationFactor,
  }).reduce((sum, m) => sum + m, 0);
}

/**
 * 入力アイテム配列を正規化・チャンク分割して PlanChunk[] を生成する
 */
export function buildPlanChunks(items: PlannerInputItem[]): PlanChunk[] {
  const chunks: PlanChunk[] = [];

  // セット課題（ペア紐づき）を構成する宿題IDとインプットアイテムIDを事前に収集
  const activeHomeworkKeys = new Set<string>();
  for (const item of items) {
    if (item.category === "homework") {
      activeHomeworkKeys.add(item.id);
      if (item.homeworkId) {
        activeHomeworkKeys.add(item.homeworkId);
      }
    }
  }
  const pairedHomeworkKeys = new Set<string>();
  for (const item of items) {
    if (
      item.category === "paired_input" &&
      item.linkedHomeworkId &&
      activeHomeworkKeys.has(item.linkedHomeworkId)
    ) {
      pairedHomeworkKeys.add(item.linkedHomeworkId);
    }
  }

  for (const item of items) {
    const cleanBaseTitle = sanitizeTitle(item.title);
    const effectiveTier = resolveEffectiveTier(item);
    const subjectWeight = getSubjectWeight(item.subject);
    const paceFactor = item.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor;
    const durationFactor = resolveDurationFactor(item.durationFactor);
    const hasPairLink =
      (item.category === "paired_input" &&
        Boolean(
          item.linkedHomeworkId &&
            activeHomeworkKeys.has(item.linkedHomeworkId),
        )) ||
      (item.category === "homework" &&
        (pairedHomeworkKeys.has(item.id) ||
          Boolean(item.homeworkId && pairedHomeworkKeys.has(item.homeworkId))));

    // 1. 範囲を整数区間に展開
    const parsedRange = parseSectionRange(
      item.rangeText,
      item.startUnit,
      item.endUnit,
    );

    // 2. 完了済み区間を差し引く
    const completedSet = new Set(item.completedUnits ?? []);
    const remainingUnits = parsedRange
      ? parsedRange.units.filter((u) => !completedSet.has(u))
      : [];

    // 範囲情報がない単発タスクの場合
    if (remainingUnits.length === 0) {
      // 範囲が指定されていたのに全て完了済みならスキップ
      if (parsedRange && parsedRange.units.length > 0) {
        continue;
      }
      const chunkMinutesList = computeSingleItemChunkMinutes({
        estimatedMinutesTotal: item.estimatedMinutesTotal,
        paceFactor,
        durationFactor,
      });
      const numChunks = chunkMinutesList.length;

      for (let i = 0; i < numChunks; i++) {
        chunks.push({
          chunkId: `${item.id}_c${i}`,
          itemId: item.id,
          materialId: item.materialId,
          sectionId: item.sectionId,
          homeworkId: item.homeworkId,
          title:
            numChunks === 1
              ? cleanBaseTitle
              : `${cleanBaseTitle} (${i + 1}/${numChunks})`,
          subject: item.subject,
          category: item.category,
          effectiveTier,
          subjectWeight,
          deadlineDate: item.deadlineDate,
          startUnit: 0,
          endUnit: 0,
          units: [],
          estimatedMinutes: chunkMinutesList[i],
          prerequisiteItemId: item.prerequisiteItemId,
          dependsOnSectionId: item.dependsOnSectionId,
          round: item.round,
          linkedHomeworkId: item.linkedHomeworkId,
          hasPairLink,
          chunkIndex: i,
          understanding: item.understanding,
        });
      }
      continue;
    }

    // 3. 上限50ページ（maxPagesPerChunk）および上限60分（maxChunkMinutes）の両方で分割
    const prefix = parsedRange?.prefix || "p.";
    const totalRangeUnitCount =
      parsedRange && parsedRange.units.length > 0
        ? parsedRange.units.length
        : remainingUnits.length;
    const minutesPerUnit =
      item.minutesPerUnit ??
      (item.estimatedMinutesTotal !== undefined
        ? item.estimatedMinutesTotal / Math.max(1, totalRangeUnitCount)
        : PLANNER_DEFAULTS.defaultChartMinutesPerPage);

    const chunkPlan = computeRangedChunkPlan({
      unitCount: remainingUnits.length,
      minutesPerUnit,
      paceFactor,
      durationFactor,
    });

    let startIdx = 0;
    for (let i = 0; i < chunkPlan.length; i++) {
      const { size, estimatedMinutes } = chunkPlan[i];
      const slice = remainingUnits.slice(startIdx, startIdx + size);
      startIdx += size;
      if (slice.length === 0) continue;
      const startUnit = slice[0];
      const endUnit = slice[slice.length - 1];

      const rangeLabel = formatUnitsToRange(slice, prefix);

      // タイトル内に既に同じ範囲が含まれていなければ付与
      const title = cleanBaseTitle.includes(rangeLabel)
        ? cleanBaseTitle
        : `${cleanBaseTitle} (${rangeLabel})`;

      chunks.push({
        chunkId: `${item.id}_c${i}`,
        itemId: item.id,
        materialId: item.materialId,
        sectionId: item.sectionId,
        homeworkId: item.homeworkId,
        title,
        subject: item.subject,
        category: item.category,
        effectiveTier,
        subjectWeight,
        deadlineDate: item.deadlineDate,
        startUnit,
        endUnit,
        units: slice,
        estimatedMinutes,
        prerequisiteItemId: item.prerequisiteItemId,
        dependsOnSectionId: item.dependsOnSectionId,
        round: item.round,
        linkedHomeworkId: item.linkedHomeworkId,
        hasPairLink,
        chunkIndex: i,
        understanding: item.understanding,
      });
    }
  }

  return chunks;
}

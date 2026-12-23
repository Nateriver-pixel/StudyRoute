// src/lib/planner/chunker.ts
import { formatUnitsToRange, parseSectionRange } from "../../utils/rangeParser";
import { CATEGORY_TIER, PLANNER_DEFAULTS, SUBJECT_WEIGHT, type PlanChunk, type PlannerInputItem, type TierValue } from "./types";

/**
 * 端数時間を5分単位に切り上げる（最低5分）
 */
export function ceilToStepMinutes(minutes: number, step: number = PLANNER_DEFAULTS.roundStepMinutes): number {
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
    .replace(/\s*[\(（]\s*[0-9０-９]+\s*[\/／]\s*[0-9０-９]+\s*[\)）]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 教材別ペース補正係数（paceFactor）を EMA（指数移動平均）で更新する
 * rawRatio = actual / estimated -> [0.5, 2.0] にクランプ
 * next = old * 0.7 + clamped * 0.3 -> [0.6, 1.8] にクランプ
 */
export function updatePaceFactor(oldPaceFactor: number, estimatedMinutes: number, actualMinutes: number): number {
  if (estimatedMinutes <= 0 || actualMinutes <= 0) {
    return oldPaceFactor;
  }
  const rawRatio = actualMinutes / estimatedMinutes;
  const clampedRatio = Math.min(PLANNER_DEFAULTS.clampedRatioMax, Math.max(PLANNER_DEFAULTS.clampedRatioMin, rawRatio));
  const nextPaceFactor = oldPaceFactor * (1 - PLANNER_DEFAULTS.emaAlpha) + clampedRatio * PLANNER_DEFAULTS.emaAlpha;

  return Number(Math.min(PLANNER_DEFAULTS.paceFactorMax, Math.max(PLANNER_DEFAULTS.paceFactorMin, nextPaceFactor)).toFixed(3));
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
 * 入力アイテム配列を正規化・チャンク分割して PlanChunk[] を生成する
 */
export function buildPlanChunks(items: PlannerInputItem[]): PlanChunk[] {
  const chunks: PlanChunk[] = [];

  for (const item of items) {
    const cleanBaseTitle = sanitizeTitle(item.title);
    const effectiveTier = resolveEffectiveTier(item);
    const subjectWeight = getSubjectWeight(item.subject);
    const paceFactor = item.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor;

    // 1. 範囲を整数区間に展開
    const parsedRange = parseSectionRange(item.rangeText, item.startUnit, item.endUnit);

    // 2. 完了済み区間を差し引く
    const completedSet = new Set(item.completedUnits ?? []);
    const remainingUnits = parsedRange ? parsedRange.units.filter((u) => !completedSet.has(u)) : [];

    // 範囲情報がない単発タスクの場合
    if (remainingUnits.length === 0) {
      // 範囲が指定されていたのに全て完了済みならスキップ
      if (parsedRange && parsedRange.units.length > 0) {
        continue;
      }
      const rawMinutes = item.estimatedMinutesTotal !== undefined ? item.estimatedMinutesTotal * paceFactor : PLANNER_DEFAULTS.defaultChartMinutesPerPage * paceFactor;

      chunks.push({
        chunkId: `${item.id}_c0`,
        itemId: item.id,
        materialId: item.materialId,
        sectionId: item.sectionId,
        homeworkId: item.homeworkId,
        title: cleanBaseTitle,
        subject: item.subject,
        category: item.category,
        effectiveTier,
        subjectWeight,
        deadlineDate: item.deadlineDate,
        startUnit: 0,
        endUnit: 0,
        units: [],
        estimatedMinutes: ceilToStepMinutes(rawMinutes),
        prerequisiteItemId: item.prerequisiteItemId,
        chunkIndex: 0,
      });
      continue;
    }

    // 3. 上限50ページ（maxPagesPerChunk）で分割
    const maxPages = PLANNER_DEFAULTS.maxPagesPerChunk;
    const prefix = parsedRange?.prefix || "p.";
    const numChunks = Math.ceil(remainingUnits.length / maxPages);

    const minutesPerUnit =
      item.minutesPerUnit ?? (item.estimatedMinutesTotal !== undefined ? item.estimatedMinutesTotal / Math.max(1, remainingUnits.length) : PLANNER_DEFAULTS.defaultChartMinutesPerPage);

    for (let i = 0; i < numChunks; i++) {
      const startIdx = i * maxPages;
      const slice = remainingUnits.slice(startIdx, startIdx + maxPages);
      const startUnit = slice[0];
      const endUnit = slice[slice.length - 1];

      const rawChunkMinutes = slice.length * minutesPerUnit * paceFactor;
      const rangeLabel = formatUnitsToRange(slice, prefix);

      // タイトル内に既に同じ範囲が含まれていなければ付与
      const title = cleanBaseTitle.includes(rangeLabel) ? cleanBaseTitle : `${cleanBaseTitle} (${rangeLabel})`;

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
        estimatedMinutes: ceilToStepMinutes(rawChunkMinutes),
        prerequisiteItemId: item.prerequisiteItemId,
        chunkIndex: i,
      });
    }
  }

  return chunks;
}

// src/lib/planner/adapter.ts
import type {
  Material,
  PlanCategory,
  StudyBreak,
  StudyEvent,
  StudyTask,
  Subject,
} from "../../types/schemas";
import { SubjectSchema } from "../../types/schemas";
import { parseRangeUnits } from "../../utils/rangeParser";
import {
  addDays,
  computeEventExcludedMinutesOnDate,
  diffDays,
  getEffectiveDayCapacity,
  getRawDayCapacity,
  type GenerateStudyPlanInput,
  type GenerateStudyPlanOutput,
  type PlanDiffMovedItem,
  type PlanDiffSummary,
  type PlanDiffUnscheduledItem,
  type PlanDiffUnscheduledReason,
  type UnallocatedItem,
} from "./dateAndTypes";
import { allocateSchedule } from "./planAllocator";
import {
  PLANNER_DEFAULTS,
  type PlannerInputItem,
  type UnscheduledChunk,
} from "./types";

/**
 * イベント種別や教材名・セクション名から PlanCategory を推測する
 */
function inferCategory(
  event?: StudyEvent | null,
  matName = "",
  secTitle = "",
): PlanCategory {
  if (event) {
    if (event.type === "eiken") return "eiken";
    if (event.type === "mock") return "mock_exam";
  }
  const combined = `${matName} ${secTitle}`;
  if (combined.includes("英検")) return "eiken";
  if (combined.includes("模試") || combined.includes("共通テスト")) {
    return "mock_exam";
  }
  return "other";
}

/**
 * 文字列の subject を既存の Subject enum に安全に正規化する
 */
function toSubject(raw: string): Subject {
  const parsed = SubjectSchema.safeParse(raw);
  return parsed.success ? parsed.data : "other";
}

/**
 * 開始日から終了日までの YYYY-MM-DD 昇順配列を生成する
 */
function buildDateRange(startKey: string, endKey: string): string[] {
  const safeEnd = endKey >= startKey ? endKey : startKey;
  const days = Math.max(0, diffDays(startKey, safeEnd));
  const dates: string[] = [];
  for (let i = 0; i <= days; i++) {
    dates.push(addDays(startKey, i));
  }
  return dates;
}

/**
 * plan_YYYY-MM-DD_<chunkId> 形式のIDから日付部分を除いた安定キーを抽出する
 */
function extractStablePlanChunkKey(taskId: string): string {
  const match = taskId.match(/^plan_\d{4}-\d{2}-\d{2}_(.+)$/);
  return match ? match[1] : taskId;
}

/**
 * 前回計画と今回生成計画を比較し、差分サマリー（PlanDiffSummary）を算出する
 */
function buildPlanDiffSummary(params: {
  previousTasks?: StudyTask[];
  nextTasks: StudyTask[];
  unscheduledChunks: UnscheduledChunk[];
  effectiveStartKey: string;
  defaultDeadline: string;
  capacity: GenerateStudyPlanInput["capacity"];
  vacationCapacity?: GenerateStudyPlanInput["vacationCapacity"];
  breaks?: StudyBreak[];
  events: StudyEvent[];
}): PlanDiffSummary {
  const {
    previousTasks = [],
    nextTasks,
    unscheduledChunks,
    effectiveStartKey,
    defaultDeadline,
    capacity,
    vacationCapacity,
    breaks = [],
    events,
  } = params;

  // 前回計画のうち未完了の自動生成タスクを対象に比較
  const prevAutoTasks = previousTasks.filter(
    (t) => t.id.startsWith("plan_") && !t.isCompleted && t.category !== "fixed",
  );

  const prevByChunkKey = new Map<string, StudyTask>();
  const prevByTitleSubject = new Map<string, StudyTask[]>();
  const matchedPrevIds = new Set<string>();

  for (const prev of prevAutoTasks) {
    prevByChunkKey.set(extractStablePlanChunkKey(prev.id), prev);
    const tsKey = `${prev.title.trim()}__${prev.subject}`;
    const list = prevByTitleSubject.get(tsKey) ?? [];
    list.push(prev);
    prevByTitleSubject.set(tsKey, list);
  }

  let allocated = 0;
  let moved = 0;
  let unchanged = 0;
  const movedItems: PlanDiffMovedItem[] = [];

  for (const cur of nextTasks) {
    const chunkKey = extractStablePlanChunkKey(cur.id);
    let prevMatch = prevByChunkKey.get(chunkKey);
    if (prevMatch && matchedPrevIds.has(prevMatch.id)) {
      prevMatch = undefined;
    }
    if (!prevMatch) {
      const tsKey = `${cur.title.trim()}__${cur.subject}`;
      const candidates = prevByTitleSubject.get(tsKey);
      if (candidates) {
        prevMatch = candidates.find((c) => !matchedPrevIds.has(c.id));
      }
    }

    if (!prevMatch) {
      allocated++;
    } else {
      matchedPrevIds.add(prevMatch.id);
      if (prevMatch.date === cur.date) {
        unchanged++;
      } else {
        moved++;
        movedItems.push({
          id: cur.id,
          title: cur.title,
          fromDate: prevMatch.date,
          toDate: cur.date,
          estimatedMinutes: cur.estimatedMinutes,
        });
      }
    }
  }

  // 宿題の最終完了予定日
  let homeworkFinalDate: string | null = null;
  for (const t of nextTasks) {
    if (t.category === "homework" || Boolean(t.homeworkId)) {
      if (!homeworkFinalDate || t.date > homeworkFinalDate) {
        homeworkFinalDate = t.date;
      }
    }
  }

  // 未配置タスクとその理由分類（終日イベント除外 / 締切超過 / 容量不足）
  const unscheduledItems: PlanDiffUnscheduledItem[] = unscheduledChunks.map(
    (u) => {
      const deadlineKey = u.chunk.deadlineDate ?? defaultDeadline;
      const windowDates = buildDateRange(
        effectiveStartKey,
        deadlineKey >= effectiveStartKey ? deadlineKey : effectiveStartKey,
      );
      let allDayExcludedDays = 0;
      let availableDays = 0;
      let windowEffectiveMinutes = 0;
      for (const d of windowDates) {
        const base = getRawDayCapacity(capacity, d, breaks, vacationCapacity);
        if (base <= 0) continue;
        const excl = computeEventExcludedMinutesOnDate(events, d, base);
        if (excl.isAllDay) {
          allDayExcludedDays++;
        } else {
          const eff = Math.max(0, base - excl.excludedMinutes);
          if (eff > 0) {
            availableDays++;
            windowEffectiveMinutes += eff;
          }
        }
      }

      // 締切日までの期間内に必要な総学習時間（配置済み＋未配置）を集計
      const windowAllocatedMinutes = nextTasks
        .filter((t) => t.date <= deadlineKey)
        .reduce((sum, t) => sum + t.estimatedMinutes, 0);
      const windowUnscheduledMinutes = unscheduledChunks
        .filter((x) => (x.chunk.deadlineDate ?? defaultDeadline) <= deadlineKey)
        .reduce((sum, x) => sum + x.chunk.estimatedMinutes, 0);
      const isWindowOverCapacity =
        windowAllocatedMinutes + windowUnscheduledMinutes >
        windowEffectiveMinutes;
      const hasSufficientWindow =
        deadlineKey > effectiveStartKey && availableDays >= 2;

      let reason: PlanDiffUnscheduledReason = "other";
      let reasonLabel = "その他";
      if (
        allDayExcludedDays > 0 &&
        (availableDays === 0 || allDayExcludedDays >= availableDays)
      ) {
        reason = "all_day_event_excluded";
        reasonLabel = "終日イベント除外";
      } else if (
        u.reason === "CAPACITY_EXCEEDED" ||
        (u.reason === "DEADLINE_MISSED" &&
          hasSufficientWindow &&
          isWindowOverCapacity)
      ) {
        reason = "capacity_shortage";
        reasonLabel = "容量不足";
      } else if (u.reason === "DEADLINE_MISSED") {
        reason = "deadline_exceeded";
        reasonLabel = "締切超過";
      }

      return {
        id: u.chunk.chunkId,
        title: u.chunk.title,
        estimatedMinutes: u.chunk.estimatedMinutes,
        deadlineKey,
        reason,
        reasonLabel,
        message: u.message,
      };
    },
  );

  return {
    allocated,
    moved,
    unchanged,
    unscheduled: unscheduledItems.length,
    homeworkFinalDate,
    movedItems,
    unscheduledItems,
  };
}

/**
 * 既存の generateStudyPlan(input) を新決定論的エンジン (allocateSchedule) で実行するアダプター
 */
export function generateStudyPlanWithEngine(
  input: GenerateStudyPlanInput,
): GenerateStudyPlanOutput {
  const {
    materials,
    events,
    breaks = [],
    homeworks,
    capacity,
    vacationCapacity,
    planMode,
    todayKey,
    startDateKey,
    plannerOverrides,
    previousTasks,
  } = input;

  const resolvedStartDateKey =
    startDateKey ?? plannerOverrides?.startDateKey;
  const effectiveStartKey =
    resolvedStartDateKey && resolvedStartDateKey > todayKey
      ? resolvedStartDateKey
      : todayKey;
  const isMin = planMode === "minimum";

  const activeEvents = events
    .filter((e) => !e.isArchived && e.targetDate >= effectiveStartKey)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const eventMap = new Map(activeEvents.map((e) => [e.id, e]));
  const defaultDeadline =
    activeEvents[0]?.targetDate ?? addDays(effectiveStartKey, isMin ? 14 : 21);

  const items: PlannerInputItem[] = [];
  const deadlineCandidates: string[] = [defaultDeadline];

  // --- 1. 宿題 (Homework) ---
  for (const hw of homeworks) {
    if (hw.isDone) continue;
    if (isMin && hw.priority !== "high") continue;

    const deadlineDate =
      hw.dueDate >= effectiveStartKey ? hw.dueDate : effectiveStartKey;
    deadlineCandidates.push(deadlineDate);

    const linkedMat = hw.materialId
      ? materials.find((m) => m.id === hw.materialId)
      : undefined;

    const title = hw.title.trim().startsWith("宿題:")
      ? hw.title.trim()
      : `宿題: ${hw.title.trim()}`;

    items.push({
      id: `hw_${hw.id}`,
      materialId: hw.materialId ?? `hw_${hw.id}`,
      homeworkId: hw.id,
      title,
      subject: hw.subject,
      category: hw.category ?? "homework",
      deadlineDate,
      rangeText: hw.rangeText?.trim() || undefined,
      minutesPerUnit: hw.minutesPerUnit ?? linkedMat?.minutesPerUnit,
      estimatedMinutesTotal: hw.estimatedMinutes,
      paceFactor: linkedMat?.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor,
      prerequisiteItemId: hw.prerequisiteItemId,
      linkedHomeworkId: hw.linkedHomeworkId,
    });
  }

  // --- 2. 教材セクション / 教材本体 (Material) ---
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

        const deadlineDate = isMiniGoalOnly
          ? miniGoalEventDate ||
            sec.miniGoalTargetDate?.trim() ||
            nearestEvent?.targetDate ||
            defaultDeadline
          : (nearestEvent?.targetDate ?? defaultDeadline);
        deadlineCandidates.push(deadlineDate);

        const rawTitle = sec.title?.trim() ?? "";
        const rangeText = sec.rangeText?.trim() ?? "";
        const hasRange =
          Boolean(rangeText) ||
          (sec.startUnit > 0 && sec.endUnit >= sec.startUnit);

        // 範囲あり単元で sec.title が範囲表記のみ（sec.rangeText と同一、または全体範囲表記のみ）の場合は
        // チャンク側の範囲付与と二重表記にならないよう教材名のみをベースタイトルにする
        const normalizeRangeLike = (str: string) =>
          str
            .trim()
            .replace(/\s+/g, "")
            .replace(/[〜～\-ー–—]/g, "~")
            .toLowerCase();
        const isTitleOnlyRange =
          hasRange &&
          Boolean(rawTitle) &&
          ((Boolean(rangeText) &&
            normalizeRangeLike(rawTitle) === normalizeRangeLike(rangeText)) ||
            parseRangeUnits(rawTitle) !== null);

        const title = isTitleOnlyRange
          ? mat.name
          : rawTitle && !rawTitle.includes(mat.name)
            ? `${mat.name}: ${rawTitle}`
            : rawTitle || mat.name;

        items.push({
          id: `sec_${mat.id}_${sec.id}`,
          materialId: mat.id,
          sectionId: sec.id,
          title,
          subject: mat.subject,
          category:
            sec.category ?? inferCategory(nearestEvent, mat.name, rawTitle),
          deadlineDate,
          rangeText: sec.rangeText?.trim() || undefined,
          startUnit: hasRange && sec.startUnit > 0 ? sec.startUnit : undefined,
          endUnit: hasRange && sec.endUnit > 0 ? sec.endUnit : undefined,
          minutesPerUnit: sec.minutesPerUnit ?? mat.minutesPerUnit,
          estimatedMinutesTotal: sec.estimatedMinutes,
          durationFactor: sec.durationFactor,
          paceFactor: mat.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor,
          prerequisiteItemId: sec.prerequisiteItemId,
          dependsOnSectionId: sec.dependsOnSectionId,
          round: sec.round,
          linkedHomeworkId: sec.linkedHomeworkId,
          linkMode: sec.linkMode,
          pairRatio: sec.pairRatio,
          understanding: sec.understanding,
        });
      }
      continue;
    }

    // セクションがない教材本体
    const remaining = Math.max(0, mat.totalAmount - mat.completedAmount);
    if (remaining <= 0) continue;
    if (isMin && mat.priority !== "high") continue;

    const nearestEvent = mat.eventIds
      .map((id) => eventMap.get(id))
      .filter((e): e is StudyEvent => Boolean(e))
      .sort((a, b) => a.targetDate.localeCompare(b.targetDate))[0];
    const deadlineDate = nearestEvent?.targetDate ?? defaultDeadline;
    deadlineCandidates.push(deadlineDate);

    items.push({
      id: `mat_${mat.id}`,
      materialId: mat.id,
      title: mat.name,
      subject: mat.subject,
      category: inferCategory(nearestEvent, mat.name),
      deadlineDate,
      minutesPerUnit: mat.minutesPerUnit,
      estimatedMinutesTotal: remaining * mat.minutesPerUnit,
      paceFactor: mat.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor,
    });
  }

  // --- 2.3. 既存データ救済用の自動リンク ---
  for (const hw of items) {
    if (hw.category !== "homework") continue;
    const hwTitle = hw.title;
    const targetHwId = hw.homeworkId ?? hw.id;

    if (hwTitle.includes("古典文法") || hwTitle.includes("新しい古典文法")) {
      for (const item of items) {
        if (item.category === "homework") continue;
        if (item.linkedHomeworkId) continue;
        if (item.title.includes("富井")) {
          item.category = "paired_input";
          item.linkedHomeworkId = targetHwId;
        }
      }
    }

    if (hwTitle.includes("漢文必携")) {
      for (const item of items) {
        if (item.category === "homework") continue;
        if (item.linkedHomeworkId) continue;
        if (item.title.includes("早覚え")) {
          item.category = "paired_input";
          item.linkedHomeworkId = targetHwId;
        }
      }
    }
  }

  // --- 2.5. minimum モード等で参照先 homework が除外された孤立 paired_input を単体扱い(T2)に正規化 ---
  const validHomeworkIds = new Set<string>();
  for (const item of items) {
    if (item.category === "homework") {
      if (item.homeworkId) validHomeworkIds.add(item.homeworkId);
      validHomeworkIds.add(item.id);
    }
  }
  for (const item of items) {
    if (
      item.category === "paired_input" &&
      item.linkedHomeworkId &&
      !validHomeworkIds.has(item.linkedHomeworkId)
    ) {
      item.linkedHomeworkId = undefined;
    }
  }

  // --- 3. 対象期間の生成 ---
  const maxDeadline = deadlineCandidates.reduce(
    (max, cur) => (cur > max ? cur : max),
    addDays(effectiveStartKey, isMin ? 14 : 21),
  );
  const dates = buildDateRange(effectiveStartKey, maxDeadline);

  // --- 3.5. ピン留め（isLockedDate）された未完了タスクの時間を固定枠として差し引く ---
  // あわせて完了済みタスクの最終日付（sectionId単位）を収集し、周数依存（dependsOnSectionId）の解禁日算出に使う
  const fixedMinutesByDate: Record<string, number> = {};
  const completedSectionLastDates: Record<string, string> = {};
  const completedSectionIds = new Set<string>();
  if (input.previousTasks) {
    for (const prev of input.previousTasks) {
      if (!prev.isCompleted && prev.isLockedDate === true) {
        fixedMinutesByDate[prev.date] =
          (fixedMinutesByDate[prev.date] ?? 0) + prev.estimatedMinutes;
      }
      if (prev.isCompleted && prev.sectionId) {
        completedSectionIds.add(prev.sectionId);
        const curMax = completedSectionLastDates[prev.sectionId];
        if (!curMax || prev.date > curMax) {
          completedSectionLastDates[prev.sectionId] = prev.date;
        }
      }
    }
  }

  // --- 4. 新エンジン実行 ---
  const output = allocateSchedule({
    items,
    dates,
    getRawMaxMinutes: (date) =>
      getEffectiveDayCapacity(capacity, date, events, breaks, vacationCapacity),
    fixedMinutesByDate,
    bufferRatio: capacity.bufferRatio ?? PLANNER_DEFAULTS.bufferRatio,
    ignoreBuffer: plannerOverrides?.ignoreBuffer,
    priorityBoosts: plannerOverrides?.priorityBoosts,
    pairRatioOverrides: plannerOverrides?.pairRatioOverrides,
    dayConstraints: plannerOverrides?.dayConstraints
      ? Object.fromEntries(
          Object.entries(plannerOverrides.dayConstraints).filter(
            ([date]) => date >= effectiveStartKey,
          ),
        )
      : undefined,
    completedSectionIds: [...completedSectionIds],
    completedSectionLastDates,
  });

  // --- 5. 出力型の変換 ---
  const materialMap = new Map<string, Material>(
    materials.map((m) => [m.id, m]),
  );
  const itemById = new Map<string, PlannerInputItem>(
    items.map((it) => [it.id, it]),
  );

  const tasks: StudyTask[] = output.tasks.map((t) => {
    const mat = materialMap.get(t.materialId);
    const srcItem = itemById.get(t.itemId);
    return {
      id: `plan_${todayKey}_${t.chunkId}`,
      date: t.date,
      title: t.title,
      subject: toSubject(t.subject),
      materialId: t.homeworkId && !mat ? undefined : t.materialId,
      sectionId: t.sectionId,
      homeworkId: t.homeworkId,
      unit: mat?.unit,
      estimatedMinutes: t.estimatedMinutes,
      isCompleted: false,
      isBufferSlot: false,
      category: t.category,
      linkedHomeworkId: srcItem?.linkedHomeworkId,
      isPairedLocked: t.isPairedLocked,
      orderInDay: t.orderInDay,
    };
  });

  const unallocated: UnallocatedItem[] = output.unscheduled.map((u) => {
    const { chunk } = u;
    const kind: UnallocatedItem["kind"] = chunk.homeworkId
      ? "homework"
      : chunk.sectionId
        ? "section"
        : "material";
    return {
      kind,
      id: chunk.homeworkId ?? chunk.sectionId ?? chunk.materialId,
      materialId: chunk.materialId,
      sectionId: chunk.sectionId,
      homeworkId: chunk.homeworkId,
      title: chunk.title,
      totalMinutes: chunk.estimatedMinutes,
      allocatedMinutes: 0,
      unallocatedMinutes: chunk.estimatedMinutes,
      deadlineKey: chunk.deadlineDate ?? defaultDeadline,
      unallocatedUnits: chunk.units.length > 0 ? chunk.units : undefined,
    };
  });

  const warnings: string[] = output.diagnostics.map((d) => d.message);

  const diffSummary = buildPlanDiffSummary({
    previousTasks,
    nextTasks: tasks,
    unscheduledChunks: output.unscheduled,
    effectiveStartKey,
    defaultDeadline,
    capacity,
    vacationCapacity,
    breaks,
    events,
  });

  return { tasks, warnings, unallocated, diffSummary };
}

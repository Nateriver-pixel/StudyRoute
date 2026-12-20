import { useMemo, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import {
  consultAiPlan,
  consultStudyFramework,
  type AiConsultResult,
} from "../services/gemini";
import {
  buildUnallocatedPool,
  generateStudyPlan,
  normalizeAndEnforcePlan,
  type GenerateStudyPlanOutput,
} from "../utils/planner";
import {
  SubjectSchema,
  type StudyEvent,
  type StudyFrameworkResult,
  type Subject,
} from "../types/schemas";
import { SimpleMarkdown } from "./SimpleMarkdown";

type ConsultTab = "reroute" | "framework";

interface ProposalWithMeta extends AiConsultResult {
  excludedScopeCount?: number;
}

const EVENT_TYPES: StudyEvent["type"][] = [
  "exam",
  "mock",
  "eiken",
  "vacation_end",
  "admission",
  "other",
];

const QUICK_CONSULT_ITEMS = [
  {
    title: "今日の残りを明日以降へ移動",
    desc: "今日消化しきれなかった分を先送りしてリスケする",
    icon: "fa-calendar-day text-amber-500",
  },
  {
    title: "所要時間を1.5倍に見直し",
    desc: "思ったより時間がかかるため余裕を持たせる",
    icon: "fa-clock text-blue-500",
  },
  {
    title: "追加の宿題を空き枠へ配置",
    desc: "急に入った課題をスケジュールに組み込む",
    icon: "fa-calendar-plus text-emerald-500",
  },
  {
    title: "取り組む順番・優先度を再調整",
    desc: "締切や重要度に応じてタスクの順序を変える",
    icon: "fa-list-check text-indigo-500",
  },
];
const getTodayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const addDaysKey = (dateKey: string, days: number) => {
  const d = new Date(`${dateKey}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const SUBJECT_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "全教科" },
  { value: "english", label: "英語" },
  { value: "math", label: "数学" },
  { value: "japanese", label: "国語" },
  { value: "science", label: "理科" },
  { value: "social", label: "社会" },
  { value: "info", label: "情報" },
  { value: "other", label: "教科なし" },
];

const normalizeTitle = (s: string) => s.trim();

const toSafeSubject = (raw?: string): Subject => {
  const parsed = SubjectSchema.safeParse(raw?.trim().toLowerCase());
  return parsed.success ? parsed.data : "other";
};

const toSafeEventType = (raw?: string): StudyEvent["type"] => {
  if (raw && EVENT_TYPES.includes(raw as StudyEvent["type"])) {
    return raw as StudyEvent["type"];
  }
  return "other";
};

const toSafeEstimatedMinutes = (val?: number): number | undefined => {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    return Math.max(1, Math.round(val));
  }
  return undefined;
};

export function AiConsultView() {
  const {
    materials,
    events,
    homeworks,
    tasks,
    previousTasks,
    activeProfile,
    capacityProfiles,
    planMode,
    replaceTasks,
    applyAiProposal,
    undoLastAiProposal,
    addEvent,
    addHomework,
    addMaterial,
    addMaterialSection,
    frameworkHistory,
    addFrameworkHistory,
    deleteFrameworkHistory,
  } = useStudyStore();
  const [tab, setTab] = useState<ConsultTab>("reroute");
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ProposalWithMeta | null>(null);
  const [refinementHistory, setRefinementHistory] = useState<string[]>([]);
  const [refinementInput, setRefinementInput] = useState("");
  const [planPreview, setPlanPreview] =
    useState<GenerateStudyPlanOutput | null>(null);
  const [startDateKey, setStartDateKey] = useState("");
  const [filterStartDate, setFilterStartDate] = useState(() => getTodayKey());
  const [filterEndDate, setFilterEndDate] = useState(() =>
    addDaysKey(getTodayKey(), 14),
  );
  const [filterSubject, setFilterSubject] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);

  const [fwInput, setFwInput] = useState("");
  const [fwLoading, setFwLoading] = useState(false);
  const [fwError, setFwError] = useState<string | null>(null);
  const [fwNotice, setFwNotice] = useState<string | null>(null);
  const [fwResult, setFwResult] = useState<StudyFrameworkResult | null>(null);
  const [fwRegistered, setFwRegistered] = useState(false);
  const [fwPlanApplied, setFwPlanApplied] = useState(false);
  const [selectedEvents, setSelectedEvents] = useState<boolean[]>([]);
  const [selectedHomeworks, setSelectedHomeworks] = useState<boolean[]>([]);
  const [selectedMiniGoals, setSelectedMiniGoals] = useState<boolean[]>([]);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<
    Record<string, boolean>
  >({});

  const todayKey = getTodayKey();
  const capacity = capacityProfiles[activeProfile];

  const existingEventTitles = useMemo(
    () => new Set(events.map((e) => normalizeTitle(e.title))),
    [events],
  );
  const existingHomeworkTitles = useMemo(
    () => new Set(homeworks.map((h) => normalizeTitle(h.title))),
    [homeworks],
  );
  const existingMiniGoalTitles = useMemo(() => {
    const titles = new Set<string>();
    for (const m of materials) {
      if (m.name) titles.add(normalizeTitle(m.name));
      for (const s of m.sections) {
        if (s.isMiniGoal && s.title) {
          titles.add(normalizeTitle(s.title));
        }
      }
    }
    return titles;
  }, [materials]);

  const handlePreviewRegenerate = () => {
    setTab("reroute");
    setError(null);
    setNotice(null);
    setProposal(null);
    setPlanPreview(
      generateStudyPlan({
        materials,
        events,
        homeworks,
        capacity,
        planMode,
        todayKey,
        startDateKey: startDateKey || undefined,
      }),
    );
  };

  const handleApplyRegenerate = () => {
    if (!planPreview) return;
    replaceTasks(planPreview.tasks, todayKey);
    setNotice(
      `計画を再生成しました（${planPreview.tasks.length}件・今日以降の未完了タスクを差し替え）`,
    );
    setPlanPreview(null);
  };

  const handleConsult = async (
    promptText: string,
    customEndDate?: string,
    isRefinement: boolean = false,
  ) => {
    const trimmed = isRefinement ? refinementInput.trim() : promptText.trim();
    if (!trimmed || loading) return;
    const effectiveEndDate = customEndDate ?? filterEndDate;
    setLoading(true);
    setError(null);
    setNotice(null);
    setPlanPreview(null);
    if (!isRefinement) {
      setProposal(null);
    }

    const prevProposal = isRefinement ? proposal : undefined;
    const refInstruction = isRefinement ? trimmed : undefined;

    try {
      const res = await consultAiPlan({
        prompt: isRefinement && proposal ? proposal.summary : trimmed,
        todayKey,
        planMode,
        events,
        materials,
        homeworks,
        tasks,
        capacity,
        targetStartDate: filterStartDate || undefined,
        targetEndDate: effectiveEndDate || undefined,
        targetSubject: filterSubject || undefined,
        previousProposal: prevProposal ?? undefined,
        refinementInstruction: refInstruction ?? undefined,
      });
      const taskById = new Map(tasks.map((t) => [t.id, t]));
      const isInScopeDate = (date: string) => {
        if (filterStartDate && date < filterStartDate) return false;
        if (effectiveEndDate && date > effectiveEndDate) return false;
        return true;
      };
      const isInScopeSubject = (subject: string) =>
        !filterSubject || subject === filterSubject;
      const filteredTasksToAdd = res.tasksToAdd.filter(
        (t) => isInScopeDate(t.date) && isInScopeSubject(t.subject),
      );
      const filteredTaskIdsToRemove = res.taskIdsToRemove.filter((id) => {
        const target = taskById.get(id);
        if (!target) return false;
        return (
          !target.isCompleted &&
          isInScopeDate(target.date) &&
          isInScopeSubject(target.subject)
        );
      });
      const excludedScopeCount =
        res.tasksToAdd.length -
        filteredTasksToAdd.length +
        (res.taskIdsToRemove.length - filteredTaskIdsToRemove.length);
      const unallocatedPool = buildUnallocatedPool({
        homeworks,
        materials,
        events,
        todayKey,
        excludeTasks: filteredTasksToAdd,
      });
      const correctedTasksToAdd = normalizeAndEnforcePlan(
        filteredTasksToAdd,
        capacity,
        unallocatedPool,
      );
      setProposal({
        ...res,
        tasksToAdd: correctedTasksToAdd,
        taskIdsToRemove: filteredTaskIdsToRemove,
        excludedScopeCount,
      });
      if (isRefinement) {
        setRefinementHistory((prev) => [...prev, trimmed]);
        setRefinementInput("");
      } else {
        setInput("");
        setRefinementHistory([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI相談に失敗しました。");
    } finally {
      setLoading(false);
    }
  };

  const handleResetProposal = () => {
    setProposal(null);
    setRefinementHistory([]);
    setRefinementInput("");
  };

  const handleReallocateUnallocated = () => {
    if (!planPreview || planPreview.unallocated.length === 0) return;

    // 最も遠い締切日を算出
    const furthestDeadline = planPreview.unallocated.reduce(
      (max, item) => (item.deadlineKey > max ? item.deadlineKey : max),
      "",
    );
    const newEndDate =
      furthestDeadline && furthestDeadline > filterEndDate
        ? furthestDeadline
        : filterEndDate;
    if (newEndDate !== filterEndDate) {
      setFilterEndDate(newEndDate);
    }

    // unallocated の情報（タイトル・教科・残り分数・残り範囲・締切）をプロンプト化
    const itemsSummary = planPreview.unallocated
      .map((item, idx) => {
        const subjectKey = item.homeworkId
          ? homeworks.find((h) => h.id === item.homeworkId)?.subject
          : item.materialId
            ? materials.find((m) => m.id === item.materialId)?.subject
            : (homeworks.find((h) => h.id === item.id)?.subject ??
              materials.find((m) => m.id === item.id)?.subject);
        const subjectLabel =
          SUBJECT_OPTIONS.find((o) => o.value === subjectKey)?.label ??
          subjectKey ??
          "教科指定なし";
        const rangeText = item.unallocatedRangeText
          ? `、残り範囲: ${item.unallocatedRangeText}`
          : "";
        return `${idx + 1}. タイトル: ${item.title}（教科: ${subjectLabel}、残り時間: 約${item.unallocatedMinutes}分${rangeText}、締切: ${item.deadlineKey}）`;
      })
      .join("\n");

    const promptText = `計画を再生成したところ、キャパシティの上限により以下のタスクが割り振りきれず溢れてしまいました。
これらの溢れ分を締切日までに完了できるように、現在の計画を調整して再配置してください。

【溢れたタスク一覧】
${itemsSummary}`;

    handleConsult(promptText, newEndDate);
  };

  const handleApplyProposal = () => {
    if (!proposal) return;
    applyAiProposal({
      tasksToAdd: proposal.tasksToAdd,
      taskIdsToRemove: proposal.taskIdsToRemove,
      capacityOverrides: proposal.capacityOverrides,
    });
    if (
      proposal.startDateKey &&
      /^\d{4}-\d{2}-\d{2}$/.test(proposal.startDateKey)
    ) {
      setStartDateKey(proposal.startDateKey);
    }
    setNotice("AI提案の変更を反映しました。");
    setProposal(null);
  };

  const handleUndoProposal = () => {
    undoLastAiProposal();
    setNotice("直前の状態に戻しました。");
  };

  const handleFrameworkConsult = async () => {
    const trimmed = fwInput.trim();
    if (!trimmed || fwLoading) return;
    setFwLoading(true);
    setFwError(null);
    setFwNotice(null);
    setFwResult(null);
    setFwRegistered(false);
    setFwPlanApplied(false);
    try {
      const res = await consultStudyFramework({
        prompt: trimmed,
        todayKey,
        events,
        materials,
        homeworks,
      });
      setFwResult(res);
      addFrameworkHistory({
        userPrompt: trimmed,
        adviceMarkdown: res.adviceMarkdown,
        suggestedEventsCount: res.suggestedEvents.length,
        suggestedHomeworksCount: res.suggestedHomeworks.length,
        suggestedMiniGoalsCount: res.suggestedMiniGoals.length,
      });
      setSelectedEvents(
        res.suggestedEvents.map(
          (e) => !existingEventTitles.has(normalizeTitle(e.title)),
        ),
      );
      setSelectedHomeworks(
        res.suggestedHomeworks.map(
          (h) => !existingHomeworkTitles.has(normalizeTitle(h.title)),
        ),
      );
      setSelectedMiniGoals(
        res.suggestedMiniGoals.map(
          (g) => !existingMiniGoalTitles.has(normalizeTitle(g.title)),
        ),
      );
    } catch (e) {
      setFwError(
        e instanceof Error ? e.message : "骨組み作成の相談に失敗しました。",
      );
    } finally {
      setFwLoading(false);
    }
  };

  const handleBulkRegister = () => {
    if (!fwResult || fwRegistered) return;

    const eventIdByTitle = new Map<string, string>();
    for (const ev of events) {
      eventIdByTitle.set(normalizeTitle(ev.title), ev.id);
    }

    let addedEvents = 0;
    fwResult.suggestedEvents.forEach((ev, idx) => {
      if (!selectedEvents[idx]) return;
      const newId = addEvent({
        title: ev.title.trim(),
        targetDate: ev.targetDate.trim(),
        type: toSafeEventType(ev.type),
        isArchived: false,
      });
      eventIdByTitle.set(normalizeTitle(ev.title), newId);
      addedEvents += 1;
    });

    let addedHomeworks = 0;
    fwResult.suggestedHomeworks.forEach((hw, idx) => {
      if (!selectedHomeworks[idx]) return;
      addHomework({
        title: hw.title.trim(),
        subject: toSafeSubject(hw.subject),
        dueDate: hw.dueDate.trim(),
        rangeText: (hw.rangeText ?? "").trim(),
        estimatedMinutes: toSafeEstimatedMinutes(hw.estimatedMinutes),
        isDone: false,
        priority: "high",
      });
      addedHomeworks += 1;
    });

    let addedMiniGoals = 0;
    const registeredTitlesInBatch = new Set<string>();

    fwResult.suggestedMiniGoals.forEach((goal, idx) => {
      if (!selectedMiniGoals[idx]) return;
      const trimmedTitle = goal.title.trim();
      if (!trimmedTitle) return;

      const normTitle = normalizeTitle(trimmedTitle);
      if (registeredTitlesInBatch.has(normTitle)) return;

      const currentMaterials = useStudyStore.getState().materials;
      const alreadyExists = currentMaterials.some(
        (m) =>
          normalizeTitle(m.name) === normTitle ||
          m.sections.some(
            (s) => s.isMiniGoal && normalizeTitle(s.title) === normTitle,
          ),
      );
      if (alreadyExists) return;

      const goalSubject = goal.subject ? toSafeSubject(goal.subject) : "other";
      const linkedEventId = goal.eventTitle
        ? eventIdByTitle.get(normalizeTitle(goal.eventTitle))
        : undefined;

      const materialId = addMaterial({
        name: trimmedTitle,
        subject: goalSubject,
        unit: "section",
        totalAmount: 1,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 30,
        priority: "medium",
        sections: [],
        eventIds: linkedEventId ? [linkedEventId] : [],
      });

      addMaterialSection(materialId, {
        title: trimmedTitle,
        startUnit: 1,
        endUnit: 1,
        isMiniGoal: true,
        miniGoalEventId: linkedEventId,
        miniGoalTargetDate: goal.targetDate?.trim() || undefined,
        memo: goal.note?.trim() || undefined,
        eventIds: linkedEventId ? [linkedEventId] : [],
      });

      registeredTitlesInBatch.add(normTitle);
      addedMiniGoals += 1;
    });

    setFwRegistered(true);
    setFwPlanApplied(false);
    setFwNotice(
      `一括登録しました（イベント: ${addedEvents}件 / 宿題: ${addedHomeworks}件 / ミニ目標: ${addedMiniGoals}件）`,
    );
  };

  const handleApplyFrameworkPlan = () => {
    const latest = useStudyStore.getState();
    const latestCapacity = latest.capacityProfiles[latest.activeProfile];
    const generated = generateStudyPlan({
      materials: latest.materials,
      events: latest.events,
      homeworks: latest.homeworks,
      capacity: latestCapacity,
      planMode: latest.planMode,
      todayKey,
      startDateKey: startDateKey || undefined,
    });
    latest.replaceTasks(generated.tasks, todayKey);
    setFwPlanApplied(true);
    const warningSuffix =
      generated.warnings.length > 0
        ? ` / 注意: ${generated.warnings.length}件`
        : "";
    setFwNotice(
      `計画を生成してカレンダーに反映しました（${generated.tasks.length}件・今日以降の未完了タスクを差し替え${warningSuffix}）`,
    );
  };

  const selectedTotalCount =
    selectedEvents.filter(Boolean).length +
    selectedHomeworks.filter(Boolean).length +
    selectedMiniGoals.filter(Boolean).length;
  const hasAnySuggestions = Boolean(
    fwResult &&
    (fwResult.suggestedEvents.length > 0 ||
      fwResult.suggestedHomeworks.length > 0 ||
      fwResult.suggestedMiniGoals.length > 0),
  );

  const currentSubjectLabel =
    SUBJECT_OPTIONS.find((opt) => opt.value === filterSubject)?.label ??
    "全教科";

  const removedTasks = proposal
    ? tasks.filter((t) => proposal.taskIdsToRemove.includes(t.id))
    : [];
  const diffDates = proposal
    ? Array.from(
        new Set([
          ...removedTasks.map((t) => t.date),
          ...proposal.tasksToAdd.map((t) => t.date),
        ]),
      ).sort((a, b) => a.localeCompare(b))
    : [];
  const overrideEntries = proposal
    ? Object.entries(proposal.capacityOverrides)
    : [];
  const previewTotalMinutes = planPreview
    ? planPreview.tasks.reduce((s, t) => s + t.estimatedMinutes, 0)
    : 0;

  const [showPreviewTasks, setShowPreviewTasks] = useState(false);

  return (
    <div className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 flex flex-col gap-3 min-h-105">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-black flex items-center gap-2">
          <i className="fa-solid fa-sparkles text-indigo-500"></i>
          AI相談・計画生成
        </h2>
      </div>

      {/* 自動計画の再生成カード */}

      <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="text-xs font-black text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <i className="fa-solid fa-arrows-rotate text-emerald-500"></i>
              自動計画の再生成
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              宿題・教材・キャパから今日以降の未完了タスクを組み直します（溢れ分が出たら下でAI再配置できます）
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500">
              <span>開始日（任意）</span>
              <input
                type="date"
                value={startDateKey}
                min={todayKey}
                onChange={(e) => setStartDateKey(e.target.value)}
                className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200"
              />
            </label>
            <button
              type="button"
              onClick={handlePreviewRegenerate}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer transition shadow-sm"
            >
              計画を再生成する
            </button>
          </div>
        </div>
      </div>

      <div className="flex gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#181d2c]">
        <button
          type="button"
          onClick={() => setTab("reroute")}
          className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            tab === "reroute"
              ? "bg-white dark:bg-[#23293d] text-indigo-600 dark:text-indigo-300 shadow-sm"
              : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
          }`}
        >
          AIで調整・リスケ
        </button>
        <button
          type="button"
          onClick={() => setTab("framework")}
          className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
            tab === "framework"
              ? "bg-white dark:bg-[#23293d] text-indigo-600 dark:text-indigo-300 shadow-sm"
              : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
          }`}
        >
          目標・宿題をまとめて作成
        </button>
      </div>
      {tab === "reroute" ? (
        <>
          {notice && (
            <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 text-xs font-bold flex items-center justify-between gap-2 flex-wrap">
              <span>{notice}</span>
              {previousTasks && (
                <button
                  type="button"
                  onClick={handleUndoProposal}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold hover:brightness-95 cursor-pointer"
                >
                  直前の状態に戻す
                </button>
              )}
            </div>
          )}
          {error && (
            <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-bold">
              {error}
            </div>
          )}
          {loading && (
            <div className="flex-1 flex items-center justify-center py-8 text-xs font-bold text-indigo-500">
              AIがリスケ案を作成しています...
            </div>
          )}
          {planPreview && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-emerald-500/30 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
                  計画再生成プレビュー（
                  {planMode === "minimum" ? "最低限" : "バランス"}）
                </span>
                <span className="text-[11px] font-bold text-slate-500">
                  {planPreview.tasks.length}件 / 合計 {previewTotalMinutes}分
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                過去の日付や完了済みのタスクは残し、今日以降の未完了タスクのみ差し替えます。
              </p>
              {planPreview.warnings.length > 0 && (
                <ul className="space-y-1 text-[11px] text-amber-500 font-bold">
                  {planPreview.warnings.map((w, i) => (
                    <li key={i}>⚠ {w}</li>
                  ))}
                </ul>
              )}

              {/* 1. 溢れ分（unallocated）が1件以上ある場合 */}
              {planPreview.unallocated &&
                planPreview.unallocated.length > 0 && (
                  <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2.5 space-y-1.5">
                    <div className="text-[11px] font-black text-amber-600 dark:text-amber-400 flex items-center gap-1">
                      <span>⚠</span>
                      <span>
                        割り振りきれなかった分（{planPreview.unallocated.length}
                        件）
                      </span>
                    </div>
                    <div className="space-y-1.5 pt-1">
                      {planPreview.unallocated.map((item, idx) => (
                        <div
                          key={idx}
                          className="bg-white/60 dark:bg-slate-800/60 rounded p-2 text-[11px] space-y-0.5 border border-amber-500/20"
                        >
                          <div className="font-bold text-slate-800 dark:text-slate-200">
                            {item.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-500 dark:text-slate-400 text-[10px]">
                            <span>残り分数: 約{item.unallocatedMinutes}分</span>
                            {item.unallocatedRangeText && (
                              <span>残り範囲: {item.unallocatedRangeText}</span>
                            )}
                            <span>締切日: {item.deadlineKey}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* 2. 生成されるタスクの日付別プレビュー（折りたたみ式） */}
              {planPreview.tasks.length > 0 &&
                (() => {
                  const groupedTasks = planPreview.tasks.reduce<
                    Record<string, typeof planPreview.tasks>
                  >((acc, task) => {
                    if (!acc[task.date]) {
                      acc[task.date] = [];
                    }
                    acc[task.date].push(task);
                    return acc;
                  }, {});

                  const sortedDates = Object.keys(groupedTasks).sort();
                  const totalTaskCount = planPreview.tasks.length;
                  const totalDateCount = sortedDates.length;

                  return (
                    <div className="border border-slate-200 dark:border-slate-700/60 rounded-lg overflow-hidden bg-white/40 dark:bg-[#151924]/60">
                      <button
                        type="button"
                        onClick={() => setShowPreviewTasks((prev) => !prev)}
                        className="w-full px-3 py-2 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/50 cursor-pointer transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          <i
                            className={`fa-solid fa-chevron-${showPreviewTasks ? "down" : "right"} text-[10px] text-slate-400`}
                          ></i>
                          内容を確認する（{totalDateCount}日分・{totalTaskCount}
                          件）
                        </span>
                        <span className="text-[10px] text-slate-400 font-normal">
                          {showPreviewTasks ? "閉じる" : "展開する"}
                        </span>
                      </button>

                      {showPreviewTasks && (
                        <div className="p-2.5 border-t border-slate-200 dark:border-slate-700/60 max-h-72 overflow-y-auto space-y-3 text-[11px]">
                          {sortedDates.map((dateKey) => {
                            const dayTasks = groupedTasks[dateKey];
                            const dayMinutes = dayTasks.reduce(
                              (sum, t) => sum + t.estimatedMinutes,
                              0,
                            );
                            return (
                              <div key={dateKey} className="space-y-1">
                                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400 font-bold border-b border-slate-200 dark:border-slate-700 pb-0.5">
                                  <span>{dateKey}</span>
                                  <span className="text-[10px] font-semibold">
                                    {dayTasks.length}件 / 合計 {dayMinutes}分
                                  </span>
                                </div>
                                <div className="space-y-1 pl-1">
                                  {dayTasks.map((t, tidx) => (
                                    <div
                                      key={t.id ?? tidx}
                                      className="flex items-center justify-between gap-2 py-0.5 px-1.5 rounded bg-slate-100/70 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300"
                                    >
                                      <span className="truncate flex-1 font-medium">
                                        {t.title}
                                      </span>
                                      <span className="shrink-0 text-slate-500 dark:text-slate-400 text-[10px]">
                                        {t.estimatedMinutes}分
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              <div className="flex gap-2 justify-end pt-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setPlanPreview(null)}
                  className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-bold cursor-pointer"
                >
                  キャンセル
                </button>
                {planPreview.unallocated &&
                  planPreview.unallocated.length > 0 && (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={handleReallocateUnallocated}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                    >
                      <i className="fa-solid fa-sparkles text-[10px]"></i>
                      溢れ分をAIで再配置する
                    </button>
                  )}
                <button
                  type="button"
                  onClick={handleApplyRegenerate}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  この計画を反映する
                </button>
              </div>
            </div>
          )}
          {proposal && (
            <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-indigo-500/30 p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
                  Before / After 差分確認
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[10px] font-black px-2 py-0.5 rounded-full ${proposal.changeScope === "major" ? "bg-rose-500/15 text-rose-500" : "bg-indigo-500/15 text-indigo-500"}`}
                  >
                    {proposal.changeScope === "major" ? "大幅変更" : "微修正"}
                  </span>
                  <button
                    type="button"
                    onClick={handleResetProposal}
                    className="px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold hover:brightness-95 cursor-pointer"
                  >
                    やり直す（最初に戻す）
                  </button>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                {proposal.summary}
              </p>
              {Boolean(
                proposal.excludedScopeCount && proposal.excludedScopeCount > 0,
              ) && (
                <div className="px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-bold">
                  ⚠ 対象範囲・教科外の提案が {proposal.excludedScopeCount}{" "}
                  件ありました（指定された期間「{filterStartDate || "指定なし"}{" "}
                  〜 {filterEndDate || "指定なし"}」
                  {filterSubject
                    ? ` / 教科: ${SUBJECT_OPTIONS.find((o) => o.value === filterSubject)?.label ?? filterSubject}`
                    : ""}{" "}
                  の範囲外だったため除外されました）。
                </div>
              )}
              <div className="space-y-2.5 text-[11px]">
                {diffDates.length === 0 ? (
                  <div className="space-y-1">
                    <p className="text-slate-400">
                      タスクの追加・削除はありません
                    </p>
                    {Boolean(
                      proposal.excludedScopeCount &&
                      proposal.excludedScopeCount > 0,
                    ) && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        ※
                        提案を確認・反映したい場合は、上部の「対象範囲」の日付や教科フィルターを広げて再度お試しください。
                      </p>
                    )}
                  </div>
                ) : (
                  diffDates.map((dateKey) => {
                    const dayRemoved = removedTasks.filter(
                      (t) => t.date === dateKey,
                    );
                    const dayAdded = proposal.tasksToAdd.filter(
                      (t) => t.date === dateKey,
                    );
                    return (
                      <div
                        key={dateKey}
                        className="rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-2 space-y-1.5"
                      >
                        <div className="font-black text-slate-600 dark:text-slate-300">
                          {dateKey}
                        </div>
                        {dayRemoved.length > 0 && (
                          <ul className="space-y-1">
                            {dayRemoved.map((t) => (
                              <li
                                key={t.id}
                                className="px-2 py-1 rounded bg-rose-500/10 text-rose-600 dark:text-rose-300 line-through"
                              >
                                - {t.title}（{t.estimatedMinutes}分）
                              </li>
                            ))}
                          </ul>
                        )}
                        {dayAdded.length > 0 && (
                          <ul className="space-y-1">
                            {dayAdded.map((t, i) => (
                              <li
                                key={`${t.id}_${i}`}
                                className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              >
                                + {t.title}（{t.estimatedMinutes}分）
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })
                )}
                {overrideEntries.length > 0 && (
                  <div>
                    <div className="font-black text-amber-500 mb-1">
                      キャパ変更
                    </div>
                    <ul className="space-y-1">
                      {overrideEntries.map(([d, m]) => (
                        <li
                          key={d}
                          className="px-2 py-1 rounded bg-amber-500/10"
                        >
                          {d}: {m}分
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* 反復調整ループ（追加の修正指示）セクション */}
              <div className="pt-3 mt-2 border-t border-indigo-500/20 space-y-2">
                <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  <span className="flex items-center gap-1">
                    <i className="fa-solid fa-comments text-indigo-500"></i>
                    この案に修正指示を出して再生成（反復調整）
                  </span>
                  {refinementHistory.length > 0 && (
                    <span className="text-[10px] text-slate-400">
                      修正履歴: {refinementHistory.length}件
                    </span>
                  )}
                </div>
                {refinementHistory.length > 0 && (
                  <div className="space-y-1 bg-white/60 dark:bg-[#121622]/60 rounded-lg p-2 border border-slate-200 dark:border-slate-800 text-[11px]">
                    <span className="text-[10px] font-bold text-slate-400">
                      これまでの修正指示:
                    </span>
                    <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-300">
                      {refinementHistory.map((hist, hidx) => (
                        <li key={hidx} className="truncate">
                          {hist}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={refinementInput}
                    onChange={(e) => setRefinementInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleConsult("", undefined, true);
                      }
                    }}
                    placeholder="例: もう少し数学のペースを落として / 木曜日は空けておいて..."
                    className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    disabled={loading || !refinementInput.trim()}
                    onClick={() => handleConsult("", undefined, true)}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition shrink-0"
                  >
                    {loading ? "再生成中..." : "追加で再生成"}
                  </button>
                </div>
              </div>

              <div className="flex gap-2 justify-end pt-1">
                <button
                  type="button"
                  onClick={handleResetProposal}
                  className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-bold cursor-pointer"
                >
                  見送る
                </button>
                <button
                  type="button"
                  onClick={handleApplyProposal}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  この変更を反映する
                </button>
              </div>
            </div>
          )}
          {!loading && !proposal && !planPreview && (
            <div className="flex-1 flex flex-col items-center justify-center py-6 gap-3.5">
              <div className="text-center space-y-0.5">
                <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                  よくある相談から選ぶか、下の入力欄から自由に相談できます
                </p>
                <p className="text-[11px] text-slate-400">
                  相談すると、Before / After の差分確認カードが表示されます
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-xl">
                {QUICK_CONSULT_ITEMS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setInput(item.title);
                    }}
                    className="flex flex-col items-start p-3 rounded-xl bg-slate-50 dark:bg-[#181d2c] hover:bg-indigo-50/50 dark:hover:bg-[#1f2638] border border-slate-200 dark:border-slate-800 hover:border-indigo-400 dark:hover:border-indigo-500/50 transition cursor-pointer text-left group"
                    title="クリックすると入力欄に文章が入ります。必要に応じて編集して送信してください"
                  >
                    <div className="flex items-center gap-3 w-full">
                      <div className="p-2 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 shrink-0 group-hover:scale-105 transition">
                        <i className={`fa-solid ${item.icon} text-sm`}></i>
                      </div>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-black text-slate-700 dark:text-slate-200 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {item.desc}
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80 w-full flex items-center justify-between text-[10px] text-indigo-500 dark:text-indigo-400 font-bold">
                      <span>
                        <i className="fa-solid fa-arrow-turn-down mr-1"></i>
                        入力欄にセット
                      </span>
                      <span className="text-slate-400 font-normal">
                        編集して送信
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* 2. 「対象を絞る（期間・教科）」フィルタを「AIで調整・リスケ」タブ内のチャット入力欄のすぐ上に移動し、「AIに渡して修正対象にする範囲」であることを明示する */}
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 text-[11px] overflow-hidden">
              <button
                type="button"
                onClick={() => setFilterOpen((prev) => !prev)}
                aria-expanded={filterOpen}
                className="w-full flex items-center justify-between px-3 py-2 text-left font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100/50 dark:hover:bg-slate-800/40 transition cursor-pointer"
              >
                <div className="flex items-center gap-1.5 truncate">
                  <i className="fa-solid fa-filter text-[10px] text-slate-400"></i>
                  <span className="truncate">
                    AIに渡して修正対象にする範囲（
                    {filterStartDate || "指定なし"} 〜{" "}
                    {filterEndDate || "指定なし"} / {currentSubjectLabel}）
                  </span>
                </div>
                <i
                  className={`fa-solid fa-chevron-${filterOpen ? "up" : "down"} text-[10px] text-slate-400 shrink-0 ml-2`}
                ></i>
              </button>
              {filterOpen && (
                <div className="flex flex-wrap items-center gap-2 p-3 pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
                  <span className="font-bold text-slate-500">対象範囲:</span>
                  <input
                    type="date"
                    value={filterStartDate}
                    onChange={(e) => setFilterStartDate(e.target.value)}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    aria-label="対象開始日"
                  />
                  <span className="text-slate-400">〜</span>
                  <input
                    type="date"
                    value={filterEndDate}
                    min={filterStartDate || undefined}
                    onChange={(e) => setFilterEndDate(e.target.value)}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    aria-label="対象終了日"
                  />
                  <select
                    value={filterSubject}
                    onChange={(e) => setFilterSubject(e.target.value)}
                    className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                    aria-label="対象教科"
                  >
                    {SUBJECT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {/* 期間ワンクリック・プリセットボタン */}
              <div className="flex flex-col gap-1.5 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                <div className="flex items-center justify-between gap-1 flex-wrap">
                  <span className="text-[10px] font-bold text-slate-400">
                    期間プリセット:
                  </span>
                  {filterStartDate && filterEndDate && (
                    <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                      選択中: {filterStartDate} 〜 {filterEndDate}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {/* 7日間プリセット */}
                  {(() => {
                    const base = filterStartDate || todayKey;
                    const targetEnd = addDaysKey(base, 7);
                    const isActive =
                      filterStartDate === base && filterEndDate === targetEnd;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterStartDate(base);
                          setFilterEndDate(targetEnd);
                        }}
                        className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 ${
                          isActive
                            ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                            : "bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        今日〜7日間
                      </button>
                    );
                  })()}
                  {/* 14日間プリセット */}
                  {(() => {
                    const base = filterStartDate || todayKey;
                    const targetEnd = addDaysKey(base, 14);
                    const isActive =
                      filterStartDate === base && filterEndDate === targetEnd;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setFilterStartDate(base);
                          setFilterEndDate(targetEnd);
                        }}
                        className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 ${
                          isActive
                            ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                            : "bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                        }`}
                      >
                        今日〜14日間
                      </button>
                    );
                  })()}
                  {/* イベント日付順ソート・今日以降・最大5件 */}
                  {events
                    .filter((ev) => ev.targetDate >= todayKey)
                    .slice()
                    .sort((a, b) => a.targetDate.localeCompare(b.targetDate))
                    .slice(0, 5)
                    .map((ev) => {
                      const parts = ev.targetDate.split("-");
                      const mmdd =
                        parts.length === 3
                          ? `${parts[1]}/${parts[2]}`
                          : ev.targetDate;
                      const isActive = filterEndDate === ev.targetDate;
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => {
                            if (
                              filterStartDate &&
                              ev.targetDate < filterStartDate
                            ) {
                              setFilterStartDate(todayKey);
                            }
                            setFilterEndDate(ev.targetDate);
                          }}
                          className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 truncate max-w-[200px] flex items-center gap-1 ${
                            isActive
                              ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                              : "bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
                          }`}
                          title={`〜 ${ev.title}（${mmdd}）までをセット`}
                        >
                          <span>〜 {ev.title}</span>
                          <span className="opacity-80">({mmdd})</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>

            {/* 4. 入力欄のプレースホルダーと補足で、指示例（日程移動・時間調整・削除/分割）と「反映前に Before / After プレビューで確認できる」ことを示す */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleConsult(input);
              }}
              className="flex flex-col gap-1.5"
            >
              <div className="flex gap-2">
                <textarea
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="例: 明日の数学を金曜日に移動したい / 英単語の時間を1.5倍に増やして / 数学の宿題を半分に分割して..."
                  className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 resize-none"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 shadow-md shadow-indigo-600/20 disabled:opacity-50 text-white text-xs font-bold cursor-pointer self-end transition"
                >
                  送信
                </button>
              </div>
              <p className="text-[10px] text-slate-400 dark:text-slate-500 px-1">
                💡
                日程移動・時間調整・タスクの削除や分割などを自由に指示できます。送信後、反映前に
                Before / After プレビューで内容を確認してから適用できます。
              </p>
            </form>
          </div>
        </>
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleFrameworkConsult();
            }}
            className="flex flex-col gap-2"
          >
            <textarea
              rows={5}
              value={fwInput}
              onChange={(e) => setFwInput(e.target.value)}
              placeholder="例: 来月の定期考査と夏休みの課題に向けて、全体のフェーズ分け・1日の時間割・優先度・削る基準を相談したい。"
              className="w-full px-3 py-2.5 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 resize-y leading-relaxed"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={fwLoading || !fwInput.trim()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {fwLoading ? "作成中..." : "骨組みを作成する"}
              </button>
            </div>
          </form>

          {fwNotice && (
            <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 text-xs font-bold">
              {fwNotice}
            </div>
          )}
          {fwError && (
            <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-bold">
              {fwError}
            </div>
          )}
          {fwLoading && (
            <div className="flex-1 flex items-center justify-center py-8 text-xs font-bold text-indigo-500">
              AIが学習計画の骨組みを作成しています...
            </div>
          )}

          {fwResult && (
            <div className="space-y-3">
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 mb-2">
                  AIアドバイス
                </div>
                <SimpleMarkdown content={fwResult.adviceMarkdown} />
              </div>

              {hasAnySuggestions && (
                <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-indigo-500/30 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
                      新規追加の候補
                    </span>
                    <span className="text-[11px] font-bold text-slate-500">
                      選択中: {selectedTotalCount}件
                    </span>
                  </div>

                  {fwResult.suggestedEvents.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                        イベント（{fwResult.suggestedEvents.length}件）
                      </div>
                      {fwResult.suggestedEvents.map((ev, idx) => (
                        <label
                          key={`ev_${idx}`}
                          className="flex items-start gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(selectedEvents[idx])}
                            disabled={fwRegistered}
                            onChange={(e) =>
                              setSelectedEvents((p) =>
                                p.map((v, i) =>
                                  i === idx ? e.target.checked : v,
                                ),
                              )
                            }
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold">{ev.title}</span>
                              {existingEventTitles.has(
                                normalizeTitle(ev.title),
                              ) && (
                                <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                  登録済み
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              目標日: {ev.targetDate}
                              {ev.type ? ` / 種別: ${ev.type}` : ""}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  {fwResult.suggestedHomeworks.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                        宿題（{fwResult.suggestedHomeworks.length}件）
                      </div>
                      {fwResult.suggestedHomeworks.map((hw, idx) => (
                        <label
                          key={`hw_${idx}`}
                          className="flex items-start gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(selectedHomeworks[idx])}
                            disabled={fwRegistered}
                            onChange={(e) =>
                              setSelectedHomeworks((p) =>
                                p.map((v, i) =>
                                  i === idx ? e.target.checked : v,
                                ),
                              )
                            }
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold">{hw.title}</span>
                              {existingHomeworkTitles.has(
                                normalizeTitle(hw.title),
                              ) && (
                                <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                  登録済み
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              締切: {hw.dueDate} / 教科: {hw.subject}
                              {hw.estimatedMinutes
                                ? ` / 目安: ${toSafeEstimatedMinutes(hw.estimatedMinutes)}分`
                                : ""}
                              {hw.rangeText ? ` / 範囲: ${hw.rangeText}` : ""}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  {fwResult.suggestedMiniGoals.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-black text-slate-600 dark:text-slate-300">
                        ミニ目標（{fwResult.suggestedMiniGoals.length}件）
                      </div>
                      {fwResult.suggestedMiniGoals.map((goal, idx) => (
                        <label
                          key={`mg_${idx}`}
                          className="flex items-start gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 text-xs cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={Boolean(selectedMiniGoals[idx])}
                            disabled={fwRegistered}
                            onChange={(e) =>
                              setSelectedMiniGoals((p) =>
                                p.map((v, i) =>
                                  i === idx ? e.target.checked : v,
                                ),
                              )
                            }
                            className="mt-0.5"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold">{goal.title}</span>
                              {existingMiniGoalTitles.has(
                                normalizeTitle(goal.title),
                              ) && (
                                <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400">
                                  登録済み
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {goal.subject ? `教科: ${goal.subject} / ` : ""}
                              {goal.targetDate
                                ? `目標日: ${goal.targetDate} / `
                                : ""}
                              {goal.eventTitle
                                ? `紐付け予定: ${goal.eventTitle}`
                                : ""}
                              {goal.note ? `（${goal.note}）` : ""}
                            </div>
                          </div>
                        </label>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      disabled={fwRegistered || selectedTotalCount === 0}
                      onClick={handleBulkRegister}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                    >
                      {fwRegistered
                        ? "登録済み"
                        : `選択した項目をまとめて登録（${selectedTotalCount}件）`}
                    </button>
                  </div>
                  {fwRegistered && (
                    <div className="pt-2 border-t border-indigo-500/20 flex flex-col gap-2">
                      <p className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        登録完了！下のボタンでカレンダーにタスクを割り振れます
                      </p>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={fwPlanApplied}
                          onClick={handleApplyFrameworkPlan}
                          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                        >
                          {fwPlanApplied
                            ? "カレンダーに反映済み"
                            : "計画を生成してカレンダーに反映"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {!fwLoading && !fwResult && (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400 text-center py-6">
              現在のイベント・宿題・教材・ミニ目標を踏まえて、学習計画の骨組みと新規登録候補を提案します。
            </div>
          )}

          {frameworkHistory.length > 0 && (
            <div className="pt-3 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black text-slate-700 dark:text-slate-200">
                  過去の相談履歴（{frameworkHistory.length}件）
                </h3>
                <span className="text-[10px] font-bold text-slate-400">
                  最新10件まで保存
                </span>
              </div>
              <div className="space-y-2">
                {frameworkHistory.map((entry) => {
                  const isOpen = Boolean(expandedHistoryIds[entry.id]);
                  const firstLine =
                    entry.userPrompt
                      .split(/\r?\n/)
                      .map((line) => line.trim())
                      .find(Boolean) ?? "";
                  const hasCounts =
                    (entry.suggestedEventsCount ?? 0) > 0 ||
                    (entry.suggestedHomeworksCount ?? 0) > 0 ||
                    (entry.suggestedMiniGoalsCount ?? 0) > 0;
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 overflow-hidden"
                    >
                      <div className="flex items-center gap-2 px-3 py-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHistoryIds((prev) => ({
                              ...prev,
                              [entry.id]: !prev[entry.id],
                            }))
                          }
                          aria-expanded={isOpen}
                          className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer"
                        >
                          <i
                            className={`fa-solid fa-chevron-${isOpen ? "down" : "right"} text-[10px] text-slate-400 shrink-0`}
                          ></i>
                          <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                            {entry.createdAt}
                          </span>
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
                            {firstLine}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteFrameworkHistory(entry.id)}
                          className="px-2 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-[10px] font-bold shrink-0 cursor-pointer"
                        >
                          削除
                        </button>
                      </div>
                      {isOpen && (
                        <div className="px-3 pb-3 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                          <div className="space-y-1">
                            <div className="text-[10px] font-black text-slate-500">
                              相談内容
                            </div>
                            <p className="text-xs whitespace-pre-wrap text-slate-700 dark:text-slate-200 bg-white dark:bg-[#121622] rounded-lg px-2.5 py-2 border border-slate-200 dark:border-slate-800">
                              {entry.userPrompt}
                            </p>
                          </div>
                          {hasCounts && (
                            <div className="text-[10px] font-bold text-slate-500">
                              登録候補: イベント{" "}
                              {entry.suggestedEventsCount ?? 0}件 / 宿題{" "}
                              {entry.suggestedHomeworksCount ?? 0}件 / ミニ目標{" "}
                              {entry.suggestedMiniGoalsCount ?? 0}件
                            </div>
                          )}
                          <div className="space-y-1">
                            <div className="text-[10px] font-black text-indigo-600 dark:text-indigo-400">
                              AIアドバイス
                            </div>
                            <div className="bg-white dark:bg-[#121622] rounded-lg px-3 py-2.5 border border-slate-200 dark:border-slate-800">
                              <SimpleMarkdown content={entry.adviceMarkdown} />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import type {
  StudyBreak,
  StudyEvent,
  StudyTask,
  Subject,
  Understanding,
} from "../types/schemas";
import {
  EVENT_PRIORITY_LABELS,
  EVENT_TYPE_LABELS,
  EventFormModal,
  formatEventTimeLabel,
} from "./EventFormModal";
import { BreakFormModal } from "./BreakFormModal";
import { TaskFeedbackModal } from "./TaskFeedbackModal";
import { UnderstandingButtons } from "./UnderstandingButtons";
import { CalendarEventList } from "./calendar/CalendarEventList";
import { DayDetailModal } from "./calendar/DayDetailModal";
import { PlanDiffBanner } from "./calendar/PlanDiffBanner";
import {
  fetchJapaneseHolidays,
  getCachedHolidays,
  type HolidayMap,
} from "../utils/holidays";
import { generateStudyPlan } from "../utils/planner";
import {
  addDays,
  diffDays,
  getEffectiveDayCapacity,
  type PlanDiffSummary,
} from "../lib/planner/dateAndTypes";

const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const normalizeDateKey = (raw: string | undefined | null): string => {
  if (!raw) return "";
  const match = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match
    ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`
    : raw.trim();
};

const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;
const WEEK_TASK_LIMIT = 3;

const SUBJECT_LABELS: Record<Subject, string> = {
  other: "教科なし",
  english: "英語",
  math: "数学",
  japanese: "国語",
  science: "理科",
  social: "社会",
  info: "情報",
};

const SUBJECT_BADGE_STYLE: Record<Subject, string> = {
  math: "bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30",
  english:
    "bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30",
  science:
    "bg-orange-500/15 text-orange-600 dark:text-orange-400 border border-orange-500/30",
  japanese:
    "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30",
  social:
    "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30",
  info: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30",
  other:
    "bg-slate-500/15 text-slate-600 dark:text-slate-400 border border-slate-500/30",
};

interface CalendarMiniGoal {
  id: string;
  materialId: string;
  sectionId: string;
  materialName: string;
  subject: Subject;
  title: string;
  understanding?: Understanding;
  isDone: boolean;
}

const EVENT_TYPE_BADGE: Record<StudyEvent["type"], string> = {
  exam: "bg-rose-500/15 text-rose-500 dark:text-rose-400 border-rose-500/30",
  mock: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  eiken: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30",
  vacation_end:
    "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  admission:
    "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30",
  other:
    "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
};

const PRIORITY_BADGE: Record<
  NonNullable<StudyEvent["manualPriority"]>,
  string
> = {
  high: "bg-rose-500/15 text-rose-500",
  medium: "bg-amber-500/15 text-amber-500",
  low: "bg-slate-500/15 text-slate-400",
};

export function CalendarView() {
  const {
    tasks,
    events,
    breaks,
    materials,
    homeworks,
    capacityProfiles,
    activeProfile,
    planMode,
    plannerOverrides,
    removeDayConstraint,
    previousTasks,
    replaceTasks,
    undoLastAiProposal,
    addEvent,
    updateEvent,
    deleteEvent,
    addBreak,
    updateBreak,
    deleteBreak,
    moveTaskToDate,
    toggleTaskDateLock,
    completeTaskWithFeedback,
    toggleTaskCompleted,
    updateMaterialSection,
  } = useStudyStore();
  const [mode, setMode] = useState<"week" | "month">("week");
  const [listTab, setListTab] = useState<"events" | "breaks">("events");
  const [holidays, setHolidays] = useState<HolidayMap>(() =>
    getCachedHolidays(),
  );
  const [cursorDate, setCursorDate] = useState(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<StudyEvent | null>(null);
  const [modalInitialDate, setModalInitialDate] = useState("");
  const [breakModalOpen, setBreakModalOpen] = useState(false);
  const [editingBreak, setEditingBreak] = useState<StudyBreak | null>(null);
  const [breakModalInitialDate, setBreakModalInitialDate] = useState("");
  const [expandedWeekDates, setExpandedWeekDates] = useState<
    Record<string, boolean>
  >({});
  const [isEventListOpen, setIsEventListOpen] = useState(false);
  const [selectedDetailDate, setSelectedDetailDate] = useState<string | null>(
    null,
  );
  const [feedbackTargetTask, setFeedbackTargetTask] =
    useState<StudyTask | null>(null);
  const [moveTargetTask, setMoveTargetTask] = useState<StudyTask | null>(null);
  const [moveCustomDate, setMoveCustomDate] = useState("");
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planStartDateKey, setPlanStartDateKey] = useState("");
  const [planToast, setPlanToast] = useState<string | null>(null);
  const [planDiffSummary, setPlanDiffSummary] =
    useState<PlanDiffSummary | null>(null);
  const [planDiffVersion, setPlanDiffVersion] = useState(0);

  useEffect(() => {
    let active = true;
    fetchJapaneseHolidays().then((data) => {
      if (active) setHolidays(data);
    });
    return () => {
      active = false;
    };
  }, []);

  // 日付をまたいでも正しい「今日」を参照できるよう、レンダー毎に算出する
  const todayKey = toKey(new Date());
  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();

  const materialById = useMemo(
    () => new Map(materials.map((m) => [m.id, m])),
    [materials],
  );
  const homeworkById = useMemo(
    () => new Map(homeworks.map((h) => [h.id, h])),
    [homeworks],
  );

  const formatTaskText = (t: (typeof tasks)[number]) => {
    const hw = t.homeworkId ? homeworkById.get(t.homeworkId) : undefined;
    const mat = t.materialId ? materialById.get(t.materialId) : undefined;
    const cleanedTitle = t.title.replace(/^宿題:\s*/, "").trim();
    const rangeText = hw?.rangeText?.trim() ?? "";
    const baseName =
      cleanedTitle || mat?.name?.trim() || hw?.title?.trim() || "";
    // すでにタイトル（cleanedTitle）内に括弧付きの数値範囲や範囲文字（P, p, ページ, 問題, 問など）が含まれている場合は二重で rangeText を付与しない
    const hasRangeInTitle =
      /\([\d０-９〜〜〜\-ー〜～pPページ問題問\s]+\)/.test(cleanedTitle) ||
      /[pPｐＰ]\.?[\d０-９]/.test(cleanedTitle) ||
      /(P|p|ページ|問題|問)[\d０-９〜〜〜\s\-ー〜～]+/.test(cleanedTitle) ||
      (Boolean(rangeText) && cleanedTitle.includes(rangeText));
    const showRange =
      Boolean(rangeText) &&
      !hasRangeInTitle &&
      !baseName.includes(rangeText) &&
      !hw?.title?.trim()?.includes(rangeText);
    return {
      subjectLabel: SUBJECT_LABELS[t.subject],
      isHomework: Boolean(t.homeworkId || t.title.startsWith("宿題:")),
      label: showRange ? `${baseName}（${rangeText}）` : baseName,
    };
  };

  const formatDurationHeader = (mins: number) => {
    if (mins < 60) return `${mins}分`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}時間${m}分`;
  };

  /** 月間カレンダー用の短い時間表記（例: 5.5h / 11h / 45m） */
  const formatCompactHours = (mins: number) => {
    if (mins <= 0) return "";
    if (mins < 60) return `${mins}m`;
    const h = Math.round((mins / 60) * 10) / 10;
    return `${Number.isInteger(h) ? h : h.toFixed(1)}h`;
  };

  const openMoveTaskModal = (t: StudyTask) => {
    setMoveTargetTask(t);
    setMoveCustomDate(t.date);
  };

  const getDayCapacity = (dateKey: string): number | undefined => {
    if (!activeProfile || !capacityProfiles) return undefined;
    const profile = capacityProfiles[activeProfile];
    if (!profile) return undefined;
    return getEffectiveDayCapacity(
      profile,
      dateKey,
      events,
      breaks,
      capacityProfiles.vacation,
    );
  };

  const handleTaskToggle = (t: StudyTask) => {
    if (t.isCompleted) {
      toggleTaskCompleted(t.id);
    } else {
      setFeedbackTargetTask(t);
    }
  };

  const renderSingleTaskRow = (t: (typeof tasks)[number]) => {
    const info = formatTaskText(t);
    const isPaired = Boolean(
      t.isPairedLocked || (t.category === "paired_input" && t.linkedHomeworkId),
    );
    return (
      <div
        key={t.id}
        onClick={(evt) => {
          evt.stopPropagation();
          handleTaskToggle(t);
        }}
        className={`flex flex-col gap-1 rounded-lg px-1.5 py-1.5 transition cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 ${
          t.isCompleted ? "text-slate-400 dark:text-slate-500" : ""
        }`}
      >
        {/* 1段目: チェックボックス ＋ 教材名・ページ範囲（2行まで折り返し） */}
        <div className="flex items-start gap-1.5 min-w-0">
          <button
            type="button"
            onClick={(evt) => {
              evt.stopPropagation();
              handleTaskToggle(t);
            }}
            aria-label={
              t.isCompleted
                ? `${info.label}を未完了に戻す`
                : `${info.label}を完了にする`
            }
            className="shrink-0 mt-0.5 flex items-center justify-center cursor-pointer"
          >
            <i
              className={
                t.isCompleted
                  ? "fa-solid fa-circle-check text-emerald-500 text-sm"
                  : "fa-regular fa-circle text-slate-300 dark:text-slate-600 hover:text-emerald-500 text-sm"
              }
              aria-hidden="true"
            ></i>
          </button>
          <span
            className={`text-xs font-bold leading-snug line-clamp-2 break-words flex-1 min-w-0 ${t.isCompleted ? "line-through" : ""}`}
          >
            {t.isLockedDate && (
              <span
                className="inline-flex items-center mr-1 text-[10px] align-baseline"
                title="この日に固定中"
              >
                📌
              </span>
            )}
            {info.label}
          </span>
        </div>
        {/* 2段目: 教科・宿題・セットバッジ ＋ 右寄せの時間・移動ボタン */}
        <div className="flex items-center justify-between gap-1.5 pl-5">
          <div className="flex items-center gap-1 flex-wrap min-w-0">
            <span
              className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${t.isCompleted ? "bg-slate-200/60 dark:bg-slate-800 text-slate-400 dark:text-slate-500" : SUBJECT_BADGE_STYLE[t.subject]}`}
            >
              {info.subjectLabel}
            </span>
            {info.isHomework && (
              <span
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                  t.isCompleted
                    ? "bg-amber-500/10 text-amber-500/50"
                    : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                }`}
              >
                宿題
              </span>
            )}
            {isPaired && (
              <span
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                  t.isCompleted
                    ? "bg-teal-500/10 text-teal-500/50"
                    : "bg-teal-500/15 text-teal-600 dark:text-teal-400 border border-teal-500/30"
                }`}
              >
                セット
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <span className="text-[10px] font-bold text-slate-400 shrink-0">
              {t.estimatedMinutes}分
            </span>
            <button
              type="button"
              onClick={(evt) => {
                evt.stopPropagation();
                openMoveTaskModal(t);
              }}
              aria-label={`${info.label}を移動・固定`}
              title="日付を移動・固定"
              className="px-1.5 py-0.5 rounded-md text-[11px] font-bold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/15 hover:text-indigo-500 border border-slate-200 dark:border-slate-700 transition cursor-pointer leading-none"
            >
              ⇄
            </button>
          </div>
        </div>
      </div>
    );
  };
  const renderMultiTaskGroupRow = (group: {
    key: string;
    tasks: typeof tasks;
    totalMinutes: number;
    allCompleted: boolean;
  }) => {
    const first = group.tasks[0];
    const info = formatTaskText(first);
    const isPaired = group.tasks.some(
      (t) =>
        t.isPairedLocked ||
        (t.category === "paired_input" && t.linkedHomeworkId),
    );
    return (
      <div
        key={group.key}
        className={`flex flex-col gap-1 rounded-lg px-1.5 py-1.5 transition hover:bg-black/5 dark:hover:bg-white/5 ${
          group.allCompleted ? "text-slate-400 dark:text-slate-500" : ""
        }`}
      >
        {/* 1段目: 教材名・範囲（2行まで折り返し） */}
        <div className="min-w-0">
          <span
            className={`text-xs font-bold leading-snug line-clamp-2 break-words ${group.allCompleted ? "line-through" : ""}`}
          >
            {info.label}
          </span>
        </div>
        {/* 2段目: バッジ ＋ 右寄せの合計時間・分割ボタン */}
        <div className="flex items-center justify-between gap-1.5 flex-wrap">
          <div className="flex items-center gap-1 flex-wrap min-w-0">
            <span
              className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                group.allCompleted
                  ? "bg-slate-200/60 dark:bg-slate-800 text-slate-400 dark:text-slate-500"
                  : SUBJECT_BADGE_STYLE[first.subject]
              }`}
            >
              {info.subjectLabel}
            </span>
            {info.isHomework && (
              <span
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                  group.allCompleted
                    ? "bg-amber-500/10 text-amber-500/50"
                    : "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                }`}
              >
                宿題
              </span>
            )}
            {isPaired && (
              <span
                className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                  group.allCompleted
                    ? "bg-teal-500/10 text-teal-500/50"
                    : "bg-teal-500/15 text-teal-600 dark:text-teal-400 border border-teal-500/30"
                }`}
              >
                セット
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0 ml-auto flex-wrap justify-end">
            <span className="text-[10px] text-slate-400 shrink-0 font-bold">
              計 {formatDurationHeader(group.totalMinutes)}
            </span>
            {group.tasks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={(evt) => {
                  evt.stopPropagation();
                  handleTaskToggle(t);
                }}
                aria-label={`${info.label} (${t.estimatedMinutes}分)の完了切り替え`}
                className={`px-1.5 py-[1px] text-[10px] font-bold rounded border transition cursor-pointer ${
                  t.isCompleted
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 line-through opacity-75"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-emerald-500/50"
                }`}
              >
                [{t.estimatedMinutes}]
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  };

  const eventsByDate = useMemo(() => {
    const map = new Map<string, StudyEvent[]>();
    for (const ev of events) {
      const startKey = normalizeDateKey(ev.targetDate);
      if (!startKey) continue;
      const rawEndKey = normalizeDateKey(ev.endDate);
      const endKey = rawEndKey && rawEndKey >= startKey ? rawEndKey : startKey;
      const spanDays = Math.min(365, Math.max(0, diffDays(startKey, endKey)));
      for (let i = 0; i <= spanDays; i++) {
        const key = i === 0 ? startKey : addDays(startKey, i);
        const list = map.get(key);
        if (list) list.push(ev);
        else map.set(key, [ev]);
      }
    }
    return map;
  }, [events]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, typeof tasks>();
    for (const t of tasks) {
      const key = normalizeDateKey(t.date);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(t);
      else map.set(key, [t]);
    }
    return map;
  }, [tasks]);

  const miniGoalsByDate = useMemo(() => {
    const eventMap = new Map(events.map((e) => [e.id, e]));
    const map = new Map<string, CalendarMiniGoal[]>();
    for (const m of materials) {
      for (const s of m.sections) {
        if (!s.isMiniGoal) continue;
        const linkedEvent = s.miniGoalEventId
          ? eventMap.get(s.miniGoalEventId)
          : undefined;
        const key = normalizeDateKey(
          s.miniGoalTargetDate || linkedEvent?.targetDate,
        );
        if (!key) continue;
        const item: CalendarMiniGoal = {
          id: `${m.id}_${s.id}`,
          materialId: m.id,
          sectionId: s.id,
          materialName: m.name,
          subject: m.subject,
          title: s.title,
          understanding: s.understanding,
          isDone: s.understanding === "perfect" || s.understanding === "ok",
        };
        const list = map.get(key);
        if (list) list.push(item);
        else map.set(key, [item]);
      }
    }
    return map;
  }, [materials, events]);

  const sortedEvents = useMemo(
    () =>
      [...events].sort((a, b) =>
        normalizeDateKey(a.targetDate).localeCompare(
          normalizeDateKey(b.targetDate),
        ),
      ),
    [events],
  );

  const sortedBreaks = useMemo(
    () =>
      [...breaks].sort((a, b) =>
        normalizeDateKey(a.startDate).localeCompare(
          normalizeDateKey(b.startDate),
        ),
      ),
    [breaks],
  );

  const getBreaksForDate = (dateKey: string) =>
    breaks.filter((b) => {
      const s = normalizeDateKey(b.startDate);
      const e = normalizeDateKey(b.endDate) || s;
      return dateKey >= s && dateKey <= e;
    });

  const weekDays = useMemo(() => {
    const start = new Date(cursorDate);
    start.setDate(cursorDate.getDate() - cursorDate.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return {
        key: toKey(d),
        weekday: d.getDay(),
        label: WEEKDAY_LABELS[d.getDay()],
        month: d.getMonth() + 1,
        num: d.getDate(),
      };
    });
  }, [cursorDate]);

  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthCells = useMemo(
    () => [
      ...Array.from({ length: firstWeekday }, () => null),
      ...Array.from({ length: daysInMonth }, (_, i) => {
        const d = new Date(year, month, i + 1);
        return { key: toKey(d), num: i + 1, weekday: d.getDay() };
      }),
    ],
    [year, month, firstWeekday, daysInMonth],
  );

  const headerTitle = useMemo(() => {
    if (mode === "week") {
      return `${year}年 ${month + 1}月（${weekDays[0].month}/${weekDays[0].num} 〜 ${weekDays[6].month}/${weekDays[6].num}）`;
    }
    return `${year}年 ${month + 1}月`;
  }, [mode, year, month, weekDays]);

  const goPrev = () =>
    setCursorDate((prev) => {
      const n = new Date(prev);
      if (mode === "week") {
        n.setDate(n.getDate() - 7);
      } else {
        n.setMonth(n.getMonth() - 1);
      }
      return n;
    });
  const goNext = () =>
    setCursorDate((prev) => {
      const n = new Date(prev);
      if (mode === "week") {
        n.setDate(n.getDate() + 7);
      } else {
        n.setMonth(n.getMonth() + 1);
      }
      return n;
    });
  const goToday = () => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    setCursorDate(d);
  };
  const handleViewWeek = (dateKey: string) => {
    const parts = dateKey.split("-").map(Number);
    if (parts.length === 3 && !parts.some(isNaN)) {
      const d = new Date(parts[0], parts[1] - 1, parts[2]);
      d.setHours(0, 0, 0, 0);
      setCursorDate(d);
      setMode("week");
    }
  };
  const openAddModal = (dateKey: string) => {
    setEditingEvent(null);
    setModalInitialDate(dateKey);
    setModalOpen(true);
  };
  const openEditModal = (ev: StudyEvent) => {
    setEditingEvent(ev);
    setModalInitialDate(normalizeDateKey(ev.targetDate));
    setModalOpen(true);
  };
  const handleDeleteEvent = (ev: StudyEvent) => {
    if (
      window.confirm(
        `イベント「${ev.title}」（${normalizeDateKey(ev.targetDate)}）を削除しますか？`,
      )
    )
      deleteEvent(ev.id);
  };

  const openAddBreakModal = (dateKey: string) => {
    setEditingBreak(null);
    setBreakModalInitialDate(dateKey);
    setBreakModalOpen(true);
  };
  const openEditBreakModal = (brk: StudyBreak) => {
    setEditingBreak(brk);
    setBreakModalInitialDate(normalizeDateKey(brk.startDate));
    setBreakModalOpen(true);
  };
  const handleDeleteBreak = (brk: StudyBreak) => {
    const range =
      brk.endDate && brk.endDate !== brk.startDate
        ? `${brk.startDate} 〜 ${brk.endDate}`
        : brk.startDate;
    if (!window.confirm(`休み「${brk.title}」（${range}）を削除しますか？`)) {
      return;
    }
    if (brk.linkedEventId) {
      const linked = events.find((e) => e.id === brk.linkedEventId);
      if (
        linked &&
        window.confirm(
          `紐付いている締切イベント「${linked.title}」も一緒に削除しますか？\n\n「OK」: イベントも削除\n「キャンセル」: イベントは残す`,
        )
      ) {
        deleteEvent(linked.id);
      }
    }
    deleteBreak(brk.id);
  };

  const handleGeneratePlan = () => {
    const capacity = capacityProfiles[activeProfile];
    const generated = generateStudyPlan({
      materials,
      events,
      breaks,
      homeworks,
      capacity,
      vacationCapacity: capacityProfiles.vacation,
      planMode,
      todayKey,
      startDateKey:
        planStartDateKey || plannerOverrides.startDateKey || undefined,
      plannerOverrides,
      previousTasks: tasks,
    });
    replaceTasks(generated.tasks, todayKey);
    setPlanDiffSummary(generated.diffSummary ?? null);
    setPlanDiffVersion((v) => v + 1);
    setPlanToast(null);
    setPlanModalOpen(false);
  };

  const handleUndoPlan = () => {
    undoLastAiProposal();
    setPlanDiffSummary(null);
    setPlanToast("直前の状態に戻しました。");
  };

  const getWeekdayTextColor = (weekday: number, isHoliday = false) =>
    weekday === 0 || isHoliday
      ? "text-rose-500 dark:text-rose-400"
      : weekday === 6
        ? "text-sky-500 dark:text-sky-400"
        : "text-slate-500 dark:text-slate-400";

  const getCellBaseBg = (
    weekday: number,
    isToday: boolean,
    isHoliday = false,
    dayBreaks: StudyBreak[] = [],
  ) => {
    if (isToday)
      return "bg-indigo-600/10 border-indigo-500 ring-1 ring-indigo-500/40";
    if (dayBreaks.some((b) => b.kind === "long_break"))
      return "bg-cyan-50/80 dark:bg-cyan-950/25 border-cyan-300/70 dark:border-cyan-800/50 hover:border-cyan-400/80";
    if (dayBreaks.some((b) => b.kind === "school_holiday"))
      return "bg-emerald-50/80 dark:bg-emerald-950/25 border-emerald-300/70 dark:border-emerald-800/50 hover:border-emerald-400/80";
    if (weekday === 0 || isHoliday)
      return "bg-rose-50/70 dark:bg-rose-950/20 border-rose-200/70 dark:border-rose-900/40 hover:border-rose-400/60";
    if (weekday === 6)
      return "bg-sky-50/70 dark:bg-sky-950/20 border-sky-200/70 dark:border-sky-900/40 hover:border-sky-400/60";
    return "bg-slate-50 dark:bg-[#181d2c] border-slate-200 dark:border-slate-800 hover:border-indigo-400/60";
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-black flex items-center gap-2">
              <i className="fa-solid fa-calendar-days text-indigo-500"></i>
              <span>{headerTitle}</span>
            </h2>
            <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={goPrev}
                className="px-2 py-1 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                aria-label={mode === "week" ? "前週" : "前月"}
                title={mode === "week" ? "前週" : "前月"}
              >
                <i className="fa-solid fa-chevron-left text-[10px]"></i>
              </button>
              <button
                type="button"
                onClick={goToday}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
              >
                今日
              </button>
              <button
                type="button"
                onClick={goNext}
                className="px-2 py-1 rounded-lg text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                aria-label={mode === "week" ? "次週" : "次月"}
                title={mode === "week" ? "次週" : "次月"}
              >
                <i className="fa-solid fa-chevron-right text-[10px]"></i>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPlanModalOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <span>⚡</span>
              <span>自動計画を生成</span>
            </button>
            <button
              type="button"
              onClick={() => openAddBreakModal(todayKey)}
              className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus text-[10px]"></i>
              休み登録
            </button>
            <button
              type="button"
              onClick={() => openAddModal(todayKey)}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <i className="fa-solid fa-plus text-[10px]"></i>
              イベント追加
            </button>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 border border-slate-200 dark:border-slate-800">
              {(["week", "month"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${mode === m ? "bg-indigo-600 text-white" : "text-slate-500"}`}
                >
                  {m === "week" ? "週間" : "月間"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {planDiffSummary && (
          <PlanDiffBanner
            key={planDiffVersion}
            summary={planDiffSummary}
            canUndo={Boolean(previousTasks)}
            onUndo={handleUndoPlan}
            onDismiss={() => setPlanDiffSummary(null)}
          />
        )}

        {planToast && (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-between gap-2 flex-wrap">
            <span>{planToast}</span>
            <div className="flex items-center gap-2">
              {previousTasks && (
                <button
                  type="button"
                  onClick={handleUndoPlan}
                  className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold hover:brightness-95 cursor-pointer"
                >
                  直前の状態に戻す
                </button>
              )}
              <button
                type="button"
                onClick={() => setPlanToast(null)}
                aria-label="通知を閉じる"
                className="text-emerald-700/70 dark:text-emerald-300/70 hover:text-emerald-700 dark:hover:text-emerald-200 cursor-pointer px-1"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
          </div>
        )}

        {mode === "week" ? (
          <div className="space-y-2">
            {weekDays.map((d) => {
              const list = tasksByDate.get(d.key) ?? [];
              const evs = eventsByDate.get(d.key) ?? [];
              const dayMiniGoals = miniGoalsByDate.get(d.key) ?? [];
              const dayBreaks = getBreaksForDate(d.key);
              const holidayName = holidays[d.key];
              const isHoliday = Boolean(holidayName);
              const isToday = d.key === todayKey;
              const isExpanded = Boolean(expandedWeekDates[d.key]);

              const groupedTasks: {
                key: string;
                tasks: typeof list;
                isGrouped: boolean;
                totalMinutes: number;
                allCompleted: boolean;
              }[] = [];
              const groupMap = new Map<string, typeof list>();
              for (const t of list) {
                const gKey = `${t.title.trim()}__${t.homeworkId || ""}__${t.materialId || ""}__${t.subject}`;
                const gList = groupMap.get(gKey);
                if (gList) gList.push(t);
                else groupMap.set(gKey, [t]);
              }
              for (const [gKey, gTasks] of groupMap.entries()) {
                groupedTasks.push({
                  key: gKey,
                  tasks: gTasks,
                  isGrouped: gTasks.length > 1,
                  totalMinutes: gTasks.reduce(
                    (acc, t) => acc + t.estimatedMinutes,
                    0,
                  ),
                  allCompleted: gTasks.every((t) => t.isCompleted),
                });
              }

              const visibleGroups = isExpanded
                ? groupedTasks
                : groupedTasks.slice(0, WEEK_TASK_LIMIT);
              const hiddenGroups = groupedTasks.slice(WEEK_TASK_LIMIT);
              const hiddenTaskCount = hiddenGroups.reduce(
                (acc, g) => acc + g.tasks.length,
                0,
              );
              const hiddenTotalMinutes = hiddenGroups.reduce(
                (acc, g) => acc + g.totalMinutes,
                0,
              );

              const dayTotalMinutes = list.reduce(
                (acc, t) => acc + t.estimatedMinutes,
                0,
              );
              const dayRemainingMinutes = list.reduce(
                (acc, t) => acc + (t.isCompleted ? 0 : t.estimatedMinutes),
                0,
              );
              const dayCompletedCount = list.filter(
                (t) => t.isCompleted,
              ).length;
              const dayTotalCount = list.length;
              const dayCapacity = getDayCapacity(d.key);
              const isEmptyDay =
                list.length === 0 &&
                evs.length === 0 &&
                dayMiniGoals.length === 0;
              const dayConstraint =
                d.key >= todayKey
                  ? plannerOverrides.dayConstraints?.[d.key]
                  : undefined;
              const dayConstraintLabels: string[] = [];
              if (dayConstraint) {
                if (dayConstraint.onlyPaired) {
                  dayConstraintLabels.push("セットのみ");
                }
                if (dayConstraint.allowedSubjects?.length) {
                  dayConstraintLabels.push(
                    `${dayConstraint.allowedSubjects.map((s) => SUBJECT_LABELS[s] ?? s).join("・")}のみ`,
                  );
                }
                if (dayConstraint.excludedSubjects?.length) {
                  dayConstraintLabels.push(
                    `${dayConstraint.excludedSubjects.map((s) => SUBJECT_LABELS[s] ?? s).join("・")}除外`,
                  );
                }
                if (dayConstraint.fillRemaining === false) {
                  dayConstraintLabels.push("余白残す");
                }
              }
              const isCompactEmptyDay =
                isEmptyDay &&
                !holidayName &&
                dayBreaks.length === 0 &&
                dayConstraintLabels.length === 0;
              return (
                <div
                  key={d.key}
                  onClick={() => openAddModal(d.key)}
                  className={`flex gap-2.5 sm:gap-3 rounded-xl border transition cursor-pointer ${
                    isCompactEmptyDay ? "px-3 py-1.5 items-center" : "p-3"
                  } ${getCellBaseBg(d.weekday, isToday, isHoliday, dayBreaks)}`}
                >
                  <div
                    className={`w-10 text-center shrink-0 flex items-center justify-center ${
                      isCompactEmptyDay ? "flex-row gap-1" : "flex-col"
                    }`}
                  >
                    <div
                      className={`text-[10px] font-bold ${getWeekdayTextColor(d.weekday, isHoliday)}`}
                    >
                      {d.label}
                    </div>
                    <div
                      className={`text-sm font-black ${isToday ? "text-indigo-500" : getWeekdayTextColor(d.weekday, isHoliday)}`}
                    >
                      {d.num}
                    </div>
                    {isToday && (
                      <span className="mt-0.5 px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[8px] font-black leading-none">
                        今日
                      </span>
                    )}
                  </div>
                  <div
                    className={`flex-1 min-w-0 ${isCompactEmptyDay ? "" : "space-y-1.5"}`}
                  >
                    {isCompactEmptyDay ? (
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-slate-400">
                          予定なし（タップで追加）
                        </p>
                        <button
                          type="button"
                          onClick={(evt) => {
                            evt.stopPropagation();
                            openAddModal(d.key);
                          }}
                          className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-indigo-500 hover:bg-indigo-500/10 transition cursor-pointer"
                          aria-label={`${d.month}/${d.num}に予定を追加`}
                        >
                          ＋予定
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1 min-w-0">
                            {holidayName && (
                              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                                {holidayName}
                              </span>
                            )}
                            {dayConstraintLabels.length > 0 && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeDayConstraint(d.key);
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/35 hover:bg-amber-500/30 cursor-pointer"
                                title={`${dayConstraintLabels.join("・")}（タップで解除）`}
                              >
                                <span>{dayConstraintLabels.join("・")}</span>
                                <span aria-hidden="true">×</span>
                              </button>
                            )}
                            {dayBreaks.map((brk) => {
                              const isEnd =
                                brk.kind === "long_break" &&
                                normalizeDateKey(brk.endDate) === d.key;
                              return (
                                <button
                                  key={brk.id}
                                  type="button"
                                  onClick={(evt) => {
                                    evt.stopPropagation();
                                    openEditBreakModal(brk);
                                  }}
                                  className={`text-[9px] font-bold px-1.5 py-0.5 rounded border cursor-pointer hover:brightness-110 ${
                                    brk.kind === "long_break"
                                      ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/35"
                                      : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
                                  }`}
                                >
                                  {brk.title}
                                  {isEnd ? "（最終日）" : ""}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {dayTotalCount > 0 && (
                              <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 font-bold">
                                <span>
                                  残り{" "}
                                  {formatDurationHeader(dayRemainingMinutes)} (
                                  {dayCompletedCount}/{dayTotalCount})
                                </span>
                                {typeof dayCapacity === "number" &&
                                  dayCapacity > 0 && (
                                    <div
                                      className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"
                                      title={`上限: ${dayCapacity}分`}
                                    >
                                      <div
                                        className={`h-full rounded-full transition-all ${dayTotalMinutes > dayCapacity ? "bg-amber-500" : "bg-indigo-500"}`}
                                        style={{
                                          width: `${Math.min(100, Math.round((dayTotalMinutes / dayCapacity) * 100))}%`,
                                        }}
                                      />
                                    </div>
                                  )}
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={(evt) => {
                                evt.stopPropagation();
                                openAddModal(d.key);
                              }}
                              className="shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-bold text-indigo-500 hover:bg-indigo-500/10 transition cursor-pointer"
                              aria-label={`${d.month}/${d.num}に予定を追加`}
                            >
                              ＋予定
                            </button>
                          </div>
                        </div>
                        {evs.map((e) => {
                          const timeLabel = formatEventTimeLabel(e);
                          return (
                            <div
                              key={e.id}
                              onClick={(evt) => {
                                evt.stopPropagation();
                                openEditModal(e);
                              }}
                              className={`rounded-lg border px-2.5 py-1.5 text-left transition hover:brightness-110 ${EVENT_TYPE_BADGE[e.type]}`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-black">
                                  {e.title}
                                </span>
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10">
                                  {EVENT_TYPE_LABELS[e.type]}
                                </span>
                                {timeLabel && (
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                                    <i className="fa-regular fa-clock mr-0.5"></i>
                                    {timeLabel}
                                  </span>
                                )}
                                {e.manualPriority && (
                                  <span
                                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_BADGE[e.manualPriority]}`}
                                  >
                                    優先:
                                    {EVENT_PRIORITY_LABELS[e.manualPriority]}
                                  </span>
                                )}
                              </div>
                              {e.reflectionMemo && (
                                <p className="text-[10px] opacity-80 mt-0.5 line-clamp-2">
                                  {e.reflectionMemo}
                                </p>
                              )}
                            </div>
                          );
                        })}
                        {dayMiniGoals.length > 0 && (
                          <div className="space-y-1">
                            {dayMiniGoals.map((g) => (
                              <div
                                key={g.id}
                                onClick={(evt) => evt.stopPropagation()}
                                className={`rounded-lg border px-2.5 py-1.5 text-left flex flex-wrap items-center justify-between gap-1.5 ${
                                  g.isDone
                                    ? "bg-slate-500/10 text-slate-400 border-slate-500/20"
                                    : "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/30"
                                }`}
                              >
                                <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                                  <i
                                    className={`fa-solid ${g.isDone ? "fa-circle-check text-teal-500" : "fa-bullseye text-teal-500"} text-[10px] shrink-0`}
                                    aria-hidden="true"
                                  ></i>
                                  <span
                                    className={`text-[11px] font-black truncate ${g.isDone ? "line-through" : ""}`}
                                  >
                                    {g.title}
                                  </span>
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10 shrink-0">
                                    {SUBJECT_LABELS[g.subject]}
                                  </span>
                                  <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-teal-500/15 text-teal-600 dark:text-teal-400 shrink-0">
                                    ミニ目標
                                  </span>
                                </div>
                                <UnderstandingButtons
                                  value={g.understanding}
                                  size="sm"
                                  onChange={(next) =>
                                    updateMaterialSection(
                                      g.materialId,
                                      g.sectionId,
                                      {
                                        understanding: next,
                                        updatedAt: Date.now(),
                                      },
                                    )
                                  }
                                />
                              </div>
                            ))}
                          </div>
                        )}
                        {isEmptyDay ? (
                          <p className="text-[11px] text-slate-400">
                            予定なし（タップで追加）
                          </p>
                        ) : (
                          <div
                            className="space-y-1"
                            onClick={(evt) => evt.stopPropagation()}
                          >
                            {visibleGroups.map((group) =>
                              group.isGrouped
                                ? renderMultiTaskGroupRow(group)
                                : renderSingleTaskRow(group.tasks[0]),
                            )}
                            {hiddenTaskCount > 0 && (
                              <button
                                type="button"
                                onClick={(evt) => {
                                  evt.stopPropagation();
                                  setExpandedWeekDates((prev) => ({
                                    ...prev,
                                    [d.key]: !prev[d.key],
                                  }));
                                }}
                                className="text-[11px] font-bold text-indigo-500 hover:text-indigo-400 cursor-pointer pt-0.5"
                              >
                                {isExpanded
                                  ? "折りたたむ"
                                  : `＋他${hiddenTaskCount}件を表示（計 ${formatDurationHeader(hiddenTotalMinutes)}）`}
                              </button>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold">
              {WEEKDAY_LABELS.map((w, idx) => (
                <div key={w} className={getWeekdayTextColor(idx)}>
                  {w}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthCells.map((c, i) => {
                if (!c) return <div key={`e-${i}`} className="min-h-[76px]" />;
                const dayTasks = tasksByDate.get(c.key) ?? [];
                const count = dayTasks.length;
                const dayTotalMinutes = dayTasks.reduce(
                  (acc, t) => acc + t.estimatedMinutes,
                  0,
                );
                const dayCap = getDayCapacity(c.key);
                const hasCap = typeof dayCap === "number";
                const loadRatio =
                  hasCap && dayCap > 0
                    ? dayTotalMinutes / dayCap
                    : hasCap && dayCap === 0 && dayTotalMinutes > 0
                      ? 2
                      : 0;
                const isOverCap =
                  hasCap && dayTotalMinutes > 0 && dayTotalMinutes > dayCap;
                const isNearCap =
                  hasCap && dayCap > 0 && !isOverCap && loadRatio >= 0.8;
                const loadBadgeClass = isOverCap
                  ? "bg-rose-500/20 text-rose-600 dark:text-rose-400"
                  : isNearCap
                    ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400";
                const loadBarClass = isOverCap
                  ? "bg-rose-500"
                  : isNearCap
                    ? "bg-amber-500"
                    : "bg-emerald-500";
                const evs = eventsByDate.get(c.key) ?? [];
                const dayMiniGoals = miniGoalsByDate.get(c.key) ?? [];
                const dayBreaks = getBreaksForDate(c.key);
                const holidayName = holidays[c.key];
                const isHoliday = Boolean(holidayName);
                const isToday = c.key === todayKey;
                return (
                  <div
                    key={c.key}
                    onClick={() => setSelectedDetailDate(c.key)}
                    className={`min-h-[82px] rounded-lg border p-1 sm:p-1.5 flex flex-col gap-1 overflow-hidden transition cursor-pointer ${getCellBaseBg(c.weekday, isToday, isHoliday, dayBreaks)}`}
                  >
                    <div className="flex flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-1 min-w-0">
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`text-[10px] font-black leading-none ${
                            isToday
                              ? "inline-flex items-center justify-center w-4 h-4 rounded-full bg-indigo-600 text-white sm:w-auto sm:h-auto sm:rounded-none sm:bg-transparent sm:text-indigo-500"
                              : getWeekdayTextColor(c.weekday, isHoliday)
                          }`}
                        >
                          {c.num}
                        </span>
                        {isToday && (
                          <span className="hidden sm:inline-block px-1 py-0.5 rounded bg-indigo-600 text-white text-[8px] font-black leading-none shrink-0">
                            今日
                          </span>
                        )}
                      </div>
                      {count > 0 && (
                        <div className="flex items-center gap-1 max-w-full min-w-0 shrink-0">
                          <span
                            className={`text-[8px] sm:text-[9px] font-black tabular-nums leading-tight px-0.5 sm:px-1 rounded truncate ${loadBadgeClass}`}
                            title={
                              typeof dayCap === "number" && dayCap > 0
                                ? `${count}件 / 合計${dayTotalMinutes}分（上限${dayCap}分）`
                                : `${count}件 / 合計${dayTotalMinutes}分`
                            }
                          >
                            {formatCompactHours(dayTotalMinutes)}
                          </span>
                        </div>
                      )}
                    </div>
                    {count > 0 && typeof dayCap === "number" && dayCap > 0 && (
                      <div className="w-full h-1 rounded-full bg-slate-200/80 dark:bg-slate-700/80 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${loadBarClass}`}
                          style={{
                            width: `${Math.min(100, Math.round(loadRatio * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                    {(holidayName || dayBreaks.length > 0) && (
                      <div className="flex flex-col gap-0.5 w-full min-w-0 overflow-hidden">
                        {holidayName && (
                          <span
                            className="w-full truncate text-[8px] font-bold px-0.5 sm:px-1 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400"
                            title={holidayName}
                          >
                            {holidayName}
                          </span>
                        )}
                        {dayBreaks.slice(0, 1).map((brk) => {
                          const isEnd =
                            brk.kind === "long_break" &&
                            normalizeDateKey(brk.endDate) === c.key;
                          return (
                            <button
                              key={brk.id}
                              type="button"
                              onClick={(evt) => {
                                evt.stopPropagation();
                                openEditBreakModal(brk);
                              }}
                              className={`w-full text-left truncate text-[8px] font-bold px-0.5 sm:px-1 py-0.5 rounded border cursor-pointer ${
                                brk.kind === "long_break"
                                  ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/35"
                                  : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
                              }`}
                              title={`${brk.title}${isEnd ? "（最終日）" : ""}`}
                            >
                              {brk.title}
                              {isEnd ? " 終" : ""}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex flex-col gap-0.5 w-full min-w-0 overflow-hidden">
                      {evs.slice(0, 2).map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          onClick={(evt) => {
                            evt.stopPropagation();
                            openEditModal(e);
                          }}
                          className={`w-full text-left truncate text-[9px] font-bold px-1 py-0.5 rounded border cursor-pointer hover:brightness-110 ${EVENT_TYPE_BADGE[e.type]}`}
                          title={`${e.title}（${EVENT_TYPE_LABELS[e.type]}）`}
                        >
                          {e.title}
                        </button>
                      ))}
                      {evs.length > 2 && (
                        <span className="text-[9px] font-bold text-slate-400 px-0.5">
                          +{evs.length - 2}件
                        </span>
                      )}
                      {dayMiniGoals.length > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 truncate text-[8px] font-bold px-1 py-0.5 rounded border bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/35"
                          title={dayMiniGoals.map((g) => g.title).join(" / ")}
                        >
                          <i
                            className="fa-solid fa-bullseye text-[8px] shrink-0"
                            aria-hidden="true"
                          ></i>
                          <span>目標 {dayMiniGoals.length}</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      <CalendarEventList
        sortedEvents={sortedEvents}
        sortedBreaks={sortedBreaks}
        allEvents={events}
        todayKey={todayKey}
        isOpen={isEventListOpen}
        onToggleOpen={() => setIsEventListOpen((prev) => !prev)}
        activeTab={listTab}
        onTabChange={setListTab}
        onAddEvent={openAddModal}
        onEditEvent={openEditModal}
        onDeleteEvent={handleDeleteEvent}
        onAddBreak={openAddBreakModal}
        onEditBreak={openEditBreakModal}
        onDeleteBreak={handleDeleteBreak}
      />

      <EventFormModal
        open={modalOpen}
        editingEvent={editingEvent}
        initialDate={modalInitialDate}
        onClose={() => setModalOpen(false)}
        onCreate={addEvent}
        onUpdate={updateEvent}
        onDelete={deleteEvent}
      />

      <BreakFormModal
        open={breakModalOpen}
        editingBreak={editingBreak}
        initialDate={breakModalInitialDate}
        events={events}
        onClose={() => setBreakModalOpen(false)}
        onCreateBreak={addBreak}
        onUpdateBreak={updateBreak}
        onDeleteBreak={deleteBreak}
        onCreateEvent={addEvent}
        onUpdateEvent={updateEvent}
        onDeleteEvent={deleteEvent}
      />

      <DayDetailModal
        open={Boolean(selectedDetailDate)}
        suppressEscape={Boolean(feedbackTargetTask)}
        dateKey={selectedDetailDate}
        holidayName={
          selectedDetailDate ? holidays[selectedDetailDate] : undefined
        }
        events={
          selectedDetailDate ? (eventsByDate.get(selectedDetailDate) ?? []) : []
        }
        breaks={selectedDetailDate ? getBreaksForDate(selectedDetailDate) : []}
        tasks={
          selectedDetailDate ? (tasksByDate.get(selectedDetailDate) ?? []) : []
        }
        materials={materials}
        homeworks={homeworks}
        onClose={() => setSelectedDetailDate(null)}
        onToggleTaskCompleted={toggleTaskCompleted}
        onRequestCompleteTask={(task) => setFeedbackTargetTask(task)}
        onAddEvent={(dateKey) => {
          setSelectedDetailDate(null);
          openAddModal(dateKey);
        }}
        onEditEvent={(ev) => {
          setSelectedDetailDate(null);
          openEditModal(ev);
        }}
        onEditBreak={(brk) => {
          setSelectedDetailDate(null);
          openEditBreakModal(brk);
        }}
        onViewWeek={handleViewWeek}
      />

      <TaskFeedbackModal
        isOpen={Boolean(feedbackTargetTask)}
        taskTitle={
          feedbackTargetTask ? formatTaskText(feedbackTargetTask).label : ""
        }
        estimatedMinutes={feedbackTargetTask?.estimatedMinutes ?? 30}
        initialFeedback={feedbackTargetTask?.feedback}
        onClose={() => setFeedbackTargetTask(null)}
        onSkipComplete={() => {
          if (!feedbackTargetTask) return;
          toggleTaskCompleted(feedbackTargetTask.id);
          setFeedbackTargetTask(null);
        }}
        onSubmit={(payload) => {
          if (!feedbackTargetTask) return;
          completeTaskWithFeedback(
            feedbackTargetTask.id,
            payload.actualMinutes,
            payload.legacyPaceFeedback,
            {
              rating: payload.rating,
              actualMinutes: payload.actualMinutes,
              commentChips: payload.commentChips,
              freeComment: payload.freeComment || undefined,
              reviewIntervalDays: payload.reviewIntervalDays,
            },
          );
          setFeedbackTargetTask(null);
        }}
      />

      {moveTargetTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setMoveTargetTask(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xl"
            onClick={(evt) => evt.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                <span>⇄</span>
                <span>タスクの移動・固定</span>
              </h3>
              <button
                type="button"
                onClick={() => setMoveTargetTask(null)}
                aria-label="モーダルを閉じる"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer px-1"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2">
              <p className="line-clamp-2 break-words">
                {formatTaskText(moveTargetTask).label}
              </p>
              <p className="text-[10px] text-slate-400 mt-0.5">
                現在の日付: {moveTargetTask.date} /{" "}
                {moveTargetTask.estimatedMinutes}分
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                ワンタップ移動（自動で固定されます）
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextDate = addDays(todayKey, 1);
                    moveTaskToDate(moveTargetTask.id, nextDate, true);
                    setMoveTargetTask(null);
                  }}
                  className="px-3 py-2 rounded-xl bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 text-xs font-bold cursor-pointer transition"
                >
                  明日 ({addDays(todayKey, 1).slice(5)})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextDate = addDays(todayKey, 2);
                    moveTaskToDate(moveTargetTask.id, nextDate, true);
                    setMoveTargetTask(null);
                  }}
                  className="px-3 py-2 rounded-xl bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 text-xs font-bold cursor-pointer transition"
                >
                  明後日 ({addDays(todayKey, 2).slice(5)})
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                日付を選択して移動
              </p>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={moveCustomDate}
                  onChange={(e) => setMoveCustomDate(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                />
                <button
                  type="button"
                  disabled={!moveCustomDate}
                  onClick={() => {
                    if (!moveCustomDate) return;
                    moveTaskToDate(moveTargetTask.id, moveCustomDate, true);
                    setMoveTargetTask(null);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition"
                >
                  移動
                </button>
              </div>
            </div>

            <div className="pt-1 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  toggleTaskDateLock(moveTargetTask.id);
                  setMoveTargetTask((prev) =>
                    prev ? { ...prev, isLockedDate: !prev.isLockedDate } : null,
                  );
                }}
                className={`w-full px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between cursor-pointer transition ${
                  moveTargetTask.isLockedDate
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40"
                    : "bg-slate-50 dark:bg-[#181d2c] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-amber-500/40"
                }`}
              >
                <span>📌 この日に固定する</span>
                <span className="text-[10px] font-black">
                  {moveTargetTask.isLockedDate ? "ON" : "OFF"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {planModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setPlanModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xl"
            onClick={(evt) => evt.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-black flex items-center gap-1.5 text-slate-800 dark:text-slate-100">
                <span>⚡</span>
                <span>自動計画の生成 / 再生成</span>
              </h3>
              <button
                type="button"
                onClick={() => setPlanModalOpen(false)}
                aria-label="モーダルを閉じる"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer px-1"
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              ※
              登録済みの宿題・単元・イベント・曜日別キャパから今日以降の未完了タスクを組み直します（教材を登録しただけでは対象になりません）。
            </p>
            <label className="flex items-center justify-between gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2">
              <span>開始日（任意）</span>
              <input
                type="date"
                value={planStartDateKey}
                min={todayKey}
                onChange={(e) => setPlanStartDateKey(e.target.value)}
                className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
              />
            </label>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPlanModalOpen(false)}
                className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={handleGeneratePlan}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer shadow-sm"
              >
                計画を生成・再生成する
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

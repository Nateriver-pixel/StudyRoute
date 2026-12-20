import { useEffect, useMemo, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import type {
  StudyBreak,
  StudyEvent,
  Subject,
  Understanding,
} from "../types/schemas";
import {
  EVENT_PRIORITY_LABELS,
  EVENT_TYPE_LABELS,
  EventFormModal,
} from "./EventFormModal";
import { BREAK_KIND_LABELS, BreakFormModal } from "./BreakFormModal";
import { UnderstandingButtons } from "./UnderstandingButtons";
import {
  fetchJapaneseHolidays,
  getCachedHolidays,
  type HolidayMap,
} from "../utils/holidays";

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
    addEvent,
    updateEvent,
    deleteEvent,
    addBreak,
    updateBreak,
    deleteBreak,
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

  useEffect(() => {
    let active = true;
    fetchJapaneseHolidays().then((data) => {
      if (active) setHolidays(data);
    });
    return () => {
      active = false;
    };
  }, []);

  const todayKey = useMemo(() => toKey(new Date()), []);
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
    const baseName = mat?.name?.trim() || hw?.title?.trim() || cleanedTitle;
    const rangeText = hw?.rangeText?.trim() ?? "";
    const showRange = Boolean(rangeText) && !baseName.includes(rangeText);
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

  const getDayCapacity = (dateKey: string): number | undefined => {
    if (!activeProfile || !capacityProfiles) return undefined;
    const profile = capacityProfiles[activeProfile];
    if (!profile) return undefined;
    if (typeof profile.overrides?.[dateKey] === "number") {
      return Math.max(0, profile.overrides[dateKey]);
    }
    const parts = dateKey.split("-").map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return undefined;
    const weekday = new Date(parts[0], parts[1] - 1, parts[2]).getDay();
    const weekdayKeys = [
      "sun",
      "mon",
      "tue",
      "wed",
      "thu",
      "fri",
      "sat",
    ] as const;
    const wKey = weekdayKeys[weekday];
    return Math.max(0, profile.weekdayMinutes?.[wKey] ?? 0);
  };

  const renderSingleTaskRow = (t: (typeof tasks)[number]) => {
    const info = formatTaskText(t);
    const targetSection =
      t.materialId && t.sectionId
        ? materialById
            .get(t.materialId)
            ?.sections.find((s) => s.id === t.sectionId)
        : undefined;
    return (
      <div
        key={t.id}
        onClick={(evt) => {
          evt.stopPropagation();
          toggleTaskCompleted(t.id);
        }}
        className={`text-xs font-bold flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 transition cursor-pointer hover:bg-black/5 dark:hover:bg-white/5 ${
          t.isCompleted ? "text-slate-400 dark:text-slate-500" : ""
        }`}
      >
        <div className="min-w-0 flex items-center gap-1.5 flex-1">
          <button
            type="button"
            onClick={(evt) => {
              evt.stopPropagation();
              toggleTaskCompleted(t.id);
            }}
            aria-label={
              t.isCompleted
                ? `${info.label}を未完了に戻す`
                : `${info.label}を完了にする`
            }
            className="shrink-0 flex items-center justify-center cursor-pointer"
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
          {t.materialId && t.sectionId && (
            <UnderstandingButtons
              value={targetSection?.understanding}
              size="sm"
              onChange={(next) =>
                updateMaterialSection(t.materialId!, t.sectionId!, {
                  understanding: next,
                  updatedAt: Date.now(),
                })
              }
            />
          )}
          <span
            className={`text-[9px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
              t.isCompleted
                ? "bg-slate-200/60 dark:bg-slate-800 text-slate-400 dark:text-slate-500"
                : SUBJECT_BADGE_STYLE[t.subject]
            }`}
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
          <span className={`truncate ${t.isCompleted ? "line-through" : ""}`}>
            {info.label}
          </span>
        </div>
        <span className="text-[10px] text-slate-400 shrink-0">
          {t.estimatedMinutes}分
        </span>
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
    return (
      <div
        key={group.key}
        className={`text-xs font-bold flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 transition hover:bg-black/5 dark:hover:bg-white/5 ${
          group.allCompleted ? "text-slate-400 dark:text-slate-500" : ""
        }`}
      >
        <div className="min-w-0 flex items-center gap-1.5 flex-1">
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
          <span
            className={`truncate ${group.allCompleted ? "line-through" : ""}`}
          >
            {info.label}
          </span>
          <span className="text-[10px] text-slate-400 shrink-0 font-normal">
            （計 {formatDurationHeader(group.totalMinutes)}）
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {group.tasks.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={(evt) => {
                evt.stopPropagation();
                toggleTaskCompleted(t.id);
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
    );
  };

  const eventsByDate = useMemo(() => {
    const map = new Map<string, StudyEvent[]>();
    for (const ev of events) {
      const key = normalizeDateKey(ev.targetDate);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(ev);
      else map.set(key, [ev]);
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
              const dayCompletedCount = list.filter(
                (t) => t.isCompleted,
              ).length;
              const dayTotalCount = list.length;
              const dayCapacity = getDayCapacity(d.key);
              return (
                <div
                  key={d.key}
                  onClick={() => openAddModal(d.key)}
                  className={`flex gap-3 p-3 rounded-xl border transition cursor-pointer ${getCellBaseBg(d.weekday, isToday, isHoliday, dayBreaks)}`}
                >
                  <div className="w-10 text-center shrink-0 flex flex-col items-center">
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
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1 min-w-0">
                        {holidayName && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                            {holidayName}
                          </span>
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
                              計 {formatDurationHeader(dayTotalMinutes)} (
                              {dayCompletedCount}/{dayTotalCount})
                            </span>
                            {typeof dayCapacity === "number" &&
                              dayCapacity > 0 && (
                                <div
                                  className="w-12 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"
                                  title={`上限: ${dayCapacity}分`}
                                >
                                  <div
                                    className={`h-full rounded-full transition-all ${
                                      dayTotalMinutes > dayCapacity
                                        ? "bg-amber-500"
                                        : "bg-indigo-500"
                                    }`}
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
                    {evs.map((e) => (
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
                          {e.manualPriority && (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_BADGE[e.manualPriority]}`}
                            >
                              優先:{EVENT_PRIORITY_LABELS[e.manualPriority]}
                            </span>
                          )}
                        </div>
                        {e.reflectionMemo && (
                          <p className="text-[10px] opacity-80 mt-0.5 line-clamp-2">
                            {e.reflectionMemo}
                          </p>
                        )}
                      </div>
                    ))}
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
                    {list.length === 0 &&
                    evs.length === 0 &&
                    dayMiniGoals.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        予定なし（クリックで追加）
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
                const count = (tasksByDate.get(c.key) ?? []).length;
                const evs = eventsByDate.get(c.key) ?? [];
                const dayMiniGoals = miniGoalsByDate.get(c.key) ?? [];
                const dayBreaks = getBreaksForDate(c.key);
                const holidayName = holidays[c.key];
                const isHoliday = Boolean(holidayName);
                const isToday = c.key === todayKey;
                return (
                  <div
                    key={c.key}
                    onClick={() => openAddModal(c.key)}
                    className={`min-h-[82px] rounded-lg border p-1.5 flex flex-col gap-1 transition cursor-pointer ${getCellBaseBg(c.weekday, isToday, isHoliday, dayBreaks)}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1 min-w-0">
                        <span
                          className={`text-[10px] font-black ${isToday ? "text-indigo-500" : getWeekdayTextColor(c.weekday, isHoliday)}`}
                        >
                          {c.num}
                        </span>
                        {isToday && (
                          <span className="px-1 py-0.5 rounded bg-indigo-600 text-white text-[8px] font-black leading-none shrink-0">
                            今日
                          </span>
                        )}
                      </div>
                      {count > 0 && (
                        <span className="text-[9px] font-bold px-1 rounded bg-indigo-500/15 text-indigo-500 shrink-0">
                          {count}件
                        </span>
                      )}
                    </div>
                    {(holidayName || dayBreaks.length > 0) && (
                      <div className="flex flex-col gap-0.5 overflow-hidden">
                        {holidayName && (
                          <span
                            className="truncate text-[8px] font-bold px-1 py-0.5 rounded bg-rose-500/15 text-rose-600 dark:text-rose-400"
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
                              className={`w-full text-left truncate text-[8px] font-bold px-1 py-0.5 rounded border cursor-pointer ${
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
                    <div className="flex flex-col gap-0.5 overflow-hidden">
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

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div
          onClick={() => setIsEventListOpen((prev) => !prev)}
          className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <i
              className={`fa-solid ${isEventListOpen ? "fa-chevron-up" : "fa-chevron-down"} text-[10px]`}
            ></i>
            <span>
              イベント一覧 ({sortedEvents.length}) / 休み一覧 (
              {sortedBreaks.length})
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openAddModal(todayKey);
            }}
            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <i className="fa-solid fa-plus text-[10px]"></i>
            イベント追加
          </button>
        </div>

        {isEventListOpen && (
          <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setListTab("events")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                    listTab === "events"
                      ? "bg-indigo-600 text-white"
                      : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  }`}
                >
                  <i className="fa-solid fa-list-check text-[10px]"></i>
                  イベント一覧 ({sortedEvents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setListTab("breaks")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                    listTab === "breaks"
                      ? "bg-cyan-600 text-white"
                      : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  }`}
                >
                  <i className="fa-solid fa-umbrella-beach text-[10px]"></i>
                  休み一覧 ({sortedBreaks.length})
                </button>
              </div>
              {listTab === "breaks" && (
                <button
                  type="button"
                  onClick={() => openAddBreakModal(todayKey)}
                  className="text-xs font-bold text-cyan-500 hover:text-cyan-400 cursor-pointer"
                >
                  ＋ 休み登録
                </button>
              )}
            </div>

            {listTab === "events" ? (
              sortedEvents.length === 0 ? (
                <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-dashed border-slate-200 dark:border-slate-700 p-4 text-center text-xs text-slate-400">
                  登録されているイベントはまだありません。右上の「イベント追加」やカレンダーの日付をクリックして追加できます。
                </div>
              ) : (
                <div className="space-y-2">
                  {sortedEvents.map((ev) => {
                    const normalized = normalizeDateKey(ev.targetDate);
                    const isPast = normalized < todayKey;
                    return (
                      <div
                        key={ev.id}
                        className={`flex items-start justify-between gap-3 p-3 rounded-xl border bg-slate-50 dark:bg-[#181d2c] border-slate-200 dark:border-slate-800 ${
                          ev.isArchived || isPast ? "opacity-75" : ""
                        }`}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-black truncate">
                              {ev.title}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${EVENT_TYPE_BADGE[ev.type]}`}
                            >
                              {EVENT_TYPE_LABELS[ev.type]}
                            </span>
                            {ev.manualPriority && (
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_BADGE[ev.manualPriority]}`}
                              >
                                優先:{EVENT_PRIORITY_LABELS[ev.manualPriority]}
                              </span>
                            )}
                            {ev.isArchived && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-500/20 text-slate-400">
                                アーカイブ
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-bold text-slate-500">
                            {normalized}
                          </p>
                          {ev.reflectionMemo && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                              {ev.reflectionMemo}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditModal(ev)}
                            className="px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold cursor-pointer"
                          >
                            編集
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteEvent(ev)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                            aria-label={`${ev.title}を削除`}
                          >
                            <i className="fa-solid fa-trash text-xs"></i>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : sortedBreaks.length === 0 ? (
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-dashed border-slate-200 dark:border-slate-700 p-4 text-center text-xs text-slate-400">
                登録されている休みはまだありません。右上の「休み登録」から学校休みや長期休みを追加できます。
              </div>
            ) : (
              <div className="space-y-2">
                {sortedBreaks.map((brk) => {
                  const s = normalizeDateKey(brk.startDate);
                  const e = normalizeDateKey(brk.endDate) || s;
                  const range = s === e ? s : `${s} 〜 ${e}`;
                  const linked = brk.linkedEventId
                    ? events.find((ev) => ev.id === brk.linkedEventId)
                    : null;
                  return (
                    <div
                      key={brk.id}
                      className="flex items-start justify-between gap-3 p-3 rounded-xl border bg-slate-50 dark:bg-[#181d2c] border-slate-200 dark:border-slate-800"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-black truncate">
                            {brk.title}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              brk.kind === "long_break"
                                ? "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-500/35"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/35"
                            }`}
                          >
                            {BREAK_KIND_LABELS[brk.kind]}
                          </span>
                          {linked && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                              締切連携: {linked.title}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-bold text-slate-500">
                          {range}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditBreakModal(brk)}
                          className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-600 dark:text-cyan-400 text-[11px] font-bold cursor-pointer"
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBreak(brk)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          aria-label={`${brk.title}を削除`}
                        >
                          <i className="fa-solid fa-trash text-xs"></i>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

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
    </div>
  );
}

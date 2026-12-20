import { useMemo, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import type { StudyEvent } from "../types/schemas";
import { EVENT_PRIORITY_LABELS, EVENT_TYPE_LABELS, EventFormModal } from "./EventFormModal";

const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const normalizeDateKey = (raw: string | undefined | null): string => {
  if (!raw) return "";
  const match = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}` : raw.trim();
};

const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;

const EVENT_TYPE_BADGE: Record<StudyEvent["type"], string> = {
  exam: "bg-rose-500/15 text-rose-500 dark:text-rose-400 border-rose-500/30",
  mock: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  eiken: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30",
  vacation_end: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  admission: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30",
  other: "bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30",
};

const PRIORITY_BADGE: Record<NonNullable<StudyEvent["manualPriority"]>, string> = {
  high: "bg-rose-500/15 text-rose-500",
  medium: "bg-amber-500/15 text-amber-500",
  low: "bg-slate-500/15 text-slate-400",
};

export function CalendarView() {
  const { tasks, events, addEvent, updateEvent, deleteEvent } = useStudyStore();
  const [mode, setMode] = useState<"week" | "month">("week");
  const [cursorDate, setCursorDate] = useState(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<StudyEvent | null>(null);
  const [modalInitialDate, setModalInitialDate] = useState("");

  const todayKey = useMemo(() => toKey(new Date()), []);
  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();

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

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => normalizeDateKey(a.targetDate).localeCompare(normalizeDateKey(b.targetDate))),
    [events],
  );

  const weekDays = useMemo(() => {
    const start = new Date(cursorDate);
    start.setDate(cursorDate.getDate() - cursorDate.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return { key: toKey(d), weekday: d.getDay(), label: WEEKDAY_LABELS[d.getDay()], month: d.getMonth() + 1, num: d.getDate() };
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

  const goPrev = () => setCursorDate((prev) => { const n = new Date(prev); mode === "week" ? n.setDate(n.getDate() - 7) : n.setMonth(n.getMonth() - 1); return n; });
  const goNext = () => setCursorDate((prev) => { const n = new Date(prev); mode === "week" ? n.setDate(n.getDate() + 7) : n.setMonth(n.getMonth() + 1); return n; });
  const goToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); setCursorDate(d); };
  const openAddModal = (dateKey: string) => { setEditingEvent(null); setModalInitialDate(dateKey); setModalOpen(true); };
  const openEditModal = (ev: StudyEvent) => { setEditingEvent(ev); setModalInitialDate(normalizeDateKey(ev.targetDate)); setModalOpen(true); };
  const handleDeleteEvent = (ev: StudyEvent) => {
    if (window.confirm(`イベント「${ev.title}」（${normalizeDateKey(ev.targetDate)}）を削除しますか？`)) deleteEvent(ev.id);
  };

  const getWeekdayTextColor = (weekday: number) =>
    weekday === 0 ? "text-rose-500 dark:text-rose-400" : weekday === 6 ? "text-sky-500 dark:text-sky-400" : "text-slate-500 dark:text-slate-400";

  const getCellBaseBg = (weekday: number, isToday: boolean) => {
    if (isToday) return "bg-indigo-600/10 border-indigo-500 ring-1 ring-indigo-500/40";
    if (weekday === 0) return "bg-rose-50/70 dark:bg-rose-950/20 border-rose-200/70 dark:border-rose-900/40 hover:border-rose-400/60";
    if (weekday === 6) return "bg-sky-50/70 dark:bg-sky-950/20 border-sky-200/70 dark:border-sky-900/40 hover:border-sky-400/60";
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

          <div className="flex items-center gap-2">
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
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                    mode === m ? "bg-indigo-600 text-white" : "text-slate-500"
                  }`}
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
              const isToday = d.key === todayKey;
              return (
                <div
                  key={d.key}
                  onClick={() => openAddModal(d.key)}
                  className={`flex gap-3 p-3 rounded-xl border transition cursor-pointer ${getCellBaseBg(d.weekday, isToday)}`}
                >
                  <div className="w-10 text-center shrink-0 flex flex-col items-center">
                    <div className={`text-[10px] font-bold ${getWeekdayTextColor(d.weekday)}`}>{d.label}</div>
                    <div className={`text-sm font-black ${isToday ? "text-indigo-500" : getWeekdayTextColor(d.weekday)}`}>{d.num}</div>
                    {isToday && (
                      <span className="mt-0.5 px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[8px] font-black leading-none">
                        今日
                      </span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    {evs.map((e) => (
                      <div
                        key={e.id}
                        onClick={(evt) => { evt.stopPropagation(); openEditModal(e); }}
                        className={`rounded-lg border px-2.5 py-1.5 text-left transition hover:brightness-110 ${EVENT_TYPE_BADGE[e.type]}`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] font-black">{e.title}</span>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10">
                            {EVENT_TYPE_LABELS[e.type]}
                          </span>
                          {e.manualPriority && (
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_BADGE[e.manualPriority]}`}>
                              優先:{EVENT_PRIORITY_LABELS[e.manualPriority]}
                            </span>
                          )}
                        </div>
                        {e.reflectionMemo && (
                          <p className="text-[10px] opacity-80 mt-0.5 line-clamp-2">{e.reflectionMemo}</p>
                        )}
                      </div>
                    ))}
                    {list.length === 0 && evs.length === 0 ? (
                      <p className="text-[11px] text-slate-400">予定なし（クリックで追加）</p>
                    ) : (
                      list.map((t) => (
                        <div key={t.id} className="text-xs font-bold flex justify-between gap-2">
                          <span className="truncate">{t.title}</span>
                          <span className="text-[10px] text-slate-500 shrink-0">{t.estimatedMinutes}分</span>
                        </div>
                      ))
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
                <div key={w} className={getWeekdayTextColor(idx)}>{w}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthCells.map((c, i) => {
                if (!c) return <div key={`e-${i}`} className="min-h-[76px]" />;
                const count = (tasksByDate.get(c.key) ?? []).length;
                const evs = eventsByDate.get(c.key) ?? [];
                const isToday = c.key === todayKey;
                return (
                  <div
                    key={c.key}
                    onClick={() => openAddModal(c.key)}
                    className={`min-h-[76px] rounded-lg border p-1.5 flex flex-col gap-1 transition cursor-pointer ${getCellBaseBg(c.weekday, isToday)}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className={`text-[10px] font-black ${isToday ? "text-indigo-500" : getWeekdayTextColor(c.weekday)}`}>{c.num}</span>
                        {isToday && (
                          <span className="px-1 py-0.5 rounded bg-indigo-600 text-white text-[8px] font-black leading-none shrink-0">今日</span>
                        )}
                      </div>
                      {count > 0 && (
                        <span className="text-[9px] font-bold px-1 rounded bg-indigo-500/15 text-indigo-500 shrink-0">{count}件</span>
                      )}
                    </div>
                    <div className="flex flex-col gap-0.5 overflow-hidden">
                      {evs.slice(0, 2).map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          onClick={(evt) => { evt.stopPropagation(); openEditModal(e); }}
                          className={`w-full text-left truncate text-[9px] font-bold px-1 py-0.5 rounded border cursor-pointer hover:brightness-110 ${EVENT_TYPE_BADGE[e.type]}`}
                          title={`${e.title}（${EVENT_TYPE_LABELS[e.type]}）`}
                        >
                          {e.title}
                        </button>
                      ))}
                      {evs.length > 2 && (
                        <span className="text-[9px] font-bold text-slate-400 px-0.5">+{evs.length - 2}件</span>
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
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-list-check text-indigo-500"></i>
            登録済みイベント一覧（期限順）
            <span className="text-[11px] font-bold text-slate-500">
              {sortedEvents.length}件
            </span>
          </h3>
          <button
            type="button"
            onClick={() => openAddModal(todayKey)}
            className="text-xs font-bold text-indigo-500 hover:text-indigo-400 cursor-pointer"
          >
            ＋ 追加
          </button>
        </div>

        {sortedEvents.length === 0 ? (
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
                      <span className="text-xs font-black truncate">{ev.title}</span>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${EVENT_TYPE_BADGE[ev.type]}`}>
                        {EVENT_TYPE_LABELS[ev.type]}
                      </span>
                      {ev.manualPriority && (
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_BADGE[ev.manualPriority]}`}>
                          優先:{EVENT_PRIORITY_LABELS[ev.manualPriority]}
                        </span>
                      )}
                      {ev.isArchived && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-500/20 text-slate-400">
                          アーカイブ
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-bold text-slate-500">{normalized}</p>
                    {ev.reflectionMemo && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">{ev.reflectionMemo}</p>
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
    </div>
  );
}

import type { StudyBreak, StudyEvent } from "../../types/schemas";
import {
  EVENT_PRIORITY_LABELS,
  EVENT_TYPE_LABELS,
  formatEventTimeLabel,
} from "../EventFormModal";
import { BREAK_KIND_LABELS } from "../BreakFormModal";

interface CalendarEventListProps {
  sortedEvents: StudyEvent[];
  sortedBreaks: StudyBreak[];
  allEvents: StudyEvent[];
  todayKey: string;
  isOpen: boolean;
  onToggleOpen: () => void;
  activeTab: "events" | "breaks";
  onTabChange: (tab: "events" | "breaks") => void;
  onAddEvent: (dateKey: string) => void;
  onEditEvent: (event: StudyEvent) => void;
  onDeleteEvent: (event: StudyEvent) => void;
  onAddBreak: (dateKey: string) => void;
  onEditBreak: (breakItem: StudyBreak) => void;
  onDeleteBreak: (breakItem: StudyBreak) => void;
}

const normalizeDateKey = (raw: string | undefined | null): string => {
  if (!raw) return "";
  const match = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match
    ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`
    : raw.trim();
};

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

export function CalendarEventList({
  sortedEvents,
  sortedBreaks,
  allEvents,
  todayKey,
  isOpen,
  onToggleOpen,
  activeTab,
  onTabChange,
  onAddEvent,
  onEditEvent,
  onDeleteEvent,
  onAddBreak,
  onEditBreak,
  onDeleteBreak,
}: CalendarEventListProps) {
  return (
    <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
      <div
        onClick={onToggleOpen}
        className="flex flex-wrap items-center justify-between gap-2 cursor-pointer select-none"
      >
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
          <i
            className={`fa-solid ${isOpen ? "fa-chevron-up" : "fa-chevron-down"} text-[10px]`}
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
            onAddEvent(todayKey);
          }}
          className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <i className="fa-solid fa-plus text-[10px]"></i>
          イベント追加
        </button>
      </div>

      {isOpen && (
        <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => onTabChange("events")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                  activeTab === "events"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                }`}
              >
                <i className="fa-solid fa-list-check text-[10px]"></i>
                イベント一覧 ({sortedEvents.length})
              </button>
              <button
                type="button"
                onClick={() => onTabChange("breaks")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                  activeTab === "breaks"
                    ? "bg-cyan-600 text-white"
                    : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                }`}
              >
                <i className="fa-solid fa-umbrella-beach text-[10px]"></i>
                休み一覧 ({sortedBreaks.length})
              </button>
            </div>
            {activeTab === "breaks" && (
              <button
                type="button"
                onClick={() => onAddBreak(todayKey)}
                className="text-xs font-bold text-cyan-500 hover:text-cyan-400 cursor-pointer"
              >
                ＋ 休み登録
              </button>
            )}
          </div>
          {activeTab === "events" ? (
            sortedEvents.length === 0 ? (
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-dashed border-slate-200 dark:border-slate-700 p-4 text-center text-xs text-slate-400">
                登録されているイベントはまだありません。右上の「イベント追加」やカレンダーの日付をクリックして追加できます。
              </div>
            ) : (
              <div className="space-y-2">
                {sortedEvents.map((ev) => {
                  const normalized = normalizeDateKey(ev.targetDate);
                  const normalizedEnd = normalizeDateKey(ev.endDate);
                  const dateRangeLabel =
                    normalizedEnd && normalizedEnd > normalized
                      ? `${normalized} 〜 ${normalizedEnd}`
                      : normalized;
                  const effectiveEnd =
                    normalizedEnd && normalizedEnd > normalized
                      ? normalizedEnd
                      : normalized;
                  const isPast = effectiveEnd < todayKey;
                  const timeLabel = formatEventTimeLabel(ev);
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
                          {timeLabel && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                              <i className="fa-regular fa-clock mr-0.5"></i>
                              {timeLabel}
                            </span>
                          )}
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
                          {dateRangeLabel}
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
                          onClick={() => onEditEvent(ev)}
                          className="px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold cursor-pointer"
                        >
                          編集
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteEvent(ev)}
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
                  ? allEvents.find((ev) => ev.id === brk.linkedEventId)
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
                        onClick={() => onEditBreak(brk)}
                        className="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-600 dark:text-cyan-400 text-[11px] font-bold cursor-pointer"
                      >
                        編集
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBreak(brk)}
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
  );
}

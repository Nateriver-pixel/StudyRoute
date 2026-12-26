import { useEffect } from "react";
import type {
  Homework,
  Material,
  StudyBreak,
  StudyEvent,
  StudyTask,
  Subject,
} from "../../types/schemas";
import {
  EVENT_PRIORITY_LABELS,
  EVENT_TYPE_LABELS,
  formatEventTimeLabel,
} from "../EventFormModal";

interface DayDetailModalProps {
  open: boolean;
  suppressEscape?: boolean;
  dateKey: string | null;
  holidayName?: string;
  events: StudyEvent[];
  breaks: StudyBreak[];
  tasks: StudyTask[];
  materials: Material[];
  homeworks: Homework[];
  onClose: () => void;
  onToggleTaskCompleted: (taskId: string) => void;
  onRequestCompleteTask?: (task: StudyTask) => void;
  onAddEvent: (dateKey: string) => void;
  onEditEvent: (event: StudyEvent) => void;
  onEditBreak?: (breakItem: StudyBreak) => void;
  onViewWeek: (dateKey: string) => void;
}

const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"] as const;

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

function formatDisplayDate(dateKey: string): {
  formatted: string;
  weekday: number;
} {
  const parts = dateKey.split("-").map(Number);
  if (parts.length === 3 && !parts.some(isNaN)) {
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    const w = d.getDay();
    return {
      formatted: `${parts[0]}年${parts[1]}月${parts[2]}日（${WEEKDAY_LABELS[w]}）`,
      weekday: w,
    };
  }
  return { formatted: dateKey, weekday: 0 };
}

function formatDuration(mins: number): string {
  if (mins < 60) return `${mins}分`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}時間${m}分` : `${h}時間`;
}

export function DayDetailModal({
  open,
  suppressEscape = false,
  dateKey,
  holidayName,
  events,
  breaks,
  tasks,
  materials,
  homeworks,
  onClose,
  onToggleTaskCompleted,
  onRequestCompleteTask,
  onAddEvent,
  onEditEvent,
  onEditBreak,
  onViewWeek,
}: DayDetailModalProps) {
  useEffect(() => {
    if (!open || suppressEscape) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, suppressEscape, onClose]);

  if (!open || !dateKey) return null;

  const { formatted, weekday } = formatDisplayDate(dateKey);
  const isWeekendOrHoliday = weekday === 0 || Boolean(holidayName);
  const isSaturday = weekday === 6;

  const materialById = new Map(materials.map((m) => [m.id, m]));
  const homeworkById = new Map(homeworks.map((h) => [h.id, h]));

  const formatTaskText = (t: StudyTask) => {
    const hw = t.homeworkId ? homeworkById.get(t.homeworkId) : undefined;
    const mat = t.materialId ? materialById.get(t.materialId) : undefined;
    const cleanedTitle = t.title.replace(/^宿題:\s*/, "").trim();
    const rangeText = hw?.rangeText?.trim() ?? "";
    const baseName =
      cleanedTitle || mat?.name?.trim() || hw?.title?.trim() || "";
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
      subjectLabel: SUBJECT_LABELS[t.subject] ?? "教科なし",
      isHomework: Boolean(t.homeworkId || t.title.startsWith("宿題:")),
      label: showRange ? `${baseName}（${rangeText}）` : baseName,
    };
  };

  const totalMinutes = tasks.reduce(
    (acc, t) => acc + (t.estimatedMinutes || 0),
    0,
  );
  const completedCount = tasks.filter((t) => t.isCompleted).length;
  const totalCount = tasks.length;

  const handleTaskToggle = (t: StudyTask) => {
    console.log("[DEBUG DayDetailModal handleTaskToggle]", {
      id: t.id,
      title: t.title,
      isCompleted: t.isCompleted,
      hasOnRequestCompleteTask: Boolean(onRequestCompleteTask),
    });
    if (!t.isCompleted && onRequestCompleteTask) {
      onRequestCompleteTask(t);
    } else {
      onToggleTaskCompleted(t.id);
    }
  };

  const handleAddEventClick = () => {
    onClose();
    onAddEvent(dateKey);
  };

  const handleEditEventClick = (ev: StudyEvent) => {
    onClose();
    onEditEvent(ev);
  };

  const handleEditBreakClick = (brk: StudyBreak) => {
    onClose();
    onEditBreak?.(brk);
  };

  const handleViewWeekClick = () => {
    onClose();
    onViewWeek(dateKey);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between p-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className={`text-base font-black ${isWeekendOrHoliday ? "text-rose-500 dark:text-rose-400" : isSaturday ? "text-sky-500 dark:text-sky-400" : "text-slate-800 dark:text-slate-100"}`}
            >
              <i className="fa-regular fa-calendar-check mr-2 text-indigo-500"></i>
              {formatted}
            </h3>
            {holidayName && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                {holidayName}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer transition"
            aria-label="閉じる"
          >
            <i className="fa-solid fa-xmark text-lg"></i>
          </button>
        </div>
        {/* コンテンツエリア */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
          {/* 休み・イベントセクション */}
          <div className="space-y-2">
            <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <i className="fa-solid fa-flag text-indigo-500"></i>
              イベント・休み ({events.length + breaks.length}件)
            </h4>

            {events.length === 0 && breaks.length === 0 ? (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 py-1">
                予定されているイベントや休みはありません
              </p>
            ) : (
              <div className="space-y-1.5">
                {breaks.map((brk) => (
                  <div
                    key={brk.id}
                    onClick={() => handleEditBreakClick(brk)}
                    className="p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition hover:brightness-105 bg-cyan-500/10 dark:bg-cyan-950/30 border-cyan-500/30 text-cyan-700 dark:text-cyan-300"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 shrink-0">
                        {brk.kind === "long_break" ? "長期休暇" : "学校休み"}
                      </span>
                      <span className="font-bold truncate">{brk.title}</span>
                      {brk.endDate && brk.endDate !== brk.startDate && (
                        <span className="text-[10px] text-slate-400 shrink-0">
                          ({brk.startDate} 〜 {brk.endDate})
                        </span>
                      )}
                    </div>
                    <i className="fa-solid fa-pen-to-square text-[10px] text-slate-400 shrink-0"></i>
                  </div>
                ))}

                {events.map((e) => {
                  const timeLabel = formatEventTimeLabel(e);
                  const isMultiDay = Boolean(
                    e.endDate && e.endDate > e.targetDate,
                  );
                  return (
                    <div
                      key={e.id}
                      onClick={() => handleEditEventClick(e)}
                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer transition hover:brightness-105 ${EVENT_TYPE_BADGE[e.type]}`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-xs">{e.title}</span>
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/10">
                            {EVENT_TYPE_LABELS[e.type]}
                          </span>
                          {timeLabel && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                              <i className="fa-regular fa-clock mr-0.5"></i>
                              {timeLabel}
                            </span>
                          )}
                          {isMultiDay && (
                            <span className="text-[9px] font-bold opacity-75">
                              ({e.targetDate} 〜 {e.endDate})
                            </span>
                          )}
                          {e.manualPriority && (
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${PRIORITY_BADGE[e.manualPriority]}`}
                            >
                              優先:{EVENT_PRIORITY_LABELS[e.manualPriority]}
                            </span>
                          )}
                        </div>
                        {e.reflectionMemo && (
                          <p className="text-[10px] opacity-80 line-clamp-1">
                            {e.reflectionMemo}
                          </p>
                        )}
                      </div>
                      <i className="fa-solid fa-pen-to-square text-[10px] text-slate-400 shrink-0"></i>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* タスク（宿題）セクション */}
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <h4 className="text-[11px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <i className="fa-solid fa-list-check text-indigo-500"></i>
                タスク・宿題
              </h4>
              {totalCount > 0 && (
                <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-2">
                  <span>合計時間: {formatDuration(totalMinutes)}</span>
                  <span>
                    完了: {completedCount}/{totalCount}
                  </span>
                </div>
              )}
            </div>

            {totalCount === 0 ? (
              <p className="text-[11px] text-slate-400 dark:text-slate-500 py-3 text-center bg-slate-50 dark:bg-[#181d2c] rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                予定されているタスクはありません
              </p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                {tasks.map((t) => {
                  const info = formatTaskText(t);
                  const isPaired = Boolean(
                    t.isPairedLocked || t.category === "paired_input",
                  );
                  return (
                    <div
                      key={t.id}
                      onClick={() => handleTaskToggle(t)}
                      className={`text-xs font-bold flex items-center justify-between gap-2 rounded-xl p-2 border transition cursor-pointer hover:bg-slate-50 dark:hover:bg-[#181d2c] ${
                        t.isCompleted
                          ? "bg-slate-50/50 dark:bg-slate-900/30 border-slate-200 dark:border-slate-800/80 text-slate-400 dark:text-slate-500"
                          : "bg-white dark:bg-[#151926] border-slate-200 dark:border-slate-700/60 text-slate-800 dark:text-slate-100"
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2 flex-1">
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
                          className="shrink-0 flex items-center justify-center cursor-pointer p-0.5"
                        >
                          <i
                            className={
                              t.isCompleted
                                ? "fa-solid fa-circle-check text-emerald-500 text-base"
                                : "fa-regular fa-circle text-slate-300 dark:text-slate-600 hover:text-emerald-500 text-base"
                            }
                            aria-hidden="true"
                          ></i>
                        </button>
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
                        <span
                          className={`truncate ${t.isCompleted ? "line-through opacity-70" : ""}`}
                        >
                          {info.label}
                        </span>
                      </div>
                      <span className="text-[10px] text-slate-400 shrink-0 font-normal">
                        {t.estimatedMinutes}分
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* フッターアクション */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50/50 dark:bg-[#161a27] shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAddEventClick}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition"
            >
              <i className="fa-solid fa-plus text-[10px]"></i>
              イベント追加
            </button>
            <button
              type="button"
              onClick={handleViewWeekClick}
              className="px-3 py-1.5 rounded-xl bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300/80 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition"
            >
              <i className="fa-solid fa-calendar-week text-[10px] text-indigo-500"></i>
              週間表示で見る
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1f2436] hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer transition"
          >
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}

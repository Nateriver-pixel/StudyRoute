import { useEffect, useState } from "react";
import type { EventTimeBlockMode, StudyEvent } from "../types/schemas";
import { parseTimeToMinutes } from "../lib/planner/dateAndTypes";

export const EVENT_TYPE_LABELS: Record<StudyEvent["type"], string> = {
  exam: "定期考査",
  mock: "模試",
  eiken: "英検等",
  vacation_end: "長期休暇終了",
  admission: "入試・大目標",
  other: "その他",
};

export const EVENT_PRIORITY_LABELS: Record<
  NonNullable<StudyEvent["manualPriority"]>,
  string
> = {
  high: "高",
  medium: "中",
  low: "低",
};

/**
 * イベントの時間除外設定を表示用ラベルに整形する（未設定・除外なしの場合は null）
 */
export function formatEventTimeLabel(
  event: Pick<StudyEvent, "timeBlockMode" | "startTime" | "endTime">,
): string | null {
  if (event.timeBlockMode === "all_day") {
    return "終日";
  }
  if (
    event.timeBlockMode === "time_range" &&
    event.startTime &&
    event.endTime
  ) {
    return `${event.startTime}〜${event.endTime}`;
  }
  return null;
}

function formatExcludedMinutesPreview(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0 && m > 0) return `${h}時間${m}分（${mins}分）`;
  if (h > 0) return `${h}時間（${mins}分）`;
  return `${m}分`;
}

interface EventFormModalProps {
  open: boolean;
  editingEvent: StudyEvent | null;
  initialDate?: string;
  onClose: () => void;
  onCreate: (input: Omit<StudyEvent, "id">) => void;
  onUpdate: (id: string, patch: Partial<Omit<StudyEvent, "id">>) => void;
  onDelete: (id: string) => void;
}

export function EventFormModal({
  open,
  editingEvent,
  initialDate = "",
  onClose,
  onCreate,
  onUpdate,
  onDelete,
}: EventFormModalProps) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState<StudyEvent["type"]>("exam");
  const [targetDate, setTargetDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [timeBlockMode, setTimeBlockMode] =
    useState<EventTimeBlockMode>("none");
  const [startTime, setStartTime] = useState("13:00");
  const [endTime, setEndTime] = useState("18:00");
  const [manualPriority, setManualPriority] = useState<
    StudyEvent["manualPriority"] | ""
  >("");
  const [reflectionMemo, setReflectionMemo] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!open) return;
    setErrorMsg("");
    if (editingEvent) {
      setTitle(editingEvent.title);
      setType(editingEvent.type);
      setTargetDate(editingEvent.targetDate);
      setEndDate(
        editingEvent.endDate && editingEvent.endDate !== editingEvent.targetDate
          ? editingEvent.endDate
          : "",
      );
      setTimeBlockMode(editingEvent.timeBlockMode ?? "none");
      setStartTime(editingEvent.startTime ?? "13:00");
      setEndTime(editingEvent.endTime ?? "18:00");
      setManualPriority(editingEvent.manualPriority ?? "");
      setReflectionMemo(editingEvent.reflectionMemo ?? "");
    } else {
      setTitle("");
      setType("exam");
      setTargetDate(initialDate);
      setEndDate("");
      setTimeBlockMode("none");
      setStartTime("13:00");
      setEndTime("18:00");
      setManualPriority("");
      setReflectionMemo("");
    }
  }, [open, editingEvent, initialDate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedStartDate = targetDate.trim();
  const trimmedEndDate = endDate.trim();
  const isMultiDay =
    Boolean(trimmedStartDate) &&
    Boolean(trimmedEndDate) &&
    trimmedEndDate > trimmedStartDate;

  const parsedStartMin = parseTimeToMinutes(startTime);
  const parsedEndMin = parseTimeToMinutes(endTime);
  const rangeDurationMinutes =
    timeBlockMode === "time_range" &&
    parsedStartMin !== null &&
    parsedEndMin !== null &&
    parsedEndMin > parsedStartMin
      ? parsedEndMin - parsedStartMin
      : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    const trimmedTitle = title.trim();
    const sDate = targetDate.trim();
    const eDate = endDate.trim();
    if (!trimmedTitle || !sDate) return;

    if (eDate && eDate < sDate) {
      setErrorMsg("終了日は開始日以降の日付を指定してください。");
      return;
    }

    if (timeBlockMode === "time_range") {
      const sMin = parseTimeToMinutes(startTime);
      const eMin = parseTimeToMinutes(endTime);
      if (sMin === null || eMin === null || eMin <= sMin) {
        setErrorMsg("終了時刻は開始時刻より後の時刻を指定してください。");
        return;
      }
    }

    const normalizedEndDate = eDate && eDate > sDate ? eDate : undefined;

    const payload: Omit<StudyEvent, "id"> = {
      title: trimmedTitle,
      type,
      targetDate: sDate,
      endDate: normalizedEndDate,
      timeBlockMode: timeBlockMode === "none" ? undefined : timeBlockMode,
      startTime: timeBlockMode === "time_range" ? startTime.trim() : undefined,
      endTime: timeBlockMode === "time_range" ? endTime.trim() : undefined,
      manualPriority: manualPriority || undefined,
      isArchived: editingEvent?.isArchived ?? false,
      reflectionMemo: reflectionMemo.trim() || undefined,
    };

    if (editingEvent) {
      onUpdate(editingEvent.id, payload);
    } else {
      onCreate(payload);
    }
    onClose();
  };

  const handleDelete = () => {
    if (!editingEvent) return;
    const dateLabel =
      editingEvent.endDate && editingEvent.endDate > editingEvent.targetDate
        ? `${editingEvent.targetDate} 〜 ${editingEvent.endDate}`
        : editingEvent.targetDate;
    if (
      window.confirm(
        `イベント「${editingEvent.title}」（${dateLabel}）を削除しますか？`,
      )
    ) {
      onDelete(editingEvent.id);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-calendar-plus text-indigo-500"></i>
            {editingEvent ? "イベントを編集" : "イベントを追加"}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 cursor-pointer"
            aria-label="閉じる"
          >
            <i className="fa-solid fa-xmark text-base"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] font-bold">
              {errorMsg}
            </div>
          )}

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500">
              イベント名 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例: 期末考査、英検2級、帰省"
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500">種別</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as StudyEvent["type"])}
              className="w-full px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {(Object.keys(EVENT_TYPE_LABELS) as StudyEvent["type"][]).map(
                (k) => (
                  <option key={k} value={k}>
                    {EVENT_TYPE_LABELS[k]}
                  </option>
                ),
              )}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500">
                開始日 <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500">
                終了日（複数日の場合）
              </label>
              <input
                type="date"
                min={targetDate || undefined}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="space-y-1.5 rounded-xl bg-slate-50 dark:bg-[#181d2c]/80 border border-slate-200 dark:border-slate-700/80 p-3">
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
              <i className="fa-regular fa-clock text-indigo-500"></i>
              勉強可能時間からの除外設定
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { value: "none", label: "除外しない" },
                  { value: "all_day", label: "終日 (0分)" },
                  { value: "time_range", label: "時間指定" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setTimeBlockMode(opt.value)}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                    timeBlockMode === opt.value
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-white dark:bg-[#121622] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {timeBlockMode === "all_day" && (
              <p className="text-[10px] text-amber-600 dark:text-amber-400 font-bold pt-0.5">
                {isMultiDay
                  ? `${trimmedStartDate} 〜 ${trimmedEndDate} の全日、自動計画の勉強可能時間が 0分（タスク配置なし）になります。`
                  : "この日の自動計画の勉強可能時間が 0分（タスク配置なし）になります。"}
              </p>
            )}

            {timeBlockMode === "time_range" && (
              <div className="space-y-1.5 pt-1">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-0.5">
                    <label className="text-[10px] font-bold text-slate-500">
                      開始時刻
                    </label>
                    <input
                      type="time"
                      required
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="space-y-0.5">
                    <label className="text-[10px] font-bold text-slate-500">
                      終了時刻
                    </label>
                    <input
                      type="time"
                      required
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
                {rangeDurationMinutes !== null ? (
                  <p className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold">
                    {isMultiDay
                      ? `${trimmedStartDate} 〜 ${trimmedEndDate} の毎日、${formatExcludedMinutesPreview(rangeDurationMinutes)}を勉強可能時間から除外します。`
                      : `この日の勉強可能時間から ${formatExcludedMinutesPreview(rangeDurationMinutes)} を除外します。`}
                  </p>
                ) : (
                  <p className="text-[10px] text-rose-500 font-bold">
                    終了時刻は開始時刻より後にしてください。
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500">
              優先度
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { value: "", label: "自動" },
                  { value: "high", label: "高" },
                  { value: "medium", label: "中" },
                  { value: "low", label: "低" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value || "auto"}
                  type="button"
                  onClick={() => setManualPriority(opt.value)}
                  className={`py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                    manualPriority === opt.value
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-slate-50 dark:bg-[#181d2c] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500">メモ</label>
            <textarea
              rows={3}
              value={reflectionMemo}
              onChange={(e) => setReflectionMemo(e.target.value)}
              placeholder="持ち物・範囲・目標など（任意）"
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
            />
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            {editingEvent ? (
              <button
                type="button"
                onClick={handleDelete}
                className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <i className="fa-solid fa-trash text-[11px]"></i>
                削除
              </button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#181d2c] text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold cursor-pointer"
              >
                {editingEvent ? "更新する" : "追加する"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

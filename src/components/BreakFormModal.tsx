import { useEffect, useMemo, useState } from "react";
import type { StudyBreak, StudyBreakKind, StudyEvent } from "../types/schemas";

export const BREAK_KIND_LABELS: Record<StudyBreakKind, string> = {
  school_holiday: "学校休み",
  long_break: "長期休み",
};

interface BreakFormModalProps {
  open: boolean;
  editingBreak: StudyBreak | null;
  initialDate?: string;
  events: StudyEvent[];
  onClose: () => void;
  onCreateBreak: (input: Omit<StudyBreak, "id">) => void;
  onUpdateBreak: (id: string, patch: Partial<Omit<StudyBreak, "id">>) => void;
  onDeleteBreak: (id: string) => void;
  onCreateEvent: (input: Omit<StudyEvent, "id">) => string;
  onUpdateEvent: (id: string, patch: Partial<Omit<StudyEvent, "id">>) => void;
  onDeleteEvent: (id: string) => void;
}

const normalizeDateKey = (raw: string | undefined | null): string => {
  if (!raw) return "";
  const match = raw.trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match
    ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`
    : raw.trim();
};

export function BreakFormModal({
  open,
  editingBreak,
  initialDate = "",
  events,
  onClose,
  onCreateBreak,
  onUpdateBreak,
  onDeleteBreak,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
}: BreakFormModalProps) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<StudyBreakKind>("long_break");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [registerDeadline, setRegisterDeadline] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [conflictCandidates, setConflictCandidates] = useState<
    StudyEvent[] | null
  >(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg("");
    setConflictCandidates(null);
    if (editingBreak) {
      setTitle(editingBreak.title);
      setKind(editingBreak.kind);
      setStartDate(editingBreak.startDate);
      setEndDate(editingBreak.endDate);
      setRegisterDeadline(Boolean(editingBreak.linkedEventId));
    } else {
      setTitle("");
      setKind("long_break");
      setStartDate(initialDate);
      setEndDate(initialDate);
      setRegisterDeadline(true);
    }
  }, [open, editingBreak, initialDate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const linkedEvent = useMemo(() => {
    if (!editingBreak?.linkedEventId) return null;
    return events.find((e) => e.id === editingBreak.linkedEventId) ?? null;
  }, [editingBreak, events]);

  if (!open) return null;

  const saveBreak = (linkedEventId?: string) => {
    const trimmedTitle = title.trim();
    const sDate = startDate.trim();
    const eDate = endDate.trim() || sDate;
    const payload: Omit<StudyBreak, "id"> = {
      title: trimmedTitle,
      kind,
      startDate: sDate,
      endDate: eDate,
      linkedEventId,
    };

    if (editingBreak) {
      onUpdateBreak(editingBreak.id, payload);
    } else {
      onCreateBreak(payload);
    }
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    const trimmedTitle = title.trim();
    const sDate = startDate.trim();
    const eDate = endDate.trim() || sDate;

    if (!trimmedTitle || !sDate) {
      setErrorMsg("名称と開始日を入力してください。");
      return;
    }
    if (eDate < sDate) {
      setErrorMsg("終了日は開始日以降の日付を指定してください。");
      return;
    }

    if (kind !== "long_break" || !registerDeadline) {
      saveBreak(undefined);
      return;
    }

    if (linkedEvent) {
      const nextEventTitle = `${trimmedTitle} 終了`;
      if (
        normalizeDateKey(linkedEvent.targetDate) !== eDate ||
        linkedEvent.title !== nextEventTitle
      ) {
        onUpdateEvent(linkedEvent.id, {
          title: nextEventTitle,
          targetDate: eDate,
          type: "vacation_end",
        });
      }
      saveBreak(linkedEvent.id);
      return;
    }

    const normalizedEnd = normalizeDateKey(eDate);
    const sameDayEvents = events
      .filter((ev) => normalizeDateKey(ev.targetDate) === normalizedEnd)
      .sort((a, b) => {
        if (a.type === "vacation_end" && b.type !== "vacation_end") return -1;
        if (a.type !== "vacation_end" && b.type === "vacation_end") return 1;
        return 0;
      });

    if (sameDayEvents.length > 0) {
      setConflictCandidates(sameDayEvents);
      return;
    }

    const createdEventId = onCreateEvent({
      title: `${trimmedTitle} 終了`,
      type: "vacation_end",
      targetDate: eDate,
      isArchived: false,
    });
    saveBreak(createdEventId);
  };

  const handleDelete = () => {
    if (!editingBreak) return;
    if (
      !window.confirm(
        `休み「${editingBreak.title}」（${editingBreak.startDate}${editingBreak.endDate !== editingBreak.startDate ? ` 〜 ${editingBreak.endDate}` : ""}）を削除しますか？`,
      )
    ) {
      return;
    }
    if (linkedEvent) {
      const deleteLinked = window.confirm(
        `紐付いている締切イベント「${linkedEvent.title}」（${normalizeDateKey(linkedEvent.targetDate)}）も一緒に削除しますか？\n\n「OK」: イベントも削除\n「キャンセル」: イベントは残す`,
      );
      if (deleteLinked) {
        onDeleteEvent(linkedEvent.id);
      }
    }
    onDeleteBreak(editingBreak.id);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-umbrella-beach text-cyan-500"></i>
            {editingBreak ? "休みを編集" : "休みを登録"}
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
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500">
              名称 <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setConflictCandidates(null);
              }}
              placeholder="例: 冬休み、開校記念日"
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-500"
            />
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500">種別</label>
            <div className="grid grid-cols-2 gap-2">
              {(["school_holiday", "long_break"] as const).map((k) => {
                const active = kind === k;
                const activeClass =
                  k === "long_break"
                    ? "bg-cyan-600 text-white border-cyan-600"
                    : "bg-emerald-600 text-white border-emerald-600";
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setKind(k);
                      setConflictCandidates(null);
                    }}
                    className={`py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                      active
                        ? activeClass
                        : "bg-slate-50 dark:bg-[#181d2c] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400"
                    }`}
                  >
                    {BREAK_KIND_LABELS[k]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500">
                開始日 <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  const next = e.target.value;
                  setStartDate(next);
                  if (!endDate || endDate < next) setEndDate(next);
                  setConflictCandidates(null);
                }}
                className="w-full px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500">
                終了日 <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setConflictCandidates(null);
                }}
                className="w-full px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>
          </div>

          {kind === "long_break" && (
            <label className="flex items-start gap-2.5 rounded-xl border border-cyan-500/30 bg-cyan-50/70 dark:bg-cyan-950/20 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={registerDeadline}
                onChange={(e) => {
                  setRegisterDeadline(e.target.checked);
                  setConflictCandidates(null);
                }}
                className="mt-0.5 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
              />
              <div className="text-xs leading-snug">
                <div className="font-bold text-cyan-800 dark:text-cyan-300">
                  最終日を締切イベントとして登録する
                </div>
                <p className="text-[10px] text-slate-600 dark:text-slate-400 mt-0.5">
                  {linkedEvent
                    ? `現在「${linkedEvent.title}」（${normalizeDateKey(linkedEvent.targetDate)}）と紐付いています。`
                    : "終了日に「長期休暇終了」イベントを自動追加し、二重作成を防止します。"}
                </p>
              </div>
            </label>
          )}

          {errorMsg && (
            <p className="text-[11px] font-bold text-rose-500">{errorMsg}</p>
          )}

          {conflictCandidates && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-50 dark:bg-amber-950/25 p-3 space-y-2">
              <div className="text-[11px] font-black text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <i className="fa-solid fa-triangle-exclamation"></i>
                同じ終了日（{endDate}）に既存イベントがあります
              </div>
              <p className="text-[10px] text-slate-600 dark:text-slate-300">
                二重作成を防ぐため、既存イベントを紐付けるか、新規作成をスキップするか選んでください。
              </p>
              <div className="space-y-1.5">
                {conflictCandidates.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => saveBreak(ev.id)}
                    className="w-full text-left px-2.5 py-2 rounded-lg border border-amber-500/30 bg-white dark:bg-[#121622] hover:border-cyan-500 text-xs font-bold flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="truncate">「{ev.title}」を紐付ける</span>
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                      {ev.type === "vacation_end"
                        ? "長期休暇終了"
                        : "既存イベント"}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => saveBreak(undefined)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-[11px] font-bold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  新規作成せずスキップして保存
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            {editingBreak ? (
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
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
              >
                {editingBreak ? "更新する" : "登録する"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

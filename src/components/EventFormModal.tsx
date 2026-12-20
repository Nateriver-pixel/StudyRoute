import { useEffect, useState } from "react";
import type { StudyEvent } from "../types/schemas";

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
  const [manualPriority, setManualPriority] = useState<
    StudyEvent["manualPriority"] | ""
  >("");
  const [reflectionMemo, setReflectionMemo] = useState("");

  useEffect(() => {
    if (!open) return;
    if (editingEvent) {
      setTitle(editingEvent.title);
      setType(editingEvent.type);
      setTargetDate(editingEvent.targetDate);
      setManualPriority(editingEvent.manualPriority ?? "");
      setReflectionMemo(editingEvent.reflectionMemo ?? "");
    } else {
      setTitle("");
      setType("exam");
      setTargetDate(initialDate);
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedDate = targetDate.trim();
    if (!trimmedTitle || !trimmedDate) return;

    const payload: Omit<StudyEvent, "id"> = {
      title: trimmedTitle,
      type,
      targetDate: trimmedDate,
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
    if (
      window.confirm(
        `イベント「${editingEvent.title}」（${editingEvent.targetDate}）を削除しますか？`,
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
        className="w-full max-w-md rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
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
              placeholder="例: 期末考査、英検2級、共通テスト"
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500">
                種別
              </label>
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

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-slate-500">
                日付 <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="w-full px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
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

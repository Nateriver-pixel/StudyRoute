// src/components/TaskFeedbackModal.tsx
import { useEffect, useState } from "react";
import type { TaskFeedback, TaskRating } from "../lib/planner/types";

export interface TaskFeedbackModalProps {
  isOpen: boolean;
  taskTitle: string;
  estimatedMinutes: number;
  initialFeedback?: TaskFeedback;
  onClose: () => void;
  onSkipComplete?: () => void;
  onSubmit: (payload: {
    rating: TaskRating;
    actualMinutes?: number;
    commentChips: string[];
    freeComment: string;
    reviewIntervalDays?: number;
    // 既存の useStudyStore.completeTaskWithFeedback との互換用
    legacyPaceFeedback?: "too_fast" | "just" | "too_slow";
  }) => void;
}

const RATING_OPTIONS: {
  value: TaskRating;
  symbol: string;
  label: string;
  desc: string;
  activeClass: string;
}[] = [
  {
    value: "double_circle",
    symbol: "◎",
    label: "スラスラ・完璧",
    desc: "復習優先度を下げて係数へ反映",
    activeClass:
      "bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500",
  },
  {
    value: "circle",
    symbol: "○",
    label: "普通にできた",
    desc: "標準。実測/予測を係数へ反映",
    activeClass:
      "bg-indigo-500/15 border-indigo-500 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-500",
  },
  {
    value: "triangle",
    symbol: "△",
    label: "詰まった・要復習",
    desc: "任意間隔でT0復習枠へ自動投入",
    activeClass:
      "bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300 ring-1 ring-amber-500",
  },
  {
    value: "square",
    symbol: "□",
    label: "未着手・スキップ",
    desc: "係数計算から除外し再配分対象へ",
    activeClass:
      "bg-slate-500/15 border-slate-500 text-slate-700 dark:text-slate-300 ring-1 ring-slate-500",
  },
];

const COMMENT_CHIPS = [
  "思ったより難しかった",
  "簡単だった",
  "計算ミス多い",
  "集中切れた",
];

const REVIEW_INTERVAL_PRESETS = [
  { days: 1, label: "明日" },
  { days: 2, label: "2日後" },
  { days: 3, label: "3日後" },
  { days: 7, label: "1週間後" },
];

export function TaskFeedbackModal({
  isOpen,
  taskTitle,
  estimatedMinutes,
  initialFeedback,
  onClose,
  onSkipComplete,
  onSubmit,
}: TaskFeedbackModalProps) {
  const [rating, setRating] = useState<TaskRating>("circle");
  const [actualMinutesInput, setActualMinutesInput] = useState<string>("");
  const [selectedChips, setSelectedChips] = useState<string[]>([]);
  const [freeComment, setFreeComment] = useState("");
  const [reviewIntervalDays, setReviewIntervalDays] = useState<number>(3);

  console.log("[DEBUG TaskFeedbackModal render]", { isOpen, taskTitle });

  useEffect(() => {
    if (!isOpen) return;
    setRating(initialFeedback?.rating ?? "circle");
    setActualMinutesInput(
      initialFeedback?.actualMinutes !== undefined
        ? String(initialFeedback.actualMinutes)
        : String(estimatedMinutes),
    );
    setSelectedChips(initialFeedback?.commentChips ?? []);
    setFreeComment(initialFeedback?.freeComment ?? "");
    setReviewIntervalDays(initialFeedback?.reviewIntervalDays ?? 3);
  }, [isOpen, estimatedMinutes, initialFeedback]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isSkipped = rating === "square";
  const needsReview = rating === "triangle";

  const toggleChip = (chip: string) => {
    setSelectedChips((prev) =>
      prev.includes(chip) ? prev.filter((c) => c !== chip) : [...prev, chip],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const parsedMinutes = Number(actualMinutesInput);
    const validActualMinutes =
      !isSkipped &&
      actualMinutesInput.trim() !== "" &&
      Number.isFinite(parsedMinutes) &&
      parsedMinutes > 0
        ? Math.round(parsedMinutes)
        : undefined;

    let legacyPaceFeedback: "too_fast" | "just" | "too_slow" | undefined;
    if (validActualMinutes !== undefined && estimatedMinutes > 0) {
      const ratio = validActualMinutes / estimatedMinutes;
      if (ratio <= 0.85) legacyPaceFeedback = "too_fast";
      else if (ratio >= 1.15) legacyPaceFeedback = "too_slow";
      else legacyPaceFeedback = "just";
    }

    onSubmit({
      rating,
      actualMinutes: validActualMinutes,
      commentChips: selectedChips,
      freeComment: freeComment.trim(),
      reviewIntervalDays: needsReview ? reviewIntervalDays : undefined,
      legacyPaceFeedback,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-black/60 backdrop-blur-sm animate-fade-in"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white dark:bg-[#151926] rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 relative max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
          <div className="min-w-0">
            <h2 className="text-base font-black text-slate-900 dark:text-white flex items-center gap-2">
              <i className="fa-solid fa-clipboard-check text-indigo-500"></i>
              完了フィードバック
            </h2>
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {taskTitle}（予定 {estimatedMinutes}分）
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="閉じる"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* 1. タスク評価（◎・○・△・□） */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-slate-700 dark:text-slate-200">
              手応え・評価
            </label>
            <div className="grid grid-cols-2 gap-2">
              {RATING_OPTIONS.map((opt) => {
                const isSelected = rating === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setRating(opt.value)}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      isSelected
                        ? opt.activeClass
                        : "bg-slate-50 dark:bg-[#1a2030] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#22293d]"
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-black">{opt.symbol}</span>
                      <span className="text-xs font-black">{opt.label}</span>
                    </div>
                    <p className="text-[10px] opacity-80 mt-0.5 leading-tight">
                      {opt.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. △のときの任意復習間隔 */}
          {needsReview && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
              <div className="text-xs font-black text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                <i className="fa-solid fa-rotate-left text-[11px]"></i>
                T0復習枠に入れるタイミング
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {REVIEW_INTERVAL_PRESETS.map((preset) => {
                  const active = reviewIntervalDays === preset.days;
                  return (
                    <button
                      key={preset.days}
                      type="button"
                      onClick={() => setReviewIntervalDays(preset.days)}
                      className={`py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                        active
                          ? "bg-amber-500 text-white shadow-sm"
                          : "bg-white dark:bg-[#151926] border border-amber-500/30 text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. 実測分数（スキップ時は非表示） */}
          {!isSkipped && (
            <div className="space-y-1.5">
              <label className="text-xs font-black text-slate-700 dark:text-slate-200 flex items-center justify-between">
                <span>実測時間（任意・補正係数に反映）</span>
                <span className="text-[10px] font-bold text-slate-400">
                  予定: {estimatedMinutes}分
                </span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={600}
                  step={1}
                  value={actualMinutesInput}
                  onChange={(e) => setActualMinutesInput(e.target.value)}
                  placeholder={`${estimatedMinutes}`}
                  className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white"
                />
                <span className="text-xs font-bold text-slate-500 shrink-0">
                  分
                </span>
              </div>
            </div>
          )}

          {/* 4. ワンタップ定型チップ */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-slate-700 dark:text-slate-200">
              ショートコメント（AI再相談の文脈に活用）
            </label>
            <div className="flex flex-wrap gap-1.5">
              {COMMENT_CHIPS.map((chip) => {
                const active = selectedChips.includes(chip);
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => toggleChip(chip)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition cursor-pointer ${
                      active
                        ? "bg-indigo-600 border-indigo-600 text-white"
                        : "bg-slate-50 dark:bg-[#1a2030] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#22293d]"
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={freeComment}
              onChange={(e) => setFreeComment(e.target.value)}
              placeholder="自由メモ（例: 例題12でつまずいた）"
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white mt-1.5"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
            >
              キャンセル
            </button>
            <div className="flex items-center gap-2 ml-auto">
              {onSkipComplete && (
                <button
                  type="button"
                  onClick={() => {
                    onSkipComplete();
                    onClose();
                  }}
                  className="px-3.5 py-2 rounded-xl bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-100 text-xs font-bold cursor-pointer"
                >
                  スキップして完了
                </button>
              )}
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer shadow-sm"
              >
                記録して完了
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

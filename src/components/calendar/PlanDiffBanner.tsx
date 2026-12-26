import { useState } from "react";
import type {
  PlanDiffSummary,
  PlanDiffUnscheduledReason,
} from "../../lib/planner/dateAndTypes";

interface PlanDiffBannerProps {
  summary: PlanDiffSummary;
  canUndo: boolean;
  onUndo: () => void;
  onDismiss: () => void;
}

const REASON_BADGE_STYLE: Record<PlanDiffUnscheduledReason, string> = {
  all_day_event_excluded:
    "bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30",
  deadline_exceeded:
    "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30",
  capacity_shortage:
    "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30",
  other:
    "bg-slate-500/15 text-slate-600 dark:text-slate-300 border border-slate-500/30",
};

const formatShortDate = (dateKey: string): string => {
  const parts = dateKey.split("-");
  if (parts.length !== 3) return dateKey;
  return `${Number(parts[1])}/${Number(parts[2])}`;
};

export function PlanDiffBanner({
  summary,
  canUndo,
  onUndo,
  onDismiss,
}: PlanDiffBannerProps) {
  const [detailsOpen, setDetailsOpen] = useState(false);

  const hasDetails =
    summary.movedItems.length > 0 || summary.unscheduledItems.length > 0;
  const hasUnscheduled = summary.unscheduled > 0;

  return (
    <div
      className={`rounded-xl border p-3 space-y-2.5 text-xs ${
        hasUnscheduled
          ? "bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-100"
          : "bg-emerald-500/10 border-emerald-500/30 text-emerald-900 dark:text-emerald-100"
      }`}
    >
      {/* 常時表示ヘッダー：件数内訳 ＋ 宿題最終完了予定日 ＋ 操作ボタン */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="font-black flex items-center gap-1 mr-1">
            <span>{hasUnscheduled ? "⚠️" : "⚡"}</span>
            <span>自動計画の差分サマリー</span>
          </span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
            新規配置 {summary.allocated}件
          </span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-600/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30">
            移動 {summary.moved}件
          </span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/25">
            維持 {summary.unchanged}件
          </span>
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
              hasUnscheduled
                ? "bg-rose-600/15 text-rose-700 dark:text-rose-300 border-rose-500/35"
                : "bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20"
            }`}
          >
            未配置 {summary.unscheduled}件
          </span>
          {summary.homeworkFinalDate && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-800 dark:text-amber-200 border border-amber-500/30">
              宿題完了予定: {summary.homeworkFinalDate}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasDetails && (
            <button
              type="button"
              onClick={() => setDetailsOpen((prev) => !prev)}
              aria-expanded={detailsOpen}
              className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-[#121622] border border-slate-300/70 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold hover:brightness-95 cursor-pointer flex items-center gap-1"
            >
              <span>{detailsOpen ? "変更点を閉じる" : "変更点を見る"}</span>
              <i
                className={`fa-solid ${detailsOpen ? "fa-chevron-up" : "fa-chevron-down"} text-[9px]`}
              ></i>
            </button>
          )}
          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-bold hover:brightness-95 cursor-pointer"
            >
              直前の状態に戻す
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="差分バナーを閉じる"
            className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 cursor-pointer px-1"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
      </div>

      {/* 開閉可能な詳細リスト（移動タスク・未配置タスクと理由） */}
      {detailsOpen && hasDetails && (
        <div className="pt-2 border-t border-black/10 dark:border-white/10 space-y-2.5">
          {summary.unscheduledItems.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-black text-rose-600 dark:text-rose-400">
                未配置タスク（{summary.unscheduledItems.length}件）
              </div>
              <ul className="space-y-1">
                {summary.unscheduledItems.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg bg-white/80 dark:bg-[#121622]/90 border border-rose-500/25 px-2.5 py-1.5 flex flex-col gap-0.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {item.title}（{item.estimatedMinutes}分）
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] font-bold text-slate-500">
                          締切 {formatShortDate(item.deadlineKey)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-black ${REASON_BADGE_STYLE[item.reason]}`}
                        >
                          {item.reasonLabel}
                        </span>
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      {item.message}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {summary.movedItems.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-black text-indigo-600 dark:text-indigo-400">
                日付が移動したタスク（{summary.movedItems.length}件）
              </div>
              <ul className="space-y-1 max-h-56 overflow-y-auto pr-1">
                {summary.movedItems.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg bg-white/80 dark:bg-[#121622]/90 border border-indigo-500/20 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-1.5"
                  >
                    <span className="font-bold text-slate-800 dark:text-slate-100 min-w-0 truncate">
                      {item.title}（{item.estimatedMinutes}分）
                    </span>
                    <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-300 shrink-0">
                      {formatShortDate(item.fromDate)} →{" "}
                      {formatShortDate(item.toDate)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

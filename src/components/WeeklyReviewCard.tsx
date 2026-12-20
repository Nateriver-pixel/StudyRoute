import { useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import { formatMinutes, getWeeklyReviewSummary } from "../utils/analytics";

interface WeeklyReviewCardProps {
  todayKey: string;
}

const WEEKLY_REVIEW_COLLAPSED_KEY = "studyroute_weekly_review_collapsed";

export function WeeklyReviewCard({ todayKey }: WeeklyReviewCardProps) {
  const { logs, tasks, materials, planMode, setPlanMode } = useStudyStore();
  const summary = getWeeklyReviewSummary(logs, tasks, materials, todayKey);
  const [isCollapsed, setIsCollapsed] = useState(() => {
    try {
      return localStorage.getItem(WEEKLY_REVIEW_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });

  const handleToggle = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(WEEKLY_REVIEW_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // localStorage が使えない環境でも開閉操作自体は継続する
      }
      return next;
    });
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-[#121622] border border-indigo-500/30 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleToggle}
          className="flex items-center gap-2 text-left cursor-pointer group"
        >
          <h2 className="text-sm font-black group-hover:text-indigo-500 transition-colors">
            今週の振り返り
          </h2>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-500">
            直近7日間
          </span>
        </button>
        <button
          type="button"
          onClick={handleToggle}
          aria-expanded={!isCollapsed}
          className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-indigo-500 dark:hover:text-indigo-400 px-2 py-1 rounded-lg hover:bg-indigo-500/10 cursor-pointer transition-colors"
        >
          <span>{isCollapsed ? "展開する" : "折りたたむ"}</span>
          <i
            className={`fa-solid ${isCollapsed ? "fa-chevron-down" : "fa-chevron-up"} text-[10px]`}
          ></i>
        </button>
      </div>

      {!isCollapsed && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5 text-center">
              <div className="text-[10px] font-bold text-slate-500">
                合計時間
              </div>
              <div className="mt-1 text-sm font-black text-indigo-500">
                {formatMinutes(summary.totalMinutes)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5 text-center">
              <div className="text-[10px] font-bold text-slate-500">消化率</div>
              <div className="mt-1 text-sm font-black text-emerald-500">
                {summary.completionRate}%
              </div>
              <div className="text-[10px] text-slate-400">
                {summary.completedTaskCount}/{summary.totalTaskCount}件
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5 text-center">
              <div className="text-[10px] font-bold text-slate-500">
                △/× 残り
              </div>
              <div className="mt-1 text-sm font-black text-amber-500">
                {summary.needsReviewCount}件
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
            <span className="text-[11px] font-bold text-slate-500">
              来週のモード調整
            </span>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5">
              {(["minimum", "balanced"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPlanMode(m)}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                    planMode === m
                      ? "bg-indigo-600 text-white"
                      : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                  }`}
                >
                  {m === "minimum" ? "最低限" : "バランス"}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

import { useStudyStore } from "../store/useStudyStore";
import { formatMinutes, getWeeklyReviewSummary } from "../utils/analytics";

interface WeeklyReviewCardProps {
  todayKey: string;
  onClose: () => void;
}

export function getWeeklyReviewDismissKey(todayKey: string): string {
  const [y, m, d] = todayKey.split("-").map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  // 日曜始まりの週キー（YYYY-MM-DD）を算出
  date.setDate(date.getDate() - date.getDay());
  const weekStart = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return `studyroute_weekly_review_dismissed_${weekStart}`;
}

export function WeeklyReviewCard({ todayKey, onClose }: WeeklyReviewCardProps) {
  const { logs, tasks, materials, planMode, setPlanMode } = useStudyStore();
  const summary = getWeeklyReviewSummary(logs, tasks, materials, todayKey);

  const handleClose = () => {
    try {
      localStorage.setItem(getWeeklyReviewDismissKey(todayKey), "1");
    } catch {
      // localStorage が使えない環境でも閉じる操作自体は継続する
    }
    onClose();
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-[#121622] border border-indigo-500/30 p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-black">今週の振り返り</h2>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-500">
            直近7日間
          </span>
        </div>
        <button
          type="button"
          onClick={handleClose}
          className="text-[11px] font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
        >
          閉じる
        </button>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5 text-center">
          <div className="text-[10px] font-bold text-slate-500">合計時間</div>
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
          <div className="text-[10px] font-bold text-slate-500">△/× 残り</div>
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
    </section>
  );
}

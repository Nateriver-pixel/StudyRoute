import { useStudyStore } from "../store/useStudyStore";
import {
  formatMinutes,
  getMaterialProgressList,
  getStudyStreak,
  getSubjectBreakdown,
  getTodayKey,
  getWeeklyStudyMinutes,
  SUBJECT_META,
} from "../utils/analytics";

const DONUT_SIZE = 128;
const DONUT_STROKE = 18;
const DONUT_RADIUS = (DONUT_SIZE - DONUT_STROKE) / 2;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

export function AnalyticsSection() {
  const { logs, materials } = useStudyStore();
  const todayKey = getTodayKey();

  const weekly = getWeeklyStudyMinutes(logs, todayKey);
  const weeklyTotalMinutes = weekly.reduce((sum, p) => sum + p.minutes, 0);
  const todayMinutes = weekly[weekly.length - 1]?.minutes ?? 0;
  const maxBarMinutes = Math.max(1, ...weekly.map((p) => p.minutes));

  const streak = getStudyStreak(logs, todayKey);
  const breakdown = getSubjectBreakdown(logs, 7, todayKey);
  const materialProgress = getMaterialProgressList(materials);

  // ドーナツグラフの各セグメントを実数比率 (minutes / totalMinutes) で計算
  const { segments: donutSegments } = breakdown.reduce<{
    accumulatedRatio: number;
    segments: Array<
      (typeof breakdown)[number] & { dashLength: number; dashOffset: number }
    >;
  }>(
    (acc, item) => {
      const dashLength = item.ratio * DONUT_CIRCUMFERENCE;
      const dashOffset = -acc.accumulatedRatio * DONUT_CIRCUMFERENCE;
      return {
        accumulatedRatio: acc.accumulatedRatio + item.ratio,
        segments: [...acc.segments, { ...item, dashLength, dashOffset }],
      };
    },
    { accumulatedRatio: 0, segments: [] },
  );

  return (
    <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-black">分析・レポート</h2>
        <span className="text-[10px] font-bold text-slate-500">直近7日間</span>
      </div>

      {/* サマリーカード */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5">
          <p className="text-[10px] font-bold text-slate-500">今週の合計</p>
          <p className="mt-1 text-sm font-black text-indigo-600 dark:text-indigo-400">
            {formatMinutes(weeklyTotalMinutes)}
          </p>
        </div>
        <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5">
          <p className="text-[10px] font-bold text-slate-500">今日の学習</p>
          <p className="mt-1 text-sm font-black text-slate-900 dark:text-slate-100">
            {formatMinutes(todayMinutes)}
          </p>
        </div>
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5">
          <p className="text-[10px] font-bold text-amber-600 dark:text-amber-400">
            連続記録
          </p>
          <p className="mt-1 text-sm font-black text-amber-600 dark:text-amber-400">
            {streak.currentStreak}日連続
          </p>
          <p className="text-[9px] font-bold text-slate-500">
            最高 {streak.longestStreak}日
          </p>
        </div>
      </div>

      {/* 今週の勉強時間 棒グラフ */}
      <div className="space-y-2">
        <h3 className="text-xs font-black">今週の勉強時間（分）</h3>
        <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3">
          <div className="grid grid-cols-7 gap-1.5 items-end h-32">
            {weekly.map((point) => {
              const heightPercent =
                point.minutes > 0
                  ? Math.max(8, (point.minutes / maxBarMinutes) * 100)
                  : 2;
              return (
                <div
                  key={point.date}
                  className="flex flex-col items-center justify-end h-full gap-1"
                >
                  <span
                    className={`text-[9px] font-bold leading-none ${point.isToday ? "text-indigo-600 dark:text-indigo-400" : "text-slate-500"}`}
                  >
                    {point.minutes > 0 ? point.minutes : ""}
                  </span>
                  <div className="w-full flex-1 flex items-end justify-center">
                    <div
                      title={`${point.date}: ${point.minutes}分`}
                      style={{ height: `${heightPercent}%` }}
                      className={`w-full max-w-6.5 rounded-t-md transition-all ${
                        point.isToday
                          ? "bg-indigo-600 dark:bg-indigo-500"
                          : point.minutes > 0
                            ? "bg-indigo-300 dark:bg-indigo-500/45"
                            : "bg-slate-200 dark:bg-slate-700"
                      }`}
                    />
                  </div>
                  <span
                    className={`text-[10px] font-bold leading-none ${point.isToday ? "text-indigo-600 dark:text-indigo-400" : "text-slate-500"}`}
                  >
                    {point.isToday ? "今日" : point.weekdayLabel}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 科目別 ドーナツグラフ */}
      <div className="space-y-2">
        <h3 className="text-xs font-black">科目別の割合</h3>
        {breakdown.length === 0 ? (
          <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-5 text-center">
            <p className="text-xs text-slate-500">
              直近7日間の学習ログはまだありません
            </p>
          </div>
        ) : (
          <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 flex flex-col sm:flex-row items-center gap-4">
            <div
              className="relative shrink-0"
              style={{ width: DONUT_SIZE, height: DONUT_SIZE }}
            >
              <svg
                width={DONUT_SIZE}
                height={DONUT_SIZE}
                viewBox={`0 0 ${DONUT_SIZE} ${DONUT_SIZE}`}
                className="-rotate-90"
              >
                <circle
                  cx={DONUT_SIZE / 2}
                  cy={DONUT_SIZE / 2}
                  r={DONUT_RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={DONUT_STROKE}
                  className="text-slate-200 dark:text-slate-700"
                />
                {donutSegments.map((seg) => (
                  <circle
                    key={seg.subject}
                    cx={DONUT_SIZE / 2}
                    cy={DONUT_SIZE / 2}
                    r={DONUT_RADIUS}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={DONUT_STROKE}
                    strokeDasharray={`${seg.dashLength} ${DONUT_CIRCUMFERENCE}`}
                    strokeDashoffset={seg.dashOffset}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-[9px] font-bold text-slate-500">
                  合計
                </span>
                <span className="text-xs font-black">
                  {formatMinutes(weeklyTotalMinutes)}
                </span>
              </div>
            </div>

            <ul className="w-full space-y-1.5">
              {breakdown.map((item) => (
                <li
                  key={item.subject}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="font-bold truncate">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 text-[11px] font-bold text-slate-500">
                    <span>{formatMinutes(item.minutes)}</span>
                    <span className="w-9 text-right text-slate-900 dark:text-slate-100">
                      {item.percent}%
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 教材ごとの進捗率 */}
      <div className="space-y-2">
        <h3 className="text-xs font-black">教材ごとの進捗率</h3>
        {materialProgress.length === 0 ? (
          <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-4 text-center">
            <p className="text-xs text-slate-500">
              登録された教材はまだありません
            </p>
          </div>
        ) : (
          <ul className="space-y-2">
            {materialProgress.map((item) => {
              const color = SUBJECT_META[item.subject]?.color ?? "#6366f1";
              return (
                <li
                  key={item.id}
                  className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold truncate">
                      {item.name}
                    </span>
                    <span className="text-[11px] font-bold text-slate-500 shrink-0">
                      {item.completedAmount} / {item.totalAmount} (
                      {item.progressPercent}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${item.progressPercent}%`,
                        backgroundColor: color,
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

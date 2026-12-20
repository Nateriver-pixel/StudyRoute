import { useState } from "react";
import { useStudyStore, type WeekdayKey } from "../store/useStudyStore";
import type { StudyLog, StudyTask } from "../types/schemas";
import { getStudyStreak } from "../utils/analytics";
import { pickReviewCandidates } from "../utils/reviewPicker";
import { LogModal } from "./LogModal";
import {
  getWeeklyReviewDismissKey,
  WeeklyReviewCard,
} from "./WeeklyReviewCard";

const WEEKDAY_KEYS: WeekdayKey[] = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
];
const fmtDur = (sec: number) => {
  const m = Math.floor(sec / 60);
  if (m >= 60) return `${Math.floor(m / 60)}時間${m % 60}分`;
  return m > 0 ? `${m}分` : `${sec}秒`;
};

const toKey = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const daysUntil = (target: string) =>
  Math.max(
    0,
    Math.ceil(
      (new Date(target + "T00:00:00").getTime() -
        new Date(toKey() + "T00:00:00").getTime()) /
        86400000,
    ),
  );

export function HomeView() {
  const {
    tasks,
    events,
    materials,
    logs,
    activeProfile,
    capacityProfiles,
    addTask,
    toggleTaskCompleted,
    deleteTask,
    updateMaterialSection,
    planMode,
    addEvent,
    updateEvent,
  } = useStudyStore();
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [modalTask, setModalTask] = useState<StudyTask | null>(null);
  const [editingLog, setEditingLog] = useState<StudyLog | null>(null);
  const [isEditingMajorGoal, setIsEditingMajorGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalDate, setGoalDate] = useState("");

  const todayKey = toKey(0);
  const todayWeekday = WEEKDAY_KEYS[new Date().getDay()];
  const profile = capacityProfiles[activeProfile];
  const isBufferDay = profile.bufferWeekdays.includes(todayWeekday);
  const [showReview, setShowReview] = useState(isBufferDay);
  const [showWeeklyCard, setShowWeeklyCard] = useState(() => {
    if (!isBufferDay) return false;
    try {
      return localStorage.getItem(getWeeklyReviewDismissKey(todayKey)) !== "1";
    } catch {
      return true;
    }
  });

  const todayCapacity =
    profile.overrides[todayKey] ?? profile.weekdayMinutes[todayWeekday];
  const reviewResult = pickReviewCandidates({
    materials,
    events,
    capacityMinutes: todayCapacity,
    todayKey,
  });

  const next3 = [
    { key: toKey(0), label: "今日" },
    { key: toKey(1), label: "明日" },
    { key: toKey(2), label: "明後日" },
  ];
  const upcoming = [...events]
    .filter((e) => !e.isArchived && e.targetDate >= todayKey)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const nearest = upcoming[0] ?? null;
  const majorGoal = upcoming.find((e) => e.type === "admission") ?? null;
  const todayTasks = tasks.filter((t) => t.date === todayKey);
  const todayLogs = logs.filter((l) => l.date === todayKey);
  const todayTotalSec = todayLogs.reduce((s, l) => s + l.durationSec, 0);
  const streak = getStudyStreak(logs, todayKey);

  const openUnplannedLog = () => {
    setModalTask(null);
    setEditingLog(null);
    setLogModalOpen(true);
  };
  const openTaskLog = (t: StudyTask) => {
    setModalTask(t);
    setEditingLog(null);
    setLogModalOpen(true);
  };
  const openEditLog = (l: StudyLog) => {
    setModalTask(null);
    setEditingLog(l);
    setLogModalOpen(true);
  };

  const handleStartEditGoal = () => {
    setGoalTitle(majorGoal ? majorGoal.title : "");
    setGoalDate(majorGoal ? majorGoal.targetDate : todayKey);
    setIsEditingMajorGoal(true);
  };

  const handleSaveGoal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!goalTitle.trim() || !goalDate) return;
    if (majorGoal) {
      updateEvent(majorGoal.id, {
        title: goalTitle.trim(),
        targetDate: goalDate,
      });
    } else {
      addEvent({
        title: goalTitle.trim(),
        type: "admission",
        targetDate: goalDate,
        isArchived: false,
      });
    }
    setIsEditingMajorGoal(false);
  };

  return (
    <div className="space-y-4">
      <section className="flex items-center justify-between gap-2 rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 px-4 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-black text-amber-600 dark:text-amber-400">
          <span>🔥 {streak.currentStreak}日連続</span>
          <span className="text-[10px] font-bold text-slate-400">
            （最高 {streak.longestStreak}日）
          </span>
        </div>
        <div className="text-xs font-black text-indigo-600 dark:text-indigo-400">
          今日 {fmtDur(todayTotalSec)}
        </div>
      </section>

      {showWeeklyCard ? (
        <WeeklyReviewCard
          todayKey={todayKey}
          onClose={() => setShowWeeklyCard(false)}
        />
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowWeeklyCard(true)}
            className="text-[11px] font-bold text-indigo-500 hover:text-indigo-400 px-2.5 py-1 rounded-lg bg-indigo-500/10 cursor-pointer"
          >
            週次振り返りを見る
          </button>
        </div>
      )}

      <section className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl bg-indigo-600/10 border border-indigo-500/25 p-4">
          <p className="text-[11px] font-bold text-indigo-500">
            直近のイベント
          </p>
          {nearest ? (
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <p className="text-sm font-black truncate">{nearest.title}</p>
              <span className="text-lg font-black text-indigo-500 shrink-0">
                あと {daysUntil(nearest.targetDate)} 日
              </span>
            </div>
          ) : (
            <p className="mt-1 text-xs text-slate-500">
              設定タブからイベントを登録すると表示
            </p>
          )}
        </div>
        <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-amber-500">
              大目標カウントダウン
            </p>
            {!isEditingMajorGoal && (
              <button
                type="button"
                onClick={handleStartEditGoal}
                className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:opacity-80 p-0.5 cursor-pointer flex items-center gap-1"
                title="大目標を編集"
              >
                <i className="fa-solid fa-pen text-[10px]"></i>
                <span>編集</span>
              </button>
            )}
          </div>
          {isEditingMajorGoal ? (
            <form onSubmit={handleSaveGoal} className="mt-2 space-y-2">
              <input
                type="text"
                value={goalTitle}
                onChange={(e) => setGoalTitle(e.target.value)}
                placeholder="目標名（例: 共通テスト）"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#181d2c] border border-amber-500/30 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
                autoFocus
              />
              <input
                type="date"
                value={goalDate}
                onChange={(e) => setGoalDate(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#181d2c] border border-amber-500/30 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-amber-500"
              />
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsEditingMajorGoal(false)}
                  className="px-2.5 py-1 rounded-lg text-xs font-bold text-slate-500 dark:text-slate-400 hover:bg-slate-500/10 cursor-pointer"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={!goalTitle.trim() || !goalDate}
                  className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  保存
                </button>
              </div>
            </form>
          ) : (
            <div
              className="mt-1 flex items-baseline justify-between gap-2 cursor-pointer group"
              onClick={handleStartEditGoal}
            >
              <p className="text-sm font-black truncate group-hover:underline">
                {majorGoal ? majorGoal.title : "共通テスト（例）"}
              </p>
              <span className="text-sm font-black text-amber-500 shrink-0">
                {majorGoal
                  ? `あと ${daysUntil(majorGoal.targetDate)} 日`
                  : "未設定"}
              </span>
            </div>
          )}
        </div>
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black">直近3日の予定</h2>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
            {planMode === "minimum" ? "最低限" : "バランス"}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {next3.map((d) => {
            const list = tasks.filter((t) => t.date === d.key);
            return (
              <div
                key={d.key}
                className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5"
              >
                <div className="text-xs font-black">{d.label}</div>
                <div className="mt-1 text-lg font-black text-indigo-500">
                  {list.length}
                  <span className="text-[10px] text-slate-500 ml-0.5">件</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  {list.reduce((s, t) => s + t.estimatedMinutes, 0)}分
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black">今日のタスク</h2>
          <button
            type="button"
            onClick={openUnplannedLog}
            className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer"
          >
            ＋ 記録する
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            addTask({
              date: todayKey,
              title: title.trim(),
              subject: "other",
              estimatedMinutes: Math.max(1, minutes || 30),
              isCompleted: false,
              isBufferSlot: false,
            });
            setTitle("");
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="今日のタスクを追加..."
            className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
          />
          <input
            type="number"
            min={1}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
            className="w-16 px-2 py-2 text-xs text-center rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
          />
          <button
            type="submit"
            className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
          >
            追加
          </button>
        </form>
        {todayTasks.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-3">
            今日のタスクはまだありません
          </p>
        ) : (
          <ul className="space-y-2">
            {todayTasks.map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              >
                <button
                  type="button"
                  onClick={() => toggleTaskCompleted(t.id)}
                  className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                >
                  <i
                    className={`fa-solid ${t.isCompleted ? "fa-circle-check text-emerald-500" : "fa-regular fa-circle text-slate-400"}`}
                  ></i>
                  <span
                    className={`text-xs font-bold truncate ${t.isCompleted ? "line-through text-slate-400" : ""}`}
                  >
                    {t.title}
                  </span>
                </button>
                <span className="text-[11px] font-bold text-slate-500 shrink-0">
                  {t.estimatedMinutes}分
                </span>
                <button
                  type="button"
                  onClick={() => openTaskLog(t)}
                  title="タイマー/記録"
                  className="text-indigo-500 hover:text-indigo-400 p-1 cursor-pointer"
                >
                  <i className="fa-solid fa-stopwatch text-xs"></i>
                </button>
                <button
                  type="button"
                  onClick={() => deleteTask(t.id)}
                  className="text-slate-400 hover:text-rose-500 p-1 cursor-pointer"
                >
                  <i className="fa-solid fa-trash text-xs"></i>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-black">復習ピックアップ</h2>
            {isBufferDay && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                復習日
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowReview((v) => !v)}
            className="text-[11px] font-bold text-indigo-500 cursor-pointer"
          >
            {showReview
              ? "閉じる"
              : `復習候補を見る (${reviewResult.totalEligibleCount})`}
          </button>
        </div>
        {showReview &&
          (reviewResult.picked.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-2">
              △ / × の復習候補はありません
            </p>
          ) : (
            <div className="space-y-2">
              <div className="text-[11px] text-slate-500 font-bold">
                目安合計 {reviewResult.totalMinutes}分 / 上限{" "}
                {reviewResult.budgetMinutes}分（キャパの60%）
              </div>
              {reviewResult.picked.map((c) => (
                <div
                  key={`${c.materialId}_${c.section.id}`}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${c.section.understanding === "ng" ? "bg-rose-500/15 text-rose-500" : "bg-amber-500/15 text-amber-500"}`}
                    >
                      {c.section.understanding === "ng" ? "×" : "△"}
                    </span>
                    <span className="text-xs font-black truncate">
                      {c.section.title}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {c.materialName}・約{c.estimatedMinutes}分
                    {c.nearestEventTitle
                      ? `・${c.nearestEventTitle}(${c.nearestEventDate})`
                      : ""}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateMaterialSection(c.materialId, c.section.id, {
                          understanding: "ok",
                          updatedAt: Date.now(),
                        })
                      }
                      className="px-2 py-1 rounded-lg bg-indigo-500/15 text-indigo-500 text-[10px] font-bold cursor-pointer"
                    >
                      〇にする
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateMaterialSection(c.materialId, c.section.id, {
                          understanding: "perfect",
                          updatedAt: Date.now(),
                        })
                      }
                      className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-500 text-[10px] font-bold cursor-pointer"
                    >
                      ◎卒業
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        addTask({
                          date: todayKey,
                          title: `復習: ${c.materialName} / ${c.section.title}`,
                          subject: c.subject,
                          materialId: c.materialId,
                          estimatedMinutes: c.estimatedMinutes,
                          isCompleted: false,
                          isBufferSlot: true,
                        })
                      }
                      className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[10px] font-bold cursor-pointer"
                    >
                      ＋今日のタスク
                    </button>
                  </div>
                </div>
              ))}
              {reviewResult.overflowCount > 0 && (
                <p className="text-[11px] font-bold text-amber-500 text-center">
                  他{reviewResult.overflowCount}件は翌週送り
                </p>
              )}
            </div>
          ))}
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black">今日の記録一覧</h2>
          <span className="text-[11px] font-bold text-indigo-500">
            {todayLogs.length}件・{fmtDur(todayTotalSec)}
          </span>
        </div>
        {todayLogs.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-3">
            今日の記録はまだありません
          </p>
        ) : (
          <ul className="space-y-2">
            {todayLogs.map((l) => (
              <li key={l.id}>
                <button
                  type="button"
                  onClick={() => openEditLog(l)}
                  className="w-full text-left px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">
                      {l.materialName}
                      {l.isUnplanned && (
                        <span className="ml-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-500">
                          予定外
                        </span>
                      )}
                    </div>
                    {l.memo && (
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">
                        {l.memo}
                      </div>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-black text-indigo-500">
                      {fmtDur(l.durationSec)}
                    </div>
                    {l.amount !== undefined && (
                      <div className="text-[10px] text-slate-500">
                        {l.amount}
                        {l.unit ?? ""}
                      </div>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <LogModal
        open={logModalOpen}
        dateKey={todayKey}
        task={modalTask}
        editingLog={editingLog}
        onClose={() => setLogModalOpen(false)}
      />
    </div>
  );
}

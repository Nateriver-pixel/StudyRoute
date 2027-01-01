import { useState } from "react";
import { useStudyStore, type WeekdayKey } from "../store/useStudyStore";
import type {
  StudyEvent,
  StudyLog,
  StudyTask,
  Subject,
} from "../types/schemas";
import { getStudyStreak } from "../utils/analytics";
import { pickReviewCandidates } from "../utils/reviewPicker";
import { EVENT_TYPE_LABELS, EventFormModal } from "./EventFormModal";
import { LogModal } from "./LogModal";
import { TaskFeedbackModal } from "./TaskFeedbackModal";
import { WeeklyReviewCard } from "./WeeklyReviewCard";
import { UnderstandingButtons } from "./UnderstandingButtons";
import { NumberInput } from "./NumberInput";

const WEEKDAY_KEYS: WeekdayKey[] = [
  "sun",
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
];
const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];
const SUBJECT_OPTIONS: { value: Subject; label: string }[] = [
  { value: "other", label: "教科なし" },
  { value: "english", label: "英語" },
  { value: "math", label: "数学" },
  { value: "japanese", label: "国語" },
  { value: "science", label: "理科" },
  { value: "social", label: "社会" },
  { value: "info", label: "情報" },
];
const fmtDur = (sec: number) => {
  const m = Math.round(Math.max(0, sec) / 60);
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const rem = m % 60;
    return rem > 0 ? `${h}時間${rem}分` : `${h}時間`;
  }
  return `${m}分`;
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
const fmtEventDate = (target: string) => {
  const [y, m, d] = target.split("-").map(Number);
  if (!y || !m || !d) return target;
  const date = new Date(y, m - 1, d);
  return `${m}/${d}(${WEEKDAY_LABELS[date.getDay()]})`;
};

const MINI_GOALS_COLLAPSED_KEY = "studyroute_mini_goals_collapsed";

interface HomeViewProps {
  onNavigateToMaterials?: () => void;
}

export function HomeView({ onNavigateToMaterials }: HomeViewProps) {
  const {
    tasks,
    events,
    materials,
    homeworks,
    logs,
    activeProfile,
    capacityProfiles,
    addTask,
    completeTaskWithFeedback,
    toggleTaskCompleted,
    deleteTask,
    updateMaterialSection,
    planMode,
    addEvent,
    updateEvent,
    deleteEvent,
    showMajorGoalCountdown,
    setShowMajorGoalCountdown,
  } = useStudyStore();
  const [taskMode, setTaskMode] = useState<"material" | "adHoc">("material");
  const [selectedMaterialId, setSelectedMaterialId] = useState("");
  const [materialMemo, setMaterialMemo] = useState("");
  const [title, setTitle] = useState("");
  const [adHocSubject, setAdHocSubject] = useState<Subject>("other");
  const [minutes, setMinutes] = useState(30);
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [modalTask, setModalTask] = useState<StudyTask | null>(null);
  const [feedbackTargetTask, setFeedbackTargetTask] =
    useState<StudyTask | null>(null);
  const [editingLog, setEditingLog] = useState<StudyLog | null>(null);
  const [editingEvent, setEditingEvent] = useState<StudyEvent | null>(null);
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [isEditingMajorGoal, setIsEditingMajorGoal] = useState(false);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalDate, setGoalDate] = useState("");

  const todayKey = toKey(0);
  const todayWeekday = WEEKDAY_KEYS[new Date().getDay()];
  const profile = capacityProfiles[activeProfile];
  const isBufferDay = profile.bufferWeekdays.includes(todayWeekday);
  const [showReview, setShowReview] = useState(isBufferDay);
  const [isMiniGoalsCollapsed, setIsMiniGoalsCollapsed] = useState(() => {
    try {
      return localStorage.getItem(MINI_GOALS_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toggleMiniGoalsCollapsed = () => {
    setIsMiniGoalsCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(MINI_GOALS_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // localStorage が使えない環境でも開閉操作自体は継続する
      }
      return next;
    });
  };

  const eventMap = new Map(events.map((e) => [e.id, e]));
  const miniGoals = materials
    .flatMap((m) =>
      m.sections
        .filter((s) => s.isMiniGoal)
        .map((s) => {
          const linkedEvent = s.miniGoalEventId
            ? eventMap.get(s.miniGoalEventId)
            : undefined;
          const sortDate =
            s.miniGoalTargetDate || linkedEvent?.targetDate || "";
          return {
            materialId: m.id,
            materialName: m.name,
            subject: m.subject,
            section: s,
            linkedEvent,
            sortDate,
            isDone: s.understanding === "perfect" || s.understanding === "ok",
          };
        }),
    )
    .sort((a, b) => {
      if (a.isDone !== b.isDone) return a.isDone ? 1 : -1;
      if (!a.sortDate && !b.sortDate) return 0;
      if (!a.sortDate) return 1;
      if (!b.sortDate) return -1;
      return a.sortDate.localeCompare(b.sortDate);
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
  const upcomingTop3 = upcoming.slice(0, 3);
  const majorGoal = upcoming.find((e) => e.type === "admission") ?? null;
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
    const subjectLabel =
      SUBJECT_OPTIONS.find((opt) => opt.value === t.subject)?.label ??
      "教科なし";
    return {
      subjectLabel,
      isHomework: Boolean(t.homeworkId || t.title.startsWith("宿題:")),
      label: showRange ? `${baseName}（${rangeText}）` : baseName,
    };
  };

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

      <WeeklyReviewCard todayKey={todayKey} />

      <section
        className={`grid grid-cols-1 gap-3 ${showMajorGoalCountdown ? "sm:grid-cols-2" : ""}`}
      >
        <div className="rounded-2xl bg-indigo-600/10 border border-indigo-500/25 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-indigo-500">
              直近のイベント
            </p>
            {upcomingTop3.length > 0 && (
              <span className="text-[10px] font-bold text-slate-400">
                タップして編集
              </span>
            )}
          </div>
          {upcomingTop3.length > 0 ? (
            <ul className="space-y-1.5">
              {upcomingTop3.map((ev) => {
                const diff = daysUntil(ev.targetDate);
                return (
                  <li key={ev.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingEvent(ev);
                        setEventModalOpen(true);
                      }}
                      className="w-full text-left flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-white/60 dark:bg-[#121622]/70 hover:bg-white dark:hover:bg-[#121622] border border-indigo-500/15 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 shrink-0">
                            {EVENT_TYPE_LABELS[ev.type]}
                          </span>
                          <span className="text-xs font-black truncate">
                            {ev.title}
                          </span>
                        </div>
                        <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                          {fmtEventDate(ev.targetDate)}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-black shrink-0 ${diff === 0 ? "text-rose-500" : "text-indigo-500"}`}
                      >
                        {diff === 0 ? "今日" : `あと${diff}日`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="mt-1 text-xs text-slate-500">
              設定タブからイベントを登録すると表示
            </p>
          )}
        </div>
        {showMajorGoalCountdown && (
          <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold text-amber-500">
                大目標カウントダウン
              </p>
              {!isEditingMajorGoal && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartEditGoal}
                    className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:opacity-80 p-0.5 cursor-pointer flex items-center gap-1"
                    title="大目標を編集"
                  >
                    <i className="fa-solid fa-pen text-[10px]"></i>
                    <span>編集</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowMajorGoalCountdown(false)}
                    className="text-[11px] font-bold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 cursor-pointer"
                    title="このカードを非表示にする（設定画面で再表示可能）"
                  >
                    非表示
                  </button>
                </div>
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
        )}
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-teal-500/30 p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleMiniGoalsCollapsed}
            className="flex items-center gap-2 text-left cursor-pointer group"
          >
            <h2 className="text-sm font-black group-hover:text-teal-500 transition-colors">
              ミニ目標
            </h2>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-600 dark:text-teal-400">
              {miniGoals.filter((g) => !g.isDone).length}/{miniGoals.length}件
            </span>
          </button>
          <button
            type="button"
            onClick={toggleMiniGoalsCollapsed}
            aria-expanded={!isMiniGoalsCollapsed}
            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400 hover:text-teal-500 dark:hover:text-teal-400 px-2 py-1 rounded-lg hover:bg-teal-500/10 cursor-pointer transition-colors"
          >
            <span>{isMiniGoalsCollapsed ? "展開する" : "折りたたむ"}</span>
            <i
              className={`fa-solid ${isMiniGoalsCollapsed ? "fa-chevron-down" : "fa-chevron-up"} text-[10px]`}
            ></i>
          </button>
        </div>

        {!isMiniGoalsCollapsed &&
          (miniGoals.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-2">
              AI相談の骨組み作成や教材タブから追加できます
            </p>
          ) : (
            <ul className="space-y-2">
              {miniGoals.map((g) => {
                const subjectLabel =
                  SUBJECT_OPTIONS.find((opt) => opt.value === g.subject)
                    ?.label ?? "教科なし";
                const targetDate = g.section.miniGoalTargetDate;
                const diff = targetDate ? daysUntil(targetDate) : null;
                const trimmedMatName = g.materialName.trim();
                const trimmedSecTitle = g.section.title.trim();
                const showSecTitle =
                  Boolean(trimmedSecTitle) &&
                  trimmedSecTitle !== trimmedMatName;
                const trimmedRange =
                  g.section.rangeText?.trim() ||
                  (g.section.startUnit > 0 || g.section.endUnit > 0
                    ? `${g.section.startUnit}〜${g.section.endUnit}`
                    : "");
                const isShortNumericRange =
                  trimmedRange.length < 3 || /^\d+$/.test(trimmedRange);
                const showRange =
                  Boolean(trimmedRange) &&
                  (!showSecTitle || !trimmedSecTitle.includes(trimmedRange)) &&
                  (isShortNumericRange ||
                    !trimmedMatName.includes(trimmedRange));
                return (
                  <li
                    key={`${g.materialId}_${g.section.id}`}
                    className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
                  >
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        checked={g.isDone}
                        onChange={(e) =>
                          updateMaterialSection(g.materialId, g.section.id, {
                            understanding: e.target.checked
                              ? "perfect"
                              : undefined,
                            updatedAt: Date.now(),
                          })
                        }
                        aria-label={`${trimmedMatName}${showSecTitle ? `（${trimmedSecTitle}）` : ""}を完了にする`}
                        className="mt-0.5 accent-teal-500 cursor-pointer shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() => onNavigateToMaterials?.()}
                        className="min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`text-xs font-black truncate group-hover:text-teal-500 transition-colors ${g.isDone ? "line-through text-slate-400" : ""}`}
                          >
                            {trimmedMatName}
                          </span>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                            {subjectLabel}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-500">
                          {showSecTitle && (
                            <span className="truncate">{trimmedSecTitle}</span>
                          )}
                          {showRange && (
                            <span className="truncate">{trimmedRange}</span>
                          )}
                          {targetDate && diff !== null && (
                            <span
                              className={`font-bold ${diff === 0 ? "text-rose-500" : "text-teal-600 dark:text-teal-400"}`}
                            >
                              {fmtEventDate(targetDate)}（
                              {diff === 0 ? "今日" : `あと${diff}日`}）
                            </span>
                          )}
                          {g.linkedEvent && (
                            <span className="font-bold text-indigo-500 truncate">
                              {g.linkedEvent.title}
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                    <div className="flex items-center justify-end gap-1 shrink-0 pt-1 sm:pt-0 border-t border-slate-200/60 dark:border-slate-700/50 sm:border-t-0">
                      <UnderstandingButtons
                        value={g.section.understanding}
                        size="sm"
                        onChange={(next) =>
                          updateMaterialSection(g.materialId, g.section.id, {
                            understanding: next,
                            updatedAt: Date.now(),
                          })
                        }
                      />
                      {onNavigateToMaterials && (
                        <button
                          type="button"
                          onClick={onNavigateToMaterials}
                          className="text-[10px] font-bold text-teal-600 dark:text-teal-400 hover:bg-teal-500/10 px-2 py-1 rounded-lg shrink-0 cursor-pointer transition-colors"
                        >
                          教材で編集
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          ))}
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black">直近3日の予定</h2>
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
            {planMode === "minimum" ? "厳選" : "通常"}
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
        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 w-full sm:w-auto">
          {(
            [
              { key: "material", label: "教材から選ぶ" },
              { key: "adHoc", label: "突発タスク" },
            ] as const
          ).map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setTaskMode(m.key)}
              className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                taskMode === m.key
                  ? "bg-indigo-600 text-white"
                  : "text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const estMinutes = Math.max(1, minutes || 30);
            if (taskMode === "material") {
              const mat = materials.find((m) => m.id === selectedMaterialId);
              if (!mat) return;
              const memo = materialMemo.trim();
              addTask({
                date: todayKey,
                title: memo ? `${mat.name}（${memo}）` : mat.name,
                subject: mat.subject,
                materialId: mat.id,
                estimatedMinutes: estMinutes,
                isCompleted: false,
                isBufferSlot: false,
              });
              setMaterialMemo("");
            } else {
              if (!title.trim()) return;
              addTask({
                date: todayKey,
                title: title.trim(),
                subject: adHocSubject,
                estimatedMinutes: estMinutes,
                isCompleted: false,
                isBufferSlot: false,
              });
              setTitle("");
            }
          }}
          className="space-y-2"
        >
          {taskMode === "material" ? (
            materials.length === 0 ? (
              <p className="text-[11px] text-slate-500 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800">
                登録済みの教材がありません。「突発タスク」で追加するか、教材タブから登録してください。
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={selectedMaterialId}
                  onChange={(e) => setSelectedMaterialId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
                >
                  <option value="">教材を選択...</option>
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={materialMemo}
                  onChange={(e) => setMaterialMemo(e.target.value)}
                  placeholder="単元・範囲メモ（任意）"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
                />
              </div>
            )
          ) : (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例: 学校のプリント、小テスト確認..."
                className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              />
              <select
                value={adHocSubject}
                onChange={(e) => setAdHocSubject(e.target.value as Subject)}
                className="sm:w-28 px-2.5 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              >
                {SUBJECT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500">
              <span>目安</span>
              <NumberInput
                min={1}
                value={minutes}
                onChange={setMinutes}
                className="w-16 px-2 py-2 text-xs text-center rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100"
              />
              <span>分</span>
            </label>
            <button
              type="submit"
              disabled={
                taskMode === "material"
                  ? !selectedMaterialId || materials.length === 0
                  : !title.trim()
              }
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer transition-colors"
            >
              追加
            </button>
          </div>
        </form>
        {todayTasks.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-3">
            今日のタスクはまだありません
          </p>
        ) : (
          <ul className="space-y-2">
            {todayTasks.map((t) => {
              const info = formatTaskText(t);
              return (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (t.isCompleted) {
                        toggleTaskCompleted(t.id);
                      } else {
                        setFeedbackTargetTask(t);
                      }
                    }}
                    className="flex items-center gap-2 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <i
                      className={`fa-solid ${t.isCompleted ? "fa-circle-check text-emerald-500" : "fa-regular fa-circle text-slate-400"} shrink-0`}
                    ></i>
                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0">
                      {info.subjectLabel}
                    </span>
                    {info.isHomework && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                        宿題
                      </span>
                    )}
                    <span
                      className={`text-xs font-bold truncate ${t.isCompleted ? "line-through text-slate-400" : ""}`}
                    >
                      {info.label}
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
              );
            })}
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
              {reviewResult.picked.map((c) => {
                // 同じ単元の復習タスクが今日すでに追加済みなら重複追加を防ぐ
                const alreadyAdded = todayTasks.some(
                  (t) =>
                    t.sectionId === c.section.id && t.title.startsWith("復習:"),
                );
                return (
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
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <UnderstandingButtons
                      value={c.section.understanding}
                      size="sm"
                      onChange={(next) =>
                        updateMaterialSection(c.materialId, c.section.id, {
                          understanding: next,
                          updatedAt: Date.now(),
                        })
                      }
                    />
                    <button
                      type="button"
                      disabled={alreadyAdded}
                      onClick={() =>
                        !alreadyAdded &&
                        addTask({
                          date: todayKey,
                          title: `復習: ${c.materialName} / ${c.section.title}`,
                          subject: c.subject,
                          materialId: c.materialId,
                          sectionId: c.section.id,
                          estimatedMinutes: c.estimatedMinutes,
                          isCompleted: false,
                          isBufferSlot: true,
                        })
                      }
                      className="px-2 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[10px] font-bold cursor-pointer disabled:opacity-50 disabled:cursor-default"
                    >
                      {alreadyAdded ? "追加済み" : "＋今日のタスク"}
                    </button>
                  </div>
                </div>
                );
              })}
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
      <TaskFeedbackModal
        isOpen={Boolean(feedbackTargetTask)}
        taskTitle={
          feedbackTargetTask ? formatTaskText(feedbackTargetTask).label : ""
        }
        estimatedMinutes={feedbackTargetTask?.estimatedMinutes ?? 30}
        initialFeedback={feedbackTargetTask?.feedback}
        onClose={() => setFeedbackTargetTask(null)}
        onSkipComplete={() => {
          if (!feedbackTargetTask) return;
          toggleTaskCompleted(feedbackTargetTask.id);
          setFeedbackTargetTask(null);
        }}
        onSubmit={(payload) => {
          if (!feedbackTargetTask) return;
          completeTaskWithFeedback(
            feedbackTargetTask.id,
            payload.actualMinutes,
            payload.legacyPaceFeedback,
            {
              rating: payload.rating,
              actualMinutes: payload.actualMinutes,
              commentChips: payload.commentChips,
              freeComment: payload.freeComment || undefined,
              reviewIntervalDays: payload.reviewIntervalDays,
            },
          );
          setFeedbackTargetTask(null);
        }}
      />
      <EventFormModal
        open={eventModalOpen}
        editingEvent={editingEvent}
        onClose={() => {
          setEventModalOpen(false);
          setEditingEvent(null);
        }}
        onCreate={addEvent}
        onUpdate={updateEvent}
        onDelete={deleteEvent}
      />
    </div>
  );
}

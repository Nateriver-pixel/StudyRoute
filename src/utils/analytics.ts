import type {
  Material,
  MaterialUnit,
  StudyLog,
  StudyTask,
  Subject,
} from "../types/schemas";

export interface WeeklyStudyPoint {
  date: string;
  weekdayLabel: string;
  minutes: number;
  isToday: boolean;
}

export interface SubjectBreakdownItem {
  subject: Subject;
  label: string;
  color: string;
  minutes: number;
  ratio: number; // exact minutes / totalMinutes (0..1)
  percent: number; // rounded integer percentage for display
}

export interface StudyStreakResult {
  currentStreak: number;
  longestStreak: number;
}

export interface MaterialProgressItem {
  id: string;
  name: string;
  subject: Subject;
  unit: MaterialUnit;
  completedAmount: number;
  totalAmount: number;
  remainingAmount: number;
  progressPercent: number;
}

const WEEKDAY_LABELS = ["日", "月", "火", "水", "木", "金", "土"];

export const SUBJECT_META: Record<Subject, { label: string; color: string }> = {
  english: { label: "英語", color: "#6366f1" },
  math: { label: "数学", color: "#3b82f6" },
  japanese: { label: "国語", color: "#f43f5e" },
  science: { label: "理科", color: "#10b981" },
  social: { label: "社会", color: "#f59e0b" },
  info: { label: "情報", color: "#06b6d4" },
  other: { label: "その他", color: "#94a3b8" },
};

const parseDateKey = (dateKey: string): Date => {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

const formatDateKey = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

export function getTodayKey(): string {
  return formatDateKey(new Date());
}

function addDays(dateKey: string, delta: number): string {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + delta);
  return formatDateKey(d);
}

/**
 * 直近7日間（todayKey を含む）の日付ごとの合計学習時間（分）を古い順で返す。
 */
export function getWeeklyStudyMinutes(
  logs: StudyLog[],
  todayKey: string = getTodayKey(),
): WeeklyStudyPoint[] {
  const secByDate = new Map<string, number>();
  for (const log of logs) {
    secByDate.set(
      log.date,
      (secByDate.get(log.date) ?? 0) + Math.max(0, log.durationSec),
    );
  }

  const points: WeeklyStudyPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const dateKey = addDays(todayKey, offset);
    const d = parseDateKey(dateKey);
    const totalSec = secByDate.get(dateKey) ?? 0;
    points.push({
      date: dateKey,
      weekdayLabel: WEEKDAY_LABELS[d.getDay()],
      minutes: Math.round(totalSec / 60),
      isToday: offset === 0,
    });
  }
  return points;
}

/**
 * 科目別の合計学習時間（分）・実数比率・表示用割合（%）を返す。
 */
export function getSubjectBreakdown(
  logs: StudyLog[],
  days = 7,
  todayKey: string = getTodayKey(),
): SubjectBreakdownItem[] {
  const startKey = days > 0 ? addDays(todayKey, -(days - 1)) : "";
  const secBySubject = new Map<Subject, number>();

  for (const log of logs) {
    if (days > 0 && (log.date < startKey || log.date > todayKey)) continue;
    secBySubject.set(
      log.subject,
      (secBySubject.get(log.subject) ?? 0) + Math.max(0, log.durationSec),
    );
  }

  const entries: { subject: Subject; minutes: number }[] = [];
  let totalMinutes = 0;

  for (const [subject, sec] of secBySubject.entries()) {
    const minutes = sec / 60;
    if (minutes <= 0) continue;
    entries.push({ subject, minutes });
    totalMinutes += minutes;
  }

  if (totalMinutes <= 0) return [];

  return entries
    .sort((a, b) => b.minutes - a.minutes)
    .map(({ subject, minutes }) => {
      const meta = SUBJECT_META[subject] ?? SUBJECT_META.other;
      const ratio = minutes / totalMinutes;
      return {
        subject,
        label: meta.label,
        color: meta.color,
        minutes: Math.round(minutes),
        ratio,
        percent: Math.round(ratio * 100),
      };
    });
}

/**
 * 今日または昨日を起点に、1分（60秒）以上の学習ログがある連続日数と過去最長連続日数を計算する。
 */
export function getStudyStreak(
  logs: StudyLog[],
  todayKey: string = getTodayKey(),
): StudyStreakResult {
  const secByDate = new Map<string, number>();
  for (const log of logs) {
    secByDate.set(
      log.date,
      (secByDate.get(log.date) ?? 0) + Math.max(0, log.durationSec),
    );
  }

  const activeDates = new Set<string>();
  for (const [date, sec] of secByDate.entries()) {
    if (sec >= 60) {
      activeDates.add(date);
    }
  }

  if (activeDates.size === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  // currentStreak: 今日が学習日なら今日、そうでなければ昨日を起点にする
  let currentStreak = 0;
  const yesterdayKey = addDays(todayKey, -1);
  let cursor = activeDates.has(todayKey)
    ? todayKey
    : activeDates.has(yesterdayKey)
      ? yesterdayKey
      : null;

  while (cursor && activeDates.has(cursor)) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  // longestStreak: 全学習日を昇順で走査
  const sortedDates = Array.from(activeDates).sort();
  let longestStreak = 0;
  let run = 0;
  let prevDate: string | null = null;

  for (const date of sortedDates) {
    if (prevDate && addDays(prevDate, 1) === date) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreak) longestStreak = run;
    prevDate = date;
  }

  return { currentStreak, longestStreak };
}

/**
 * 各教材の進捗率（0〜100%）と残り量を返す。
 */
export function getMaterialProgressList(
  materials: Material[],
): MaterialProgressItem[] {
  return materials.map((m) => {
    if (m.totalAmount === 0 && m.sections.length > 0) {
      const done = m.sections.filter(
        (s) => s.understanding === "perfect" || s.understanding === "ok",
      ).length;
      const totalSections = m.sections.length;
      const progressPercent = Math.min(
        100,
        Math.max(0, Math.round((done / totalSections) * 100)),
      );
      return {
        id: m.id,
        name: m.name,
        subject: m.subject,
        unit: m.unit,
        completedAmount: done,
        totalAmount: totalSections,
        remainingAmount: Math.max(0, totalSections - done),
        progressPercent,
      };
    }
    const total = Math.max(1, m.totalAmount);
    const completed = Math.max(0, m.completedAmount);
    const rawPercent = (completed / total) * 100;
    const progressPercent = Math.min(100, Math.max(0, Math.round(rawPercent)));
    return {
      id: m.id,
      name: m.name,
      subject: m.subject,
      unit: m.unit,
      completedAmount: completed,
      totalAmount: m.totalAmount,
      remainingAmount: Math.max(0, m.totalAmount - completed),
      progressPercent,
    };
  });
}

export interface WeeklyReviewSummary {
  totalMinutes: number;
  completedTaskCount: number;
  totalTaskCount: number;
  completionRate: number;
  needsReviewCount: number;
}

/**
 * 直近7日間（todayKey を含む）の週次振り返りサマリーを算出して返す純粋関数。
 */
export function getWeeklyReviewSummary(
  logs: StudyLog[],
  tasks: StudyTask[],
  materials: Material[],
  todayKey: string = getTodayKey(),
): WeeklyReviewSummary {
  const startKey = addDays(todayKey, -6);

  let totalSec = 0;
  for (const log of logs) {
    if (log.date < startKey || log.date > todayKey) continue;
    totalSec += Math.max(0, log.durationSec);
  }

  let completedTaskCount = 0;
  let totalTaskCount = 0;
  for (const task of tasks) {
    if (task.date < startKey || task.date > todayKey) continue;
    totalTaskCount += 1;
    if (task.isCompleted) completedTaskCount += 1;
  }

  const completionRate =
    totalTaskCount === 0
      ? 0
      : Math.min(100, Math.round((completedTaskCount / totalTaskCount) * 100));

  let needsReviewCount = 0;
  for (const mat of materials) {
    for (const sec of mat.sections) {
      if (sec.understanding === "shaky" || sec.understanding === "ng") {
        needsReviewCount += 1;
      }
    }
  }

  return {
    totalMinutes: Math.round(totalSec / 60),
    completedTaskCount,
    totalTaskCount,
    completionRate,
    needsReviewCount,
  };
}

export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h > 0 && rem > 0) return `${h}時間${rem}分`;
  if (h > 0) return `${h}時間`;
  return `${rem}分`;
}

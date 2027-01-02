import { useMemo, useState } from "react";
import {
  computeRangedChunkPlan,
  computeSingleItemChunkMinutes,
  resolveDurationFactor,
} from "../lib/planner/chunker";
import { PLANNER_DEFAULTS } from "../lib/planner/types";
import { useStudyStore } from "../store/useStudyStore";
import type {
  Homework,
  LinkMode,
  Material,
  MaterialSection,
  MaterialUnit,
  Subject,
} from "../types/schemas";
import { parseRangeUnits, parseSectionRange } from "../utils/rangeParser";
import {
  getDisplaySubjectName,
  MASTER_SUBJECTS,
  toSubjectCategory,
  type MasterSubject,
} from "../utils/subjects";
import { HomeworkImageModal } from "./HomeworkImageModal";
import { TocImageModal } from "./TocImageModal";
import { ExamScopeImageModal } from "./ExamScopeImageModal";
import { DeadlineInput } from "./DeadlineInput";
import {
  EstimatedMinutesInput,
  type EstimatedMinutesValue,
} from "./EstimatedMinutesInput";
import { UnderstandingButtons } from "./UnderstandingButtons";

const SUBJECTS: Record<Subject, string> = {
  english: "英語",
  math: "数学",
  japanese: "国語",
  science: "理科",
  social: "社会",
  info: "情報",
  other: "その他",
};
const SUBJECT_ORDER: Subject[] = [
  "english",
  "math",
  "japanese",
  "science",
  "social",
  "info",
  "other",
];
const HW_EXPANDED_SUBJECTS_KEY = "studyroute:hw-expanded-subjects";
const UNITS: Record<MaterialUnit, string> = {
  page: "ページ",
  question: "問",
  example: "例題",
  word: "語",
  section: "単元",
  minute: "分",
};
const PRIORITY_OPTIONS: ReadonlyArray<{
  value: Material["priority"];
  label: string;
  badgeClass: string;
}> = [
  {
    value: "high",
    label: "高",
    badgeClass: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
  },
  {
    value: "medium",
    label: "中",
    badgeClass: "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300",
  },
  {
    value: "low",
    label: "低",
    badgeClass: "bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500",
  },
];
const DURATION_FACTOR_OPTIONS: ReadonlyArray<{
  value: number;
  label: string;
  shortLabel: string;
}> = [
  { value: 1.0, label: "時間係数: 標準 100%", shortLabel: "標準 100%" },
  { value: 0.75, label: "時間係数: 軽め 75%", shortLabel: "軽め 75%" },
  { value: 0.5, label: "時間係数: 読むだけ 50%", shortLabel: "読むだけ 50%" },
  {
    value: 1.25,
    label: "時間係数: じっくり 125%",
    shortLabel: "じっくり 125%",
  },
];
const formatDurationFactorBadge = (factor?: number): string | null => {
  if (typeof factor !== "number" || Math.abs(factor - 1.0) < 0.001) return null;
  const preset = DURATION_FACTOR_OPTIONS.find(
    (opt) => Math.abs(opt.value - factor) < 0.001,
  );
  return preset ? preset.shortLabel : `係数 ${Math.round(factor * 100)}%`;
};
const getTodayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtDate = (ts?: number) =>
  ts ? `${new Date(ts).getMonth() + 1}/${new Date(ts).getDate()}` : null;
const fmtSectionRange = (s: MaterialSection) =>
  s.rangeText?.trim() ||
  (s.startUnit > 0 || s.endUnit > 0 ? `${s.startUnit}〜${s.endUnit}` : "");

/**
 * 計画エンジン（adapter.ts / chunker.ts）と同一ルールで単元の適用中所要時間を算出する
 */
function computeSectionEffectiveDuration(
  m: Pick<Material, "minutesPerUnit" | "paceFactor">,
  s: Pick<
    MaterialSection,
    | "rangeText"
    | "startUnit"
    | "endUnit"
    | "minutesPerUnit"
    | "estimatedMinutes"
    | "durationFactor"
  >,
) {
  const parsedRange = parseSectionRange(s.rangeText, s.startUnit, s.endUnit);
  const unitCount = parsedRange ? parsedRange.units.length : 0;
  const paceFactor = m.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor;
  const durationFactor = resolveDurationFactor(s.durationFactor);

  if (unitCount > 0) {
    const minutesPerUnit = s.minutesPerUnit ?? m.minutesPerUnit;
    const effectivePerUnit = Number(
      (minutesPerUnit * paceFactor * durationFactor).toFixed(2),
    );
    const rawTotalMinutes = Number(
      (unitCount * minutesPerUnit * paceFactor * durationFactor).toFixed(1),
    );
    const chunkPlan = computeRangedChunkPlan({
      unitCount,
      minutesPerUnit,
      paceFactor,
      durationFactor,
    });
    const numChunks = chunkPlan.length;
    const totalMinutes = chunkPlan.reduce(
      (sum, c) => sum + c.estimatedMinutes,
      0,
    );
    return {
      hasRange: true as const,
      unitCount,
      minutesPerUnit,
      effectivePerUnit,
      rawTotalMinutes,
      numChunks,
      totalMinutes,
      isUsingMaterialDefault: s.minutesPerUnit === undefined,
      paceFactor,
      durationFactor,
    };
  }

  const baseMinutes =
    s.estimatedMinutes ?? PLANNER_DEFAULTS.defaultChartMinutesPerPage;
  const rawTotalMinutes = Number(
    (baseMinutes * paceFactor * durationFactor).toFixed(1),
  );
  const singleChunks = computeSingleItemChunkMinutes({
    estimatedMinutesTotal: baseMinutes,
    paceFactor,
    durationFactor,
  });
  const numChunks = singleChunks.length;
  const totalMinutes = singleChunks.reduce((sum, m) => sum + m, 0);
  return {
    hasRange: false as const,
    unitCount: 0,
    baseMinutes,
    rawTotalMinutes,
    numChunks,
    totalMinutes,
    isUsingDefault: s.estimatedMinutes === undefined,
    paceFactor,
    durationFactor,
  };
}
function getMaterialProgress(m: Material): {
  pct: number | null;
  label: string;
} {
  if (m.totalAmount > 0) {
    const pct = Math.min(
      100,
      Math.round((m.completedAmount / m.totalAmount) * 100),
    );
    return {
      pct,
      label: `${m.completedAmount} / ${m.totalAmount} ${UNITS[m.unit]}`,
    };
  }
  if (m.sections.length > 0) {
    const done = m.sections.filter(
      (s) => s.understanding === "perfect" || s.understanding === "ok",
    ).length;
    const pct = Math.min(100, Math.round((done / m.sections.length) * 100));
    return { pct, label: `単元 ${done} / ${m.sections.length}` };
  }
  return { pct: null, label: "総量未設定" };
}

export function MaterialsView() {
  const {
    materials,
    events,
    breaks,
    homeworks,
    addMaterial,
    updateMaterial,
    deleteMaterial,
    addMaterialSection,
    updateMaterialSection,
    deleteMaterialSection,
    addHomework,
    updateHomework,
    toggleHomeworkDone,
    deleteHomework,
  } = useStudyStore();
  const activeEvents = events
    .filter((e) => !e.isArchived)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const eventMap = new Map(events.map((e) => [e.id, e]));
  const [name, setName] = useState("");
  const [subjectName, setSubjectName] = useState<MasterSubject>("数IIB探求");
  const [unit, setUnit] = useState<MaterialUnit>("page");
  const [totalAmount, setTotalAmount] = useState<string>("");
  const [matPriority, setMatPriority] = useState<Material["priority"]>("medium");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingMatId, setEditingMatId] = useState<string | null>(null);
  const [editMatName, setEditMatName] = useState("");
  const [editMatSubjectName, setEditMatSubjectName] =
    useState<MasterSubject>("数IIB探求");
  const [editMatPriority, setEditMatPriority] =
    useState<Material["priority"]>("medium");
  const [editMatEventIds, setEditMatEventIds] = useState<string[]>([]);
  const [secTitle, setSecTitle] = useState("");
  const [secRange, setSecRange] = useState("");
  const [secMemo, setSecMemo] = useState("");
  const [secExam, setSecExam] = useState(true);
  const [secMiniGoal, setSecMiniGoal] = useState(false);
  const [secMiniGoalMode, setSecMiniGoalMode] = useState<string>("");
  const [secMiniGoalDate, setSecMiniGoalDate] = useState("");
  const [secLinkedHomeworkId, setSecLinkedHomeworkId] = useState("");
  const [secLinkMode, setSecLinkMode] = useState<LinkMode>("pair_ratio");
  const [secPairRatio, setSecPairRatio] = useState<1 | 2 | 3>(1);
  const [secDependsOnSectionId, setSecDependsOnSectionId] = useState("");
  const [secRound, setSecRound] = useState<number | "">("");
  const [secDurationFactor, setSecDurationFactor] = useState<number>(1.0);
  const [secEst, setSecEst] = useState<EstimatedMinutesValue>({
    estimatedMinutes: 30,
  });
  const [secTimeDrafts, setSecTimeDrafts] = useState<Record<string, string>>(
    {},
  );
  const [editingRangeSecId, setEditingRangeSecId] = useState<string | null>(
    null,
  );
  const [editSecRangeText, setEditSecRangeText] = useState("");
  // 単元名・メモのインライン編集用
  const [editingInfoSecId, setEditingInfoSecId] = useState<string | null>(
    null,
  );
  const [editSecInfoTitle, setEditSecInfoTitle] = useState("");
  const [editSecInfoMemo, setEditSecInfoMemo] = useState("");
  const [manualDateSecIds, setManualDateSecIds] = useState<
    Record<string, boolean>
  >({});
  const [hwModalOpen, setHwModalOpen] = useState(false);
  const [hwManualOpen, setHwManualOpen] = useState(false);
  const [hwTitle, setHwTitle] = useState("");
  const [hwSubjectName, setHwSubjectName] = useState<MasterSubject | "">("");
  const [hwDueDate, setHwDueDate] = useState("");
  const [hwLinkedEventId, setHwLinkedEventId] = useState<string | undefined>(
    undefined,
  );
  const [hwEventIds, setHwEventIds] = useState<string[]>([]);
  const [hwMemo, setHwMemo] = useState("");
  const [hwEst, setHwEst] = useState<EstimatedMinutesValue>({
    estimatedMinutes: undefined,
  });
  const [hwError, setHwError] = useState<string | null>(null);
  const [editingHwId, setEditingHwId] = useState<string | null>(null);
  const [editHwTitle, setEditHwTitle] = useState("");
  const [editHwRange, setEditHwRange] = useState("");
  const [editHwDueDate, setEditHwDueDate] = useState("");
  const [editHwLinkedEventId, setEditHwLinkedEventId] = useState<
    string | undefined
  >(undefined);
  const [editHwEventIds, setEditHwEventIds] = useState<string[]>([]);
  const [editHwEst, setEditHwEst] = useState<EstimatedMinutesValue>({
    estimatedMinutes: undefined,
  });
  const [tocMaterialId, setTocMaterialId] = useState<string | null>(null);
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [expandedHwSubjects, setExpandedHwSubjects] = useState<
    Record<string, boolean>
  >(() => {
    try {
      const raw = localStorage.getItem(HW_EXPANDED_SUBJECTS_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  });

  const saveExpandedHwSubjects = (next: Record<string, boolean>) => {
    try {
      localStorage.setItem(HW_EXPANDED_SUBJECTS_KEY, JSON.stringify(next));
    } catch {
      // localStorage が使えない環境でも開閉操作自体は継続する
    }
  };

  const toggleHwSubject = (key: string) => {
    setExpandedHwSubjects((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      saveExpandedHwSubjects(next);
      return next;
    });
  };

  const homeworkGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        label: string;
        items: Homework[];
        doneCount: number;
        totalMinutes: number;
      }
    >();
    for (const h of homeworks) {
      const key = h.subject || "unclassified";
      const label = SUBJECTS[h.subject] ?? "未分類";
      let group = map.get(key);
      if (!group) {
        group = { key, label, items: [], doneCount: 0, totalMinutes: 0 };
        map.set(key, group);
      }
      group.items.push(h);
      if (h.isDone) group.doneCount += 1;
      group.totalMinutes += h.estimatedMinutes || 0;
    }
    return Array.from(map.values()).sort((a, b) => {
      const ai = SUBJECT_ORDER.indexOf(a.key as Subject);
      const bi = SUBJECT_ORDER.indexOf(b.key as Subject);
      const ao = ai === -1 ? SUBJECT_ORDER.length : ai;
      const bo = bi === -1 ? SUBJECT_ORDER.length : bi;
      return ao - bo;
    });
  }, [homeworks]);

  const allHwExpanded =
    homeworkGroups.length > 0 &&
    homeworkGroups.every((g) => Boolean(expandedHwSubjects[g.key]));

  const toggleAllHwSubjects = () => {
    const next: Record<string, boolean> = {};
    if (!allHwExpanded) {
      for (const g of homeworkGroups) {
        next[g.key] = true;
      }
    }
    setExpandedHwSubjects(next);
    saveExpandedHwSubjects(next);
  };

  const openManualHw = () => {
    if (hwManualOpen) {
      setHwManualOpen(false);
      return;
    }
    if (activeEvents.length > 0) {
      setHwDueDate(activeEvents[0].targetDate);
      setHwLinkedEventId(activeEvents[0].id);
    } else {
      setHwDueDate(getTodayKey());
      setHwLinkedEventId(undefined);
    }
    setHwError(null);
    setHwManualOpen(true);
  };

  const toggleHwEventId = (eventId: string, isEdit: boolean) => {
    const setter = isEdit ? setEditHwEventIds : setHwEventIds;
    setter((prev) =>
      prev.includes(eventId)
        ? prev.filter((id) => id !== eventId)
        : [...prev, eventId],
    );
  };

  const resetManualHw = () => {
    setHwTitle("");
    setHwSubjectName("");
    setHwDueDate(activeEvents[0]?.targetDate ?? getTodayKey());
    setHwLinkedEventId(activeEvents[0]?.id);
    setHwEventIds([]);
    setHwMemo("");
    setHwEst({ estimatedMinutes: undefined });
    setHwError(null);
    setHwManualOpen(false);
  };

  const startEditHomework = (h: Homework) => {
    setEditingHwId(h.id);
    setEditHwTitle(h.title);
    setEditHwRange(h.rangeText);
    setEditHwDueDate(h.dueDate);
    setEditHwLinkedEventId(h.linkedEventId);
    setEditHwEventIds(h.eventIds ?? []);
    setEditHwEst({
      estimatedMinutes: h.estimatedMinutes,
      unitCount: h.unitCount,
      unitLabel: h.unitLabel,
      minutesPerUnit: h.minutesPerUnit,
    });
  };

  const saveEditHomework = (e: React.FormEvent, id: string) => {
    e.preventDefault();
    const title = editHwTitle.trim();
    if (!title || !editHwDueDate.trim()) return;
    updateHomework(id, {
      title,
      rangeText: editHwRange.trim(),
      dueDate: editHwDueDate.trim(),
      linkedEventId: editHwLinkedEventId,
      eventIds: editHwEventIds.length > 0 ? editHwEventIds : undefined,
      estimatedMinutes:
        typeof editHwEst.estimatedMinutes === "number" &&
        editHwEst.estimatedMinutes > 0
          ? Math.round(editHwEst.estimatedMinutes)
          : undefined,
      unitCount: editHwEst.unitCount,
      unitLabel: editHwEst.unitLabel,
      minutesPerUnit: editHwEst.minutesPerUnit,
    });
    setEditingHwId(null);
  };

  const handleAddHomeworkManual = (e: React.FormEvent) => {
    e.preventDefault();
    const title = hwTitle.trim();
    if (!title) {
      setHwError("宿題名 / 内容を入力してください。");
      return;
    }
    const dueDate = hwDueDate.trim();
    if (!dueDate) {
      setHwError("提出期限を選択または入力してください。");
      return;
    }
    addHomework({
      title,
      subject: hwSubjectName ? toSubjectCategory(hwSubjectName) : "other",
      rangeText: hwMemo.trim(),
      dueDate,
      linkedEventId: hwLinkedEventId,
      eventIds: hwEventIds.length > 0 ? hwEventIds : undefined,
      estimatedMinutes:
        typeof hwEst.estimatedMinutes === "number" && hwEst.estimatedMinutes > 0
          ? Math.round(hwEst.estimatedMinutes)
          : undefined,
      unitCount: hwEst.unitCount,
      unitLabel: hwEst.unitLabel,
      minutesPerUnit: hwEst.minutesPerUnit,
      isDone: false,
      priority: "high",
    });
    resetManualHw();
  };

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const parsedTotal =
      totalAmount.trim() === "" ? 0 : Math.max(0, Number(totalAmount) || 0);
    addMaterial({
      name: name.trim(),
      subject: toSubjectCategory(subjectName),
      subjectName,
      unit,
      totalAmount: parsedTotal,
      completedAmount: 0,
      currentLap: 1,
      minutesPerUnit: unit === "section" ? 30 : 5,
      priority: matPriority,
      sections: [],
      eventIds: [],
    });
    setName("");
    setTotalAmount("");
    setMatPriority("medium");
  };

  // 既存単元のページ・問題範囲（rangeText）を更新保存する
  const saveSectionRange = (materialId: string, section: MaterialSection) => {
    const trimmed = editSecRangeText.trim();
    const wasTitleSameAsRange =
      Boolean(section.rangeText?.trim()) &&
      section.title.trim() === section.rangeText!.trim();
    const parsed = trimmed ? parseRangeUnits(trimmed) : null;
    const nextUnits =
      parsed && parsed.units.length > 0
        ? {
            startUnit: parsed.units[0],
            endUnit: parsed.units[parsed.units.length - 1],
          }
        : {};
    updateMaterialSection(materialId, section.id, {
      ...(wasTitleSameAsRange && trimmed ? { title: trimmed } : {}),
      rangeText: trimmed || undefined,
      ...nextUnits,
      updatedAt: Date.now(),
    });
    setEditingRangeSecId(null);
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-clipboard-list text-indigo-500"></i>宿題
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            {homeworkGroups.length > 0 && (
              <button
                type="button"
                onClick={toggleAllHwSubjects}
                className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-bold cursor-pointer flex items-center gap-1 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <i
                  className={`fa-solid ${allHwExpanded ? "fa-chevron-up" : "fa-chevron-down"} text-[9px]`}
                ></i>
                {allHwExpanded ? "すべて折りたたむ" : "すべて展開"}
              </button>
            )}
            <button
              type="button"
              onClick={openManualHw}
              className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-bold cursor-pointer flex items-center gap-1"
            >
              ＋ 手入力で追加
            </button>
            <button
              type="button"
              onClick={() => setHwModalOpen(true)}
              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer flex items-center gap-1"
            >
              <i className="fa-solid fa-camera"></i>画像から追加
            </button>
          </div>
        </div>
        {hwManualOpen && (
          <form
            onSubmit={handleAddHomeworkManual}
            className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-2"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500">
                  宿題名 / 内容 <span className="text-rose-500">*</span>
                </span>
                <input
                  type="text"
                  required
                  value={hwTitle}
                  onChange={(e) => {
                    setHwTitle(e.target.value);
                    if (hwError) setHwError(null);
                  }}
                  placeholder="例: WIDE P.40〜42"
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500">
                  教科（任意）
                </span>
                <select
                  value={hwSubjectName}
                  onChange={(e) =>
                    setHwSubjectName(e.target.value as MasterSubject | "")
                  }
                  className="w-full px-2 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                >
                  <option value="">未選択（その他）</option>
                  {MASTER_SUBJECTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 block">
                  提出期限 <span className="text-rose-500">*</span>
                </span>
                <DeadlineInput
                  dueDate={hwDueDate}
                  linkedEventId={hwLinkedEventId}
                  events={events}
                  breaks={breaks}
                  required
                  onChange={(next) => {
                    setHwDueDate(next.dueDate);
                    setHwLinkedEventId(next.linkedEventId);
                    if (hwError) setHwError(null);
                  }}
                />
              </div>
              <label className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500">
                  メモ（任意）
                </span>
                <input
                  type="text"
                  value={hwMemo}
                  onChange={(e) => setHwMemo(e.target.value)}
                  placeholder="例: 偶数番号のみ"
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                />
              </label>
            </div>
            {activeEvents.length > 0 && (
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 block">
                  関連イベント（任意・締切日とは独立）
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {activeEvents.map((ev) => {
                    const selected = hwEventIds.includes(ev.id);
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => toggleHwEventId(ev.id, false)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
                          selected
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-white dark:bg-[#121622] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                        }`}
                      >
                        {ev.title}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <EstimatedMinutesInput value={hwEst} onChange={setHwEst} />
            {hwError && (
              <p className="text-[11px] font-bold text-rose-500">{hwError}</p>
            )}
            <div className="flex justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={resetManualHw}
                className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-[11px] font-bold cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer"
              >
                追加
              </button>
            </div>
          </form>
        )}
        {homeworks.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-2">
            登録されている宿題はありません
          </p>
        ) : (
          <div className="space-y-2">
            {homeworkGroups.map((group) => {
              const isOpen = Boolean(expandedHwSubjects[group.key]);
              const allDone = group.doneCount === group.items.length;
              return (
                <div
                  key={group.key}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => toggleHwSubject(group.key)}
                    aria-expanded={isOpen}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-[#181d2c] hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-black truncate">
                        {group.label}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${allDone ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400"}`}
                      >
                        {group.doneCount} / {group.items.length}件
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-[10px] font-bold text-slate-500">
                      <span>計 {group.totalMinutes}分</span>
                      <i
                        className={`fa-solid ${isOpen ? "fa-chevron-up" : "fa-chevron-down"} text-[10px]`}
                      ></i>
                    </div>
                  </button>
                  {isOpen && (
                    <ul className="p-2 space-y-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#121622]">
                      {group.items.map((h) => {
                        const linkedEv = h.linkedEventId
                          ? eventMap.get(h.linkedEventId)
                          : null;
                        if (editingHwId === h.id) {
                          return (
                            <li
                              key={h.id}
                              className="p-3 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-indigo-400/50"
                            >
                              <form
                                onSubmit={(e) => saveEditHomework(e, h.id)}
                                className="space-y-2"
                              >
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  <input
                                    type="text"
                                    required
                                    value={editHwTitle}
                                    onChange={(e) =>
                                      setEditHwTitle(e.target.value)
                                    }
                                    placeholder="タイトル"
                                    className="px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                                  />
                                  <input
                                    type="text"
                                    value={editHwRange}
                                    onChange={(e) =>
                                      setEditHwRange(e.target.value)
                                    }
                                    placeholder="範囲・メモ"
                                    className="px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                                  />
                                </div>
                                <DeadlineInput
                                  dueDate={editHwDueDate}
                                  linkedEventId={editHwLinkedEventId}
                                  events={events}
                                  breaks={breaks}
                                  required
                                  compact
                                  onChange={(next) => {
                                    setEditHwDueDate(next.dueDate);
                                    setEditHwLinkedEventId(next.linkedEventId);
                                  }}
                                />
                                {activeEvents.length > 0 && (
                                  <div className="space-y-1">
                                    <span className="text-[10px] font-bold text-slate-500 block">
                                      関連イベント（任意・締切日とは独立）
                                    </span>
                                    <div className="flex flex-wrap gap-1">
                                      {activeEvents.map((ev) => {
                                        const selected =
                                          editHwEventIds.includes(ev.id);
                                        return (
                                          <button
                                            key={ev.id}
                                            type="button"
                                            onClick={() =>
                                              toggleHwEventId(ev.id, true)
                                            }
                                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
                                              selected
                                                ? "bg-indigo-600 text-white border-indigo-600"
                                                : "bg-white dark:bg-[#121622] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                                            }`}
                                          >
                                            {ev.title}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <EstimatedMinutesInput
                                    value={editHwEst}
                                    onChange={setEditHwEst}
                                    compact
                                  />
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditingHwId(null)}
                                      className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[11px] font-bold cursor-pointer"
                                    >
                                      キャンセル
                                    </button>
                                    <button
                                      type="submit"
                                      className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      保存
                                    </button>
                                  </div>
                                </div>
                              </form>
                            </li>
                          );
                        }
                        return (
                          <li
                            key={h.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
                          >
                            <button
                              type="button"
                              onClick={() => toggleHomeworkDone(h.id)}
                              title={
                                h.isDone
                                  ? "宿題を未完了に戻す（宿題管理用）"
                                  : "宿題を完了にする（宿題管理用・振り返り入力なし）"
                              }
                              aria-label={
                                h.isDone
                                  ? `${h.title}を未完了に戻す（宿題管理用）`
                                  : `${h.title}を完了にする（宿題管理用）`
                              }
                              className="flex items-start gap-2 flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <i
                                className={`fa-solid mt-0.5 ${h.isDone ? "fa-circle-check text-emerald-500" : "fa-regular fa-circle text-slate-400"}`}
                              ></i>
                              <div className="min-w-0">
                                <div
                                  className={`text-xs font-bold truncate ${h.isDone ? "line-through text-slate-400" : ""}`}
                                >
                                  {h.title}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  {SUBJECTS[h.subject]}
                                  {h.rangeText
                                    ? `・${h.rangeText}`
                                    : ""}・締切 {h.dueDate}
                                  {linkedEv ? `（${linkedEv.title}）` : ""}・
                                  {h.estimatedMinutes}分
                                </div>
                                {h.eventIds && h.eventIds.length > 0 && (
                                  <div className="flex flex-wrap gap-1 mt-1">
                                    {h.eventIds.map((eid) => {
                                      const ev = eventMap.get(eid);
                                      if (!ev) return null;
                                      return (
                                        <span
                                          key={eid}
                                          className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-indigo-500/15 text-indigo-600 dark:text-indigo-400"
                                        >
                                          {ev.title}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </button>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditHomework(h)}
                                className="p-1 text-slate-400 hover:text-indigo-500 cursor-pointer"
                                aria-label="宿題を編集"
                              >
                                <i className="fa-solid fa-pen text-xs"></i>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (
                                    window.confirm(
                                      `宿題「${h.title}」を削除しますか？`,
                                    )
                                  )
                                    deleteHomework(h.id);
                                }}
                                className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                                aria-label="宿題を削除"
                              >
                                <i className="fa-solid fa-trash text-xs"></i>
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-book-medical text-indigo-500"></i>
            教材を登録
          </h2>
          <button
            type="button"
            onClick={() => setExamModalOpen(true)}
            className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-black cursor-pointer flex items-center gap-1"
          >
            <i className="fa-solid fa-table-list"></i>考査範囲表から追加
          </button>
        </div>
        <form onSubmit={handleAdd} className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-slate-500">
                教材名 <span className="text-rose-500">*</span>
              </span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例: 4STEP、リードLight"
                className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-slate-500">
                教科 <span className="text-rose-500">*</span>
              </span>
              <select
                value={subjectName}
                onChange={(e) =>
                  setSubjectName(e.target.value as MasterSubject)
                }
                className="w-full px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              >
                {MASTER_SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-slate-500">
                総量（任意）
              </span>
              <input
                type="number"
                min={0}
                value={totalAmount}
                onChange={(e) => setTotalAmount(e.target.value)}
                placeholder="未入力可"
                className="w-full px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-slate-500">
                単位（任意）
              </span>
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as MaterialUnit)}
                className="w-full px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              >
                {(Object.keys(UNITS) as MaterialUnit[]).map((k) => (
                  <option key={k} value={k}>
                    {UNITS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[10px] font-bold text-slate-500">
                優先度
              </span>
              <select
                value={matPriority}
                onChange={(e) =>
                  setMatPriority(e.target.value as Material["priority"])
                }
                aria-label="教材の優先度"
                className="w-full px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
              >
                {PRIORITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button
            type="submit"
            className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
          >
            追加
          </button>
        </form>
      </section>

      {materials.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500">
          登録されている教材はまだありません
        </div>
      ) : (
        materials.map((m) => {
          const { pct, label: progressLabel } = getMaterialProgress(m);
          const examCount = m.sections.filter((s) => s.isExamScope).length;
          const miniGoalCount = m.sections.filter((s) => s.isMiniGoal).length;
          const paceFactor = m.paceFactor ?? PLANNER_DEFAULTS.initialPaceFactor;
          const isPaceModified =
            Math.abs(paceFactor - PLANNER_DEFAULTS.initialPaceFactor) >= 0.001;
          const open = expandedId === m.id;
          // 単元追加フォームの入力内容に対するリアルタイム適用計算（計画エンジンと同一ロジック）
          const draftEffDuration = open
            ? computeSectionEffectiveDuration(m, {
                rangeText: secRange.trim() || undefined,
                startUnit: 0,
                endUnit: 0,
                minutesPerUnit: secEst.minutesPerUnit,
                estimatedMinutes: Math.max(
                  1,
                  Number(secEst.estimatedMinutes) || 30,
                ),
                durationFactor:
                  Math.abs(secDurationFactor - 1.0) > 0.001
                    ? secDurationFactor
                    : undefined,
              })
            : null;
          const draftPreviewText = (() => {
            if (!draftEffDuration) return "";
            const matUnitLabel = UNITS[m.unit];
            const factorPct = Math.round(draftEffDuration.durationFactor * 100);
            const hasCustomPace =
              Math.abs(draftEffDuration.paceFactor - 1.0) >= 0.001;
            const paceSuffix = hasCustomPace
              ? ` × ペース${draftEffDuration.paceFactor.toFixed(2)}x`
              : "";
            if (draftEffDuration.hasRange) {
              const defaultTag = draftEffDuration.isUsingMaterialDefault
                ? "（教材既定）"
                : "";
              const chunkNote =
                draftEffDuration.numChunks > 1
                  ? `（${draftEffDuration.numChunks}回分割/5分切上）`
                  : Math.abs(
                        draftEffDuration.totalMinutes -
                          draftEffDuration.rawTotalMinutes,
                      ) >= 0.01
                    ? "（5分切上）"
                    : "";
              return `→ 新規追加の目安: ${draftEffDuration.unitCount}${matUnitLabel} × ${draftEffDuration.minutesPerUnit}分/${matUnitLabel}${defaultTag} × ${factorPct}%${paceSuffix} = 計${draftEffDuration.totalMinutes}分${chunkNote}`;
            }
            if (factorPct === 100 && !hasCustomPace) {
              return draftEffDuration.baseMinutes ===
                draftEffDuration.totalMinutes
                ? `→ 新規追加の目安: 単元合計 ${draftEffDuration.totalMinutes}分`
                : `→ 新規追加の目安: 単元合計 ${draftEffDuration.baseMinutes}分（${draftEffDuration.numChunks > 1 ? `${draftEffDuration.numChunks}回分割/` : ""}5分切上後 計${draftEffDuration.totalMinutes}分）`;
            }
            return `→ 新規追加の目安: 単元合計 ${draftEffDuration.baseMinutes}分 × ${factorPct}%${paceSuffix} = 計${draftEffDuration.totalMinutes}分${draftEffDuration.numChunks > 1 ? `（${draftEffDuration.numChunks}回分割/5分切上）` : ""}`;
          })();
          return (
            <div
              key={m.id}
              className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-2"
            >
              <div className="flex justify-between items-start gap-2">
                <div className="min-w-0 flex-1">
                  {editingMatId === m.id ? (
                    <div className="space-y-2 bg-slate-50 dark:bg-[#181d2c] p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold text-slate-500">
                            教材名
                          </span>
                          <input
                            type="text"
                            value={editMatName}
                            onChange={(e) => setEditMatName(e.target.value)}
                            className="w-full px-2.5 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold text-slate-500">
                            教科
                          </span>
                          <select
                            value={editMatSubjectName}
                            onChange={(e) =>
                              setEditMatSubjectName(
                                e.target.value as MasterSubject,
                              )
                            }
                            className="w-full px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                          >
                            {MASTER_SUBJECTS.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-[10px] font-bold text-slate-500">
                            優先度（厳選モードは「高」を保持）
                          </span>
                          <select
                            value={editMatPriority}
                            onChange={(e) =>
                              setEditMatPriority(
                                e.target.value as Material["priority"],
                              )
                            }
                            aria-label="優先度を編集"
                            className="w-full px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                          >
                            {PRIORITY_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      {activeEvents.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-slate-500 block">
                            対象イベント（未選択ならデフォルト締切）
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {activeEvents.map((ev) => {
                              const selected = editMatEventIds.includes(ev.id);
                              return (
                                <button
                                  key={ev.id}
                                  type="button"
                                  onClick={() =>
                                    setEditMatEventIds((prev) =>
                                      prev.includes(ev.id)
                                        ? prev.filter((id) => id !== ev.id)
                                        : [...prev, ev.id],
                                    )
                                  }
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
                                    selected
                                      ? "bg-indigo-600 text-white border-indigo-600"
                                      : "bg-white dark:bg-[#121622] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                                  }`}
                                >
                                  {ev.title}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                      <div className="flex justify-end gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setEditingMatId(null)}
                          className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-[11px] font-bold cursor-pointer"
                        >
                          キャンセル
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!editMatName.trim()) return;
                            updateMaterial(m.id, {
                              name: editMatName.trim(),
                              subjectName: editMatSubjectName,
                              subject: toSubjectCategory(editMatSubjectName),
                              priority: editMatPriority,
                              eventIds: editMatEventIds,
                              updatedAt: Date.now(),
                            });
                            setEditingMatId(null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer"
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-500">
                          {getDisplaySubjectName(m.subject, m.subjectName)}
                        </span>
                        {(() => {
                          const pOpt =
                            PRIORITY_OPTIONS.find(
                              (opt) => opt.value === m.priority,
                            ) ?? PRIORITY_OPTIONS[1];
                          return (
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${pOpt.badgeClass}`}
                            >
                              優先度: {pOpt.label}
                            </span>
                          );
                        })()}
                        {m.eventIds &&
                          m.eventIds.length > 0 &&
                          m.eventIds.map((eid) => {
                            const ev = eventMap.get(eid);
                            if (!ev) return null;
                            return (
                              <span
                                key={eid}
                                className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 dark:text-indigo-400"
                              >
                                {ev.title}
                              </span>
                            );
                          })}
                        {examCount > 0 && (
                          <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-600 dark:text-amber-400">
                            考査範囲 {examCount}
                          </span>
                        )}
                        {miniGoalCount > 0 && (
                          <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-600 dark:text-teal-400">
                            ミニ目標 {miniGoalCount}件
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isPaceModified
                              ? "bg-violet-500/15 text-violet-600 dark:text-violet-400"
                              : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                          }`}
                        >
                          ペース補正: {paceFactor.toFixed(2)}x
                        </span>
                        {isPaceModified && (
                          <button
                            type="button"
                            onClick={() =>
                              updateMaterial(m.id, {
                                paceFactor: PLANNER_DEFAULTS.initialPaceFactor,
                              })
                            }
                            className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-violet-500/15 text-slate-600 dark:text-slate-300 hover:text-violet-600 dark:hover:text-violet-400 border border-slate-200 dark:border-slate-700 cursor-pointer transition-colors"
                          >
                            1.0に戻す
                          </button>
                        )}
                      </div>
                      <h3 className="text-sm font-black mt-1 truncate">
                        {m.name}
                      </h3>
                    </>
                  )}
                </div>
                <div className="flex gap-1 shrink-0">
                  {editingMatId !== m.id && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMatId(m.id);
                        setEditMatName(m.name);
                        setEditMatSubjectName(
                          (m.subjectName as MasterSubject) ||
                            MASTER_SUBJECTS[0],
                        );
                        setEditMatPriority(m.priority);
                        setEditMatEventIds(m.eventIds ?? []);
                      }}
                      className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold cursor-pointer text-slate-700 dark:text-slate-200"
                      title="教材名や教科を編集"
                    >
                      編集
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setExpandedId(open ? null : m.id)}
                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold cursor-pointer"
                  >
                    {open ? "閉じる" : `単元(${m.sections.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          `教材「${m.name}」とその単元（${m.sections.length}件）を削除しますか？`,
                        )
                      )
                        deleteMaterial(m.id);
                    }}
                    className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                  >
                    <i className="fa-solid fa-trash text-xs"></i>
                  </button>
                </div>
              </div>
              <div className="flex justify-between text-[11px] text-slate-500 font-bold">
                <span>{progressLabel}</span>
                <span>{pct === null ? "—" : `${pct}%`}</span>
              </div>
              {pct !== null && (
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-indigo-500"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
              {open && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={secTitle}
                        onChange={(e) => setSecTitle(e.target.value)}
                        placeholder="単元名（例: 微分）"
                        className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                      />
                      <input
                        type="text"
                        value={secRange}
                        onChange={(e) => setSecRange(e.target.value)}
                        placeholder="範囲（例: P.100〜112）"
                        className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row gap-1.5 flex-wrap">
                      <select
                        value={secLinkedHomeworkId}
                        onChange={(e) => {
                          const v = e.target.value;
                          setSecLinkedHomeworkId(v);
                          if (!v) {
                            setSecLinkMode("pair_ratio");
                            setSecPairRatio(1);
                          }
                        }}
                        title="セットで進める宿題"
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        <option value="">セットで進める宿題（なし）</option>
                        {homeworks.map((hw) => (
                          <option key={hw.id} value={hw.id}>
                            宿題: {hw.title}
                          </option>
                        ))}
                      </select>
                      {secLinkedHomeworkId && (
                        <>
                          <select
                            value={secLinkMode}
                            onChange={(e) => {
                              const nextMode: LinkMode =
                                e.target.value === "frontload_before_homework"
                                  ? "frontload_before_homework"
                                  : "pair_ratio";
                              setSecLinkMode(nextMode);
                            }}
                            title="宿題リンク時の配分モード"
                            aria-label="配分モード"
                            className="sm:w-44 shrink-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-indigo-400/60 text-slate-700 dark:text-slate-200"
                          >
                            <option value="pair_ratio">
                              同日セット（比率固定）
                            </option>
                            <option value="frontload_before_homework">
                              宿題前に前倒し配置
                            </option>
                          </select>
                          {secLinkMode === "pair_ratio" && (
                            <select
                              value={secPairRatio}
                              onChange={(e) => {
                                const n = Number(e.target.value);
                                setSecPairRatio(n === 2 || n === 3 ? n : 1);
                              }}
                              title="同日セットのタスク（チャンク）数比：宿題1回に対してこの教材を同日に何回並べるか（容量不足の日は1:1へ自動縮小）"
                              aria-label="セット比率"
                              className="sm:w-48 shrink-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-indigo-400/60 text-slate-700 dark:text-slate-200"
                            >
                              <option value={1}>
                                比率 1:1（宿題1回:教材1回）
                              </option>
                              <option value={2}>
                                比率 1:2（宿題1回:教材2回）
                              </option>
                              <option value={3}>
                                比率 1:3（宿題1回:教材3回）
                              </option>
                            </select>
                          )}
                        </>
                      )}
                      <select
                        value={secDurationFactor}
                        onChange={(e) =>
                          setSecDurationFactor(Number(e.target.value) || 1.0)
                        }
                        title="チャンク所要時間の係数（元データの合計時間は変更しません）"
                        aria-label="時間係数"
                        className="sm:w-44 shrink-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        {DURATION_FACTOR_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={secDependsOnSectionId}
                        onChange={(e) =>
                          setSecDependsOnSectionId(e.target.value)
                        }
                        title="前提単元（この単元の全チャンクが終わってから開始）"
                        aria-label="前提単元"
                        className="sm:w-52 shrink-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        <option value="">前提単元: なし</option>
                        {m.sections.map((otherSec) => (
                          <option key={otherSec.id} value={otherSec.id}>
                            前提: {otherSec.title}
                          </option>
                        ))}
                      </select>
                      <select
                        value={secRound}
                        onChange={(e) =>
                          setSecRound(
                            e.target.value ? Number(e.target.value) : "",
                          )
                        }
                        title="周数（任意・表示用）"
                        aria-label="周数"
                        className="sm:w-28 shrink-0 px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        <option value="">周数: なし</option>
                        {[1, 2, 3, 4, 5].map((r) => (
                          <option key={r} value={r}>
                            {r}周目
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={secMemo}
                        onChange={(e) => setSecMemo(e.target.value)}
                        placeholder="メモ（例: 丸印のみ）"
                        className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                      />
                      <label className="flex items-center gap-1 text-[11px] font-bold cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={secExam}
                          onChange={(e) => setSecExam(e.target.checked)}
                          className="accent-amber-500 cursor-pointer"
                        />
                        考査範囲
                      </label>
                      <label className="flex items-center gap-1 text-[11px] font-bold cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={secMiniGoal}
                          onChange={(e) => setSecMiniGoal(e.target.checked)}
                          className="accent-teal-500 cursor-pointer"
                        />
                        ミニ目標
                      </label>
                      {secMiniGoal && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={secMiniGoalMode}
                            onChange={(e) => {
                              const v = e.target.value;
                              setSecMiniGoalMode(v);
                              if (v !== "__manual__") setSecMiniGoalDate("");
                            }}
                            title="ミニ目標の期限"
                            className="px-2 py-1 text-[11px] rounded-lg bg-white dark:bg-[#121622] border border-teal-400/60"
                          >
                            <option value="">
                              未指定（直近イベントに自動追従）
                            </option>
                            {activeEvents.map((ev) => (
                              <option key={ev.id} value={ev.id}>
                                {ev.title} ({ev.targetDate})
                              </option>
                            ))}
                            <option value="__manual__">日付を手入力</option>
                          </select>
                          {secMiniGoalMode === "__manual__" && (
                            <input
                              type="date"
                              value={secMiniGoalDate}
                              onChange={(e) =>
                                setSecMiniGoalDate(e.target.value)
                              }
                              title="ミニ目標の目標日（任意）"
                              className="px-2 py-1 text-[11px] rounded-lg bg-white dark:bg-[#121622] border border-teal-400/60"
                            />
                          )}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (!secTitle.trim() && !secRange.trim()) return;
                          const isManual = secMiniGoalMode === "__manual__";
                          addMaterialSection(m.id, {
                            title: secTitle.trim() || secRange.trim(),
                            startUnit: 0,
                            endUnit: 0,
                            rangeText: secRange.trim() || undefined,
                            memo: secMemo.trim() || undefined,
                            category: secLinkedHomeworkId
                              ? "paired_input"
                              : undefined,
                            linkedHomeworkId: secLinkedHomeworkId || undefined,
                            linkMode: secLinkedHomeworkId
                              ? secLinkMode
                              : undefined,
                            pairRatio:
                              secLinkedHomeworkId &&
                              secLinkMode === "pair_ratio"
                                ? secPairRatio
                                : undefined,
                            isExamScope: secExam,
                            isMiniGoal: secMiniGoal,
                            miniGoalEventId:
                              secMiniGoal && !isManual && secMiniGoalMode
                                ? secMiniGoalMode
                                : undefined,
                            miniGoalTargetDate:
                              secMiniGoal && isManual && secMiniGoalDate.trim()
                                ? secMiniGoalDate.trim()
                                : undefined,
                            estimatedMinutes: Math.max(
                              1,
                              Number(secEst.estimatedMinutes) || 30,
                            ),
                            durationFactor:
                              Math.abs(secDurationFactor - 1.0) > 0.001
                                ? secDurationFactor
                                : undefined,
                            dependsOnSectionId:
                              secDependsOnSectionId || undefined,
                            round:
                              typeof secRound === "number" && secRound >= 1
                                ? secRound
                                : undefined,
                            unitCount: secEst.unitCount,
                            unitLabel: secEst.unitLabel,
                            minutesPerUnit: secEst.minutesPerUnit,
                            eventIds: [],
                            updatedAt: Date.now(),
                          });
                          setSecTitle("");
                          setSecRange("");
                          setSecMemo("");
                          setSecLinkedHomeworkId("");
                          setSecLinkMode("pair_ratio");
                          setSecPairRatio(1);
                          setSecDependsOnSectionId("");
                          setSecRound("");
                          setSecDurationFactor(1.0);
                          setSecMiniGoal(false);
                          setSecMiniGoalMode("");
                          setSecMiniGoalDate("");
                          setSecEst({ estimatedMinutes: 30 });
                        }}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                      >
                        追加
                      </button>
                    </div>
                    <EstimatedMinutesInput
                      value={secEst}
                      onChange={setSecEst}
                      compact
                      label="単元合計目安"
                      activeMode={
                        draftEffDuration?.hasRange ? "perUnit" : "total"
                      }
                      defaultMinutesPerUnit={m.minutesPerUnit}
                    />
                    {draftPreviewText && (
                      <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                        {draftPreviewText}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setTocMaterialId(m.id)}
                    className="w-full py-1.5 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <i className="fa-solid fa-camera"></i>
                    目次画像から単元を読み込む
                  </button>
                  {m.sections.map((s) => {
                    const updatedLabel = fmtDate(
                      s.updatedAt ?? s.lastStudiedAt,
                    );
                    const rangeLabel = fmtSectionRange(s);
                    const linkedMiniGoalEvent = s.miniGoalEventId
                      ? eventMap.get(s.miniGoalEventId)
                      : undefined;
                    const miniGoalSelectValue = linkedMiniGoalEvent
                      ? linkedMiniGoalEvent.id
                      : manualDateSecIds[s.id] || s.miniGoalTargetDate
                        ? "__manual__"
                        : "";
                    const miniGoalBadgeLabel =
                      linkedMiniGoalEvent?.title || s.miniGoalTargetDate || "";
                    const isInheritingMatEvents =
                      (s.eventIds ?? []).length === 0 &&
                      (m.eventIds ?? []).length > 0;
                    const hasMiniGoalDeadline = Boolean(
                      s.miniGoalEventId || s.miniGoalTargetDate?.trim(),
                    );
                    const isMiniGoalDeadlineOverriddenByExam = Boolean(
                      s.isExamScope && s.isMiniGoal,
                    );
                    const isEventDeadlineOverriddenByMiniGoal = Boolean(
                      !s.isExamScope && s.isMiniGoal && hasMiniGoalDeadline,
                    );
                    const durationFactorBadge = formatDurationFactorBadge(
                      s.durationFactor,
                    );
                    const effDuration = computeSectionEffectiveDuration(m, s);
                    const unitLabel = UNITS[m.unit];
                    const timeDraftValue =
                      s.id in secTimeDrafts
                        ? secTimeDrafts[s.id]
                        : effDuration.hasRange
                          ? s.minutesPerUnit !== undefined
                            ? String(s.minutesPerUnit)
                            : ""
                          : s.estimatedMinutes !== undefined
                            ? String(s.estimatedMinutes)
                            : "";
                    const isRounded =
                      Math.abs(
                        effDuration.totalMinutes - effDuration.rawTotalMinutes,
                      ) >= 0.01;
                    const chunkRoundNote =
                      effDuration.numChunks > 1
                        ? `・${effDuration.numChunks}回分割/5分切上`
                        : isRounded
                          ? "・5分切上"
                          : "";
                    const appliedTimeLabel = effDuration.hasRange
                      ? `適用中: ${effDuration.effectivePerUnit}分/${unitLabel}（計${effDuration.totalMinutes}分${chunkRoundNote}）`
                      : `適用中: 計${effDuration.totalMinutes}分${chunkRoundNote ? `（${chunkRoundNote.slice(1)}）` : ""}`;
                    return (
                      <div
                        key={s.id}
                        className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-[#181d2c] border ${s.isExamScope ? "border-amber-400/60" : s.isMiniGoal ? "border-teal-400/60" : "border-transparent"}`}
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {editingInfoSecId === s.id ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const t = editSecInfoTitle.trim();
                                  if (!t) return;
                                  updateMaterialSection(m.id, s.id, {
                                    title: t,
                                    memo: editSecInfoMemo.trim() || undefined,
                                    updatedAt: Date.now(),
                                  });
                                  setEditingInfoSecId(null);
                                }}
                                className="flex items-center gap-1 flex-wrap w-full"
                              >
                                <input
                                  type="text"
                                  value={editSecInfoTitle}
                                  onChange={(e) =>
                                    setEditSecInfoTitle(e.target.value)
                                  }
                                  placeholder="単元名"
                                  aria-label="単元名"
                                  autoFocus
                                  className="flex-1 min-w-[120px] px-2 py-0.5 text-[11px] rounded bg-white dark:bg-[#121622] border border-indigo-400 text-slate-800 dark:text-slate-100"
                                />
                                <input
                                  type="text"
                                  value={editSecInfoMemo}
                                  onChange={(e) =>
                                    setEditSecInfoMemo(e.target.value)
                                  }
                                  placeholder="メモ（任意）"
                                  aria-label="メモ"
                                  className="flex-1 min-w-[100px] px-2 py-0.5 text-[11px] rounded bg-white dark:bg-[#121622] border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100"
                                />
                                <button
                                  type="submit"
                                  className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  保存
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingInfoSecId(null)}
                                  className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold cursor-pointer"
                                >
                                  キャンセル
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingInfoSecId(s.id);
                                  setEditSecInfoTitle(s.title);
                                  setEditSecInfoMemo(s.memo ?? "");
                                }}
                                title="単元名・メモを編集"
                                className="text-xs font-bold break-words text-left cursor-pointer hover:text-indigo-500 inline-flex items-center gap-1"
                              >
                                {s.title}
                                <i className="fa-solid fa-pen text-[8px] opacity-50"></i>
                              </button>
                            )}
                            {editingRangeSecId === s.id ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  saveSectionRange(m.id, s);
                                }}
                                className="inline-flex items-center gap-1 flex-wrap"
                              >
                                <input
                                  type="text"
                                  value={editSecRangeText}
                                  onChange={(e) =>
                                    setEditSecRangeText(e.target.value)
                                  }
                                  placeholder="範囲（例: P.100〜112）"
                                  aria-label={`${s.title}の範囲`}
                                  autoFocus
                                  className="w-36 px-2 py-0.5 text-[11px] rounded bg-white dark:bg-[#121622] border border-indigo-400 text-slate-800 dark:text-slate-100"
                                />
                                <button
                                  type="submit"
                                  className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  保存
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingRangeSecId(null)}
                                  className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-[10px] font-bold cursor-pointer"
                                >
                                  キャンセル
                                </button>
                              </form>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingRangeSecId(s.id);
                                  setEditSecRangeText(rangeLabel);
                                }}
                                title="範囲を編集"
                                aria-label={`${s.title}の範囲を編集`}
                                className={
                                  rangeLabel
                                    ? "inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 hover:bg-indigo-500/15 hover:text-indigo-600 dark:hover:text-indigo-300 shrink-0 cursor-pointer transition-colors"
                                    : "inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-indigo-500/15 hover:text-indigo-600 dark:hover:text-indigo-300 border border-dashed border-slate-300 dark:border-slate-700 shrink-0 cursor-pointer transition-colors"
                                }
                              >
                                <span>{rangeLabel || "＋範囲"}</span>
                                <i className="fa-solid fa-pen text-[8px] opacity-70"></i>
                              </button>
                            )}
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0"
                              title={
                                effDuration.hasRange
                                  ? `単純計${effDuration.rawTotalMinutes}分（${effDuration.unitCount}${unitLabel} × ${effDuration.minutesPerUnit}分/${unitLabel}${effDuration.isUsingMaterialDefault ? "［教材既定］" : ""} × 係数${Math.round(effDuration.durationFactor * 100)}%${Math.abs(effDuration.paceFactor - 1.0) >= 0.001 ? ` × ペース${effDuration.paceFactor.toFixed(2)}x` : ""}）→ ${effDuration.numChunks}回分割・各回5分単位切上で計${effDuration.totalMinutes}分`
                                  : `単純計${effDuration.rawTotalMinutes}分（基準${effDuration.baseMinutes}分 × 係数${Math.round(effDuration.durationFactor * 100)}%${Math.abs(effDuration.paceFactor - 1.0) >= 0.001 ? ` × ペース${effDuration.paceFactor.toFixed(2)}x` : ""}）→ ${effDuration.numChunks}回分割・各回5分単位切上で計${effDuration.totalMinutes}分`
                              }
                            >
                              {appliedTimeLabel}
                            </span>
                            {durationFactorBadge && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-600 dark:text-sky-400 shrink-0">
                                {durationFactorBadge}
                              </span>
                            )}
                            {s.isExamScope && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 shrink-0">
                                考査範囲
                              </span>
                            )}
                            {s.isMiniGoal && (
                              <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-teal-500/20 text-teal-600 dark:text-teal-400 shrink-0">
                                ミニ目標
                                {miniGoalBadgeLabel
                                  ? ` ${miniGoalBadgeLabel}`
                                  : ""}
                              </span>
                            )}
                          </div>
                          {activeEvents.length > 0 && (
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="text-[10px] font-bold text-slate-500 shrink-0">
                                対象イベント:
                              </span>
                              {isInheritingMatEvents && (
                                <span className="text-[9px] text-indigo-500/80 dark:text-indigo-300/80 shrink-0">
                                  （教材設定を継承中）
                                </span>
                              )}
                              {activeEvents.map((ev) => {
                                const selected = (s.eventIds ?? []).includes(
                                  ev.id,
                                );
                                return (
                                  <button
                                    key={ev.id}
                                    type="button"
                                    onClick={() => {
                                      const prev = s.eventIds ?? [];
                                      const next = prev.includes(ev.id)
                                        ? prev.filter((id) => id !== ev.id)
                                        : [...prev, ev.id];
                                      updateMaterialSection(m.id, s.id, {
                                        eventIds: next,
                                        updatedAt: Date.now(),
                                      });
                                    }}
                                    className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold border transition-colors cursor-pointer ${
                                      selected
                                        ? "bg-indigo-600 text-white border-indigo-600"
                                        : "bg-white dark:bg-[#121622] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:border-indigo-400"
                                    }`}
                                  >
                                    {ev.title}
                                  </button>
                                );
                              })}
                              {isEventDeadlineOverriddenByMiniGoal && (
                                <span className="text-[9px] text-teal-600/90 dark:text-teal-300/90 basis-full sm:basis-auto break-words">
                                  ※締切はミニ目標を優先（イベントは英検/模試の種別判定に使用）
                                </span>
                              )}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 flex items-center gap-2 flex-wrap">
                            <label className="flex items-center gap-1 font-bold text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={Boolean(s.isExamScope)}
                                onChange={(e) =>
                                  updateMaterialSection(m.id, s.id, {
                                    isExamScope: e.target.checked,
                                    updatedAt: Date.now(),
                                  })
                                }
                                title="考査範囲フラグ"
                                className="accent-amber-500 cursor-pointer shrink-0"
                              />
                              考査範囲
                            </label>
                            <label className="flex items-center gap-1 font-bold text-slate-600 dark:text-slate-300 cursor-pointer shrink-0">
                              <input
                                type="checkbox"
                                checked={Boolean(s.isMiniGoal)}
                                onChange={(e) =>
                                  updateMaterialSection(m.id, s.id, {
                                    isMiniGoal: e.target.checked,
                                    updatedAt: Date.now(),
                                  })
                                }
                                title="ミニ目標フラグ"
                                className="accent-teal-500 cursor-pointer shrink-0"
                              />
                              ミニ目標
                            </label>
                            {s.isMiniGoal && (
                              <>
                                <select
                                  value={miniGoalSelectValue}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    if (v === "__manual__") {
                                      setManualDateSecIds((prev) => ({
                                        ...prev,
                                        [s.id]: true,
                                      }));
                                      updateMaterialSection(m.id, s.id, {
                                        miniGoalEventId: undefined,
                                        updatedAt: Date.now(),
                                      });
                                    } else if (v === "") {
                                      setManualDateSecIds((prev) => {
                                        const next = { ...prev };
                                        delete next[s.id];
                                        return next;
                                      });
                                      updateMaterialSection(m.id, s.id, {
                                        miniGoalEventId: undefined,
                                        miniGoalTargetDate: undefined,
                                        updatedAt: Date.now(),
                                      });
                                    } else {
                                      setManualDateSecIds((prev) => {
                                        const next = { ...prev };
                                        delete next[s.id];
                                        return next;
                                      });
                                      updateMaterialSection(m.id, s.id, {
                                        miniGoalEventId: v,
                                        miniGoalTargetDate: undefined,
                                        updatedAt: Date.now(),
                                      });
                                    }
                                  }}
                                  title="ミニ目標の期限"
                                  disabled={isMiniGoalDeadlineOverriddenByExam}
                                  className={`max-w-full min-w-0 px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-teal-400/60 text-slate-700 dark:text-slate-200 ${
                                    isMiniGoalDeadlineOverriddenByExam
                                      ? "opacity-50 cursor-not-allowed"
                                      : ""
                                  }`}
                                >
                                  <option value="">
                                    未指定（直近イベントに自動追従）
                                  </option>
                                  {activeEvents.map((ev) => (
                                    <option key={ev.id} value={ev.id}>
                                      {ev.title} ({ev.targetDate})
                                    </option>
                                  ))}
                                  <option value="__manual__">
                                    日付を手入力
                                  </option>
                                </select>
                                {miniGoalSelectValue === "__manual__" && (
                                  <input
                                    type="date"
                                    value={s.miniGoalTargetDate ?? ""}
                                    disabled={isMiniGoalDeadlineOverriddenByExam}
                                    onChange={(e) =>
                                      updateMaterialSection(m.id, s.id, {
                                        miniGoalTargetDate:
                                          e.target.value.trim() || undefined,
                                        updatedAt: Date.now(),
                                      })
                                    }
                                    title="ミニ目標の目標日（任意）"
                                    className={`max-w-full px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-teal-400/60 text-slate-700 dark:text-slate-200 ${
                                      isMiniGoalDeadlineOverriddenByExam
                                        ? "opacity-50 cursor-not-allowed"
                                        : ""
                                    }`}
                                  />
                                )}
                                {isMiniGoalDeadlineOverriddenByExam && (
                                  <span className="text-[9px] text-amber-600/90 dark:text-amber-300/90 basis-full sm:basis-auto">
                                    ※締切は対象イベントを優先
                                  </span>
                                )}
                              </>
                            )}
                            {s.memo && (
                              <span className="break-words">{s.memo}</span>
                            )}
                            <select
                              value={s.linkedHomeworkId ?? ""}
                              onChange={(e) => {
                                const v = e.target.value;
                                updateMaterialSection(m.id, s.id, {
                                  linkedHomeworkId: v || undefined,
                                  category: v ? "paired_input" : undefined,
                                  linkMode: v
                                    ? (s.linkMode ?? "pair_ratio")
                                    : undefined,
                                  pairRatio: v ? (s.pairRatio ?? 1) : undefined,
                                  updatedAt: Date.now(),
                                });
                              }}
                              title="セットで進める宿題"
                              className="max-w-full min-w-0 px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-indigo-400/60 text-slate-700 dark:text-slate-200"
                            >
                              <option value="">セット宿題: なし</option>
                              {homeworks.map((hw) => (
                                <option key={hw.id} value={hw.id}>
                                  宿題: {hw.title}
                                </option>
                              ))}
                            </select>
                            {s.linkedHomeworkId && (
                              <>
                                <select
                                  value={s.linkMode ?? "pair_ratio"}
                                  onChange={(e) => {
                                    const nextMode: LinkMode =
                                      e.target.value ===
                                      "frontload_before_homework"
                                        ? "frontload_before_homework"
                                        : "pair_ratio";
                                    updateMaterialSection(m.id, s.id, {
                                      linkMode: nextMode,
                                      pairRatio:
                                        nextMode === "pair_ratio"
                                          ? (s.pairRatio ?? 1)
                                          : undefined,
                                      updatedAt: Date.now(),
                                    });
                                  }}
                                  title="宿題リンク時の配分モード"
                                  aria-label="配分モード"
                                  className="px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-indigo-400/60 text-slate-700 dark:text-slate-200 shrink-0"
                                >
                                  <option value="pair_ratio">同日セット</option>
                                  <option value="frontload_before_homework">
                                    宿題前に前倒し
                                  </option>
                                </select>
                                {(s.linkMode ?? "pair_ratio") ===
                                  "pair_ratio" && (
                                  <>
                                    <select
                                      value={s.pairRatio ?? 1}
                                      onChange={(e) => {
                                        const n = Number(e.target.value);
                                        updateMaterialSection(m.id, s.id, {
                                          pairRatio: n === 2 || n === 3 ? n : 1,
                                          updatedAt: Date.now(),
                                        });
                                      }}
                                      title="同日セットのタスク（チャンク）数比：宿題1回に対してこの教材を同日に何回並べるか（容量不足の日は1:1へ自動縮小）"
                                      aria-label="セット比率"
                                      className="px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-indigo-400/60 text-slate-700 dark:text-slate-200 shrink-0"
                                    >
                                      <option value={1}>比率 1:1 (回)</option>
                                      <option value={2}>比率 1:2 (回)</option>
                                      <option value={3}>比率 1:3 (回)</option>
                                    </select>
                                    <span
                                      title="ページ数比ではなく、分割後の1回あたりタスク（チャンク）数の比率です"
                                      className="text-[10px] text-indigo-600/80 dark:text-indigo-300/80 shrink-0"
                                    >
                                      宿題1回:インプット{s.pairRatio ?? 1}回
                                    </span>
                                  </>
                                )}
                              </>
                            )}
                            <select
                              value={s.durationFactor ?? 1.0}
                              onChange={(e) => {
                                const val = Number(e.target.value) || 1.0;
                                updateMaterialSection(m.id, s.id, {
                                  durationFactor:
                                    Math.abs(val - 1.0) > 0.001
                                      ? val
                                      : undefined,
                                  updatedAt: Date.now(),
                                });
                              }}
                              title="チャンク所要時間の係数（元データの合計時間は変更しません）"
                              aria-label="時間係数"
                              className="px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-sky-400/60 text-slate-700 dark:text-slate-200 shrink-0"
                            >
                              {DURATION_FACTOR_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.shortLabel}
                                </option>
                              ))}
                            </select>
                            <select
                              value={s.dependsOnSectionId ?? ""}
                              onChange={(e) => {
                                updateMaterialSection(m.id, s.id, {
                                  dependsOnSectionId:
                                    e.target.value || undefined,
                                  updatedAt: Date.now(),
                                });
                              }}
                              title="前提単元（この単元の全チャンクが終わってから開始）"
                              aria-label="前提単元"
                              className="max-w-full min-w-0 px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-emerald-400/60 text-slate-700 dark:text-slate-200"
                            >
                              <option value="">前提単元: なし</option>
                              {m.sections
                                .filter((other) => other.id !== s.id)
                                .map((other) => (
                                  <option key={other.id} value={other.id}>
                                    前提: {other.title}
                                  </option>
                                ))}
                            </select>
                            <select
                              value={s.round ?? ""}
                              onChange={(e) => {
                                updateMaterialSection(m.id, s.id, {
                                  round: e.target.value
                                    ? Number(e.target.value)
                                    : undefined,
                                  updatedAt: Date.now(),
                                });
                              }}
                              title="周数（任意・表示用）"
                              aria-label="周数"
                              className="px-2 py-1 text-[10px] rounded bg-white dark:bg-[#121622] border border-violet-400/60 text-slate-700 dark:text-slate-200 shrink-0"
                            >
                              <option value="">周数: なし</option>
                              {[1, 2, 3, 4, 5].map((r) => (
                                <option key={r} value={r}>
                                  {r}周目
                                </option>
                              ))}
                            </select>
                            {effDuration.hasRange ? (
                              <label
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 shrink-0"
                                title={`1${unitLabel}あたりの所要時間（空欄で教材デフォルト ${m.minutesPerUnit}分/${unitLabel} を使用）`}
                              >
                                <input
                                  type="number"
                                  min={0.1}
                                  step="any"
                                  value={timeDraftValue}
                                  placeholder={String(m.minutesPerUnit)}
                                  aria-label={`${s.title}の1${unitLabel}あたりの分数`}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setSecTimeDrafts((prev) => ({
                                      ...prev,
                                      [s.id]: raw,
                                    }));
                                    if (raw.trim() === "") {
                                      updateMaterialSection(m.id, s.id, {
                                        minutesPerUnit: undefined,
                                        updatedAt: Date.now(),
                                      });
                                      return;
                                    }
                                    const n = Number(raw);
                                    if (Number.isFinite(n) && n > 0) {
                                      updateMaterialSection(m.id, s.id, {
                                        minutesPerUnit: n,
                                        updatedAt: Date.now(),
                                      });
                                    }
                                  }}
                                  onBlur={() => {
                                    setSecTimeDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[s.id];
                                      return next;
                                    });
                                  }}
                                  className="w-12 px-1.5 py-1 text-[10px] text-center rounded bg-white dark:bg-[#121622] border border-emerald-400/60 text-slate-700 dark:text-slate-200"
                                />
                                <span>分/{unitLabel}</span>
                              </label>
                            ) : (
                              <label
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 dark:text-slate-300 shrink-0"
                                title="この単元の合計目安時間（分）"
                              >
                                <span>目安</span>
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  value={timeDraftValue}
                                  placeholder={String(
                                    PLANNER_DEFAULTS.defaultChartMinutesPerPage,
                                  )}
                                  aria-label={`${s.title}の合計目安時間（分）`}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setSecTimeDrafts((prev) => ({
                                      ...prev,
                                      [s.id]: raw,
                                    }));
                                    if (raw.trim() === "") {
                                      updateMaterialSection(m.id, s.id, {
                                        estimatedMinutes: undefined,
                                        updatedAt: Date.now(),
                                      });
                                      return;
                                    }
                                    const n = Number(raw);
                                    if (Number.isFinite(n) && n > 0) {
                                      updateMaterialSection(m.id, s.id, {
                                        estimatedMinutes: Math.max(
                                          1,
                                          Math.round(n),
                                        ),
                                        updatedAt: Date.now(),
                                      });
                                    }
                                  }}
                                  onBlur={() => {
                                    setSecTimeDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[s.id];
                                      return next;
                                    });
                                  }}
                                  className="w-12 px-1.5 py-1 text-[10px] text-center rounded bg-white dark:bg-[#121622] border border-emerald-400/60 text-slate-700 dark:text-slate-200"
                                />
                                <span>分</span>
                              </label>
                            )}
                            {updatedLabel && <span>更新 {updatedLabel}</span>}
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-1 shrink-0 pt-1 sm:pt-0 border-t border-slate-200/60 dark:border-slate-700/50 sm:border-t-0">
                          <UnderstandingButtons
                            value={s.understanding}
                            onChange={(next) =>
                              updateMaterialSection(m.id, s.id, {
                                understanding: next,
                                updatedAt: Date.now(),
                              })
                            }
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (
                                window.confirm(
                                  `単元「${s.title}」を削除しますか？`,
                                )
                              )
                                deleteMaterialSection(m.id, s.id);
                            }}
                            className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                            title="単元を削除"
                          >
                            <i className="fa-solid fa-trash text-[11px]"></i>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
      <HomeworkImageModal
        open={hwModalOpen}
        onClose={() => setHwModalOpen(false)}
      />
      <TocImageModal
        materialId={tocMaterialId}
        onClose={() => setTocMaterialId(null)}
      />
      <ExamScopeImageModal
        open={examModalOpen}
        onClose={() => setExamModalOpen(false)}
      />
    </div>
  );
}

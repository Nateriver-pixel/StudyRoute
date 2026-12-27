import { useState } from "react";
import type { AiConsultResult } from "../../services/gemini";
import type { Homework, Material, StudyTask } from "../../types/schemas";
import type { SubjectOption } from "./ConsultFilterBar";

export interface ProposalWithMeta extends AiConsultResult {
  tasksToAdd: StudyTask[];
  taskIdsToRemove: string[];
  warnings?: string[];
  excludedScopeCount?: number;
}

export interface PlanPreviewDiffProps {
  proposal: ProposalWithMeta;
  tasks: StudyTask[];
  materials?: Material[];
  homeworks?: Homework[];
  loading: boolean;
  filterStartDate: string;
  filterEndDate: string;
  filterSubject: string;
  subjectOptions: SubjectOption[];
  refinementHistory: string[];
  refinementInput: string;
  setRefinementInput: (val: string) => void;
  onRefine: () => void;
  onReset: () => void;
  onApply: () => void;
}

type DiffEntry =
  | { kind: "moved"; id: string; before: StudyTask; after: StudyTask }
  | { kind: "updated"; id: string; before: StudyTask; after: StudyTask }
  | { kind: "added"; id: string; task: StudyTask };

type DiffFilter = "all" | "moved" | "updated" | "added" | "removed";

function extractChunkStableKey(taskId: string): string {
  const match = taskId.match(/^plan_\d{4}-\d{2}-\d{2}_(.+)$/);
  return match ? match[1] : taskId;
}

/** YYYY-MM-DD を M/D の短い表記に変換する */
function formatShortDate(dateKey: string): string {
  const match = dateKey.match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!match) return dateKey;
  return `${Number(match[1])}/${Number(match[2])}`;
}

/** 分数を「X.Xh」表記に変換する */
function formatHours(minutes: number): string {
  return `${(minutes / 60).toFixed(1)}h`;
}

/**
 * 変更前タスクの中から after に対応する同一タスクを探す
 * 優先順位: ID完全一致 → チャンク安定キー → sectionId → homeworkId
 */
function findMatchingBeforeTask(
  after: StudyTask,
  removedById: Map<string, StudyTask>,
  removedByChunkKey: Map<string, StudyTask>,
  removedTasks: StudyTask[],
  matchedRemovedIds: Set<string>,
): StudyTask | undefined {
  const byId = removedById.get(after.id);
  if (byId && !matchedRemovedIds.has(byId.id)) {
    return byId;
  }

  const byChunk = removedByChunkKey.get(extractChunkStableKey(after.id));
  if (byChunk && !matchedRemovedIds.has(byChunk.id)) {
    return byChunk;
  }

  if (after.sectionId) {
    const candidates = removedTasks.filter(
      (t) => !matchedRemovedIds.has(t.id) && t.sectionId === after.sectionId,
    );
    if (candidates.length > 0) {
      return candidates.find((t) => t.title === after.title) ?? candidates[0];
    }
  }

  if (after.homeworkId) {
    const candidates = removedTasks.filter(
      (t) => !matchedRemovedIds.has(t.id) && t.homeworkId === after.homeworkId,
    );
    if (candidates.length > 0) {
      return candidates.find((t) => t.title === after.title) ?? candidates[0];
    }
  }

  return undefined;
}

export function PlanPreviewDiff({
  proposal,
  tasks,
  materials = [],
  homeworks = [],
  loading,
  filterStartDate,
  filterEndDate,
  filterSubject,
  subjectOptions,
  refinementHistory,
  refinementInput,
  setRefinementInput,
  onRefine,
  onReset,
  onApply,
}: PlanPreviewDiffProps) {
  const [activeFilter, setActiveFilter] = useState<DiffFilter>("all");

  // ID・チャンク安定キー・実在の sectionId/homeworkId ベースで変更前と変更後を突合
  const removeIdSet = new Set(proposal.taskIdsToRemove);
  const removedTasks = tasks.filter((t) => removeIdSet.has(t.id));
  const removedById = new Map(removedTasks.map((t) => [t.id, t]));
  const removedByChunkKey = new Map(
    removedTasks.map((t) => [extractChunkStableKey(t.id), t]),
  );
  const matchedRemovedIds = new Set<string>();

  const diffEntriesByDate = new Map<string, DiffEntry[]>();
  const pushEntry = (date: string, entry: DiffEntry) => {
    const list = diffEntriesByDate.get(date) ?? [];
    list.push(entry);
    diffEntriesByDate.set(date, list);
  };

  let movedCount = 0;
  let updatedCount = 0;
  let addedCount = 0;
  let unchangedCount = 0;

  for (const after of proposal.tasksToAdd) {
    const before = findMatchingBeforeTask(
      after,
      removedById,
      removedByChunkKey,
      removedTasks,
      matchedRemovedIds,
    );

    if (before) {
      matchedRemovedIds.add(before.id);
      // 日付・タイトル・時間がすべて同一の未変更タスクは差分表示から省く
      if (
        before.date === after.date &&
        before.title === after.title &&
        before.estimatedMinutes === after.estimatedMinutes
      ) {
        unchangedCount += 1;
        continue;
      }
      if (before.date !== after.date) {
        movedCount += 1;
        pushEntry(after.date, { kind: "moved", id: after.id, before, after });
      } else {
        updatedCount += 1;
        pushEntry(after.date, { kind: "updated", id: after.id, before, after });
      }
    } else {
      addedCount += 1;
      pushEntry(after.date, { kind: "added", id: after.id, task: after });
    }
  }

  // 変更後の計画から完全に消えるタスクのみを「削除」として分離
  const completelyRemovedTasks = removedTasks
    .filter((before) => !matchedRemovedIds.has(before.id))
    .sort((a, b) => a.date.localeCompare(b.date));
  const removedCount = completelyRemovedTasks.length;

  // 日別の変更前・変更後合計学習時間を算出
  const beforeMinutesByDate = new Map<string, number>();
  const afterMinutesByDate = new Map<string, number>();
  for (const task of tasks) {
    beforeMinutesByDate.set(
      task.date,
      (beforeMinutesByDate.get(task.date) ?? 0) + task.estimatedMinutes,
    );
    if (!removeIdSet.has(task.id)) {
      afterMinutesByDate.set(
        task.date,
        (afterMinutesByDate.get(task.date) ?? 0) + task.estimatedMinutes,
      );
    }
  }
  for (const task of proposal.tasksToAdd) {
    afterMinutesByDate.set(
      task.date,
      (afterMinutesByDate.get(task.date) ?? 0) + task.estimatedMinutes,
    );
  }

  const diffDates = Array.from(diffEntriesByDate.keys()).sort((a, b) =>
    a.localeCompare(b),
  );
  const visibleDiffDates =
    activeFilter === "removed"
      ? []
      : diffDates.filter((dateKey) => {
          const entries = diffEntriesByDate.get(dateKey) ?? [];
          if (activeFilter === "all") return entries.length > 0;
          return entries.some((e) => e.kind === activeFilter);
        });
  const showRemovedSection =
    removedCount > 0 && (activeFilter === "all" || activeFilter === "removed");

  const hasAnyDiff =
    movedCount > 0 || updatedCount > 0 || addedCount > 0 || removedCount > 0;

  const toggleFilter = (filter: DiffFilter) => {
    setActiveFilter((prev) => (prev === filter ? "all" : filter));
  };
  const overrideEntries = Object.entries(proposal.capacityOverrides);

  const materialNameById = new Map(materials.map((m) => [m.id, m.name]));
  const homeworkTitleById = new Map(homeworks.map((h) => [h.id, h.title]));
  const subjectLabelByKey = new Map(
    subjectOptions.map((o) => [o.value, o.label]),
  );

  const paramTags: string[] = [];
  if (proposal.ignoreBuffer) {
    paramTags.push("バッファ枠を解除して詰める");
  }
  if (proposal.startDateKey) {
    paramTags.push(`開始日: ${proposal.startDateKey}`);
  }
  if (proposal.priorityBoosts) {
    const { subjects, materialIds, homeworkIds, prioritizePairedTasks } =
      proposal.priorityBoosts;
    if (prioritizePairedTasks) {
      paramTags.push("セット課題を最優先");
    }
    for (const sub of subjects ?? []) {
      paramTags.push(`優先教科: ${subjectLabelByKey.get(sub) ?? sub}`);
    }
    for (const mid of materialIds ?? []) {
      paramTags.push(`優先教材: ${materialNameById.get(mid) ?? mid}`);
    }
    for (const hid of homeworkIds ?? []) {
      paramTags.push(`優先宿題: ${homeworkTitleById.get(hid) ?? hid}`);
    }
  }
  if (proposal.pairRatioOverrides) {
    for (const [hid, ratio] of Object.entries(proposal.pairRatioOverrides)) {
      paramTags.push(
        `セット比率 (${homeworkTitleById.get(hid) ?? hid}): 1:${ratio}`,
      );
    }
  }
  if (proposal.dayConstraints) {
    for (const [dateKey, c] of Object.entries(proposal.dayConstraints)) {
      const parts: string[] = [];
      if (c.onlyPaired) parts.push("セットのみ");
      if (c.allowedSubjects?.length) {
        parts.push(
          `${c.allowedSubjects.map((s) => subjectLabelByKey.get(s) ?? s).join("・")}のみ`,
        );
      }
      if (c.excludedSubjects?.length) {
        parts.push(
          `${c.excludedSubjects.map((s) => subjectLabelByKey.get(s) ?? s).join("・")}除外`,
        );
      }
      if (c.fillRemaining === false) parts.push("余白残す");
      if (parts.length > 0) {
        paramTags.push(`${formatShortDate(dateKey)}: ${parts.join("・")}`);
      }
    }
  }
  if (proposal.clearDayConstraints?.length) {
    for (const dateKey of proposal.clearDayConstraints) {
      paramTags.push(`${formatShortDate(dateKey)}: 制約解除`);
    }
  }

  return (
    <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-indigo-500/30 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
          Before / After 差分確認
        </span>
        <div className="flex items-center gap-2">
          <span
            className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
              proposal.changeScope === "major"
                ? "bg-rose-500/15 text-rose-500"
                : "bg-indigo-500/15 text-indigo-500"
            }`}
          >
            {proposal.changeScope === "major" ? "大幅変更" : "微修正"}
          </span>
          <button
            type="button"
            onClick={onReset}
            className="px-2 py-0.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold hover:brightness-95 cursor-pointer"
          >
            やり直す（最初に戻す）
          </button>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
        {proposal.summary}
      </p>

      {paramTags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {paramTags.map((tag, idx) => (
            <span
              key={idx}
              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/25"
            >
              {tag}
            </span>
          ))}
        </div>
      )}

      {Boolean(
        proposal.excludedScopeCount && proposal.excludedScopeCount > 0,
      ) && (
        <div className="px-2.5 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-bold">
          ⚠ 対象範囲・教科外の提案が {proposal.excludedScopeCount}{" "}
          件ありました（指定された期間「{filterStartDate || "指定なし"} 〜{" "}
          {filterEndDate || "指定なし"}」
          {filterSubject
            ? ` / 教科: ${subjectOptions.find((o) => o.value === filterSubject)?.label ?? filterSubject}`
            : ""}{" "}
          の範囲外だったため除外されました）。
        </div>
      )}

      {/* 上部サマリー＋フィルタバー */}
      <div className="flex flex-wrap items-center gap-1.5">
        {hasAnyDiff ? (
          <>
            <button
              type="button"
              onClick={() => setActiveFilter("all")}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                activeFilter === "all"
                  ? "bg-slate-800 text-white border-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100"
                  : "bg-white dark:bg-[#121622] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              すべて {movedCount + updatedCount + addedCount + removedCount}件
            </button>
            <button
              type="button"
              onClick={() => toggleFilter("moved")}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                activeFilter === "moved"
                  ? "bg-indigo-600 text-white border-indigo-600"
                  : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/20"
              }`}
            >
              移動 {movedCount}件
            </button>
            {updatedCount > 0 && (
              <button
                type="button"
                onClick={() => toggleFilter("updated")}
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                  activeFilter === "updated"
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 hover:bg-amber-500/20"
                }`}
              >
                変更 {updatedCount}件
              </button>
            )}
            <button
              type="button"
              onClick={() => toggleFilter("added")}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                activeFilter === "added"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20"
              }`}
            >
              追加 {addedCount}件
            </button>
            <button
              type="button"
              onClick={() => toggleFilter("removed")}
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border transition cursor-pointer ${
                activeFilter === "removed"
                  ? "bg-rose-600 text-white border-rose-600"
                  : "bg-rose-500/10 text-rose-600 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20"
              }`}
            >
              削除 {removedCount}件
            </button>
            {unchangedCount > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                変更なし {unchangedCount}件
              </span>
            )}
          </>
        ) : (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
            変更なし
          </span>
        )}
      </div>

      <div className="space-y-2.5 text-[11px]">
        {!hasAnyDiff ? (
          <div className="space-y-1">
            <p className="text-slate-400">タスクの追加・削除はありません</p>
            {Boolean(
              proposal.excludedScopeCount && proposal.excludedScopeCount > 0,
            ) && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                ※
                提案を確認・反映したい場合は、上部の「対象範囲」の日付や教科フィルターを広げて再度お試しください。
              </p>
            )}
          </div>
        ) : (
          <>
            {visibleDiffDates.map((dateKey) => {
              const allEntries = diffEntriesByDate.get(dateKey) ?? [];
              const entries =
                activeFilter === "all"
                  ? allEntries
                  : allEntries.filter((e) => e.kind === activeFilter);
              const beforeMin = beforeMinutesByDate.get(dateKey) ?? 0;
              const afterMin = afterMinutesByDate.get(dateKey) ?? 0;
              const diffMin = afterMin - beforeMin;
              const diffHoursText =
                diffMin === 0
                  ? "±0.0h"
                  : `${diffMin > 0 ? "+" : ""}${(diffMin / 60).toFixed(1)}h`;
              const diffColorClass =
                diffMin > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : diffMin < 0
                    ? "text-sky-600 dark:text-sky-400"
                    : "text-slate-400";

              return (
                <div
                  key={dateKey}
                  className="rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-2 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-black text-slate-700 dark:text-slate-200">
                      {dateKey}
                    </span>
                    <span className="text-[10px] font-bold tabular-nums text-slate-500 dark:text-slate-400">
                      {formatHours(beforeMin)} → {formatHours(afterMin)}{" "}
                      <span className={diffColorClass}>({diffHoursText})</span>
                    </span>
                  </div>
                  <ul className="space-y-1">
                    {entries.map((entry, idx) => {
                      if (entry.kind === "moved") {
                        const minutesChanged =
                          entry.before.estimatedMinutes !==
                          entry.after.estimatedMinutes;
                        return (
                          <li
                            key={`mov_${entry.id}_${idx}`}
                            className="px-2 py-1.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 flex flex-wrap items-center justify-between gap-1.5"
                          >
                            <div className="flex items-center gap-1.5 min-w-0 font-bold">
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-indigo-600 text-white shrink-0">
                                移動
                              </span>
                              <span className="truncate">
                                {entry.after.title}
                              </span>
                              <span className="text-[10px] font-medium opacity-80 shrink-0 tabular-nums">
                                {minutesChanged
                                  ? `${entry.before.estimatedMinutes}→${entry.after.estimatedMinutes}分`
                                  : `${entry.after.estimatedMinutes}分`}
                              </span>
                            </div>
                            <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 text-[10px] font-bold shrink-0 tabular-nums">
                              {formatShortDate(entry.before.date)} →{" "}
                              {formatShortDate(entry.after.date)}
                            </span>
                          </li>
                        );
                      }
                      if (entry.kind === "updated") {
                        const minutesChanged =
                          entry.before.estimatedMinutes !==
                          entry.after.estimatedMinutes;
                        return (
                          <li
                            key={`upd_${entry.id}_${idx}`}
                            className="px-2 py-1.5 rounded bg-amber-500/10 text-amber-800 dark:text-amber-300 flex flex-wrap items-center gap-1.5"
                          >
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-600 text-white shrink-0">
                              変更
                            </span>
                            <span className="font-bold truncate">
                              {entry.after.title}
                            </span>
                            <span className="text-[10px] font-medium opacity-80 shrink-0 tabular-nums">
                              {minutesChanged
                                ? `${entry.before.estimatedMinutes}→${entry.after.estimatedMinutes}分`
                                : `${entry.after.estimatedMinutes}分`}
                            </span>
                          </li>
                        );
                      }
                      return (
                        <li
                          key={`add_${entry.id}_${idx}`}
                          className="px-2 py-1.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5"
                        >
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-600 text-white shrink-0">
                            新規
                          </span>
                          <span className="font-bold truncate">
                            {entry.task.title}
                          </span>
                          <span className="text-[10px] font-medium opacity-80 shrink-0 tabular-nums">
                            {entry.task.estimatedMinutes}分
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}

            {showRemovedSection && (
              <div className="rounded-lg bg-rose-500/5 border border-rose-500/25 p-2 space-y-1.5">
                <div className="font-black text-rose-600 dark:text-rose-400">
                  削除されるタスク（{removedCount}件）
                </div>
                <ul className="space-y-1">
                  {completelyRemovedTasks.map((task) => (
                    <li
                      key={`rem_${task.id}`}
                      className="px-2 py-1.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-300 flex items-center justify-between gap-1.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-600 text-white shrink-0">
                          削除
                        </span>
                        <span className="truncate font-bold">{task.title}</span>
                        <span className="text-[10px] font-medium opacity-80 shrink-0 tabular-nums">
                          {task.estimatedMinutes}分
                        </span>
                      </div>
                      <span className="text-[10px] font-bold opacity-80 shrink-0 tabular-nums">
                        {formatShortDate(task.date)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {visibleDiffDates.length === 0 && !showRemovedSection && (
              <p className="text-slate-400">
                選択中の条件に該当するタスクはありません
              </p>
            )}
          </>
        )}

        {overrideEntries.length > 0 && (
          <div>
            <div className="font-black text-amber-500 mb-1">キャパ変更</div>
            <ul className="space-y-1">
              {overrideEntries.map(([d, m]) => (
                <li key={d} className="px-2 py-1 rounded bg-amber-500/10">
                  {d}: {m}分
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* 反復調整ループ（追加の修正指示）セクション */}
      <div className="pt-3 mt-2 border-t border-indigo-500/20 space-y-2">
        <div className="flex items-center justify-between text-[11px] font-bold text-slate-700 dark:text-slate-300">
          <span className="flex items-center gap-1">
            <i className="fa-solid fa-comments text-indigo-500"></i>
            この案に修正指示を出して再生成（反復調整）
          </span>
          {refinementHistory.length > 0 && (
            <span className="text-[10px] text-slate-400">
              修正履歴: {refinementHistory.length}件
            </span>
          )}
        </div>
        {refinementHistory.length > 0 && (
          <div className="space-y-1 bg-white/60 dark:bg-[#121622]/60 rounded-lg p-2 border border-slate-200 dark:border-slate-800 text-[11px]">
            <span className="text-[10px] font-bold text-slate-400">
              これまでの修正指示:
            </span>
            <ul className="list-disc list-inside space-y-0.5 text-slate-600 dark:text-slate-300">
              {refinementHistory.map((hist, hidx) => (
                <li key={hidx} className="truncate">
                  {hist}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={refinementInput}
            onChange={(e) => setRefinementInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                onRefine();
              }
            }}
            placeholder="例: もう少し数学のペースを落として / 木曜日は空けておいて..."
            className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
          />
          <button
            type="button"
            disabled={loading || !refinementInput.trim()}
            onClick={onRefine}
            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition shrink-0"
          >
            {loading ? "再生成中..." : "追加で再生成"}
          </button>
        </div>
      </div>

      <div className="flex gap-2 justify-end pt-1">
        <button
          type="button"
          onClick={onReset}
          className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-bold cursor-pointer"
        >
          見送る
        </button>
        <button
          type="button"
          onClick={onApply}
          className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
        >
          この変更を反映する
        </button>
      </div>
    </div>
  );
}

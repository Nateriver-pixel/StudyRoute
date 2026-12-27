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
  | { kind: "modified"; id: string; before: StudyTask; after: StudyTask }
  | { kind: "removed"; id: string; task: StudyTask }
  | { kind: "added"; id: string; task: StudyTask };

function extractChunkStableKey(taskId: string): string {
  const match = taskId.match(/^plan_\d{4}-\d{2}-\d{2}_(.+)$/);
  return match ? match[1] : taskId;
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
  // チャンク安定キー（plan_YYYY-MM-DD_<chunkKey>）＋ IDベースで変更（日程移動・時間変更）/ 削除 / 追加を判定
  const removedTasks = tasks.filter((t) =>
    proposal.taskIdsToRemove.includes(t.id),
  );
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

  for (const after of proposal.tasksToAdd) {
    let before = removedById.get(after.id);
    if (before && matchedRemovedIds.has(before.id)) {
      before = undefined;
    }
    if (!before) {
      const candidate = removedByChunkKey.get(extractChunkStableKey(after.id));
      if (candidate && !matchedRemovedIds.has(candidate.id)) {
        before = candidate;
      }
    }

    if (before) {
      matchedRemovedIds.add(before.id);
      // 日付・タイトル・時間がすべて同一の未変更タスクは差分表示から省く
      if (
        before.date === after.date &&
        before.title === after.title &&
        before.estimatedMinutes === after.estimatedMinutes
      ) {
        continue;
      }
      pushEntry(after.date, { kind: "modified", id: after.id, before, after });
    } else {
      pushEntry(after.date, { kind: "added", id: after.id, task: after });
    }
  }

  for (const before of removedTasks) {
    if (!matchedRemovedIds.has(before.id)) {
      pushEntry(before.date, { kind: "removed", id: before.id, task: before });
    }
  }

  const diffDates = Array.from(diffEntriesByDate.keys()).sort((a, b) =>
    a.localeCompare(b),
  );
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

      <div className="space-y-2.5 text-[11px]">
        {diffDates.length === 0 ? (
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
          diffDates.map((dateKey) => {
            const entries = diffEntriesByDate.get(dateKey) ?? [];
            return (
              <div
                key={dateKey}
                className="rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-2 space-y-1.5"
              >
                <div className="font-black text-slate-600 dark:text-slate-300">
                  {dateKey}
                </div>
                <ul className="space-y-1">
                  {entries.map((entry, idx) => {
                    if (entry.kind === "modified") {
                      return (
                        <li
                          key={`mod_${entry.id}_${idx}`}
                          className="px-2 py-1.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 space-y-0.5"
                        >
                          <div className="flex items-center gap-1.5 font-bold">
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-indigo-600 text-white">
                              変更
                            </span>
                            <span>
                              {entry.after.title}（
                              {entry.after.estimatedMinutes}
                              分）
                            </span>
                          </div>
                          <div className="text-[10px] opacity-80 line-through">
                            変更前: {entry.before.date} / {entry.before.title}（
                            {entry.before.estimatedMinutes}分）
                          </div>
                        </li>
                      );
                    }
                    if (entry.kind === "removed") {
                      return (
                        <li
                          key={`rem_${entry.id}_${idx}`}
                          className="px-2 py-1 rounded bg-rose-500/10 text-rose-600 dark:text-rose-300 line-through flex items-center gap-1.5"
                        >
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-rose-600 text-white no-underline inline-block">
                            削除
                          </span>
                          <span>
                            - {entry.task.title}（{entry.task.estimatedMinutes}
                            分）
                          </span>
                        </li>
                      );
                    }
                    return (
                      <li
                        key={`add_${entry.id}_${idx}`}
                        className="px-2 py-1 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5"
                      >
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-emerald-600 text-white">
                          追加
                        </span>
                        <span>
                          + {entry.task.title}（{entry.task.estimatedMinutes}
                          分）
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })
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

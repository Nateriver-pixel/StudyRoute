import { useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import { consultAiPlan, type AiConsultResult } from "../services/gemini";
import {
  generateStudyPlan,
  type GenerateStudyPlanOutput,
} from "../utils/planner";

const QUICK_PROMPTS = [
  "今日サボった",
  "時間が1.5倍かかった",
  "宿題が増えた",
  "イベント優先度を相談",
];
const getTodayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function AiConsultView() {
  const {
    materials,
    events,
    homeworks,
    tasks,
    activeProfile,
    capacityProfiles,
    planMode,
    replaceTasks,
    applyAiProposal,
  } = useStudyStore();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [proposal, setProposal] = useState<AiConsultResult | null>(null);
  const [planPreview, setPlanPreview] =
    useState<GenerateStudyPlanOutput | null>(null);

  const todayKey = getTodayKey();
  const capacity = capacityProfiles[activeProfile];

  const handlePreviewRegenerate = () => {
    setError(null);
    setNotice(null);
    setProposal(null);
    setPlanPreview(
      generateStudyPlan({
        materials,
        events,
        homeworks,
        capacity,
        planMode,
        todayKey,
      }),
    );
  };

  const handleApplyRegenerate = () => {
    if (!planPreview) return;
    replaceTasks(planPreview.tasks, todayKey);
    setNotice(
      `計画を再生成しました（${planPreview.tasks.length}件・今日以降の未完了タスクを差し替え）`,
    );
    setPlanPreview(null);
  };

  const handleConsult = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;
    setLoading(true);
    setError(null);
    setNotice(null);
    setPlanPreview(null);
    setProposal(null);
    try {
      const res = await consultAiPlan({
        prompt: trimmed,
        todayKey,
        planMode,
        events,
        materials,
        homeworks,
        tasks,
        capacity,
      });
      setProposal(res);
      setInput("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "AI相談に失敗しました。");
    } finally {
      setLoading(false);
    }
  };

  const handleApplyProposal = () => {
    if (!proposal) return;
    applyAiProposal({
      tasksToAdd: proposal.tasksToAdd,
      taskIdsToRemove: proposal.taskIdsToRemove,
      capacityOverrides: proposal.capacityOverrides,
    });
    setNotice("AI提案の変更を反映しました。");
    setProposal(null);
  };

  const removedTasks = proposal
    ? tasks.filter((t) => proposal.taskIdsToRemove.includes(t.id))
    : [];
  const overrideEntries = proposal
    ? Object.entries(proposal.capacityOverrides)
    : [];
  const previewTotalMinutes = planPreview
    ? planPreview.tasks.reduce((s, t) => s + t.estimatedMinutes, 0)
    : 0;

  return (
    <div className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 flex flex-col gap-3 min-h-105">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-black flex items-center gap-2">
          <i className="fa-solid fa-sparkles text-indigo-500"></i>
          AI相談・計画生成
        </h2>
        <button
          type="button"
          onClick={handlePreviewRegenerate}
          className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
        >
          計画を再生成する
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={loading}
            onClick={() => handleConsult(p)}
            className="px-2.5 py-1.5 rounded-full bg-indigo-500/10 hover:bg-indigo-500/20 disabled:opacity-50 text-indigo-600 dark:text-indigo-300 text-[11px] font-bold transition cursor-pointer"
          >
            {p}
          </button>
        ))}
      </div>
      {notice && (
        <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-300 text-xs font-bold">
          {notice}
        </div>
      )}
      {error && (
        <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs font-bold">
          {error}
        </div>
      )}
      {loading && (
        <div className="flex-1 flex items-center justify-center py-8 text-xs font-bold text-indigo-500">
          AIがリスケ案を作成しています...
        </div>
      )}
      {planPreview && (
        <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-emerald-500/30 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">
              計画再生成プレビュー（
              {planMode === "minimum" ? "最低限" : "バランス"}）
            </span>
            <span className="text-[11px] font-bold text-slate-500">
              {planPreview.tasks.length}件 / 合計 {previewTotalMinutes}分
            </span>
          </div>
          <p className="text-[11px] text-slate-500">
            過去の日付や完了済みのタスクは残し、今日以降の未完了タスクのみ差し替えます。
          </p>
          {planPreview.warnings.length > 0 && (
            <ul className="space-y-1 text-[11px] text-amber-500 font-bold">
              {planPreview.warnings.map((w, i) => (
                <li key={i}>⚠ {w}</li>
              ))}
            </ul>
          )}
          <div className="flex gap-2 justify-end pt-1">
            <button
              type="button"
              onClick={() => setPlanPreview(null)}
              className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-bold cursor-pointer"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleApplyRegenerate}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              この計画を反映する
            </button>
          </div>
        </div>
      )}
      {proposal && (
        <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-indigo-500/30 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">
              Before / After 差分確認
            </span>
            <span
              className={`text-[10px] font-black px-2 py-0.5 rounded-full ${proposal.changeScope === "major" ? "bg-rose-500/15 text-rose-500" : "bg-indigo-500/15 text-indigo-500"}`}
            >
              {proposal.changeScope === "major" ? "大幅変更" : "微修正"}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-200">
            {proposal.summary}
          </p>
          <div className="space-y-2 text-[11px]">
            <div>
              <div className="font-black text-rose-500 mb-1">
                Before（削除・差し替え: {removedTasks.length}件）
              </div>
              {removedTasks.length === 0 ? (
                <p className="text-slate-400">なし</p>
              ) : (
                <ul className="space-y-1">
                  {removedTasks.map((t) => (
                    <li
                      key={t.id}
                      className="px-2 py-1 rounded bg-rose-500/10 line-through"
                    >
                      {t.date} {t.title}（{t.estimatedMinutes}分）
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <div className="font-black text-emerald-500 mb-1">
                After（追加: {proposal.tasksToAdd.length}件）
              </div>
              {proposal.tasksToAdd.length === 0 ? (
                <p className="text-slate-400">なし</p>
              ) : (
                <ul className="space-y-1">
                  {proposal.tasksToAdd.map((t, i) => (
                    <li
                      key={`${t.id}_${i}`}
                      className="px-2 py-1 rounded bg-emerald-500/10"
                    >
                      {t.date} {t.title}（{t.estimatedMinutes}分）
                    </li>
                  ))}
                </ul>
              )}
            </div>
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
          <div className="flex gap-2 justify-end pt-1">
            <button
              type="button"
              onClick={() => setProposal(null)}
              className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-slate-700 text-xs font-bold cursor-pointer"
            >
              見送る
            </button>
            <button
              type="button"
              onClick={handleApplyProposal}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              この変更を反映する
            </button>
          </div>
        </div>
      )}
      {!loading && !proposal && !planPreview && (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-400 text-center py-8">
          上のクイック相談ボタンや下の入力欄から相談すると、Before / After
          の差分確認カードが表示されます。
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleConsult(input);
        }}
        className="flex gap-2 pt-2 border-t border-slate-200 dark:border-slate-800"
      >
        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="例: 今日は部活で疲れたので軽くしたい..."
          className="flex-1 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 resize-none"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer self-end"
        >
          送信
        </button>
      </form>
    </div>
  );
}

import { useEffect, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import type {
  MaterialUnit,
  StudyLog,
  StudyTask,
  Subject,
} from "../types/schemas";
import { NumberInput } from "./NumberInput";

const SUBJECTS: Record<Subject, string> = {
  english: "英語",
  math: "数学",
  japanese: "国語",
  science: "理科",
  social: "社会",
  info: "情報",
  other: "その他",
};
const UNITS: Record<MaterialUnit, string> = {
  page: "ページ",
  question: "問",
  example: "例題",
  word: "語",
  section: "単元",
  minute: "分",
};
const fmt = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

interface LogModalProps {
  open: boolean;
  dateKey: string;
  task?: StudyTask | null;
  editingLog?: StudyLog | null;
  onClose: () => void;
}

export function LogModal({
  open,
  dateKey,
  task,
  editingLog,
  onClose,
}: LogModalProps) {
  const { materials, addLog, updateLog, deleteLog, toggleTaskCompleted } =
    useStudyStore();
  const [mode, setMode] = useState<"timer" | "manual">("timer");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [selectedMaterialId, setSelectedMaterialId] = useState("");
  const [materialName, setMaterialName] = useState("");
  const [subject, setSubject] = useState<Subject>("other");
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState<MaterialUnit>("page");
  const [manualMinutes, setManualMinutes] = useState(30);
  const [memo, setMemo] = useState("");
  const [completeTask, setCompleteTask] = useState(true);

  useEffect(() => {
    if (!open) return;
    setIsRunning(false);
    if (editingLog) {
      setMode("manual");
      setElapsedSec(editingLog.durationSec);
      setManualMinutes(Math.max(0, Math.round(editingLog.durationSec / 60)));
      setSelectedMaterialId(editingLog.materialId ?? "");
      setMaterialName(editingLog.materialName);
      setSubject(editingLog.subject);
      setAmount(
        editingLog.amount !== undefined ? String(editingLog.amount) : "",
      );
      setUnit(editingLog.unit ?? "page");
      setMemo(editingLog.memo ?? "");
      setCompleteTask(false);
    } else if (task) {
      setMode("timer");
      setElapsedSec(0);
      setManualMinutes(task.estimatedMinutes);
      setSelectedMaterialId(task.materialId ?? "");
      setMaterialName(task.title);
      setSubject(task.subject);
      setAmount(
        task.plannedAmount !== undefined ? String(task.plannedAmount) : "",
      );
      setUnit(task.unit ?? "page");
      setMemo("");
      setCompleteTask(!task.isCompleted);
    } else {
      setMode("timer");
      setElapsedSec(0);
      setManualMinutes(30);
      setSelectedMaterialId("");
      setMaterialName("");
      setSubject("english");
      setAmount("");
      setUnit("page");
      setMemo("");
      setCompleteTask(false);
    }
  }, [open, task, editingLog]);

  useEffect(() => {
    if (!open || !isRunning) return;
    const id = window.setInterval(() => setElapsedSec((p) => p + 1), 1000);
    return () => window.clearInterval(id);
  }, [open, isRunning]);

  if (!open) return null;

  const handleMaterialSelect = (matId: string) => {
    setSelectedMaterialId(matId);
    const mat = materials.find((m) => m.id === matId);
    if (mat) {
      setMaterialName(mat.name);
      setSubject(mat.subject);
      setUnit(mat.unit);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = materialName.trim() || "自由学習";
    const durationSec =
      mode === "timer"
        ? Math.max(0, elapsedSec)
        : Math.max(0, Math.round((manualMinutes || 0) * 60));
    const parsedAmount =
      amount.trim() !== "" ? Math.max(0, Number(amount)) : undefined;
    if (editingLog) {
      updateLog(editingLog.id, {
        subject,
        materialId: selectedMaterialId || undefined,
        materialName: finalName,
        durationSec,
        amount: parsedAmount,
        unit: parsedAmount !== undefined ? unit : undefined,
        memo: memo.trim() || undefined,
      });
    } else {
      addLog({
        appId: "studyroute",
        taskId: task?.id,
        subject,
        materialId: selectedMaterialId || undefined,
        materialName: finalName,
        durationSec,
        amount: parsedAmount,
        unit: parsedAmount !== undefined ? unit : undefined,
        isUnplanned: !task,
        memo: memo.trim() || undefined,
        date: dateKey,
      });
      if (task && completeTask && !task.isCompleted)
        toggleTaskCompleted(task.id);
    }
    setIsRunning(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-5 space-y-3 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-black">
            {editingLog
              ? "記録を修正"
              : task
                ? "タスクを記録"
                : "学習を記録（予定外）"}
          </h2>
          <button
            type="button"
            onClick={() => {
              setIsRunning(false);
              onClose();
            }}
            className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#181d2c]">
          <button
            type="button"
            onClick={() => setMode("timer")}
            className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${mode === "timer" ? "bg-indigo-600 text-white" : "text-slate-500"}`}
          >
            <i className="fa-solid fa-stopwatch mr-1"></i>タイマー
          </button>
          <button
            type="button"
            onClick={() => {
              setIsRunning(false);
              if (elapsedSec > 0)
                setManualMinutes(Math.max(1, Math.round(elapsedSec / 60)));
              setMode("manual");
            }}
            className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${mode === "manual" ? "bg-indigo-600 text-white" : "text-slate-500"}`}
          >
            <i className="fa-solid fa-pen mr-1"></i>手入力
          </button>
        </div>
        <form onSubmit={handleSave} className="space-y-3">
          {mode === "timer" ? (
            <div className="rounded-2xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-4 text-center space-y-3">
              <div className="text-4xl font-black tracking-wider tabular-nums text-indigo-500">
                {fmt(elapsedSec)}
              </div>
              <div className="flex justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsRunning((r) => !r)}
                  className={`px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer ${isRunning ? "bg-amber-500" : "bg-indigo-600"}`}
                >
                  {isRunning ? "一時停止" : "開始"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsRunning(false);
                    setElapsedSec(0);
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-200 dark:bg-slate-700 cursor-pointer"
                >
                  リセット
                </button>
              </div>
            </div>
          ) : (
            <NumberInput
              min={0}
              value={manualMinutes}
              onChange={setManualMinutes}
              placeholder="学習時間（分）"
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            />
          )}
          {materials.length > 0 && (
            <select
              value={selectedMaterialId}
              onChange={(e) => handleMaterialSelect(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            >
              <option value="">自由入力</option>
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={materialName}
              onChange={(e) => setMaterialName(e.target.value)}
              placeholder="教材名 / 内容"
              className="col-span-2 px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            />
            <select
              value={subject}
              onChange={(e) => setSubject(e.target.value as Subject)}
              className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            >
              {(Object.keys(SUBJECTS) as Subject[]).map((k) => (
                <option key={k} value={k}>
                  {SUBJECTS[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={0}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="学習量（任意）"
              className="px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            />
            <select
              value={unit}
              onChange={(e) => setUnit(e.target.value as MaterialUnit)}
              className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            >
              {(Object.keys(UNITS) as MaterialUnit[]).map((k) => (
                <option key={k} value={k}>
                  {UNITS[k]}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={2}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="メモ（任意）"
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 resize-none"
          />
          {task && !task.isCompleted && !editingLog && (
            <label className="flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={completeTask}
                onChange={(e) => setCompleteTask(e.target.checked)}
                className="rounded accent-indigo-600"
              />
              保存と同時にこのタスクを完了にする（振り返り入力はスキップ）
            </label>
          )}
          <div className="flex gap-2 pt-1">
            {editingLog && (
              <button
                type="button"
                onClick={() => {
                  deleteLog(editingLog.id);
                  onClose();
                }}
                className="px-4 py-2.5 rounded-xl bg-rose-500/15 text-rose-500 text-xs font-bold cursor-pointer"
              >
                削除
              </button>
            )}
            <button
              type="submit"
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
            >
              {editingLog ? "修正を保存" : "記録を保存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

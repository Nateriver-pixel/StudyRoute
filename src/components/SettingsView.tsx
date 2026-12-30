import { useRef, useState, type ChangeEvent } from "react";
import {
  buildBackupPayload,
  useStudyStore,
  type WeekdayKey,
} from "../store/useStudyStore";
import type { StudyEvent } from "../types/schemas";
import { getTodayKey } from "../utils/analytics";
import { convertTagetomoLogsToStudyLogs } from "../utils/externalSync";
import { AnalyticsSection } from "./AnalyticsSection";
import { EventResultModal } from "./EventResultModal";
import { NumberInput } from "./NumberInput";

const DAYS: { key: WeekdayKey; label: string }[] = [
  { key: "mon", label: "月" },
  { key: "tue", label: "火" },
  { key: "wed", label: "水" },
  { key: "thu", label: "木" },
  { key: "fri", label: "金" },
  { key: "sat", label: "土" },
  { key: "sun", label: "日" },
];
const EVT: Record<StudyEvent["type"], string> = {
  exam: "定期考査",
  mock: "模試",
  eiken: "英検等",
  vacation_end: "長期休暇終了",
  admission: "入試・大目標",
  other: "その他",
};

export function SettingsView() {
  const {
    events,
    logs,
    activeProfile,
    capacityProfiles,
    planMode,
    theme,
    showMajorGoalCountdown,
    setActiveProfile,
    updateWeekdayCapacity,
    setPlanMode,
    toggleTheme,
    setShowMajorGoalCountdown,
    addEvent,
    updateEvent,
    deleteEvent,
    importBackupData,
    mergeExternalLogs,
  } = useStudyStore();
  const cap = capacityProfiles[activeProfile];
  const [title, setTitle] = useState("");
  const [type, setType] = useState<StudyEvent["type"]>("exam");
  const [date, setDate] = useState("");
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const tagetomoFileRef = useRef<HTMLInputElement | null>(null);
  const [tagetomoText, setTagetomoText] = useState("");
  const [tagetomoPreview, setTagetomoPreview] = useState<ReturnType<
    typeof convertTagetomoLogsToStudyLogs
  > | null>(null);
  const [tagetomoMessage, setTagetomoMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);
  const selectedEvent = events.find((ev) => ev.id === selectedEventId) ?? null;

  const parseTagetomoJson = (text: string) => {
    setTagetomoText(text);
    setTagetomoMessage(null);
    if (!text.trim()) {
      setTagetomoPreview(null);
      return;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      const converted = convertTagetomoLogsToStudyLogs(parsed, logs);
      setTagetomoPreview(converted);
    } catch {
      setTagetomoPreview(null);
      setTagetomoMessage({
        kind: "error",
        text: "JSONの解析に失敗しました。形式を確認してください。",
      });
    }
  };

  const handleTagetomoFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      parseTagetomoJson(text);
    } catch {
      setTagetomoMessage({
        kind: "error",
        text: "ファイルの読み込みに失敗しました。",
      });
    }
  };

  const handleImportTagetomoLogs = () => {
    if (!tagetomoPreview || tagetomoPreview.length === 0) return;
    const added = mergeExternalLogs(tagetomoPreview);
    setTagetomoMessage({
      kind: "success",
      text: `${added}件のタゲ友ログを取り込みました。`,
    });
    setTagetomoPreview(null);
    setTagetomoText("");
  };

  const handleExport = () => {
    const payload = buildBackupPayload(useStudyStore.getState());
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `studyroute-backup-${getTodayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setBackupMessage({
      kind: "success",
      text: "バックアップファイルをダウンロードしました。",
    });
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const confirmed = window.confirm(
      "現在の学習データ・設定をバックアップの内容で上書きします。よろしいですか？",
    );
    if (!confirmed) return;

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const result = importBackupData(parsed);
      if (result.ok) {
        setBackupMessage({
          kind: "success",
          text: "バックアップデータを復元しました。",
        });
      } else {
        setBackupMessage({ kind: "error", text: result.error });
      }
    } catch {
      setBackupMessage({
        kind: "error",
        text: "JSONファイルの読み込みに失敗しました。ファイル形式を確認してください。",
      });
    }
  };

  return (
    <div className="space-y-4">
      <AnalyticsSection />

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <h2 className="text-sm font-black">表示・計画モード</h2>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold">計画モード</span>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 shrink-0">
              {(["minimum", "balanced"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPlanMode(m)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${planMode === m ? "bg-indigo-600 text-white" : "text-slate-500"}`}
                >
                  {m === "minimum" ? "厳選" : "通常"}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {planMode === "minimum"
              ? "厳選（優先度「高」のみ）：忙しい時期向け。優先度「高」の教材・宿題と、理解度 ×/△ の単元だけを計画に残します"
              : "通常（全教材）：未完了の単元・宿題をひと通り計画に含めます"}
          </p>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold">テーマ</span>
          <button
            type="button"
            onClick={toggleTheme}
            className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#181d2c] text-xs font-bold cursor-pointer"
          >
            {theme === "dark" ? "ダークモード" : "ライトモード"}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800">
          <span className="text-xs font-bold">
            ホーム画面「大目標カウントダウン」
          </span>
          <button
            type="button"
            onClick={() => setShowMajorGoalCountdown(!showMajorGoalCountdown)}
            aria-pressed={showMajorGoalCountdown}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              showMajorGoalCountdown
                ? "bg-indigo-600 text-white"
                : "bg-slate-100 dark:bg-[#181d2c] text-slate-500"
            }`}
          >
            {showMajorGoalCountdown ? "表示する" : "非表示"}
          </button>
        </div>
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-black">曜日別キャパ（分）</h2>
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5">
            {(["regular", "vacation"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setActiveProfile(p)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${activeProfile === p ? "bg-indigo-600 text-white" : "text-slate-500"}`}
              >
                {p === "regular" ? "通常" : "休暇"}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
          {DAYS.map(({ key, label }) => (
            <label
              key={key}
              className="flex flex-col items-center gap-1 p-2 rounded-xl bg-slate-50 dark:bg-[#181d2c]"
            >
              <span className="text-[11px] font-bold">{label}</span>
              <NumberInput
                key={`${activeProfile}-${key}`}
                min={0}
                step={15}
                value={cap.weekdayMinutes[key]}
                onChange={(val) =>
                  updateWeekdayCapacity(activeProfile, key, val)
                }
                className="w-full text-center text-xs font-bold py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
              />
            </label>
          ))}
        </div>
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <h2 className="text-sm font-black">イベント登録</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim() || !date) return;
            addEvent({
              title: title.trim(),
              type,
              targetDate: date,
              isArchived: false,
            });
            setTitle("");
            setDate("");
          }}
          className="space-y-2"
        >
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例: 期末考査、英検2級、共通テスト"
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={type}
              onChange={(e) => setType(e.target.value as StudyEvent["type"])}
              className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            >
              {(Object.keys(EVT) as StudyEvent["type"][]).map((k) => (
                <option key={k} value={k}>
                  {EVT[k]}
                </option>
              ))}
            </select>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
          >
            イベント追加
          </button>
        </form>
        {events.map((ev) => {
          const hasResult = Boolean(
            ev.resultMemo ||
            ev.resultPdf ||
            (ev.targetScores && Object.keys(ev.targetScores).length > 0) ||
            (ev.actualResults && Object.keys(ev.actualResults).length > 0),
          );
          return (
            <div
              key={ev.id}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c]"
            >
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">{ev.title}</p>
                <p className="text-[10px] text-slate-500">
                  {ev.targetDate} / {EVT[ev.type]}
                  {ev.resultPdf && (
                    <span className="ml-1.5 text-emerald-500 font-bold">
                      PDF有
                    </span>
                  )}
                  {!ev.resultPdf && hasResult && (
                    <span className="ml-1.5 text-indigo-500 font-bold">
                      記録有
                    </span>
                  )}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedEventId(ev.id)}
                  className="px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold cursor-pointer"
                >
                  結果・PDF
                </button>
                <button
                  type="button"
                  onClick={() => deleteEvent(ev.id)}
                  className="text-slate-400 hover:text-rose-500 p-1 cursor-pointer"
                >
                  <i className="fa-solid fa-trash text-xs"></i>
                </button>
              </div>
            </div>
          );
        })}
      </section>

      <EventResultModal
        event={selectedEvent}
        onClose={() => setSelectedEventId(null)}
        onSave={updateEvent}
      />

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <h2 className="text-sm font-black">データバックアップ</h2>
        <p className="text-[11px] text-slate-500">
          教材・イベント・宿題・タスク・学習ログ・設定を JSON
          形式で保存・復元できます。
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="py-2 px-3 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
          >
            JSON エクスポート
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="py-2 px-3 rounded-xl bg-slate-100 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
          >
            JSON インポート
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json"
          onChange={handleImportFile}
          className="hidden"
        />
        {backupMessage && (
          <p
            className={`text-xs font-bold px-3 py-2 rounded-xl ${
              backupMessage.kind === "success"
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "bg-rose-500/10 text-rose-600 dark:text-rose-400"
            }`}
          >
            {backupMessage.text}
          </p>
        )}
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <h2 className="text-sm font-black">タゲ友ログの取り込み</h2>
        <p className="text-[11px] text-slate-500">
          タゲ友から書き出した JSON ファイルを選択するか、JSON
          テキストを貼り付けて学習ログを重複なく追加できます。
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => tagetomoFileRef.current?.click()}
            className="py-2 px-3 rounded-xl bg-slate-100 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 text-xs font-bold cursor-pointer"
          >
            JSON ファイルを選択
          </button>
          <input
            ref={tagetomoFileRef}
            type="file"
            accept=".json"
            onChange={handleTagetomoFile}
            className="hidden"
          />
          {tagetomoText && (
            <button
              type="button"
              onClick={() => {
                setTagetomoText("");
                setTagetomoPreview(null);
                setTagetomoMessage(null);
              }}
              className="py-2 px-3 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 cursor-pointer"
            >
              クリア
            </button>
          )}
        </div>
        <textarea
          value={tagetomoText}
          onChange={(e) => parseTagetomoJson(e.target.value)}
          rows={4}
          placeholder='例: [{"id":"1","date":"2026-12-19","durationSec":600,"amount":30,"memo":"Section 1"}]'
          className="w-full px-3 py-2 text-[11px] font-mono rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800"
        />
        {tagetomoPreview && (
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-indigo-500/10">
            <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
              {tagetomoPreview.length > 0
                ? `新規取り込み対象: ${tagetomoPreview.length}件`
                : "新規で取り込めるログはありません（重複または0件）"}
            </span>
            <button
              type="button"
              disabled={tagetomoPreview.length === 0}
              onClick={handleImportTagetomoLogs}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              取り込む
            </button>
          </div>
        )}
        {tagetomoMessage && (
          <p
            className={`text-xs font-bold px-3 py-2 rounded-xl ${
              tagetomoMessage.kind === "success"
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "bg-rose-500/10 text-rose-600 dark:text-rose-400"
            }`}
          >
            {tagetomoMessage.text}
          </p>
        )}
      </section>
    </div>
  );
}

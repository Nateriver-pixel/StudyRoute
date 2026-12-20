import { useEffect, useRef, useState, type ChangeEvent } from "react";
import type { StudyEvent, Subject } from "../types/schemas";
import { deletePdf, getPdf, savePdf } from "../utils/pdfStorage";

const SUBJECT_ROWS: { key: Subject; label: string }[] = [
  { key: "english", label: "英語" },
  { key: "math", label: "数学" },
  { key: "japanese", label: "国語" },
  { key: "science", label: "理科" },
  { key: "social", label: "社会" },
  { key: "info", label: "情報" },
  { key: "other", label: "その他" },
];

interface EventResultModalProps {
  event: StudyEvent | null;
  onClose: () => void;
  onSave: (id: string, patch: Partial<Omit<StudyEvent, "id">>) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function EventResultModal({
  event,
  onClose,
  onSave,
}: EventResultModalProps) {
  const [targetScores, setTargetScores] = useState<Record<string, string>>({});
  const [actualResults, setActualResults] = useState<
    Record<string, { score?: string; deviation?: string }>
  >({});
  const [resultMemo, setResultMemo] = useState("");
  const [resultPdf, setResultPdf] =
    useState<StudyEvent["resultPdf"]>(undefined);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!event) return;
    setTargetScores(event.targetScores ? { ...event.targetScores } : {});
    setActualResults(event.actualResults ? { ...event.actualResults } : {});
    setResultMemo(event.resultMemo ?? "");
    setResultPdf(event.resultPdf);
    setStatusMsg(null);
  }, [event]);

  if (!event) return null;

  const handleTargetChange = (subject: string, value: string) => {
    setTargetScores((prev) => ({ ...prev, [subject]: value }));
  };

  const handleActualChange = (
    subject: string,
    field: "score" | "deviation",
    value: string,
  ) => {
    setActualResults((prev) => ({
      ...prev,
      [subject]: { ...prev[subject], [field]: value },
    }));
  };

  const handlePdfUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.type !== "application/pdf") {
      setStatusMsg("PDFファイルのみアップロードできます。");
      return;
    }

    setIsBusy(true);
    setStatusMsg(null);
    try {
      const pdfId = resultPdf?.id ?? `evt_pdf_${event.id}`;
      await savePdf(pdfId, file);
      const nextMeta = {
        id: pdfId,
        name: file.name,
        size: file.size,
        uploadedAt: Date.now(),
      };
      setResultPdf(nextMeta);
      onSave(event.id, { resultPdf: nextMeta });
      setStatusMsg("PDFを端末内（IndexedDB）に保存しました。");
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : "PDFの保存に失敗しました。",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handlePreviewPdf = async () => {
    if (!resultPdf) return;
    setIsBusy(true);
    setStatusMsg(null);
    try {
      const blob = await getPdf(resultPdf.id);
      if (!blob) {
        setStatusMsg("PDFデータが見つかりませんでした。");
        return;
      }
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : "PDFの読み込みに失敗しました。",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleDeletePdf = async () => {
    if (!resultPdf) return;
    setIsBusy(true);
    setStatusMsg(null);
    try {
      await deletePdf(resultPdf.id);
      setResultPdf(undefined);
      onSave(event.id, { resultPdf: undefined });
      setStatusMsg("PDFを削除しました。");
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : "PDFの削除に失敗しました。",
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleSave = () => {
    const cleanedTargets: Record<string, string> = {};
    Object.entries(targetScores).forEach(([k, v]) => {
      if (v.trim()) cleanedTargets[k] = v.trim();
    });

    const cleanedActuals: Record<
      string,
      { score?: string; deviation?: string }
    > = {};
    Object.entries(actualResults).forEach(([k, v]) => {
      const score = v?.score?.trim();
      const deviation = v?.deviation?.trim();
      if (score || deviation) {
        cleanedActuals[k] = {
          ...(score ? { score } : {}),
          ...(deviation ? { deviation } : {}),
        };
      }
    });

    onSave(event.id, {
      targetScores:
        Object.keys(cleanedTargets).length > 0 ? cleanedTargets : undefined,
      actualResults:
        Object.keys(cleanedActuals).length > 0 ? cleanedActuals : undefined,
      resultMemo: resultMemo.trim() ? resultMemo.trim() : undefined,
      resultPdf,
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-lg bg-white dark:bg-[#151926] rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 relative max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              {event.title}
            </h2>
            <p className="text-[11px] text-slate-500">
              {event.targetDate} / 目標点・結果ログ・成績表PDF
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {statusMsg && (
          <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 text-xs font-bold">
            {statusMsg}
          </div>
        )}

        <div className="space-y-2">
          <h3 className="text-xs font-black text-slate-700 dark:text-slate-200">
            教科別の目標点・結果・偏差値
          </h3>
          <div className="grid grid-cols-[56px_1fr_1fr_72px] gap-1.5 text-[10px] font-bold text-slate-400 px-1">
            <span>教科</span>
            <span>目標点</span>
            <span>実際の得点</span>
            <span>偏差値</span>
          </div>
          <div className="space-y-1.5">
            {SUBJECT_ROWS.map(({ key, label }) => (
              <div
                key={key}
                className="grid grid-cols-[56px_1fr_1fr_72px] gap-1.5 items-center"
              >
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200 px-1">
                  {label}
                </span>
                <input
                  type="text"
                  value={targetScores[key] ?? ""}
                  onChange={(e) => handleTargetChange(key, e.target.value)}
                  placeholder="例: 140/200"
                  className="px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-700"
                />
                <input
                  type="text"
                  value={actualResults[key]?.score ?? ""}
                  onChange={(e) =>
                    handleActualChange(key, "score", e.target.value)
                  }
                  placeholder="例: 132/200"
                  className="px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-700"
                />
                <input
                  type="text"
                  value={actualResults[key]?.deviation ?? ""}
                  onChange={(e) =>
                    handleActualChange(key, "deviation", e.target.value)
                  }
                  placeholder="62.5"
                  className="px-2 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-700"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <h3 className="text-xs font-black text-slate-700 dark:text-slate-200">
            振り返りメモ
          </h3>
          <textarea
            rows={3}
            value={resultMemo}
            onChange={(e) => setResultMemo(e.target.value)}
            placeholder="時間配分の反省、次回の目標、苦手単元などをメモ"
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-700"
          />
        </div>

        <div className="space-y-2 p-3 rounded-2xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-black text-slate-700 dark:text-slate-200">
                成績表 PDF（端末内保存）
              </h3>
              <p className="text-[10px] text-slate-500">
                IndexedDB
                に保存されるため、クラウド同期・localStorage容量を圧迫しません。
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-[11px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
            >
              PDF選択
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf"
              onChange={handlePdfUpload}
              className="hidden"
            />
          </div>

          {resultPdf ? (
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700">
              <div className="min-w-0">
                <p className="text-xs font-bold truncate">{resultPdf.name}</p>
                <p className="text-[10px] text-slate-500">
                  {formatBytes(resultPdf.size)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handlePreviewPdf}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  別タブ表示
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleDeletePdf}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-500 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  削除
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[11px] text-slate-400">
              PDFはまだ添付されていません。
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
          >
            保存する
          </button>
        </div>
      </div>
    </div>
  );
}

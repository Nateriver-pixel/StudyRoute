import { useEffect, useRef, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import type { Subject } from "../types/schemas";
import {
  extractHomeworkFromImage,
  type ExtractedHomeworkItem,
} from "../services/gemini";
import {
  compressImageToBase64,
  extractImageFromClipboard,
  readFileAsBase64,
  type CompressedImage,
} from "../utils/imageUtils";
import { DeadlineInput } from "./DeadlineInput";

type AttachedHomeworkFile = CompressedImage & {
  fileName?: string;
};

type HomeworkDraft = ExtractedHomeworkItem & {
  linkedEventId?: string;
};

const isPdfFile = (file: File | Blob): boolean =>
  file.type === "application/pdf" ||
  (file instanceof File && file.name.toLowerCase().endsWith(".pdf"));

const SUBJECTS: Record<Subject, string> = {
  english: "英語",
  math: "数学",
  japanese: "国語",
  science: "理科",
  social: "社会",
  info: "情報",
  other: "その他",
};

const getTodayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function HomeworkImageModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { addHomework, events, breaks } = useStudyStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<AttachedHomeworkFile | null>(null);
  const [customInstruction, setCustomInstruction] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<HomeworkDraft[] | null>(null);
  const [bulkDueDate, setBulkDueDate] = useState("");
  const [bulkLinkedEventId, setBulkLinkedEventId] = useState<
    string | undefined
  >(undefined);

  const resetAndClose = () => {
    setImage(null);
    setCustomInstruction("");
    setLoading(false);
    setError(null);
    setDrafts(null);
    setBulkDueDate("");
    setBulkLinkedEventId(undefined);
    onClose();
  };

  const handleFile = async (file: File | Blob) => {
    setError(null);
    try {
      if (isPdfFile(file)) {
        const pdf = await readFileAsBase64(file);
        setImage({
          ...pdf,
          mimeType: file.type || "application/pdf",
          fileName: file instanceof File ? file.name : "document.pdf",
        });
      } else {
        setImage(await compressImageToBase64(file, 1600, 0.8));
      }
      setDrafts(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "ファイルの処理に失敗しました。",
      );
    }
  };

  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const pasted = extractImageFromClipboard(e);
      if (pasted) {
        e.preventDefault();
        void handleFile(pasted);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [open]);

  if (!open) return null;

  const handleExtract = async () => {
    if (!image) return;
    setLoading(true);
    setError(null);
    try {
      setDrafts(
        await extractHomeworkFromImage(
          image.base64,
          image.mimeType,
          getTodayKey(),
          customInstruction,
        ),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "宿題の抽出に失敗しました。",
      );
    } finally {
      setLoading(false);
    }
  };

  const updateDraft = <K extends keyof HomeworkDraft>(
    i: number,
    k: K,
    v: HomeworkDraft[K],
  ) =>
    setDrafts((p) =>
      p ? p.map((it, idx) => (idx === i ? { ...it, [k]: v } : it)) : p,
    );

  const updateDraftDeadline = (
    i: number,
    next: { dueDate: string; linkedEventId?: string },
  ) =>
    setDrafts((p) =>
      p
        ? p.map((it, idx) =>
            idx === i
              ? {
                  ...it,
                  dueDate: next.dueDate,
                  linkedEventId: next.linkedEventId,
                }
              : it,
          )
        : p,
    );

  const handleApplyBulkDeadline = () => {
    if (!bulkDueDate) return;
    setDrafts((p) =>
      p
        ? p.map((it) => ({
            ...it,
            dueDate: bulkDueDate,
            linkedEventId: bulkLinkedEventId,
          }))
        : p,
    );
  };

  const handleRegister = () => {
    if (!drafts) return;
    const valid = drafts.filter((d) => d.title.trim().length > 0);
    if (!valid.length)
      return setError("登録する宿題のタイトルを入力してください。");
    for (const d of valid) {
      addHomework({
        title: d.title.trim(),
        subject: d.subject,
        rangeText: d.rangeText.trim(),
        dueDate: d.dueDate,
        linkedEventId: d.linkedEventId,
        estimatedMinutes:
          typeof d.estimatedMinutes === "number" && d.estimatedMinutes > 0
            ? Math.round(d.estimatedMinutes)
            : undefined,
        isDone: false,
        priority: "high",
      });
    }
    resetAndClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-camera text-indigo-500"></i>
            画像・PDFから宿題を読み込む
          </h3>
          <button
            type="button"
            onClick={resetAndClose}
            className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>
        <div
          onClick={() => fileInputRef.current?.click()}
          className="rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#181d2c] p-4 text-center cursor-pointer hover:border-indigo-500 transition"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = "";
            }}
          />
          {image ? (
            <div className="space-y-1">
              {image.mimeType === "application/pdf" ? (
                <div className="flex flex-col items-center justify-center gap-2 py-4">
                  <div className="flex items-center gap-2">
                    <i className="fa-solid fa-file-pdf text-2xl text-rose-500"></i>
                    <span className="inline-flex items-center rounded-md bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-400 border border-rose-500/30">
                      PDF
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200 max-w-full truncate px-2">
                    {image.fileName ?? "PDFファイル"}
                  </p>
                </div>
              ) : (
                <img
                  src={image.dataUrl}
                  alt="宿題プレビュー"
                  className="max-h-44 mx-auto rounded-lg object-contain"
                />
              )}
              <p className="text-[10px] text-slate-500">
                クリックで変更 / Ctrl+V で画像を貼り付け
              </p>
            </div>
          ) : (
            <div className="space-y-1 py-2">
              <i className="fa-regular fa-image text-2xl text-slate-400"></i>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                画像・PDFを選択 / カメラ起動
              </p>
              <p className="text-[10px] text-slate-500">
                または Ctrl+V で画像を貼り付け
              </p>
            </div>
          )}
        </div>

        <label className="block space-y-1">
          <span className="text-[10px] font-bold text-slate-500">
            備考・AIへの指示（任意）
          </span>
          <textarea
            value={customInstruction}
            onChange={(e) => setCustomInstruction(e.target.value)}
            rows={2}
            placeholder="例: 〜は無視していい / 練習問題ではなく例題のみ抽出 / 〇ページ〜〇ページだけ対象"
            className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-700 resize-y"
          />
        </label>

        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-2 text-xs text-rose-600 dark:text-rose-400">
            {error}
          </div>
        )}

        {drafts === null ? (
          <button
            type="button"
            disabled={!image || loading}
            onClick={() => void handleExtract()}
            className="w-full py-2.5 rounded-xl bg-indigo-600 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <i className="fa-solid fa-spinner fa-spin"></i>抽出中...
              </>
            ) : (
              <>
                <i className="fa-solid fa-wand-magic-sparkles"></i>
                AIで宿題を抽出
              </>
            )}
          </button>
        ) : (
          <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between">
              <p className="text-xs font-black">
                確認・修正（{drafts.length}件）
              </p>
              <button
                type="button"
                onClick={() =>
                  setDrafts((p) => [
                    ...(p ?? []),
                    {
                      title: "",
                      subject: "other",
                      rangeText: "",
                      dueDate: getTodayKey(),
                      estimatedMinutes: 30,
                    },
                  ])
                }
                className="text-[11px] font-bold text-indigo-500 cursor-pointer"
              >
                ＋ 行を追加
              </button>
            </div>
            {drafts.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-2">
                宿題が見つかりませんでした
              </p>
            ) : (
              <>
                <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 p-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                      全件の期限を一括設定
                    </span>
                    <button
                      type="button"
                      onClick={handleApplyBulkDeadline}
                      disabled={!bulkDueDate}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-[11px] font-bold cursor-pointer disabled:cursor-not-allowed shrink-0"
                    >
                      全件に適用
                    </button>
                  </div>
                  <DeadlineInput
                    dueDate={bulkDueDate}
                    linkedEventId={bulkLinkedEventId}
                    events={events}
                    breaks={breaks}
                    onChange={(next) => {
                      setBulkDueDate(next.dueDate);
                      setBulkLinkedEventId(next.linkedEventId);
                    }}
                    compact
                  />
                </div>
                {drafts.map((d, i) => (
                  <div
                    key={i}
                    className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2 space-y-1.5"
                  >
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={d.title}
                        onChange={(e) =>
                          updateDraft(i, "title", e.target.value)
                        }
                        placeholder="タイトル"
                        className="flex-1 min-w-0 px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((p) =>
                            p ? p.filter((_, idx) => idx !== i) : p,
                          )
                        }
                        className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <i className="fa-solid fa-trash text-xs"></i>
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={d.subject}
                        onChange={(e) =>
                          updateDraft(i, "subject", e.target.value as Subject)
                        }
                        className="px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                      >
                        {(Object.keys(SUBJECTS) as Subject[]).map((k) => (
                          <option key={k} value={k}>
                            {SUBJECTS[k]}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={d.rangeText}
                        onChange={(e) =>
                          updateDraft(i, "rangeText", e.target.value)
                        }
                        placeholder="範囲"
                        className="px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <DeadlineInput
                        dueDate={d.dueDate}
                        linkedEventId={d.linkedEventId}
                        events={events}
                        breaks={breaks}
                        onChange={(next) => updateDraftDeadline(i, next)}
                        compact
                      />
                      <div className="flex items-center gap-1 max-w-[120px]">
                        <input
                          type="number"
                          min={1}
                          value={d.estimatedMinutes}
                          onChange={(e) =>
                            updateDraft(
                              i,
                              "estimatedMinutes",
                              Number(e.target.value),
                            )
                          }
                          className="w-full px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                        />
                        <span className="text-[11px] text-slate-500">分</span>
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleExtract()}
                disabled={loading}
                className="flex-1 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 text-xs font-bold cursor-pointer"
              >
                再抽出
              </button>
              <button
                type="button"
                onClick={handleRegister}
                className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
              >
                登録
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

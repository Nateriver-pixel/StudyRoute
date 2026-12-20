import { useEffect, useRef, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import {
  extractSectionsFromImage,
  type ExtractedSectionItem,
} from "../services/gemini";
import {
  compressImageToBase64,
  extractImageFromClipboard,
  type CompressedImage,
} from "../utils/imageUtils";

export function TocImageModal({
  materialId,
  onClose,
}: {
  materialId: string | null;
  onClose: () => void;
}) {
  const { addMaterialSection } = useStudyStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<CompressedImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<ExtractedSectionItem[] | null>(null);

  const resetAndClose = () => {
    setImage(null);
    setLoading(false);
    setError(null);
    setDrafts(null);
    onClose();
  };

  const handleFile = async (file: File | Blob) => {
    setError(null);
    try {
      setImage(await compressImageToBase64(file, 1600, 0.8));
      setDrafts(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "画像の処理に失敗しました。",
      );
    }
  };

  useEffect(() => {
    if (!materialId) return;
    const onPaste = (e: ClipboardEvent) => {
      const pasted = extractImageFromClipboard(e);
      if (pasted) {
        e.preventDefault();
        void handleFile(pasted);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [materialId]);

  if (!materialId) return null;

  const handleExtract = async () => {
    if (!image) return;
    setLoading(true);
    setError(null);
    try {
      setDrafts(await extractSectionsFromImage(image.base64, image.mimeType));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "単元の抽出に失敗しました。",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSave = () => {
    if (!drafts) return;
    const valid = drafts.filter((d) => d.title.trim().length > 0);
    if (!valid.length) return setError("登録する単元名を入力してください。");
    for (const d of valid) {
      const start = Number(d.startUnit) || 1;
      addMaterialSection(materialId, {
        title: d.title.trim(),
        startUnit: start,
        endUnit: Number(d.endUnit) || start,
        eventIds: [],
      });
    }
    resetAndClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-list-ol text-indigo-500"></i>
            目次画像から単元を読み込む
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
          onClick={() => fileRef.current?.click()}
          className="rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#181d2c] p-4 text-center cursor-pointer hover:border-indigo-500 transition"
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = "";
            }}
          />
          {image ? (
            <div className="space-y-1">
              <img
                src={image.dataUrl}
                alt="目次プレビュー"
                className="max-h-44 mx-auto rounded-lg object-contain"
              />
              <p className="text-[10px] text-slate-500">
                クリックで変更 / Ctrl+V で貼り付け
              </p>
            </div>
          ) : (
            <div className="space-y-1 py-2">
              <i className="fa-regular fa-image text-2xl text-slate-400"></i>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                目次画像を選択
              </p>
              <p className="text-[10px] text-slate-500">
                または Ctrl+V で貼り付け
              </p>
            </div>
          )}
        </div>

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
                AIで単元を抽出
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
                    { title: "", startUnit: 1, endUnit: 1 },
                  ])
                }
                className="text-[11px] font-bold text-indigo-500 cursor-pointer"
              >
                ＋ 行を追加
              </button>
            </div>
            {drafts.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-2">
                単元が見つかりませんでした
              </p>
            ) : (
              drafts.map((d, i) => (
                <div
                  key={i}
                  className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-2 flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={d.title}
                    onChange={(e) =>
                      setDrafts((p) =>
                        p
                          ? p.map((it, idx) =>
                              idx === i ? { ...it, title: e.target.value } : it,
                            )
                          : p,
                      )
                    }
                    placeholder="単元名"
                    className="flex-1 min-w-0 px-2 py-1 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                  />
                  <input
                    type="number"
                    value={d.startUnit}
                    onChange={(e) =>
                      setDrafts((p) =>
                        p
                          ? p.map((it, idx) =>
                              idx === i
                                ? { ...it, startUnit: Number(e.target.value) }
                                : it,
                            )
                          : p,
                      )
                    }
                    className="w-12 px-1 py-1 text-xs text-center rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
                  />
                  <span className="text-[10px] text-slate-400">〜</span>
                  <input
                    type="number"
                    value={d.endUnit}
                    onChange={(e) =>
                      setDrafts((p) =>
                        p
                          ? p.map((it, idx) =>
                              idx === i
                                ? { ...it, endUnit: Number(e.target.value) }
                                : it,
                            )
                          : p,
                      )
                    }
                    className="w-12 px-1 py-1 text-xs text-center rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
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
              ))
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
                onClick={handleSave}
                className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
              >
                OK（一括追加）
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

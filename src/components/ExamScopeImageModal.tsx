import { useEffect, useRef, useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import {
  extractExamScopeFromImage,
  type ExtractedExamScopeItem,
} from "../services/gemini";
import {
  compressImageToBase64,
  extractImageFromClipboard,
  type CompressedImage,
} from "../utils/imageUtils";
import {
  MASTER_SUBJECTS,
  normalizeSubjectName,
  toSubjectCategory,
  type MasterSubject,
} from "../utils/subjects";
import type { Material } from "../types/schemas";

interface StagedRow extends ExtractedExamScopeItem {
  checked: boolean;
  targetMaterialId: string;
}

function findMatchingMaterialId(
  materials: Material[],
  rawName: string,
): string {
  const query = rawName.trim().toLowerCase();
  if (!query) return "";
  const exact = materials.find((m) => m.name.trim().toLowerCase() === query);
  if (exact) return exact.id;
  const partial = materials.find((m) => {
    const mn = m.name.trim().toLowerCase();
    return mn.length >= 2 && (mn.includes(query) || query.includes(mn));
  });
  return partial ? partial.id : "";
}

export function ExamScopeImageModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { materials, addMaterial, addMaterialSection } = useStudyStore();
  const fileRef = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<CompressedImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<StagedRow[] | null>(null);

  const resetAndClose = () => {
    setImage(null);
    setLoading(false);
    setError(null);
    setRows(null);
    onClose();
  };

  const handleFile = async (file: File | Blob) => {
    setError(null);
    try {
      setImage(await compressImageToBase64(file, 1600, 0.8));
      setRows(null);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "画像の処理に失敗しました。",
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
      const extracted = await extractExamScopeFromImage(
        image.base64,
        image.mimeType,
      );
      setRows(
        extracted.map((item) => ({
          ...item,
          checked: true,
          targetMaterialId: findMatchingMaterialId(
            materials,
            item.materialName,
          ),
        })),
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "考査範囲の抽出に失敗しました。",
      );
    } finally {
      setLoading(false);
    }
  };

  const updateRow = <K extends keyof StagedRow>(
    i: number,
    k: K,
    v: StagedRow[K],
  ) =>
    setRows((prev) =>
      prev ? prev.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)) : prev,
    );

  const handleApply = () => {
    if (!rows) return;
    const selected = rows.filter(
      (r) => r.checked && (r.unitName.trim() || r.rangeText.trim()),
    );
    if (selected.length === 0) {
      setError(
        "反映する行にチェックを入れ、単元名または範囲を入力してください。",
      );
      return;
    }
    const createdByKey = new Map<string, string>();
    const latestMaterials = useStudyStore.getState().materials;

    for (const r of selected) {
      const masterSubj: MasterSubject | null =
        r.normalizedSubject ?? normalizeSubjectName(r.subjectRaw);
      let matId = r.targetMaterialId;
      if (!matId) {
        const matName =
          r.materialName.trim() ||
          (masterSubj ? `${masterSubj} 考査範囲` : "考査範囲");
        const cacheKey = `${masterSubj ?? "unknown"}|${matName.toLowerCase()}`;
        const cached = createdByKey.get(cacheKey);
        if (cached) {
          matId = cached;
        } else {
          const existing = latestMaterials.find(
            (m) => m.name.trim().toLowerCase() === matName.toLowerCase(),
          );
          if (existing) {
            matId = existing.id;
          } else {
            addMaterial({
              name: matName,
              subject: toSubjectCategory(masterSubj),
              subjectName: masterSubj ?? undefined,
              unit: "section",
              totalAmount: 0,
              completedAmount: 0,
              currentLap: 1,
              minutesPerUnit: 30,
              priority: "high",
              sections: [],
              eventIds: [],
            });
            const after = useStudyStore.getState().materials;
            matId = after[after.length - 1]?.id ?? "";
          }
          if (matId) createdByKey.set(cacheKey, matId);
        }
      }
      if (matId) {
        addMaterialSection(matId, {
          title: r.unitName.trim() || r.rangeText.trim(),
          startUnit: 0,
          endUnit: 0,
          rangeText: r.rangeText.trim() || undefined,
          memo: r.note.trim() || undefined,
          isExamScope: true,
          estimatedMinutes: 30,
          eventIds: [],
          updatedAt: Date.now(),
        });
      }
    }
    resetAndClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3">
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-black flex items-center gap-2">
            <i className="fa-solid fa-table-list text-indigo-500"></i>
            考査範囲表・目次から追加（確認付き）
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
          className="rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#181d2c] p-3 text-center cursor-pointer hover:border-indigo-500 transition"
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
                alt="考査範囲表プレビュー"
                className="max-h-56 mx-auto rounded-lg object-contain"
              />
              <p className="text-[10px] text-slate-500">
                クリックで変更 / Ctrl+V で貼り付け
              </p>
            </div>
          ) : (
            <div className="space-y-1 py-3">
              <i className="fa-regular fa-image text-2xl text-slate-400"></i>
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                考査範囲表・目次の画像を選択 / 撮影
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
        {rows === null ? (
          <button
            type="button"
            disabled={!image || loading}
            onClick={() => void handleExtract()}
            className="w-full py-2.5 rounded-xl bg-indigo-600 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-2"
          >
            {loading ? (
              <>
                <i className="fa-solid fa-spinner fa-spin"></i>AIで抽出中...
              </>
            ) : (
              <>
                <i className="fa-solid fa-wand-magic-sparkles"></i>
                AIで考査範囲を抽出（確認画面へ）
              </>
            )}
          </button>
        ) : (
          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-black">
                確認・修正（{rows.filter((r) => r.checked).length} /{" "}
                {rows.length} 件選択中）
              </p>
              <button
                type="button"
                onClick={() =>
                  setRows((p) => [
                    ...(p ?? []),
                    {
                      checked: true,
                      subjectRaw: "",
                      normalizedSubject: null,
                      materialName: "",
                      unitName: "",
                      rangeText: "",
                      note: "",
                      confidence: "low",
                      targetMaterialId: "",
                    },
                  ])
                }
                className="text-[11px] font-bold text-indigo-500 cursor-pointer"
              >
                ＋ 行を追加
              </button>
            </div>
            <div className="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
              ※
              AI抽出結果はまだ未登録です。修正後「この内容で反映」を押したときのみ登録されます。
            </div>
            {rows.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-4">
                抽出できる項目が見つかりませんでした
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-separate border-spacing-y-1.5 min-w-[680px]">
                  <thead>
                    <tr className="text-[10px] text-slate-500 text-left">
                      <th className="px-1 w-8">反映</th>
                      <th className="px-1 w-32">教科</th>
                      <th className="px-1 w-40">登録先教材</th>
                      <th className="px-1 w-36">単元名</th>
                      <th className="px-1 w-32">範囲・単位</th>
                      <th className="px-1">メモ</th>
                      <th className="px-1 w-8"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => {
                      const needsCheck =
                        r.confidence === "low" || r.normalizedSubject === null;
                      const cls =
                        "w-full px-1.5 py-1 text-[11px] rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700";
                      return (
                        <tr
                          key={i}
                          className={`rounded-xl bg-slate-50 dark:bg-[#181d2c] ${needsCheck ? "ring-2 ring-amber-400/80" : "ring-1 ring-slate-200 dark:ring-slate-800"}`}
                        >
                          <td className="px-2 py-2 text-center align-top">
                            <input
                              type="checkbox"
                              checked={r.checked}
                              onChange={(e) =>
                                updateRow(i, "checked", e.target.checked)
                              }
                              className="cursor-pointer accent-indigo-600 mt-1"
                            />
                          </td>
                          <td className="px-1 py-1.5 align-top space-y-1">
                            <select
                              value={r.normalizedSubject ?? ""}
                              onChange={(e) =>
                                updateRow(
                                  i,
                                  "normalizedSubject",
                                  (e.target.value as MasterSubject) || null,
                                )
                              }
                              className={`w-full px-1.5 py-1 text-[11px] rounded-lg bg-white dark:bg-[#121622] border ${r.normalizedSubject === null ? "border-amber-400" : "border-slate-200 dark:border-slate-700"}`}
                            >
                              <option value="">（未一致・要選択）</option>
                              {MASTER_SUBJECTS.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                            {needsCheck && (
                              <div className="flex items-center gap-1 flex-wrap">
                                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-400 text-slate-900">
                                  要確認
                                </span>
                                {r.subjectRaw && (
                                  <span className="text-[9px] text-slate-400 truncate max-w-[90px]">
                                    {r.subjectRaw}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-1 py-1.5 align-top space-y-1">
                            <select
                              value={r.targetMaterialId}
                              onChange={(e) =>
                                updateRow(i, "targetMaterialId", e.target.value)
                              }
                              className={cls}
                            >
                              <option value="">＋ 新規作成</option>
                              {materials.map((m) => (
                                <option key={m.id} value={m.id}>
                                  既存: {m.name}
                                </option>
                              ))}
                            </select>
                            {!r.targetMaterialId && (
                              <input
                                type="text"
                                value={r.materialName}
                                onChange={(e) =>
                                  updateRow(i, "materialName", e.target.value)
                                }
                                placeholder="新規教材名"
                                className={cls}
                              />
                            )}
                          </td>
                          <td className="px-1 py-1.5 align-top">
                            <input
                              type="text"
                              value={r.unitName}
                              onChange={(e) =>
                                updateRow(i, "unitName", e.target.value)
                              }
                              placeholder="単元名"
                              className={cls}
                            />
                          </td>
                          <td className="px-1 py-1.5 align-top">
                            <input
                              type="text"
                              value={r.rangeText}
                              onChange={(e) =>
                                updateRow(i, "rangeText", e.target.value)
                              }
                              placeholder="P.100〜112"
                              className={cls}
                            />
                          </td>
                          <td className="px-1 py-1.5 align-top">
                            <input
                              type="text"
                              value={r.note}
                              onChange={(e) =>
                                updateRow(i, "note", e.target.value)
                              }
                              placeholder="丸印のみ 等"
                              className={cls}
                            />
                          </td>
                          <td className="px-1 py-1.5 text-center align-top">
                            <button
                              type="button"
                              onClick={() =>
                                setRows((p) =>
                                  p ? p.filter((_, idx) => idx !== i) : p,
                                )
                              }
                              className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"
                            >
                              <i className="fa-solid fa-trash text-xs"></i>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex gap-2 pt-1">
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
                onClick={handleApply}
                className="flex-1 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer"
              >
                この内容で反映
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

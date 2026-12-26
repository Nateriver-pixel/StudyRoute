import { useState } from "react";

export const UNIT_LABEL_OPTIONS = ["問", "ページ", "単元", "セット"] as const;

export type EstimatedMinutesValue = {
  estimatedMinutes?: number;
  unitCount?: number;
  unitLabel?: string;
  minutesPerUnit?: number;
};

type Props = {
  value: EstimatedMinutesValue;
  onChange: (next: EstimatedMinutesValue) => void;
  compact?: boolean;
  label?: string;
  helperText?: string;
  /** 優先適用される入力欄のモード（未指定時は強調切り替えなし） */
  activeMode?: "total" | "perUnit";
  /** activeMode="perUnit" 時に 分/単位 の空欄プレースホルダーへ表示する既定値 */
  defaultMinutesPerUnit?: number;
};

export function EstimatedMinutesInput({
  value,
  onChange,
  compact = false,
  label = "目安",
  helperText,
  activeMode,
  defaultMinutesPerUnit,
}: Props) {
  const [unitCountDraft, setUnitCountDraft] = useState<string | null>(null);
  const [minutesPerUnitDraft, setMinutesPerUnitDraft] = useState<string | null>(
    null,
  );

  const unitLabel = value.unitLabel ?? "問";
  const unitCountStr =
    unitCountDraft !== null
      ? unitCountDraft
      : typeof value.unitCount === "number" && value.unitCount > 0
        ? String(value.unitCount)
        : "";
  const minutesPerUnitStr =
    minutesPerUnitDraft !== null
      ? minutesPerUnitDraft
      : typeof value.minutesPerUnit === "number" && value.minutesPerUnit > 0
        ? String(value.minutesPerUnit)
        : "";

  const estMinutesStr =
    typeof value.estimatedMinutes === "number" && value.estimatedMinutes > 0
      ? String(value.estimatedMinutes)
      : "";
  const applyCalc = (
    nextCount: number | undefined,
    nextLabel: string,
    nextPerUnit: number | undefined,
  ) => {
    const hasBoth =
      typeof nextCount === "number" &&
      Number.isFinite(nextCount) &&
      nextCount > 0 &&
      typeof nextPerUnit === "number" &&
      Number.isFinite(nextPerUnit) &&
      nextPerUnit > 0;
    onChange({
      estimatedMinutes: hasBoth
        ? Math.max(1, Math.round(nextCount * nextPerUnit))
        : value.estimatedMinutes,
      unitCount: nextCount,
      unitLabel: nextLabel,
      minutesPerUnit: nextPerUnit,
    });
  };

  const inputCls = compact
    ? "px-1.5 py-1 text-[11px] rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
    : "px-2 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700";
  const activeInputRing =
    "border-emerald-500 dark:border-emerald-400 ring-1 ring-emerald-500/30 font-bold text-slate-900 dark:text-slate-100";
  const isTotalActive = activeMode === "total";
  const isPerUnitActive = activeMode === "perUnit";
  const perUnitPlaceholder =
    isPerUnitActive && typeof defaultMinutesPerUnit === "number"
      ? `未入力時は ${defaultMinutesPerUnit}`
      : "分/単位";

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          className={`flex items-center gap-1 shrink-0 transition-opacity ${
            isPerUnitActive ? "opacity-50" : ""
          }`}
        >
          <span
            className={`text-[10px] font-bold ${
              isTotalActive
                ? "text-emerald-700 dark:text-emerald-300"
                : "text-slate-500"
            }`}
          >
            {label}
          </span>
          <input
            type="number"
            min={1}
            value={estMinutesStr}
            onChange={(e) => {
              const raw = e.target.value;
              const n = Number(raw);
              onChange({
                ...value,
                estimatedMinutes:
                  raw !== "" && Number.isFinite(n) && n > 0
                    ? Math.max(1, Math.round(n))
                    : undefined,
              });
            }}
            placeholder="任意"
            aria-label={`${label}時間（分）`}
            className={`${inputCls} w-16 ${isTotalActive ? activeInputRing : ""}`}
          />
          <span className="text-[11px] text-slate-500">分</span>
          {isPerUnitActive && (
            <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700/80 text-slate-500 dark:text-slate-400">
              範囲ありのため未使用
            </span>
          )}
        </div>
        <div
          className={`flex items-center gap-1 flex-wrap text-[11px] text-slate-500 transition-opacity ${
            isTotalActive ? "opacity-55 focus-within:opacity-100" : ""
          }`}
        >
          <span className="text-[10px] text-slate-400">
            （{isTotalActive ? "補助・自動計算:" : "自動計算:"}
          </span>
          <input
            type="number"
            min={1}
            step="any"
            value={unitCountStr}
            onChange={(e) => {
              const raw = e.target.value;
              setUnitCountDraft(raw);
              if (raw.trim() === "") {
                applyCalc(undefined, unitLabel, value.minutesPerUnit);
                return;
              }
              const n = Number(raw);
              if (Number.isFinite(n) && n > 0) {
                applyCalc(n, unitLabel, value.minutesPerUnit);
              }
            }}
            onBlur={() => setUnitCountDraft(null)}
            placeholder="数量"
            aria-label="数量"
            className={`${inputCls} w-14 ${isPerUnitActive ? "opacity-60" : ""}`}
          />
          <select
            value={unitLabel}
            onChange={(e) =>
              applyCalc(value.unitCount, e.target.value, value.minutesPerUnit)
            }
            aria-label="単位"
            className={`${inputCls} ${isPerUnitActive ? "opacity-60" : ""}`}
          >
            {UNIT_LABEL_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          <span className={isPerUnitActive ? "opacity-60" : ""}>×</span>
          <input
            type="number"
            min={0.1}
            step="any"
            value={minutesPerUnitStr}
            onChange={(e) => {
              const raw = e.target.value;
              setMinutesPerUnitDraft(raw);
              if (raw.trim() === "") {
                applyCalc(value.unitCount, unitLabel, undefined);
                return;
              }
              const n = Number(raw);
              if (Number.isFinite(n) && n > 0) {
                applyCalc(value.unitCount, unitLabel, n);
              }
            }}
            onBlur={() => setMinutesPerUnitDraft(null)}
            placeholder={perUnitPlaceholder}
            aria-label="1単位あたりの時間（分）"
            className={`${inputCls} ${
              isPerUnitActive ? `w-24 ${activeInputRing}` : "w-16"
            }`}
          />
          <span
            className={
              isPerUnitActive
                ? "font-bold text-emerald-700 dark:text-emerald-300"
                : ""
            }
          >
            分/単位
          </span>
          {isPerUnitActive && (
            <span className="text-[9px] font-bold px-1 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
              優先
            </span>
          )}
          <span>）</span>
        </div>
      </div>
      {helperText && (
        <p className="text-[10px] leading-relaxed text-slate-500 dark:text-slate-400">
          {helperText}
        </p>
      )}
    </div>
  );
}

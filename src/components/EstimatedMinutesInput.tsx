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
};

export function EstimatedMinutesInput({
  value,
  onChange,
  compact = false,
  label = "目安",
  helperText,
}: Props) {
  const unitLabel = value.unitLabel ?? "問";
  const unitCountStr =
    typeof value.unitCount === "number" && value.unitCount > 0
      ? String(value.unitCount)
      : "";
  const minutesPerUnitStr =
    typeof value.minutesPerUnit === "number" && value.minutesPerUnit > 0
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

  const parsePositive = (raw: string): number | undefined => {
    if (raw.trim() === "") return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const inputCls = compact
    ? "px-1.5 py-1 text-[11px] rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700"
    : "px-2 py-1.5 text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700";

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-1 shrink-0">
          <span className="text-[10px] font-bold text-slate-500">{label}</span>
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
            className={`${inputCls} w-16`}
          />
          <span className="text-[11px] text-slate-500">分</span>
        </div>
        <div className="flex items-center gap-1 flex-wrap text-[11px] text-slate-500">
          <span className="text-[10px] text-slate-400">（自動計算:</span>
          <input
            type="number"
            min={1}
            step="any"
            value={unitCountStr}
            onChange={(e) =>
              applyCalc(
                parsePositive(e.target.value),
                unitLabel,
                value.minutesPerUnit,
              )
            }
            placeholder="数量"
            aria-label="数量"
            className={`${inputCls} w-14`}
          />
          <select
            value={unitLabel}
            onChange={(e) =>
              applyCalc(value.unitCount, e.target.value, value.minutesPerUnit)
            }
            aria-label="単位"
            className={inputCls}
          >
            {UNIT_LABEL_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
          <span>×</span>
          <input
            type="number"
            min={0.1}
            step="any"
            value={minutesPerUnitStr}
            onChange={(e) =>
              applyCalc(value.unitCount, unitLabel, parsePositive(e.target.value))
            }
            placeholder="分/単位"
            aria-label="1単位あたりの時間（分）"
            className={`${inputCls} w-16`}
          />
          <span>分）</span>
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

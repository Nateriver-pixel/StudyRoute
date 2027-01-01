import type { MouseEvent } from "react";
import type { Understanding } from "../types/schemas";

export interface UnderstandingOption {
  key: Understanding;
  label: string;
  activeCls: string;
}

export const UNDERSTANDING_OPTS: UnderstandingOption[] = [
  {
    key: "perfect",
    label: "◎",
    activeCls: "bg-emerald-500 text-white border-emerald-500",
  },
  {
    key: "ok",
    label: "〇",
    activeCls: "bg-indigo-500 text-white border-indigo-500",
  },
  {
    key: "shaky",
    label: "△",
    activeCls: "bg-amber-500 text-white border-amber-500",
  },
  {
    key: "ng",
    label: "×",
    activeCls: "bg-rose-500 text-white border-rose-500",
  },
];

interface UnderstandingButtonsProps {
  value?: Understanding;
  onChange: (next?: Understanding) => void;
  size?: "sm" | "md";
  className?: string;
}

export function UnderstandingButtons({
  value,
  onChange,
  size = "md",
  className = "",
}: UnderstandingButtonsProps) {
  const isSm = size === "sm";
  const btnSizeCls = isSm
    ? "min-w-8 min-h-8 px-1.5 text-[11px]"
    : "min-w-8 min-h-8 px-2 text-xs";

  const handleClick = (e: MouseEvent, optKey: Understanding) => {
    e.stopPropagation();
    onChange(value === optKey ? undefined : optKey);
  };

  return (
    <div
      className={`flex items-center gap-1 shrink-0 ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      {UNDERSTANDING_OPTS.map((opt) => {
        const active = value === opt.key;
        return (
          <button
            key={opt.key}
            type="button"
            onClick={(e) => handleClick(e, opt.key)}
            className={`${btnSizeCls} rounded-lg font-black border cursor-pointer transition ${
              active
                ? opt.activeCls
                : "bg-white dark:bg-[#121622] border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
            }`}
            aria-label={`評価を${opt.label}にする`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

import type { GenerateStudyPlanOutput } from "../../utils/planner";

export interface DiagnosticsBadgeListProps {
  warnings: GenerateStudyPlanOutput["warnings"];
  unallocated: GenerateStudyPlanOutput["unallocated"];
}

type DiagnosticBadgeMeta = {
  code: string;
  label: string;
  className: string;
};

const DIAGNOSTIC_META_MAP: Record<string, DiagnosticBadgeMeta> = {
  DEADLINE_MISSED: {
    code: "DEADLINE_MISSED",
    label: "締切超過",
    className:
      "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30",
  },
  CAPACITY_EXCEEDED: {
    code: "CAPACITY_EXCEEDED",
    label: "容量超過",
    className:
      "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30",
  },
  PREREQUISITE_BLOCKED: {
    code: "PREREQUISITE_BLOCKED",
    label: "前提ブロック",
    className:
      "bg-rose-500/15 text-rose-600 dark:text-rose-300 border border-rose-500/30",
  },
  PAIRING_RELAXED: {
    code: "PAIRING_RELAXED",
    label: "ペア緩和",
    className:
      "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30",
  },
};

const detectDiagnosticMeta = (warning: string): DiagnosticBadgeMeta | null => {
  for (const [code, meta] of Object.entries(DIAGNOSTIC_META_MAP)) {
    if (warning.includes(code)) {
      return meta;
    }
  }
  return null;
};

const stripDiagnosticCodePrefix = (warning: string): string =>
  warning.replace(/^\[[A-Z_]+\]\s*/, "");

export function DiagnosticsBadgeList({
  warnings,
  unallocated,
}: DiagnosticsBadgeListProps) {
  const hasWarnings = warnings.length > 0;
  const hasUnallocated = unallocated && unallocated.length > 0;

  if (!hasWarnings && !hasUnallocated) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {hasWarnings && (
        <ul className="space-y-1.5 text-[11px] font-bold">
          {warnings.map((w, i) => {
            const meta = detectDiagnosticMeta(w);
            const isCritical =
              meta?.code === "DEADLINE_MISSED" ||
              meta?.code === "CAPACITY_EXCEEDED" ||
              meta?.code === "PREREQUISITE_BLOCKED";

            return (
              <li
                key={i}
                className={`flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 border ${
                  isCritical
                    ? "bg-rose-500/10 border-rose-500/30 text-rose-600 dark:text-rose-300"
                    : "bg-amber-500/10 border-amber-500/30 text-amber-600 dark:text-amber-400"
                }`}
              >
                <span className="shrink-0">⚠</span>
                {meta && (
                  <span
                    className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-black leading-none mt-0.5 ${meta.className}`}
                  >
                    {meta.label}
                  </span>
                )}
                <span className="leading-relaxed break-words">
                  {meta ? stripDiagnosticCodePrefix(w) : w}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {hasUnallocated && (
        <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 p-2.5 space-y-1.5">
          <div className="text-[11px] font-black text-amber-600 dark:text-amber-400 flex items-center gap-1">
            <span>⚠</span>
            <span>割り振りきれなかった分（{unallocated.length}件）</span>
          </div>
          <div className="space-y-1.5 pt-1">
            {unallocated.map((item, idx) => (
              <div
                key={item.id ?? idx}
                className="bg-white/60 dark:bg-slate-800/60 rounded p-2 text-[11px] space-y-0.5 border border-amber-500/20"
              >
                <div className="font-bold text-slate-800 dark:text-slate-200">
                  {item.title}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-500 dark:text-slate-400 text-[10px]">
                  <span>残り分数: 約{item.unallocatedMinutes}分</span>
                  {item.unallocatedRangeText && (
                    <span>残り範囲: {item.unallocatedRangeText}</span>
                  )}
                  <span>締切日: {item.deadlineKey}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

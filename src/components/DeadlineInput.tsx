import type { StudyBreak, StudyEvent } from "../types/schemas";

interface DeadlineInputProps {
  dueDate: string;
  linkedEventId?: string;
  events: StudyEvent[];
  breaks: StudyBreak[];
  onChange: (next: { dueDate: string; linkedEventId?: string }) => void;
  required?: boolean;
  compact?: boolean;
}

const EVENT_PREFIX = "event:";
const BREAK_PREFIX = "break:";

export function DeadlineInput({
  dueDate,
  linkedEventId,
  events,
  breaks,
  onChange,
  required = false,
  compact = false,
}: DeadlineInputProps) {
  const activeEvents = events
    .filter((e) => !e.isArchived)
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate));
  const sortedBreaks = [...breaks].sort((a, b) =>
    a.endDate.localeCompare(b.endDate),
  );

  const linkedEvent = linkedEventId
    ? (events.find((e) => e.id === linkedEventId) ?? null)
    : null;

  const matchedBreak =
    !linkedEvent && dueDate
      ? (sortedBreaks.find((b) => b.endDate === dueDate) ?? null)
      : null;

  const selectedPresetValue = linkedEvent
    ? `${EVENT_PREFIX}${linkedEvent.id}`
    : matchedBreak
      ? `${BREAK_PREFIX}${matchedBreak.id}`
      : "";

  const handlePresetChange = (value: string) => {
    if (!value) {
      onChange({ dueDate, linkedEventId: undefined });
      return;
    }
    if (value.startsWith(EVENT_PREFIX)) {
      const id = value.slice(EVENT_PREFIX.length);
      const ev = activeEvents.find((e) => e.id === id);
      if (ev) {
        onChange({ dueDate: ev.targetDate, linkedEventId: ev.id });
      }
      return;
    }
    if (value.startsWith(BREAK_PREFIX)) {
      const id = value.slice(BREAK_PREFIX.length);
      const brk = sortedBreaks.find((b) => b.id === id);
      if (brk) {
        onChange({
          dueDate: brk.endDate,
          linkedEventId: brk.linkedEventId,
        });
      }
    }
  };

  const hasPresets = activeEvents.length > 0 || sortedBreaks.length > 0;
  const paddingCls = compact ? "px-2 py-1" : "px-2 py-1.5";

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="date"
          required={required}
          value={dueDate}
          onChange={(e) =>
            onChange({
              dueDate: e.target.value,
              linkedEventId,
            })
          }
          className={`${paddingCls} text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700`}
        />
        {hasPresets && (
          <select
            value={selectedPresetValue}
            onChange={(e) => handlePresetChange(e.target.value)}
            className={`flex-1 min-w-[140px] ${paddingCls} text-xs rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700`}
            aria-label="イベント・長期休みから期限を選択"
          >
            <option value="">イベント・長期休みから選択...</option>
            {activeEvents.length > 0 && (
              <optgroup label="イベント">
                {activeEvents.map((ev) => (
                  <option key={ev.id} value={`${EVENT_PREFIX}${ev.id}`}>
                    {ev.title} ({ev.targetDate})
                  </option>
                ))}
              </optgroup>
            )}
            {sortedBreaks.length > 0 && (
              <optgroup label="長期休み">
                {sortedBreaks.map((brk) => (
                  <option key={brk.id} value={`${BREAK_PREFIX}${brk.id}`}>
                    {brk.title} 終了日 ({brk.endDate})
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
      </div>
      {linkedEvent && (
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/30 px-1.5 py-0.5 font-bold">
            <i className="fa-solid fa-link text-[9px]"></i>
            {linkedEvent.title}（{linkedEvent.targetDate}）
          </span>
          {dueDate && dueDate !== linkedEvent.targetDate && (
            <span className="text-amber-600 dark:text-amber-400 font-bold">
              手動上書き: {dueDate}
            </span>
          )}
          <button
            type="button"
            onClick={() => onChange({ dueDate, linkedEventId: undefined })}
            className="text-slate-400 hover:text-rose-500 font-bold cursor-pointer"
          >
            紐付け解除
          </button>
        </div>
      )}
    </div>
  );
}

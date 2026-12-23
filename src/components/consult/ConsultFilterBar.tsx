import type { StudyBreak, StudyEvent } from "../../types/schemas";

export interface SubjectOption {
  value: string;
  label: string;
}

export interface ConsultFilterBarProps {
  filterOpen: boolean;
  setFilterOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  filterStartDate: string;
  setFilterStartDate: (date: string) => void;
  filterEndDate: string;
  setFilterEndDate: (date: string) => void;
  filterSubject: string;
  setFilterSubject: (subject: string) => void;
  events: StudyEvent[];
  breaks: StudyBreak[];
  todayKey: string;
  subjectOptions: SubjectOption[];
}

const addDaysKey = (dateKey: string, days: number) => {
  const d = new Date(`${dateKey}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const formatMmDd = (dateKey: string) => {
  const parts = dateKey.split("-");
  return parts.length === 3 ? `${parts[1]}/${parts[2]}` : dateKey;
};

export function ConsultFilterBar({
  filterOpen,
  setFilterOpen,
  filterStartDate,
  setFilterStartDate,
  filterEndDate,
  setFilterEndDate,
  filterSubject,
  setFilterSubject,
  events,
  breaks,
  todayKey,
  subjectOptions,
}: ConsultFilterBarProps) {
  const currentSubjectLabel =
    subjectOptions.find((opt) => opt.value === filterSubject)?.label ??
    "全教科";

  const baseDate = filterStartDate || todayKey;
  const end7 = addDaysKey(baseDate, 7);
  const end14 = addDaysKey(baseDate, 14);
  const is7DaysActive = filterStartDate === baseDate && filterEndDate === end7;
  const is14DaysActive =
    filterStartDate === baseDate && filterEndDate === end14;

  const upcomingBreaks = breaks
    .filter((b) => b.endDate >= todayKey)
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 5);

  const upcomingEvents = events
    .filter((ev) => ev.targetDate >= todayKey)
    .slice()
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate))
    .slice(0, 5);

  const handleSelectFromDropdown = (value: string, target: "start" | "end") => {
    if (!value) return;
    const [kind, id] = value.split(":", 2);
    if (kind === "break_range") {
      const b = breaks.find((item) => item.id === id);
      if (b) {
        setFilterStartDate(b.startDate);
        setFilterEndDate(b.endDate);
      }
    } else if (kind === "break_start") {
      const b = breaks.find((item) => item.id === id);
      if (b) {
        setFilterStartDate(b.startDate);
        if (filterEndDate && b.startDate > filterEndDate) {
          setFilterEndDate(b.endDate);
        }
      }
    } else if (kind === "break_end") {
      const b = breaks.find((item) => item.id === id);
      if (b) {
        if (filterStartDate && b.endDate < filterStartDate) {
          setFilterStartDate(todayKey);
        }
        setFilterEndDate(b.endDate);
      }
    } else if (kind === "event") {
      const ev = events.find((item) => item.id === id);
      if (!ev) return;
      if (target === "start") {
        setFilterStartDate(ev.targetDate);
        if (filterEndDate && ev.targetDate > filterEndDate) {
          setFilterEndDate(ev.targetDate);
        }
      } else {
        if (filterStartDate && ev.targetDate < filterStartDate) {
          setFilterStartDate(todayKey);
        }
        setFilterEndDate(ev.targetDate);
      }
    }
  };

  const hasAnyOptions = upcomingBreaks.length > 0 || upcomingEvents.length > 0;

  return (
    <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 text-[11px] overflow-hidden">
      <button
        type="button"
        onClick={() => setFilterOpen((prev) => !prev)}
        aria-expanded={filterOpen}
        className="w-full flex items-center justify-between px-3 py-2 text-left font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100/50 dark:hover:bg-slate-800/40 transition cursor-pointer"
      >
        <div className="flex items-center gap-1.5 truncate">
          <i className="fa-solid fa-filter text-[10px] text-slate-400"></i>
          <span className="truncate">
            AIに渡して修正対象にする範囲（
            {filterStartDate || "指定なし"} 〜 {filterEndDate || "指定なし"} /{" "}
            {currentSubjectLabel}）
          </span>
        </div>
        <i
          className={`fa-solid fa-chevron-${filterOpen ? "up" : "down"} text-[10px] text-slate-400 shrink-0 ml-2`}
        ></i>
      </button>

      {filterOpen && (
        <div className="flex flex-wrap items-start gap-2.5 p-3 pt-1.5 border-t border-slate-200/60 dark:border-slate-800/80">
          <span className="font-bold text-slate-500 pt-1.5">対象範囲:</span>

          {/* 開始日 + イベントから選ぶ */}
          <div className="flex flex-col gap-1">
            <input
              type="date"
              value={filterStartDate}
              onChange={(e) => setFilterStartDate(e.target.value)}
              className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              aria-label="対象開始日"
            />
            {hasAnyOptions && (
              <select
                value=""
                onChange={(e) =>
                  handleSelectFromDropdown(e.target.value, "start")
                }
                className="px-1.5 py-0.5 rounded-md bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-[10px] text-slate-500 dark:text-slate-400 cursor-pointer"
                aria-label="イベントから開始日を選ぶ"
              >
                <option value="">イベントから選ぶ（開始日）</option>
                {upcomingBreaks.length > 0 && (
                  <optgroup label="期間全体（開始〜終了）">
                    {upcomingBreaks.map((b) => (
                      <option
                        key={`range-${b.id}`}
                        value={`break_range:${b.id}`}
                      >
                        {b.title} ({formatMmDd(b.startDate)}〜
                        {formatMmDd(b.endDate)})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="この日から（開始日のみセット）">
                  {upcomingBreaks.map((b) => (
                    <option
                      key={`bstart-${b.id}`}
                      value={`break_start:${b.id}`}
                    >
                      {b.title}（{formatMmDd(b.startDate)}〜）
                    </option>
                  ))}
                  {upcomingEvents.map((ev) => (
                    <option key={`estart-${ev.id}`} value={`event:${ev.id}`}>
                      {ev.title}（{formatMmDd(ev.targetDate)}〜）
                    </option>
                  ))}
                </optgroup>
              </select>
            )}
          </div>

          <span className="text-slate-400 pt-1.5">〜</span>

          {/* 終了日 + イベントから選ぶ */}
          <div className="flex flex-col gap-1">
            <input
              type="date"
              value={filterEndDate}
              min={filterStartDate || undefined}
              onChange={(e) => setFilterEndDate(e.target.value)}
              className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              aria-label="対象終了日"
            />
            {hasAnyOptions && (
              <select
                value=""
                onChange={(e) =>
                  handleSelectFromDropdown(e.target.value, "end")
                }
                className="px-1.5 py-0.5 rounded-md bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-[10px] text-slate-500 dark:text-slate-400 cursor-pointer"
                aria-label="イベントから終了日を選ぶ"
              >
                <option value="">イベントから選ぶ（終了日）</option>
                {upcomingBreaks.length > 0 && (
                  <optgroup label="期間全体（開始〜終了）">
                    {upcomingBreaks.map((b) => (
                      <option
                        key={`erange-${b.id}`}
                        value={`break_range:${b.id}`}
                      >
                        {b.title} ({formatMmDd(b.startDate)}〜
                        {formatMmDd(b.endDate)})
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="この日まで（終了日のみセット）">
                  {upcomingBreaks.map((b) => (
                    <option key={`bend-${b.id}`} value={`break_end:${b.id}`}>
                      〜{b.title}（{formatMmDd(b.endDate)}）
                    </option>
                  ))}
                  {upcomingEvents.map((ev) => (
                    <option key={`eend-${ev.id}`} value={`event:${ev.id}`}>
                      〜{ev.title}（{formatMmDd(ev.targetDate)}）
                    </option>
                  ))}
                </optgroup>
              </select>
            )}
          </div>

          <select
            value={filterSubject}
            onChange={(e) => setFilterSubject(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            aria-label="対象教科"
          >
            {subjectOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* 期間ワンクリック・プリセットボタン */}
      <div className="flex flex-col gap-1.5 px-3 py-2 border-t border-slate-200/60 dark:border-slate-800/80">
        <div className="flex items-center justify-between gap-1 flex-wrap">
          <span className="text-[10px] font-bold text-slate-400">
            期間プリセット:
          </span>
          {filterStartDate && filterEndDate && (
            <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
              選択中: {filterStartDate} 〜 {filterEndDate}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {/* 7日間プリセット */}
          <button
            type="button"
            onClick={() => {
              setFilterStartDate(baseDate);
              setFilterEndDate(end7);
            }}
            className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 ${
              is7DaysActive
                ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                : "bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            今日〜7日間
          </button>

          {/* 14日間プリセット */}
          <button
            type="button"
            onClick={() => {
              setFilterStartDate(baseDate);
              setFilterEndDate(end14);
            }}
            className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 ${
              is14DaysActive
                ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                : "bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            今日〜14日間
          </button>

          {/* 長期休暇・学校休業日（開始日〜終了日をまとめてセット） */}
          {upcomingBreaks.map((b) => {
            const startMmDd = formatMmDd(b.startDate);
            const endMmDd = formatMmDd(b.endDate);
            const isActive =
              filterStartDate === b.startDate && filterEndDate === b.endDate;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setFilterStartDate(b.startDate);
                  setFilterEndDate(b.endDate);
                }}
                className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 truncate max-w-[220px] flex items-center gap-1 ${
                  isActive
                    ? "bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-600"
                    : "bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                }`}
                title={`${b.title}（${startMmDd}〜${endMmDd}）の期間全体をセット`}
              >
                <span>{b.title}</span>
                <span className="opacity-80">
                  ({startMmDd}〜{endMmDd})
                </span>
              </button>
            );
          })}

          {/* 単一日付イベント（日付順ソート・今日以降・最大5件） */}
          {upcomingEvents.map((ev) => {
            const mmdd = formatMmDd(ev.targetDate);
            const isEndActive =
              Boolean(filterStartDate) &&
              filterStartDate === todayKey &&
              filterEndDate === ev.targetDate;
            const isStartActive = filterStartDate === ev.targetDate;
            return (
              <div
                key={ev.id}
                className="flex items-center shrink-0 rounded-md overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (filterStartDate && ev.targetDate < filterStartDate) {
                      setFilterStartDate(todayKey);
                    }
                    setFilterEndDate(ev.targetDate);
                  }}
                  className={`px-2.5 py-1 text-[10px] font-bold transition cursor-pointer shrink-0 truncate max-w-[180px] flex items-center gap-1 rounded-l-md ${
                    isEndActive
                      ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                      : "bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
                  }`}
                  title={`〜 ${ev.title}（${mmdd}）までを終了日にセット`}
                >
                  <span>〜 {ev.title}</span>
                  <span className="opacity-80">({mmdd})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFilterStartDate(ev.targetDate);
                    if (filterEndDate && ev.targetDate > filterEndDate) {
                      setFilterEndDate(ev.targetDate);
                    }
                  }}
                  className={`px-1.5 py-1 text-[10px] font-bold transition cursor-pointer shrink-0 border-y border-r rounded-r-md ${
                    isStartActive
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800/50 text-indigo-500 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
                  }`}
                  title={`${ev.title}（${mmdd}）を開始日にセット`}
                >
                  から
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

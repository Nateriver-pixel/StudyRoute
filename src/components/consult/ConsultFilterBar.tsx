import type { StudyEvent } from "../../types/schemas";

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
  todayKey: string;
  subjectOptions: SubjectOption[];
}

const addDaysKey = (dateKey: string, days: number) => {
  const d = new Date(`${dateKey}T00:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
  todayKey,
  subjectOptions,
}: ConsultFilterBarProps) {
  const currentSubjectLabel =
    subjectOptions.find((opt) => opt.value === filterSubject)?.label ?? "全教科";

  const baseDate = filterStartDate || todayKey;
  const end7 = addDaysKey(baseDate, 7);
  const end14 = addDaysKey(baseDate, 14);
  const is7DaysActive = filterStartDate === baseDate && filterEndDate === end7;
  const is14DaysActive =
    filterStartDate === baseDate && filterEndDate === end14;

  const upcomingEvents = events
    .filter((ev) => ev.targetDate >= todayKey)
    .slice()
    .sort((a, b) => a.targetDate.localeCompare(b.targetDate))
    .slice(0, 5);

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
        <div className="flex flex-wrap items-center gap-2 p-3 pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
          <span className="font-bold text-slate-500">対象範囲:</span>
          <input
            type="date"
            value={filterStartDate}
            onChange={(e) => setFilterStartDate(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            aria-label="対象開始日"
          />
          <span className="text-slate-400">〜</span>
          <input
            type="date"
            value={filterEndDate}
            min={filterStartDate || undefined}
            onChange={(e) => setFilterEndDate(e.target.value)}
            className="px-2 py-1 rounded-lg bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            aria-label="対象終了日"
          />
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

          {/* イベント日付順ソート・今日以降・最大5件 */}
          {upcomingEvents.map((ev) => {
            const parts = ev.targetDate.split("-");
            const mmdd =
              parts.length === 3 ? `${parts[1]}/${parts[2]}` : ev.targetDate;
            const isActive = filterEndDate === ev.targetDate;
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => {
                  if (filterStartDate && ev.targetDate < filterStartDate) {
                    setFilterStartDate(todayKey);
                  }
                  setFilterEndDate(ev.targetDate);
                }}
                className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer shrink-0 truncate max-w-[200px] flex items-center gap-1 ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-600"
                    : "bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
                }`}
                title={`〜 ${ev.title}（${mmdd}）までをセット`}
              >
                <span>〜 {ev.title}</span>
                <span className="opacity-80">({mmdd})</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

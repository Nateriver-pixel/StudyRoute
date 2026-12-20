import { useState } from "react";
import { useStudyStore } from "../store/useStudyStore";

const toKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function CalendarView() {
  const { tasks, events } = useStudyStore();
  const [mode, setMode] = useState<"week" | "month">("week");
  const today = new Date();
  const todayKey = toKey(today);
  const year = today.getFullYear();
  const month = today.getMonth();

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - today.getDay() + i);
    return {
      key: toKey(d),
      label: ["日", "月", "火", "水", "木", "金", "土"][d.getDay()],
      num: d.getDate(),
    };
  });

  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthCells = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => {
      const d = new Date(year, month, i + 1);
      return { key: toKey(d), num: i + 1 };
    }),
  ];

  return (
    <div className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-black flex items-center gap-2">
          <i className="fa-solid fa-calendar-days text-indigo-500"></i>
          {year}年 {month + 1}月
        </h2>
        <div className="inline-flex rounded-xl bg-slate-100 dark:bg-[#181d2c] p-0.5 border border-slate-200 dark:border-slate-800">
          {(["week", "month"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${mode === m ? "bg-indigo-600 text-white" : "text-slate-500"}`}
            >
              {m === "week" ? "週間" : "月間"}
            </button>
          ))}
        </div>
      </div>

      {mode === "week" ? (
        <div className="space-y-2">
          {weekDays.map((d) => {
            const list = tasks.filter((t) => t.date === d.key);
            const evs = events.filter((e) => e.targetDate === d.key);
            return (
              <div
                key={d.key}
                className={`flex gap-3 p-3 rounded-xl border ${d.key === todayKey ? "bg-indigo-600/10 border-indigo-500/40" : "bg-slate-50 dark:bg-[#181d2c] border-slate-200 dark:border-slate-800"}`}
              >
                <div className="w-8 text-center shrink-0">
                  <div className="text-[10px] font-bold text-slate-500">
                    {d.label}
                  </div>
                  <div className="text-sm font-black">{d.num}</div>
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  {evs.map((e) => (
                    <span
                      key={e.id}
                      className="text-[11px] font-bold px-2 py-0.5 rounded bg-amber-500/15 text-amber-500 inline-block mr-1"
                    >
                      {e.title}
                    </span>
                  ))}
                  {list.length === 0 && evs.length === 0 ? (
                    <p className="text-[11px] text-slate-400">予定なし</p>
                  ) : (
                    list.map((t) => (
                      <div
                        key={t.id}
                        className="text-xs font-bold flex justify-between gap-2"
                      >
                        <span className="truncate">{t.title}</span>
                        <span className="text-[10px] text-slate-500 shrink-0">
                          {t.estimatedMinutes}分
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-1">
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-500">
            {["日", "月", "火", "水", "木", "金", "土"].map((w) => (
              <div key={w}>{w}</div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthCells.map((c, i) => {
              if (!c) return <div key={`e-${i}`} className="h-12" />;
              const count = tasks.filter((t) => t.date === c.key).length;
              const hasEv = events.some((e) => e.targetDate === c.key);
              return (
                <div
                  key={c.key}
                  className={`h-12 rounded-lg border p-1 flex flex-col justify-between ${c.key === todayKey ? "bg-indigo-600/10 border-indigo-500/50" : "bg-slate-50 dark:bg-[#181d2c] border-slate-200 dark:border-slate-800"}`}
                >
                  <span className="text-[10px] font-black">{c.num}</span>
                  <div className="flex items-center gap-1">
                    {hasEv && (
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                    )}
                    {count > 0 && (
                      <span className="text-[9px] font-bold text-indigo-500">
                        {count}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

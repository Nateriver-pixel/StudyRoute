import { useState } from "react";
import { useStudyStore } from "../store/useStudyStore";
import type { MaterialUnit, Subject, Understanding } from "../types/schemas";
import { HomeworkImageModal } from "./HomeworkImageModal";
import { TocImageModal } from "./TocImageModal";

const SUBJECTS: Record<Subject, string> = { english: "英語", math: "数学", japanese: "国語", science: "理科", social: "社会", info: "情報", other: "その他" };
const UNITS: Record<MaterialUnit, string> = { page: "ページ", question: "問", word: "語", section: "単元", minute: "分" };
const UNDERSTANDING_OPTS: { key: Understanding; label: string; activeCls: string }[] = [
  { key: "perfect", label: "◎", activeCls: "bg-emerald-500 text-white border-emerald-500" },
  { key: "ok", label: "〇", activeCls: "bg-indigo-500 text-white border-indigo-500" },
  { key: "shaky", label: "△", activeCls: "bg-amber-500 text-white border-amber-500" },
  { key: "ng", label: "×", activeCls: "bg-rose-500 text-white border-rose-500" },
];
const fmtDate = (ts?: number) => (ts ? `${new Date(ts).getMonth() + 1}/${new Date(ts).getDate()}` : null);

export function MaterialsView() {
  const { materials, homeworks, addMaterial, deleteMaterial, addMaterialSection, updateMaterialSection, toggleHomeworkDone, deleteHomework } = useStudyStore();
  const [name, setName] = useState("");
  const [subject, setSubject] = useState<Subject>("english");
  const [unit, setUnit] = useState<MaterialUnit>("page");
  const [totalAmount, setTotalAmount] = useState(100);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [secTitle, setSecTitle] = useState("");
  const [hwModalOpen, setHwModalOpen] = useState(false);
  const [tocMaterialId, setTocMaterialId] = useState<string | null>(null);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    addMaterial({ name: name.trim(), subject, unit, totalAmount: Math.max(1, totalAmount || 1), completedAmount: 0, currentLap: 1, minutesPerUnit: 5, priority: "medium", sections: [], eventIds: [] });
    setName("");
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-black flex items-center gap-2"><i className="fa-solid fa-clipboard-list text-indigo-500"></i>宿題</h2>
          <button type="button" onClick={() => setHwModalOpen(true)} className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer flex items-center gap-1"><i className="fa-solid fa-camera"></i>画像から追加</button>
        </div>
        {homeworks.length === 0 ? (
          <p className="text-xs text-slate-500 text-center py-2">登録されている宿題はありません</p>
        ) : (
          <ul className="space-y-2">
            {homeworks.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800">
                <button type="button" onClick={() => toggleHomeworkDone(h.id)} className="flex items-start gap-2 flex-1 min-w-0 text-left cursor-pointer">
                  <i className={`fa-solid mt-0.5 ${h.isDone ? "fa-circle-check text-emerald-500" : "fa-regular fa-circle text-slate-400"}`}></i>
                  <div className="min-w-0">
                    <div className={`text-xs font-bold truncate ${h.isDone ? "line-through text-slate-400" : ""}`}>{h.title}</div>
                    <div className="text-[10px] text-slate-500 truncate">{SUBJECTS[h.subject]}{h.rangeText ? `・${h.rangeText}` : ""}・締切 {h.dueDate}・{h.estimatedMinutes}分</div>
                  </div>
                </button>
                <button type="button" onClick={() => deleteHomework(h.id)} className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"><i className="fa-solid fa-trash text-xs"></i></button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
        <h2 className="text-sm font-black flex items-center gap-2"><i className="fa-solid fa-book-medical text-indigo-500"></i>教材を登録</h2>
        <form onSubmit={handleAdd} className="space-y-2">
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="教材名" className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800" />
          <div className="grid grid-cols-3 gap-2">
            <select value={subject} onChange={(e) => setSubject(e.target.value as Subject)} className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800">
              {(Object.keys(SUBJECTS) as Subject[]).map((k) => <option key={k} value={k}>{SUBJECTS[k]}</option>)}
            </select>
            <input type="number" min={1} value={totalAmount} onChange={(e) => setTotalAmount(Number(e.target.value))} className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800" />
            <select value={unit} onChange={(e) => setUnit(e.target.value as MaterialUnit)} className="px-2 py-2 text-xs rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800">
              {(Object.keys(UNITS) as MaterialUnit[]).map((k) => <option key={k} value={k}>{UNITS[k]}</option>)}
            </select>
          </div>
          <button type="submit" className="w-full py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold cursor-pointer">追加</button>
        </form>
      </section>

      {materials.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-6 text-center text-xs text-slate-500">登録されている教材はまだありません</div>
      ) : (
        materials.map((m) => {
          const pct = Math.min(100, Math.round((m.completedAmount / Math.max(1, m.totalAmount)) * 100));
          const open = expandedId === m.id;
          return (
            <div key={m.id} className="rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-4 space-y-2">
              <div className="flex justify-between items-start gap-2">
                <div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-500">{SUBJECTS[m.subject]}</span>
                  <h3 className="text-sm font-black mt-1">{m.name}</h3>
                </div>
                <div className="flex gap-1">
                  <button type="button" onClick={() => setExpandedId(open ? null : m.id)} className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-bold cursor-pointer">{open ? "閉じる" : "単元"}</button>
                  <button type="button" onClick={() => deleteMaterial(m.id)} className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer"><i className="fa-solid fa-trash text-xs"></i></button>
                </div>
              </div>
              <div className="flex justify-between text-[11px] text-slate-500 font-bold"><span>{m.completedAmount} / {m.totalAmount} {UNITS[m.unit]}</span><span>{pct}%</span></div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden"><div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} /></div>
              {open && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex gap-2">
                    <input type="text" value={secTitle} onChange={(e) => setSecTitle(e.target.value)} placeholder="単元名..." className="flex-1 px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800" />
                    <button type="button" onClick={() => { if (!secTitle.trim()) return; addMaterialSection(m.id, { title: secTitle.trim(), startUnit: 1, endUnit: 10, eventIds: [] }); setSecTitle(""); }} className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer">追加</button>
                  </div>
                  <button type="button" onClick={() => setTocMaterialId(m.id)} className="w-full py-1.5 rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 text-[11px] font-bold cursor-pointer flex items-center justify-center gap-1.5"><i className="fa-solid fa-camera"></i>目次画像から単元を読み込む</button>
                  {m.sections.map((s) => {
                    const updatedLabel = fmtDate(s.updatedAt ?? s.lastStudiedAt);
                    return (
                      <div key={s.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-[#181d2c]">
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{s.title}</div>
                          {updatedLabel && <div className="text-[10px] text-slate-400">更新 {updatedLabel}</div>}
                        </div>
                        <div className="flex gap-1 shrink-0">
                          {UNDERSTANDING_OPTS.map((opt) => {
                            const active = s.understanding === opt.key;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() =>
                                  updateMaterialSection(m.id, s.id, {
                                    understanding: active ? undefined : opt.key,
                                    updatedAt: Date.now(),
                                  })
                                }
                                className={`w-7 h-7 rounded-lg text-xs font-black border cursor-pointer transition ${
                                  active
                                    ? opt.activeCls
                                    : "bg-white dark:bg-[#121622] border-slate-200 dark:border-slate-700 text-slate-500"
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })
      )}
      <HomeworkImageModal open={hwModalOpen} onClose={() => setHwModalOpen(false)} />
      <TocImageModal materialId={tocMaterialId} onClose={() => setTocMaterialId(null)} />
    </div>
  );
}

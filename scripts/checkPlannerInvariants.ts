import {
  allocateSchedule,
  type PlannerInputItem,
  type AllocateScheduleOutput,
} from "../src/lib/planner";

function runCaseA() {
  console.log("=== ケースA: 冬休み・国語ペア2組 ===");
  const dates = Array.from(
    { length: 14 },
    (_, i) => `2026-12-${String(i + 25).padStart(2, "0")} `,
  )
    .map((s) => s.trim())
    .filter((d) => d <= "2027-01-07");
  // simpler date array:
  const datesA = [
    "2026-12-25",
    "2026-12-26",
    "2026-12-27",
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
    "2027-01-03",
    "2027-01-04",
    "2027-01-05",
    "2027-01-06",
    "2027-01-07",
  ];
  const items: PlannerInputItem[] = [
    {
      id: "k_in",
      materialId: "m_k_in",
      title: "富井の古典文法",
      subject: "kobun",
      category: "paired_input",
      linkedHomeworkId: "k_hw",
      rangeText: "p.1-12",
      estimatedMinutesTotal: 60,
    },
    {
      id: "k_hw",
      materialId: "m_k_hw",
      title: "新しい古典文法 演習ノート",
      subject: "kobun",
      category: "homework",
      rangeText: "p.1-14",
      estimatedMinutesTotal: 70,
      deadlineDate: "2027-01-06",
    },
    {
      id: "h_in",
      materialId: "m_h_in",
      title: "漢文早覚え",
      subject: "kanbun",
      category: "paired_input",
      linkedHomeworkId: "h_hw",
      rangeText: "p.1-10",
      estimatedMinutesTotal: 55,
    },
    {
      id: "h_hw",
      materialId: "m_h_hw",
      title: "漢文必携チェックノート",
      subject: "kanbun",
      category: "homework",
      rangeText: "p.1-12",
      estimatedMinutesTotal: 65,
      deadlineDate: "2027-01-06",
    },
    {
      id: "e_hw",
      materialId: "m_e_hw",
      title: "英語 総合問題集",
      subject: "english",
      category: "homework",
      rangeText: "p.1-30",
      estimatedMinutesTotal: 120,
      deadlineDate: "2027-01-05",
    },
    {
      id: "p_hw",
      materialId: "m_p_hw",
      title: "物理 重要問題集",
      subject: "physics",
      category: "homework",
      rangeText: "p.1-20",
      estimatedMinutesTotal: 100,
      deadlineDate: "2027-01-07",
    },
  ];
  verifyAndReport(
    "ケースA",
    allocateSchedule({ items, dates: datesA, getRawMaxMinutes: () => 390 }),
    datesA,
  );
}

function runCaseB() {
  console.log("\n=== ケースB: 通常平日・キャパ少なめ ===");
  const dates = [
    "2027-01-10",
    "2027-01-11",
    "2027-01-12",
    "2027-01-13",
    "2027-01-14",
  ];
  const items: PlannerInputItem[] = [
    {
      id: "m_in",
      materialId: "m_m_in",
      title: "数学 例題集",
      subject: "math",
      category: "paired_input",
      linkedHomeworkId: "m_hw",
      rangeText: "p.1-10",
      estimatedMinutesTotal: 60,
    },
    {
      id: "m_hw",
      materialId: "m_m_hw",
      title: "数学 演習ノート",
      subject: "math",
      category: "homework",
      rangeText: "p.1-10",
      estimatedMinutesTotal: 60,
      deadlineDate: "2027-01-13",
    },
  ];
  verifyAndReport(
    "ケースB",
    allocateSchedule({ items, dates, getRawMaxMinutes: () => 145 }),
    dates,
  );
}

function runCaseC() {
  console.log("\n=== ケースC: 締切が近い同一教科の複数教材 ===");
  const dates = [
    "2027-02-01",
    "2027-02-02",
    "2027-02-03",
    "2027-02-04",
    "2027-02-05",
    "2027-02-06",
    "2027-02-07",
  ];
  const items: PlannerInputItem[] = [
    {
      id: "e1",
      materialId: "m_e1",
      title: "英語 ワークA",
      subject: "english",
      category: "homework",
      rangeText: "p.1-20",
      estimatedMinutesTotal: 90,
      deadlineDate: "2027-02-03",
    },
    {
      id: "e2",
      materialId: "m_e2",
      title: "英語 ワークB",
      subject: "english",
      category: "homework",
      rangeText: "p.1-20",
      estimatedMinutesTotal: 90,
      deadlineDate: "2027-02-03",
    },
    {
      id: "e3",
      materialId: "m_e3",
      title: "英語 ワークC",
      subject: "english",
      category: "homework",
      rangeText: "p.1-20",
      estimatedMinutesTotal: 90,
      deadlineDate: "2027-02-04",
    },
  ];
  verifyAndReport(
    "ケースC",
    allocateSchedule({ items, dates, getRawMaxMinutes: () => 200 }),
    dates,
  );
}

function verifyAndReport(
  name: string,
  output: AllocateScheduleOutput,
  dates: string[],
) {
  console.log(`--- [${name}] 検証結果 ---`);
  const pairingDiags = output.diagnostics.filter(
    (d) => d.code === "PAIRING_RELAXED",
  );
  console.log(`1. ペア破壊 (PAIRING_RELAXED): ${pairingDiags.length}件`);
  pairingDiags.forEach((d) => console.log(`   - ${d.message}`));

  const matCounts = new Map<string, number>();
  output.tasks.forEach((t) => {
    const k = `${t.date}__${t.materialId}`;
    matCounts.set(k, (matCounts.get(k) ?? 0) + 1);
  });
  let dups = 0;
  matCounts.forEach((c) => {
    if (c > 1) dups++;
  });
  console.log(
    `2. 同一教材重複: ${dups === 0 ? "OK (0件)" : `${dups}件の違反`}`,
  );

  let capOver = 0;
  dates.forEach((d) => {
    const s = output.capacitySummary[d];
    if (s && s.assignedMinutes > s.usableMinutes) capOver++;
  });
  console.log(
    `4. 日別上限オーバー: ${capOver === 0 ? "OK (0件)" : `${capOver}件の違反`}`,
  );

  const totalDays = dates.length;
  const fEnd = Math.ceil(totalDays / 3);
  const mEnd = Math.ceil((totalDays * 2) / 3);
  let fM = 0,
    mM = 0,
    bM = 0;
  dates.forEach((d, i) => {
    const a = output.capacitySummary[d]?.assignedMinutes ?? 0;
    if (i < fEnd) fM += a;
    else if (i < mEnd) mM += a;
    else bM += a;
  });
  const tot = fM + mM + bM;
  const fP = tot > 0 ? ((fM / tot) * 100).toFixed(1) : "0";
  const mP = tot > 0 ? ((mM / tot) * 100).toFixed(1) : "0";
  const bP = tot > 0 ? ((bM / tot) * 100).toFixed(1) : "0";
  console.log(
    `5. 5:3:2 カーブ比率: 前半=${fM}分(${fP}%), 中盤=${mM}分(${mP}%), 後半=${bM}分(${bP}%) (合計:${tot}分)\n`,
  );
}

runCaseA();
runCaseB();
runCaseC();

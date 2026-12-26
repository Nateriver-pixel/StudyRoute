// src/lib/planner/planAllocator.test.ts
import { describe, expect, it } from "vitest";
import { filterPreservedTasksOnRegenerate } from "../../store/useStudyStore";
import type { StudyTask } from "../../types/schemas";
import { buildPlanChunks, sanitizeTitle, updatePaceFactor } from "./chunker";
import { allocateSchedule } from "./planAllocator";
import type { PlannerInputItem } from "./types";

describe("planAllocator deterministic tests", () => {
  it("上限390分＋bufferRatio 0.15 で bufferMinutes=60, usableMinutes=330 になり、合計配分が330分以内に収まること", () => {
    const items: PlannerInputItem[] = [
      {
        id: "math-1",
        materialId: "ao-chart",
        title: "青チャート 1A",
        subject: "math",
        category: "homework",
        estimatedMinutesTotal: 200,
      },
      {
        id: "eng-1",
        materialId: "target-1900",
        title: "ターゲット1900",
        subject: "english",
        category: "eiken",
        estimatedMinutesTotal: 180,
      },
    ];

    const result = allocateSchedule({
      items,
      dates: ["2026-12-24"],
      getRawMaxMinutes: () => 390,
      bufferRatio: 0.15,
    });

    const slot = result.capacitySummary["2026-12-24"];
    expect(slot.bufferMinutes).toBe(60);
    expect(slot.usableMinutes).toBe(330);

    const totalAssigned = result.tasks.reduce((sum, t) => sum + t.estimatedMinutes, 0);
    expect(totalAssigned).toBeLessThanOrEqual(330);
    expect(slot.assignedMinutes).toBe(totalAssigned);
  });

  it("120ページの教材が50ページ以下（40p / 40p / 40p）に均等分割され、各チャンクの estimatedMinutes が5の倍数かつ5分以上であること", () => {
    const items: PlannerInputItem[] = [
      {
        id: "mat-120",
        materialId: "chart-120",
        title: "青チャート",
        subject: "math",
        category: "homework",
        startUnit: 1,
        endUnit: 120,
        minutesPerUnit: 1.1, // 5分切り上げの検証しやすい値
      },
    ];

    const chunks = buildPlanChunks(items);
    expect(chunks).toHaveLength(3);
    expect(chunks.map((c) => c.units.length)).toEqual([40, 40, 40]);

    for (const chunk of chunks) {
      expect(chunk.units.length).toBeLessThanOrEqual(50);
      expect(chunk.estimatedMinutes).toBeGreaterThanOrEqual(5);
      expect(chunk.estimatedMinutes % 5).toBe(0);
    }
  });

  it("sanitizeTitle で (10/11) などの分数表記が除去されること", () => {
    expect(sanitizeTitle("青チャート (10/11)")).toBe("青チャート");
    expect(sanitizeTitle("英語長文（1/3）復習")).toBe("英語長文 復習");
    expect(sanitizeTitle("古文単語 (２／５)")).toBe("古文単語");
    expect(sanitizeTitle("物理基礎")).toBe("物理基礎");
  });

  it("国語宿題の prerequisiteItemId（same_day_ok）が同日以前なら通り、締切に間に合わない場合のみ解除弁が発動して diagnostics に PREREQUISITE_BLOCKED / PAIRING_RELAXED が記録されること", () => {
    // 1. 同日以前なら通るケース（same_day_ok）
    const okResult = allocateSchedule({
      items: [
        {
          id: "kobun-input",
          materialId: "tomii",
          title: "富井の古文",
          subject: "kobun",
          category: "paired_input",
          linkedHomeworkId: "jp-hw",
          estimatedMinutesTotal: 60,
          deadlineDate: "2026-12-24",
        },
        {
          id: "jp-hw",
          materialId: "kokugo-hw",
          title: "国語宿題",
          subject: "japanese",
          category: "homework",
          prerequisiteItemId: "kobun-input",
          estimatedMinutesTotal: 60,
          deadlineDate: "2026-12-24",
        },
      ],
      dates: ["2026-12-24"],
      getRawMaxMinutes: () => 200,
      bufferRatio: 0.15, // buffer=30, usable=170
    });

    const inputTask = okResult.tasks.find((t) => t.itemId === "kobun-input");
    const hwTask = okResult.tasks.find((t) => t.itemId === "jp-hw");
    expect(inputTask).toBeDefined();
    expect(hwTask).toBeDefined();
    expect(hwTask!.date >= inputTask!.date).toBe(true);
    expect(hwTask!.isRelaxedPairing).toBeUndefined();
    expect(okResult.diagnostics.some((d) => d.code === "PREREQUISITE_BLOCKED")).toBe(false);
    expect(okResult.diagnostics.some((d) => d.code === "PAIRING_RELAXED")).toBe(false);

    // 2. 締切に間に合わない場合のみ解除弁が発動するケース
    const relaxedResult = allocateSchedule({
      items: [
        {
          id: "kobun-input",
          materialId: "tomii",
          title: "富井の古文",
          subject: "kobun",
          category: "paired_input",
          estimatedMinutesTotal: 120, // 1日目の容量(85分)には入らない
        },
        {
          id: "jp-hw",
          materialId: "kokugo-hw",
          title: "国語宿題",
          subject: "japanese",
          category: "homework",
          prerequisiteItemId: "kobun-input",
          estimatedMinutesTotal: 60,
          deadlineDate: "2026-12-24", // 締切は1日目
        },
      ],
      dates: ["2026-12-24", "2026-12-25"],
      getRawMaxMinutes: (date) => (date === "2026-12-24" ? 100 : 200), // 1日目 usable=85, 2日目 usable=170
      bufferRatio: 0.15,
    });

    const relaxedHw = relaxedResult.tasks.find((t) => t.itemId === "jp-hw");
    expect(relaxedHw).toBeDefined();
    expect(relaxedHw!.date).toBe("2026-12-24");
    expect(relaxedHw!.isRelaxedPairing).toBe(true);
    expect(relaxedResult.diagnostics.some((d) => d.code === "PREREQUISITE_BLOCKED")).toBe(true);
    expect(relaxedResult.diagnostics.some((d) => d.code === "PAIRING_RELAXED")).toBe(true);
  });

  it("容量を超えるタスクが黙って捨てられず unscheduled と diagnostics (CAPACITY_EXCEEDED) に返ること", () => {
    const result = allocateSchedule({
      items: [
        {
          id: "too-big",
          materialId: "big-book",
          title: "大ボリューム問題集",
          subject: "math",
          category: "homework",
          estimatedMinutesTotal: 60,
        },
      ],
      dates: ["2026-12-24"],
      getRawMaxMinutes: () => 50, // buffer=10, usable=40 (< 60分チャンク)
      bufferRatio: 0.15,
    });

    expect(result.tasks).toHaveLength(0);
    expect(result.unscheduled).toHaveLength(1);
    expect(result.unscheduled[0].chunk.itemId).toBe("too-big");
    expect(result.unscheduled[0].reason).toBe("CAPACITY_EXCEEDED");
    expect(result.diagnostics.some((d) => d.code === "CAPACITY_EXCEEDED" && d.itemId === "too-big")).toBe(true);
  });

  it("updatePaceFactor のEMA計算が [0.6, 1.8] の範囲にクランプされること", () => {
    // 通常ケース: old=1.0, actual/est = 90/60 = 1.5 -> 1.0*0.7 + 1.5*0.3 = 1.15
    expect(updatePaceFactor(1.0, 60, 90)).toBe(1.15);

    // 上限クランプ: old=1.8, rawRatio=10 -> clampedRatio=2.0 -> 1.8*0.7 + 2.0*0.3 = 1.86 -> 1.8
    expect(updatePaceFactor(1.8, 10, 100)).toBe(1.8);

    // 下限クランプ: old=0.6, rawRatio=0.01 -> clampedRatio=0.5 -> 0.6*0.7 + 0.5*0.3 = 0.57 -> 0.6
    expect(updatePaceFactor(0.6, 100, 1)).toBe(0.6);
  });

  it("容量に余裕があるとき、宿題が最終日（締切当日）に残らないこと", () => {
    const dates = ["2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];
    const result = allocateSchedule({
      items: [
        {
          id: "hw-early",
          materialId: "hw-book",
          title: "冬休み宿題",
          subject: "math",
          category: "homework",
          estimatedMinutesTotal: 180,
          deadlineDate: "2026-12-31",
        },
      ],
      dates,
      getRawMaxMinutes: () => 390,
      bufferRatio: 0.15,
    });

    const hwTasks = result.tasks.filter((t) => t.itemId === "hw-early");
    expect(hwTasks.length).toBeGreaterThan(0);
    expect(hwTasks.every((t) => t.date < "2026-12-31")).toBe(true);
  });

  it("同日にある paired_input が、チャンク数超過分も含めて homework より前に並ぶこと", () => {
    const result = allocateSchedule({
      items: [
        {
          id: "tomii",
          materialId: "tomii-mat",
          title: "富井の古典文法",
          subject: "kobun",
          category: "paired_input",
          linkedHomeworkId: "ennsyu",
          estimatedMinutesTotal: 120,
          deadlineDate: "2026-12-25",
        },
        {
          id: "ennsyu",
          materialId: "ennsyu-mat",
          title: "古典文法 演習ノート",
          subject: "japanese",
          category: "homework",
          estimatedMinutesTotal: 60,
          deadlineDate: "2026-12-25",
        },
      ],
      dates: ["2026-12-25"],
      getRawMaxMinutes: () => 390,
      bufferRatio: 0.15,
    });

    const hw = result.tasks.find((t) => t.itemId === "ennsyu")!;
    const inputs = result.tasks.filter((t) => t.itemId === "tomii");
    expect(inputs.every((t) => t.orderInDay < hw.orderInDay)).toBe(true);
  });

  it("paired_input のチャンク数が宿題より多く初日にペアが入らない場合でも、末尾の単体チャンクが初日に先回りしてページ順が逆転しないこと", () => {
    // 12/26 は英語で250分埋まっており残り80分（ペア120分は入らないが単体60分は入る）
    const dates = ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];
    const result = allocateSchedule({
      items: [
        {
          id: "eng-heavy",
          materialId: "eng-mat",
          title: "英語宿題",
          subject: "english",
          category: "homework",
          estimatedMinutesTotal: 250,
          deadlineDate: "2026-12-28",
        },
        {
          id: "tomii",
          materialId: "tomii-mat",
          title: "富井の古典文法",
          subject: "kobun",
          category: "paired_input",
          linkedHomeworkId: "kobun-hw",
          rangeText: "P.61〜107", // 47ページ * 5分 = 235分 -> 12p(60m)*3 + 11p(55m)*1 の4チャンク
          minutesPerUnit: 5,
          deadlineDate: "2026-12-31",
        },
        {
          id: "kobun-hw",
          materialId: "kobun-hw-mat",
          title: "古典文法演習ノート",
          subject: "japanese",
          category: "homework",
          estimatedMinutesTotal: 120, // 60m * 2チャンク（富井4チャンクより少ない）
          deadlineDate: "2026-12-31",
        },
      ],
      dates,
      getRawMaxMinutes: () => 390, // usable = 330
      bufferRatio: 0.15,
    });

    const tomiiTasks = result.tasks.filter((t) => t.materialId === "tomii-mat");
    expect(tomiiTasks).toHaveLength(4);

    // 日付順（同日内は orderInDay 順）に並べたとき、ページ番号（chunkId c0 -> c1 -> c2 -> c3）が完全に昇順であること
    const chunkIndices = tomiiTasks.map((t) => Number(t.chunkId.split("_c")[1]));
    expect(chunkIndices).toEqual([0, 1, 2, 3]);

    // 宿題が置かれた日には同日に富井のチャンクもペアで存在し、富井の方が先になっていること
    const hwTasks = result.tasks.filter((t) => t.itemId === "kobun-hw");
    expect(hwTasks).toHaveLength(2);
    for (const hw of hwTasks) {
      const sameDayTomii = tomiiTasks.filter((t) => t.date === hw.date);
      expect(sameDayTomii.length).toBeGreaterThanOrEqual(1);
      expect(sameDayTomii[0].orderInDay).toBeLessThan(hw.orderInDay);
    }

    // どの日も usableMinutes (330分) を超えていないこと
    for (const d of dates) {
      expect(result.capacitySummary[d].assignedMinutes).toBeLessThanOrEqual(330);
    }
  });

  it("初日の残り容量が端数チャンク(55分)分しかなく先頭チャンク(60分)が入らない場合、端数チャンクが初日に先回りせず容量超過も逆転も起きないこと", () => {
    const dates = ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30"];
    const result = allocateSchedule({
      items: [
        {
          id: "fixed-275",
          materialId: "fixed-mat",
          title: "固定予定275分",
          subject: "english",
          category: "fixed",
          estimatedMinutesTotal: 275, // 12/26 に配置され、残り 330 - 275 = 55分になる
          deadlineDate: "2026-12-26",
        },
        {
          id: "kanbun",
          materialId: "kanbun-mat",
          title: "漢文早覚え",
          subject: "kanbun",
          category: "paired_input",
          linkedHomeworkId: "kanbun-hw",
          rangeText: "P.1〜35", // 35p * 5m = 175m -> 12p(60m), 12p(60m), 11p(55m)
          minutesPerUnit: 5,
          deadlineDate: "2026-12-30",
        },
        {
          id: "kanbun-hw",
          materialId: "kanbun-hw-mat",
          title: "漢文必携",
          subject: "kanbun",
          category: "homework",
          estimatedMinutesTotal: 120, // 60m * 2チャンク
          deadlineDate: "2026-12-30",
        },
      ],
      dates,
      getRawMaxMinutes: () => 390, // usable = 330
      bufferRatio: 0.15,
    });

    const kanbunTasks = result.tasks.filter((t) => t.materialId === "kanbun-mat");
    expect(kanbunTasks).toHaveLength(3);
    expect(kanbunTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([0, 1, 2]);
    expect(result.capacitySummary["2026-12-26"].assignedMinutes).toBeLessThanOrEqual(330);
  });

  it("富井の古典文法(P1〜203: 60分×16＋末尾55分×1)で、12/27の残り枠を後続タスクが埋める状況や先行ペア保留があってもページ順が飛び越えず宿題とのペアロックが維持されること", () => {
    const dates = [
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
      "2027-01-08",
      "2027-01-09",
      "2027-01-10",
      "2027-01-11",
      "2027-01-12",
      "2027-01-13",
      "2027-01-14",
    ];

    const result = allocateSchedule({
      items: [
        // 12/27 を他タスクで 270分埋める（残り60分 → もし55分チャンクを置いて後続5分タスクが入ると従来は逆転＆ロールバック）
        {
          id: "fixed-1227",
          materialId: "fixed-1227-mat",
          title: "12/27 固定予定",
          subject: "english",
          category: "fixed",
          estimatedMinutesTotal: 270,
          deadlineDate: "2026-12-27",
        },
        // 12/27 の残り5分を埋めに来る別教材タスク
        {
          id: "filler-5m",
          materialId: "filler-mat",
          title: "隙間5分タスク",
          subject: "other",
          category: "other",
          estimatedMinutesTotal: 5,
          deadlineDate: "2026-12-27",
        },
        // 論理国語（富井とは無関係な国語宿題）
        {
          id: "ronri-hw",
          materialId: "ronri-mat",
          title: "宿題: 論理国語『自己をモデル化する知能』(P.66〜71)",
          subject: "japanese",
          category: "homework",
          estimatedMinutesTotal: 30,
          deadlineDate: "2027-01-05",
        },
        // 富井の古典文法 P1〜203 (5分/p -> 12p=60分×16 + 11p=55分×1 = 17チャンク)
        {
          id: "tomii-all",
          materialId: "tomii-mat",
          title: "富井の古典文法",
          subject: "kobun",
          category: "paired_input",
          linkedHomeworkId: "kobun-hw",
          rangeText: "P.1〜203",
          minutesPerUnit: 5,
          deadlineDate: "2027-01-14",
        },
        // 新しい古典文法 演習ノート（宿題3チャンク）
        {
          id: "kobun-hw",
          materialId: "kobun-hw-mat",
          homeworkId: "kobun-hw",
          title: "宿題: 新しい古典文法 演習ノート",
          subject: "japanese",
          category: "homework",
          estimatedMinutesTotal: 180, // 60分×3チャンク
          deadlineDate: "2027-01-07",
        },
      ],
      dates,
      getRawMaxMinutes: () => 390, // usable = 330
      bufferRatio: 0.15,
    });

    const tomiiTasks = result.tasks.filter((t) => t.materialId === "tomii-mat");
    expect(tomiiTasks).toHaveLength(17);

    // ページ番号（chunkIndex 0..16）が日付順・日内順で完全に昇順であること（P193〜203が先回りしない）
    const indices = tomiiTasks.map((t) => Number(t.chunkId.split("_c")[1]));
    expect(indices).toEqual(Array.from({ length: 17 }, (_, i) => i));

    // 古典文法宿題が配置された日はすべて同日に富井が存在し、富井の方が先に並んでいること
    const hwTasks = result.tasks.filter((t) => t.itemId === "kobun-hw");
    expect(hwTasks).toHaveLength(3);
    for (const hw of hwTasks) {
      const sameDayTomii = tomiiTasks.filter((t) => t.date === hw.date);
      expect(sameDayTomii.length).toBeGreaterThanOrEqual(1);
      expect(sameDayTomii[0].orderInDay).toBeLessThan(hw.orderInDay);
    }

    // どの日も usableMinutes (330分) を超えていないこと
    for (const d of dates) {
      expect(result.capacitySummary[d].assignedMinutes).toBeLessThanOrEqual(330);
    }
  });

  it("再生成時の既存タスク抽出（filterPreservedTasksOnRegenerate）で、過去日の未完了自動生成タスクが削除され、完了済みタスクと手動追加・固定予定のみ残ること", () => {
    const existingTasks: StudyTask[] = [
      {
        id: "plan_2026-12-25_sec_1_c0",
        date: "2026-12-25",
        title: "漢文早覚え (P.2〜13) [未完了の古い自動計画]",
        subject: "japanese",
        estimatedMinutes: 60,
        isCompleted: false,
        isBufferSlot: false,
        category: "paired_input",
      },
      {
        id: "plan_2026-12-25_sec_2_c0",
        date: "2026-12-25",
        title: "物理プリント [完了済みの古い自動計画]",
        subject: "science",
        estimatedMinutes: 45,
        isCompleted: true,
        isBufferSlot: false,
        category: "homework",
      },
      {
        id: "task_1735100000_abc12",
        date: "2026-12-25",
        title: "手動追加した突発タスク",
        subject: "english",
        estimatedMinutes: 30,
        isCompleted: false,
        isBufferSlot: false,
      },
      {
        id: "plan_2026-12-26_fixed_c0",
        date: "2026-12-26",
        title: "塾の冬期講習（固定予定）",
        subject: "math",
        estimatedMinutes: 90,
        isCompleted: false,
        isBufferSlot: false,
        category: "fixed",
      },
    ];

    const preserved = filterPreservedTasksOnRegenerate(existingTasks);
    expect(preserved.map((t) => t.id)).toEqual(["plan_2026-12-25_sec_2_c0", "task_1735100000_abc12", "plan_2026-12-26_fixed_c0"]);
  });

  it("セット比率 1:2 (pairRatio: 2) で宿題1チャンクに対し若いページ順にインプット2チャンクが同日ペアロックされ、余りチャンクは単体分散・ページ順維持されること", () => {
    const dates = ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];
    const result = allocateSchedule({
      items: [
        {
          id: "tomii-r2",
          materialId: "tomii-mat",
          title: "富井の古典文法",
          subject: "kobun",
          category: "paired_input",
          linkedHomeworkId: "kobun-hw",
          pairRatio: 2,
          rangeText: "P.1〜60", // 60p * 5m = 300m -> 12p(60m) * 5チャンク
          minutesPerUnit: 5,
          deadlineDate: "2026-12-31",
        },
        {
          id: "kobun-hw",
          materialId: "kobun-hw-mat",
          homeworkId: "kobun-hw",
          title: "宿題: 古典文法演習ノート",
          subject: "japanese",
          category: "homework",
          estimatedMinutesTotal: 120, // 60m * 2チャンク
          deadlineDate: "2026-12-31",
        },
      ],
      dates,
      getRawMaxMinutes: () => 390, // usable = 330 (ペア1組=180分が十分収まる)
      bufferRatio: 0.15,
    });

    const tomiiTasks = result.tasks.filter((t) => t.materialId === "tomii-mat");
    const hwTasks = result.tasks.filter((t) => t.itemId === "kobun-hw");
    expect(tomiiTasks).toHaveLength(5);
    expect(hwTasks).toHaveLength(2);

    // ページ順が完全に昇順であること
    expect(tomiiTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([0, 1, 2, 3, 4]);

    // 各宿題チャンクは同日に2チャンクのインプットとペアロックされ、インプットが宿題より先であること
    for (const hw of hwTasks) {
      expect(hw.isPairedLocked).toBe(true);
      const sameDayLockedInputs = tomiiTasks.filter((t) => t.date === hw.date && t.isPairedLocked);
      expect(sameDayLockedInputs).toHaveLength(2);
      expect(sameDayLockedInputs.every((t) => t.orderInDay < hw.orderInDay)).toBe(true);
    }

    // 先頭4チャンクはペアロック、末尾1チャンク（余り）は単体扱い（非ロック）で宿題とは別日に分散
    expect(tomiiTasks.slice(0, 4).every((t) => t.isPairedLocked === true)).toBe(true);
    expect(tomiiTasks[4].isPairedLocked).toBeUndefined();
    expect(hwTasks.some((hw) => hw.date === tomiiTasks[4].date)).toBe(false);
  });

  it("セット比率 1:3 (pairRatio: 3) で宿題1チャンクに対し若いページ順にインプット3チャンクが同日ペアロックされ、割り切れない残り2チャンクは単体分散・ページ順維持されること", () => {
    const dates = ["2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"];
    const result = allocateSchedule({
      items: [
        {
          id: "hayao-r3",
          materialId: "hayao-mat",
          title: "漢文早覚え速答法",
          subject: "kanbun",
          category: "paired_input",
          linkedHomeworkId: "kanbun-hw",
          pairRatio: 3,
          rangeText: "P.1〜60", // 60p * 5m = 300m -> 12p(60m) * 5チャンク
          minutesPerUnit: 5,
          deadlineDate: "2026-12-31",
        },
        {
          id: "kanbun-hw",
          materialId: "kanbun-hw-mat",
          homeworkId: "kanbun-hw",
          title: "宿題: 漢文必携",
          subject: "japanese",
          category: "homework",
          estimatedMinutesTotal: 60, // 60m * 1チャンク
          deadlineDate: "2026-12-31",
        },
      ],
      dates,
      getRawMaxMinutes: () => 390, // usable = 330 (ペア1組=240分が十分収まる)
      bufferRatio: 0.15,
    });

    const hayaoTasks = result.tasks.filter((t) => t.materialId === "hayao-mat");
    const hwTasks = result.tasks.filter((t) => t.itemId === "kanbun-hw");
    expect(hayaoTasks).toHaveLength(5);
    expect(hwTasks).toHaveLength(1);

    // ページ順が完全に昇順であること
    expect(hayaoTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([0, 1, 2, 3, 4]);

    // 宿題1チャンクに対し先頭3チャンクが同日ペアロックされ、すべて宿題より先に並ぶこと
    const hw = hwTasks[0];
    expect(hw.isPairedLocked).toBe(true);
    const sameDayLockedInputs = hayaoTasks.filter((t) => t.date === hw.date && t.isPairedLocked);
    expect(sameDayLockedInputs).toHaveLength(3);
    expect(sameDayLockedInputs.every((t) => t.orderInDay < hw.orderInDay)).toBe(true);

    // 先頭3チャンクはペアロック、残り2チャンクは非ロックの単体扱いとして他日に分散
    expect(hayaoTasks.slice(0, 3).every((t) => t.isPairedLocked === true)).toBe(true);
    expect(hayaoTasks.slice(3).every((t) => t.isPairedLocked === undefined)).toBe(true);
    expect(hayaoTasks.slice(3).every((t) => t.date !== hw.date)).toBe(true);
  });
});

// src/lib/planner/planAllocator.test.ts
import { describe, expect, it } from "vitest";
import { buildConsultAiPlanPrompt } from "../../services/prompts/consultPrompt";
import {
  filterPreservedTasksOnRegenerate,
  mergePlannerOverrides,
  useStudyStore,
} from "../../store/useStudyStore";
import type {
  DayCapacity,
  Homework,
  Material,
  StudyBreak,
  StudyEvent,
  StudyLog,
  StudyTask,
} from "../../types/schemas";
import { StudyLogSchema } from "../../types/schemas";
import {
  getStudyStreak,
  getWeeklyReviewSummary,
  getWeeklyStudyMinutes,
} from "../../utils/analytics";
import { parseRangeUnits } from "../../utils/rangeParser";
import { generateStudyPlanWithEngine } from "./adapter";
import {
  buildPlanChunks,
  computeTotalChunkedMinutes,
  sanitizeTitle,
  updatePaceFactor,
} from "./chunker";
import {
  computeEventExcludedMinutesOnDate,
  getEffectiveDayCapacity,
} from "./dateAndTypes";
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

    const totalAssigned = result.tasks.reduce(
      (sum, t) => sum + t.estimatedMinutes,
      0,
    );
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
    expect(
      okResult.diagnostics.some((d) => d.code === "PREREQUISITE_BLOCKED"),
    ).toBe(false);
    expect(okResult.diagnostics.some((d) => d.code === "PAIRING_RELAXED")).toBe(
      false,
    );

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
    expect(
      relaxedResult.diagnostics.some((d) => d.code === "PREREQUISITE_BLOCKED"),
    ).toBe(true);
    expect(
      relaxedResult.diagnostics.some((d) => d.code === "PAIRING_RELAXED"),
    ).toBe(true);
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
    expect(
      result.diagnostics.some(
        (d) => d.code === "CAPACITY_EXCEEDED" && d.itemId === "too-big",
      ),
    ).toBe(true);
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
    const dates = [
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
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
    const dates = [
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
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
    const chunkIndices = tomiiTasks.map((t) =>
      Number(t.chunkId.split("_c")[1]),
    );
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
      expect(result.capacitySummary[d].assignedMinutes).toBeLessThanOrEqual(
        330,
      );
    }
  });

  it("初日の残り容量が端数チャンク(55分)分しかなく先頭チャンク(60分)が入らない場合、端数チャンクが初日に先回りせず容量超過も逆転も起きないこと", () => {
    const dates = [
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
    ];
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

    const kanbunTasks = result.tasks.filter(
      (t) => t.materialId === "kanbun-mat",
    );
    expect(kanbunTasks).toHaveLength(3);
    expect(kanbunTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([
      0, 1, 2,
    ]);
    expect(
      result.capacitySummary["2026-12-26"].assignedMinutes,
    ).toBeLessThanOrEqual(330);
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
      expect(result.capacitySummary[d].assignedMinutes).toBeLessThanOrEqual(
        330,
      );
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
    expect(preserved.map((t) => t.id)).toEqual([
      "plan_2026-12-25_sec_2_c0",
      "task_1735100000_abc12",
      "plan_2026-12-26_fixed_c0",
    ]);
  });

  it("セット比率 1:2 (pairRatio: 2) で宿題1チャンクに対し若いページ順にインプット2チャンクが同日ペアロックされ、余りチャンクは単体分散・ページ順維持されること", () => {
    const dates = [
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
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
    expect(tomiiTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([
      0, 1, 2, 3, 4,
    ]);

    // 各宿題チャンクは同日に2チャンクのインプットとペアロックされ、インプットが宿題より先であること
    for (const hw of hwTasks) {
      expect(hw.isPairedLocked).toBe(true);
      const sameDayLockedInputs = tomiiTasks.filter(
        (t) => t.date === hw.date && t.isPairedLocked,
      );
      expect(sameDayLockedInputs).toHaveLength(2);
      expect(
        sameDayLockedInputs.every((t) => t.orderInDay < hw.orderInDay),
      ).toBe(true);
    }

    // 先頭4チャンクはペアロック、末尾1チャンク（余り）は単体扱い（非ロック）で宿題とは別日に分散
    expect(tomiiTasks.slice(0, 4).every((t) => t.isPairedLocked === true)).toBe(
      true,
    );
    expect(tomiiTasks[4].isPairedLocked).toBeUndefined();
    expect(hwTasks.some((hw) => hw.date === tomiiTasks[4].date)).toBe(false);
  });

  it("セット比率 1:3 (pairRatio: 3) で宿題1チャンクに対し若いページ順にインプット3チャンクが同日ペアロックされ、割り切れない残り2チャンクは単体分散・ページ順維持されること", () => {
    const dates = [
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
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
    expect(hayaoTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([
      0, 1, 2, 3, 4,
    ]);

    // 宿題1チャンクに対し先頭3チャンクが同日ペアロックされ、すべて宿題より先に並ぶこと
    const hw = hwTasks[0];
    expect(hw.isPairedLocked).toBe(true);
    const sameDayLockedInputs = hayaoTasks.filter(
      (t) => t.date === hw.date && t.isPairedLocked,
    );
    expect(sameDayLockedInputs).toHaveLength(3);
    expect(sameDayLockedInputs.every((t) => t.orderInDay < hw.orderInDay)).toBe(
      true,
    );

    // 先頭3チャンクはペアロック、残り2チャンクは非ロックの単体扱いとして他日に分散
    expect(hayaoTasks.slice(0, 3).every((t) => t.isPairedLocked === true)).toBe(
      true,
    );
    expect(
      hayaoTasks.slice(3).every((t) => t.isPairedLocked === undefined),
    ).toBe(true);
    expect(hayaoTasks.slice(3).every((t) => t.date !== hw.date)).toBe(true);
  });

  it("セット比率 1:3 で1日の空き容量に3チャンク＋宿題が収まらない場合、完全解除(PAIRING_RELAXED)せず比率 1:1 に縮小して同日ペアを維持し、宿題複数チャンク時も後半宿題がペア漏れしないこと", () => {
    const dates = [
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
    // rawMax=180, buffer=10% (20m) -> usable=160m/日
    // 1:3 (60m*3 + 60m = 240m) は +60mオーバーフロー(220m)でも収まらないが、1:1 (60m + 60m = 120m) は通常容量(160m)に収まる
    // また宿題2チャンクに対しインプット4チャンク（3で割り切れない）でも両方の宿題に同日ペアが組まれること
    const result = allocateSchedule({
      items: [
        {
          id: "hayao-r3-tight",
          materialId: "hayao-mat",
          title: "漢文早覚え速答法",
          subject: "kanbun",
          category: "paired_input",
          linkedHomeworkId: "kanbun-hw-2",
          pairRatio: 3,
          rangeText: "P.1〜48", // 48p * 5m = 240m -> 12p(60m) * 4チャンク
          minutesPerUnit: 5,
          deadlineDate: "2026-12-31",
        },
        {
          id: "kanbun-hw-2",
          materialId: "kanbun-hw-mat",
          homeworkId: "kanbun-hw-2",
          title: "宿題: 漢文必携チェックノート",
          subject: "kanbun",
          category: "homework",
          rangeText: "P.1〜10", // 10p * 12m = 120m -> 5p(60m) * 2チャンク
          minutesPerUnit: 12,
          deadlineDate: "2026-12-31",
        },
      ],
      dates,
      getRawMaxMinutes: () => 180,
      bufferRatio: 0.1,
    });

    expect(result.unscheduled).toHaveLength(0);
    expect(
      result.diagnostics.some((d) => d.code === "PAIRING_RELAXED"),
    ).toBe(false);

    const hayaoTasks = result.tasks.filter((t) => t.materialId === "hayao-mat");
    const hwTasks = result.tasks.filter((t) => t.itemId === "kanbun-hw-2");
    expect(hayaoTasks).toHaveLength(4);
    expect(hwTasks).toHaveLength(2);

    // ページ順が昇順であること
    expect(hayaoTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([
      0, 1, 2, 3,
    ]);

    // 2つの宿題チャンクそれぞれに、同日のインプットが最低1チャンクずつペアロックされ先行配置されていること
    for (const hw of hwTasks) {
      expect(hw.isPairedLocked).toBe(true);
      const sameDayLockedInputs = hayaoTasks.filter(
        (t) => t.date === hw.date && t.isPairedLocked,
      );
      expect(sameDayLockedInputs.length).toBeGreaterThanOrEqual(1);
      expect(
        sameDayLockedInputs.every((t) => t.orderInDay < hw.orderInDay),
      ).toBe(true);
    }
  });
});

describe("event time exclusion & capacity tests", () => {
  const baseCapacity: DayCapacity = {
    profileName: "vacation",
    weekdayMinutes: {
      mon: 300,
      tue: 300,
      wed: 300,
      thu: 300,
      fri: 300,
      sat: 300,
      sun: 300,
    },
    overrides: {},
    bufferRatio: 0,
    bufferWeekdays: [],
  };

  it("既存イベント（時間未設定）は後方互換として除外0分扱いになり、日別容量が変わらないこと", () => {
    const legacyEvent: StudyEvent = {
      id: "ev-legacy",
      title: "定期考査",
      type: "exam",
      targetDate: "2026-12-28",
      isArchived: false,
    };

    const excluded = computeEventExcludedMinutesOnDate(
      [legacyEvent],
      "2026-12-28",
      300,
    );
    expect(excluded).toEqual({ excludedMinutes: 0, isAllDay: false });
    expect(
      getEffectiveDayCapacity(baseCapacity, "2026-12-28", [legacyEvent]),
    ).toBe(300);
  });

  it("単日・時間指定（120分除外）で日別容量が減り、自動計画がその容量内に収まること", () => {
    const event: StudyEvent = {
      id: "ev-single-range",
      title: "病院・用事",
      type: "other",
      targetDate: "2026-12-28",
      timeBlockMode: "time_range",
      startTime: "14:00",
      endTime: "16:00", // 120分除外 -> 300 - 120 = 180分
      isArchived: false,
    };

    expect(getEffectiveDayCapacity(baseCapacity, "2026-12-28", [event])).toBe(
      180,
    );

    const homeworks: Homework[] = [
      {
        id: "hw-1",
        title: "数学プリント",
        subject: "math",
        rangeText: "",
        dueDate: "2026-12-29",
        estimatedMinutes: 360, // 60分 * 6チャンク
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials: [],
      events: [event],
      homeworks,
      capacity: baseCapacity,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    const day28Minutes = plan.tasks
      .filter((t) => t.date === "2026-12-28")
      .reduce((sum, t) => sum + t.estimatedMinutes, 0);
    const day29Minutes = plan.tasks
      .filter((t) => t.date === "2026-12-29")
      .reduce((sum, t) => sum + t.estimatedMinutes, 0);

    expect(day28Minutes).toBeLessThanOrEqual(180);
    expect(day28Minutes + day29Minutes).toBe(360);
    expect(plan.unallocated).toHaveLength(0);
  });

  it("終日イベントがある日はキャパシティ0分になり、自動計画がその日を避けて配置すること", () => {
    const allDayEvent: StudyEvent = {
      id: "ev-all-day",
      title: "終日イベント",
      type: "other",
      targetDate: "2026-12-28",
      timeBlockMode: "all_day",
      isArchived: false,
    };

    expect(
      getEffectiveDayCapacity(baseCapacity, "2026-12-28", [allDayEvent]),
    ).toBe(0);

    const homeworks: Homework[] = [
      {
        id: "hw-all-day",
        title: "英語ワーク",
        subject: "english",
        rangeText: "",
        dueDate: "2026-12-30",
        estimatedMinutes: 180,
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials: [],
      events: [allDayEvent],
      homeworks,
      capacity: baseCapacity,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    expect(plan.tasks.some((t) => t.date === "2026-12-28")).toBe(false);
    expect(plan.tasks.reduce((sum, t) => sum + t.estimatedMinutes, 0)).toBe(
      180,
    );
    expect(plan.unallocated).toHaveLength(0);
  });

  it("複数日イベント（帰省 12/29〜12/31）の終日設定で全日0分になり、自動計画が期間外へ避けて配置すること", () => {
    const homecoming: StudyEvent = {
      id: "ev-homecoming",
      title: "帰省",
      type: "other",
      targetDate: "2026-12-29",
      endDate: "2026-12-31",
      timeBlockMode: "all_day",
      isArchived: false,
    };

    expect(
      getEffectiveDayCapacity(baseCapacity, "2026-12-28", [homecoming]),
    ).toBe(300);
    expect(
      getEffectiveDayCapacity(baseCapacity, "2026-12-29", [homecoming]),
    ).toBe(0);
    expect(
      getEffectiveDayCapacity(baseCapacity, "2026-12-30", [homecoming]),
    ).toBe(0);
    expect(
      getEffectiveDayCapacity(baseCapacity, "2026-12-31", [homecoming]),
    ).toBe(0);
    expect(
      getEffectiveDayCapacity(baseCapacity, "2027-01-01", [homecoming]),
    ).toBe(300);

    const homeworks: Homework[] = [
      {
        id: "hw-winter",
        title: "冬休み課題",
        subject: "math",
        rangeText: "",
        dueDate: "2027-01-01",
        estimatedMinutes: 360,
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials: [],
      events: [homecoming],
      homeworks,
      capacity: baseCapacity,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    const blockedDates = new Set(["2026-12-29", "2026-12-30", "2026-12-31"]);
    expect(plan.tasks.some((t) => blockedDates.has(t.date))).toBe(false);
    expect(plan.tasks.reduce((sum, t) => sum + t.estimatedMinutes, 0)).toBe(
      360,
    );
    expect(plan.unallocated).toHaveLength(0);
  });

  it("複数日イベントの毎日時間帯指定（13:00〜18:00 = 300分除外）が期間中の全日に適用されること", () => {
    const multiDayRange: StudyEvent = {
      id: "ev-multi-range",
      title: "帰省（午後のみ予定）",
      type: "other",
      targetDate: "2026-12-29",
      endDate: "2026-12-31",
      timeBlockMode: "time_range",
      startTime: "13:00",
      endTime: "18:00", // 300分除外
      isArchived: false,
    };

    const cap420: DayCapacity = {
      ...baseCapacity,
      weekdayMinutes: {
        mon: 420,
        tue: 420,
        wed: 420,
        thu: 420,
        fri: 420,
        sat: 420,
        sun: 420,
      },
    };

    expect(getEffectiveDayCapacity(cap420, "2026-12-28", [multiDayRange])).toBe(
      420,
    );
    expect(getEffectiveDayCapacity(cap420, "2026-12-29", [multiDayRange])).toBe(
      120,
    );
    expect(getEffectiveDayCapacity(cap420, "2026-12-30", [multiDayRange])).toBe(
      120,
    );
    expect(getEffectiveDayCapacity(cap420, "2026-12-31", [multiDayRange])).toBe(
      120,
    );
    expect(getEffectiveDayCapacity(cap420, "2027-01-01", [multiDayRange])).toBe(
      420,
    );
  });

  it("同日に複数の時間指定イベントがある場合、重複区間がマージされて二重除外されず上限クランプされること", () => {
    // 13:00〜16:00 (180分) と 15:00〜18:00 (180分) -> 重複 15:00〜16:00 を統合して 300分除外
    const overlapEvents: StudyEvent[] = [
      {
        id: "ev-overlap-1",
        title: "講習A",
        type: "other",
        targetDate: "2026-12-28",
        timeBlockMode: "time_range",
        startTime: "13:00",
        endTime: "16:00",
        isArchived: false,
      },
      {
        id: "ev-overlap-2",
        title: "講習B",
        type: "other",
        targetDate: "2026-12-28",
        timeBlockMode: "time_range",
        startTime: "15:00",
        endTime: "18:00",
        isArchived: false,
      },
    ];

    const resOverlap = computeEventExcludedMinutesOnDate(
      overlapEvents,
      "2026-12-28",
      480,
    );
    expect(resOverlap).toEqual({ excludedMinutes: 300, isAllDay: false });

    // 基本勉強可能時間（240分）を超える除外は上限クランプ（実効容量 0分）になること
    const resClamped = computeEventExcludedMinutesOnDate(
      overlapEvents,
      "2026-12-28",
      240,
    );
    expect(resClamped).toEqual({ excludedMinutes: 240, isAllDay: false });

    // 重ならない2イベント（09:00〜10:00 = 60分, 14:00〜15:30 = 90分 -> 150分除外）
    const disjointEvents: StudyEvent[] = [
      {
        id: "ev-disjoint-1",
        title: "午前予定",
        type: "other",
        targetDate: "2026-12-28",
        timeBlockMode: "time_range",
        startTime: "09:00",
        endTime: "10:00",
        isArchived: false,
      },
      {
        id: "ev-disjoint-2",
        title: "午後予定",
        type: "other",
        targetDate: "2026-12-28",
        timeBlockMode: "time_range",
        startTime: "14:00",
        endTime: "15:30",
        isArchived: false,
      },
    ];
    expect(
      computeEventExcludedMinutesOnDate(disjointEvents, "2026-12-28", 300),
    ).toEqual({
      excludedMinutes: 150,
      isAllDay: false,
    });
  });

  it("イベント除外後にタスクが締切内に収まらない場合は既存の未配置・警告フローに流れること", () => {
    const allDayEvents: StudyEvent[] = [
      {
        id: "ev-block-all",
        title: "終日帰省",
        type: "other",
        targetDate: "2026-12-28",
        endDate: "2026-12-29",
        timeBlockMode: "all_day",
        isArchived: false,
      },
    ];

    const homeworks: Homework[] = [
      {
        id: "hw-unfit",
        title: "国語プリント",
        subject: "japanese",
        rangeText: "",
        dueDate: "2026-12-29",
        estimatedMinutes: 60,
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials: [],
      events: allDayEvents,
      homeworks,
      capacity: baseCapacity,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    expect(plan.tasks).toHaveLength(0);
    expect(plan.unallocated).toHaveLength(1);
    expect(plan.unallocated[0].homeworkId).toBe("hw-unfit");
    expect(plan.warnings.length).toBeGreaterThan(0);
    expect(plan.diffSummary?.unscheduled).toBe(1);
    expect(plan.diffSummary?.unscheduledItems[0].reason).toBe(
      "all_day_event_excluded",
    );
    expect(plan.diffSummary?.unscheduledItems[0].reasonLabel).toBe(
      "終日イベント除外",
    );
  });
});

describe("durationFactor, frontload_before_homework, and PlanDiffSummary tests", () => {
  it("durationFactor: 0.5（読むだけ）でチャンク所要時間が半分になり、元データは不変・極小値でも下限5分ガードが効くこと", () => {
    const itemNormal: PlannerInputItem = {
      id: "read-normal",
      materialId: "mat-read",
      title: "富井の古典文法",
      subject: "kobun",
      category: "other",
      rangeText: "P.1〜20",
      minutesPerUnit: 5, // 元合計 100分
      durationFactor: 1.0,
    };
    const itemReadOnly: PlannerInputItem = {
      ...itemNormal,
      id: "read-only",
      durationFactor: 0.5, // 読むだけ -> 合計 50分
    };
    const itemTiny: PlannerInputItem = {
      id: "read-tiny",
      materialId: "mat-tiny",
      title: "極小単元",
      subject: "english",
      category: "other",
      estimatedMinutesTotal: 4,
      durationFactor: 0.05, // 下限クランプ 0.25 かつ 最低5分ガード
    };

    const chunksNormal = buildPlanChunks([itemNormal]);
    const chunksReadOnly = buildPlanChunks([itemReadOnly]);
    const chunksTiny = buildPlanChunks([itemTiny]);

    const totalNormal = chunksNormal.reduce(
      (s, c) => s + c.estimatedMinutes,
      0,
    );
    const totalReadOnly = chunksReadOnly.reduce(
      (s, c) => s + c.estimatedMinutes,
      0,
    );

    expect(totalNormal).toBe(100);
    expect(totalReadOnly).toBe(50);
    // 元オブジェクトが書き換えられていないこと
    expect(itemReadOnly.minutesPerUnit).toBe(5);
    expect(itemTiny.estimatedMinutesTotal).toBe(4);
    // 極小値でも下限5分かつ5の倍数
    expect(chunksTiny).toHaveLength(1);
    expect(chunksTiny[0].estimatedMinutes).toBe(5);
  });

  it("linkMode: frontload_before_homework でインプットチャンクが対応する宿題の配置日までに均等割り・前倒し配置され、ページ順昇順が保たれること", () => {
    const dates = [
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
    ];
    const result = allocateSchedule({
      items: [
        {
          id: "tomii-frontload",
          materialId: "tomii-mat",
          title: "富井の古典文法",
          subject: "kobun",
          category: "paired_input",
          linkedHomeworkId: "kobun-hw",
          linkMode: "frontload_before_homework",
          rangeText: "P.1〜48", // 48p * 5m = 240m -> 12p(60m) * 4チャンク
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
      getRawMaxMinutes: () => 390, // usable = 330
      bufferRatio: 0.15,
    });

    const tomiiTasks = result.tasks.filter((t) => t.materialId === "tomii-mat");
    const hwTasks = result.tasks
      .filter((t) => t.itemId === "kobun-hw")
      .sort((a, b) => a.date.localeCompare(b.date));

    expect(tomiiTasks).toHaveLength(4);
    expect(hwTasks).toHaveLength(2);
    expect(result.unscheduled).toHaveLength(0);

    // ページ順が完全に昇順であること
    expect(tomiiTasks.map((t) => Number(t.chunkId.split("_c")[1]))).toEqual([
      0, 1, 2, 3,
    ]);

    // 均等割りされた前半2チャンクは1つ目の宿題配置日以前、後半2チャンクは2つ目の宿題配置日以前であること
    expect(tomiiTasks[0].date <= hwTasks[0].date).toBe(true);
    expect(tomiiTasks[1].date <= hwTasks[0].date).toBe(true);
    expect(tomiiTasks[2].date <= hwTasks[1].date).toBe(true);
    expect(tomiiTasks[3].date <= hwTasks[1].date).toBe(true);

    // 同日配置になった場合でもインプットが宿題より前に並んでいること
    for (const hw of hwTasks) {
      const sameDayInputs = tomiiTasks.filter((t) => t.date === hw.date);
      expect(sameDayInputs.every((t) => t.orderInDay < hw.orderInDay)).toBe(
        true,
      );
    }

    // ペアロックフラグは立たない（前倒し配置モードのため）
    expect(tomiiTasks.every((t) => t.isPairedLocked === undefined)).toBe(true);
  });

  it("PlanDiffSummary で allocated / moved / unchanged / unscheduled 件数と homeworkFinalDate が算出されること", () => {
    const cap: DayCapacity = {
      profileName: "vacation",
      weekdayMinutes: {
        mon: 180,
        tue: 180,
        wed: 180,
        thu: 180,
        fri: 180,
        sat: 180,
        sun: 180,
      },
      overrides: {},
      bufferRatio: 0,
      bufferWeekdays: [],
    };

    const materials: Material[] = [
      {
        id: "mat-1",
        name: "古文読解",
        subject: "japanese",
        unit: "page",
        totalAmount: 20,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 5,
        priority: "medium",
        eventIds: [],
        updatedAt: 1,
        sections: [
          {
            id: "sec-1",
            title: "第1章",
            startUnit: 1,
            endUnit: 12,
            isExamScope: true,
            estimatedMinutes: 60,
            durationFactor: 0.5, // 30分になる
            eventIds: [],
          },
        ],
      },
    ];

    const homeworks: Homework[] = [
      {
        id: "hw-1",
        title: "数学宿題",
        subject: "math",
        rangeText: "",
        dueDate: "2026-12-30",
        estimatedMinutes: 60,
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
    ];

    // 1回目生成
    const firstPlan = generateStudyPlanWithEngine({
      materials,
      events: [],
      homeworks,
      capacity: cap,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });
    expect(firstPlan.diffSummary).toBeDefined();
    expect(firstPlan.diffSummary!.allocated).toBe(firstPlan.tasks.length);
    expect(firstPlan.diffSummary!.moved).toBe(0);
    expect(firstPlan.diffSummary!.unchanged).toBe(0);
    expect(firstPlan.diffSummary!.homeworkFinalDate).not.toBeNull();

    // 1件だけ日付をずらした前回計画を渡し、moved / unchanged の内訳を検証
    const modifiedPrevious: StudyTask[] = firstPlan.tasks.map((t, idx) =>
      idx === 0 ? { ...t, date: "2026-12-31" } : t,
    );

    const secondPlan = generateStudyPlanWithEngine({
      materials,
      events: [],
      homeworks,
      capacity: cap,
      planMode: "balanced",
      todayKey: "2026-12-28",
      previousTasks: modifiedPrevious,
    });

    expect(secondPlan.diffSummary).toBeDefined();
    expect(secondPlan.diffSummary!.moved).toBe(1);
    expect(secondPlan.diffSummary!.unchanged).toBe(firstPlan.tasks.length - 1);
    expect(secondPlan.diffSummary!.allocated).toBe(0);
    expect(secondPlan.diffSummary!.movedItems).toHaveLength(1);
    expect(secondPlan.diffSummary!.movedItems[0].fromDate).toBe("2026-12-31");
  });

  it("computeTotalChunkedMinutes（UI表示用）と buildPlanChunks（エンジン）の合計所要時間が小数・係数・複数チャンク分割でも完全一致すること", () => {
    // ケース1: 単一チャンク（15ページ × 0.5分 × 0.75 = 5.625分 -> 5分切り上げで10分）
    const singleRangeItem: PlannerInputItem = {
      id: "sec-single-range",
      materialId: "mat-1",
      title: "古文単語",
      subject: "japanese",
      category: "other",
      rangeText: "P.1-15",
      minutesPerUnit: 0.5,
      durationFactor: 0.75,
      paceFactor: 1.0,
    };
    const singleRangeChunks = buildPlanChunks([singleRangeItem]);
    const singleRangeEngineTotal = singleRangeChunks.reduce(
      (s, c) => s + c.estimatedMinutes,
      0,
    );
    const singleRangeUiTotal = computeTotalChunkedMinutes({
      unitCount: 15,
      minutesPerUnit: 0.5,
      durationFactor: 0.75,
      paceFactor: 1.0,
    });
    expect(singleRangeUiTotal).toBe(singleRangeEngineTotal);
    expect(singleRangeUiTotal).toBe(10);

    // ケース2: 50ページ超で2チャンク分割（75ページ × 0.5分 × 0.75 × paceFactor 1.1）
    const multiRangeItem: PlannerInputItem = {
      id: "sec-multi-range",
      materialId: "mat-2",
      title: "英単語帳",
      subject: "english",
      category: "eiken",
      rangeText: "P.1-75",
      minutesPerUnit: 0.5,
      durationFactor: 0.75,
      paceFactor: 1.1,
    };
    const multiRangeChunks = buildPlanChunks([multiRangeItem]);
    const multiRangeEngineTotal = multiRangeChunks.reduce(
      (s, c) => s + c.estimatedMinutes,
      0,
    );
    const multiRangeUiTotal = computeTotalChunkedMinutes({
      unitCount: 75,
      minutesPerUnit: 0.5,
      durationFactor: 0.75,
      paceFactor: 1.1,
    });
    expect(multiRangeChunks.length).toBeGreaterThan(1);
    expect(multiRangeUiTotal).toBe(multiRangeEngineTotal);

    // ケース3: 範囲なし単発タスク（130分 × 0.75 = 97.5分 -> 100分 -> 2チャンク50分ずつ）
    const noRangeItem: PlannerInputItem = {
      id: "sec-no-range",
      materialId: "mat-3",
      title: "長文読解演習",
      subject: "english",
      category: "other",
      estimatedMinutesTotal: 130,
      durationFactor: 0.75,
      paceFactor: 1.0,
    };
    const noRangeChunks = buildPlanChunks([noRangeItem]);
    const noRangeEngineTotal = noRangeChunks.reduce(
      (s, c) => s + c.estimatedMinutes,
      0,
    );
    const noRangeUiTotal = computeTotalChunkedMinutes({
      unitCount: 0,
      estimatedMinutesTotal: 130,
      durationFactor: 0.75,
      paceFactor: 1.0,
    });
    expect(noRangeUiTotal).toBe(noRangeEngineTotal);
  });

  it("締切まで複数日の猶予があるが総容量超過で溢れた場合は capacity_shortage、締切当日の溢れは deadline_exceeded と分類されること", () => {
    const lowCap: DayCapacity = {
      profileName: "regular",
      weekdayMinutes: {
        mon: 60,
        tue: 60,
        wed: 60,
        thu: 60,
        fri: 60,
        sat: 60,
        sun: 60,
      },
      overrides: {},
      bufferRatio: 0,
      bufferWeekdays: [],
    };

    // 4日間（計240分）に対して600分の宿題 -> 期間十分だが容量不足（capacity_shortage）
    const capacityShortagePlan = generateStudyPlanWithEngine({
      materials: [],
      events: [],
      homeworks: [
        {
          id: "hw-cap",
          title: "冬休み大量課題",
          subject: "math",
          rangeText: "",
          dueDate: "2026-12-31",
          estimatedMinutes: 600,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
      ],
      capacity: lowCap,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    expect(capacityShortagePlan.diffSummary).toBeDefined();
    expect(capacityShortagePlan.diffSummary!.unscheduled).toBeGreaterThan(0);
    expect(
      capacityShortagePlan.diffSummary!.unscheduledItems.every(
        (item) =>
          item.reason === "capacity_shortage" &&
          item.reasonLabel === "容量不足",
      ),
    ).toBe(true);

    // 開始日当日（2026-12-28）が締切で溢れるケース -> 締切超過（deadline_exceeded）
    const deadlineExceededPlan = generateStudyPlanWithEngine({
      materials: [],
      events: [],
      homeworks: [
        {
          id: "hw-due-today",
          title: "当日締切課題",
          subject: "english",
          rangeText: "",
          dueDate: "2026-12-28",
          estimatedMinutes: 240,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
      ],
      capacity: lowCap,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    expect(deadlineExceededPlan.diffSummary).toBeDefined();
    expect(deadlineExceededPlan.diffSummary!.unscheduled).toBeGreaterThan(0);
    expect(
      deadlineExceededPlan.diffSummary!.unscheduledItems.every(
        (item) =>
          item.reason === "deadline_exceeded" &&
          item.reasonLabel === "締切超過",
      ),
    ).toBe(true);
  });

  it("breaks（長期休暇）期間中の平日は overrides がない限り vacationCapacity が自動適用され、期間外は通常キャパが使われること", () => {
    const regularCap: DayCapacity = {
      profileName: "regular",
      weekdayMinutes: {
        mon: 120,
        tue: 120,
        wed: 120,
        thu: 120,
        fri: 120,
        sat: 240,
        sun: 240,
      },
      overrides: { "2026-12-29": 180 },
      bufferRatio: 0.1,
      bufferWeekdays: ["sun"],
    };
    const vacationCap: DayCapacity = {
      profileName: "vacation",
      weekdayMinutes: {
        mon: 480,
        tue: 480,
        wed: 480,
        thu: 480,
        fri: 480,
        sat: 480,
        sun: 480,
      },
      overrides: {},
      bufferRatio: 0.1,
      bufferWeekdays: ["sun"],
    };
    const winterBreaks: StudyBreak[] = [
      {
        id: "brk-winter",
        title: "冬休み",
        kind: "long_break",
        startDate: "2026-12-25",
        endDate: "2027-01-07",
      },
    ];

    // 12/28（月・冬休み中・override なし）-> vacation の 480分
    expect(
      getEffectiveDayCapacity(
        regularCap,
        "2026-12-28",
        [],
        winterBreaks,
        vacationCap,
      ),
    ).toBe(480);
    // 12/29（火・冬休み中・regular に override=180 あり）-> override が最優先で 180分
    expect(
      getEffectiveDayCapacity(
        regularCap,
        "2026-12-29",
        [],
        winterBreaks,
        vacationCap,
      ),
    ).toBe(180);
    // 1/8（金・冬休み期間外）-> regular の 120分
    expect(
      getEffectiveDayCapacity(
        regularCap,
        "2027-01-08",
        [],
        winterBreaks,
        vacationCap,
      ),
    ).toBe(120);
  });

  it("デフォルト bufferRatio (10%) で上限480分 -> bufferMinutes=50, usableMinutes=430 になること", () => {
    const result = allocateSchedule({
      items: [
        {
          id: "math-480",
          materialId: "chart",
          title: "青チャート",
          subject: "math",
          category: "homework",
          estimatedMinutesTotal: 420,
        },
      ],
      dates: ["2026-12-28"],
      getRawMaxMinutes: () => 480,
    });

    const slot = result.capacitySummary["2026-12-28"];
    expect(slot.bufferMinutes).toBe(50);
    expect(slot.usableMinutes).toBe(430);
    expect(result.unscheduled).toHaveLength(0);
  });

  it("範囲あり単元で sec.title が全体範囲表記のみの場合は二重表記せず『教材名 (チャンク範囲)』に揃い、意味のある単元名は維持されること", () => {
    const cap: DayCapacity = {
      profileName: "vacation",
      weekdayMinutes: {
        mon: 480,
        tue: 480,
        wed: 480,
        thu: 480,
        fri: 480,
        sat: 480,
        sun: 480,
      },
      overrides: {},
      bufferRatio: 0.1,
      bufferWeekdays: ["sun"],
    };

    const materials: Material[] = [
      {
        id: "mat-tomii",
        name: "富井の古典文法",
        subject: "japanese",
        unit: "page",
        totalAmount: 302,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 2,
        priority: "high",
        eventIds: [],
        updatedAt: 1000,
        sections: [
          {
            id: "sec-range-only",
            title: "P1~P302",
            rangeText: "P1~P302",
            startUnit: 1,
            endUnit: 302,
            isExamScope: true,
            eventIds: [],
            understanding: undefined,
          },
          {
            id: "sec-named",
            title: "第1章 助動詞",
            rangeText: "P1~P40",
            startUnit: 1,
            endUnit: 40,
            isExamScope: true,
            eventIds: [],
            understanding: undefined,
          },
        ],
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials,
      events: [],
      homeworks: [],
      capacity: cap,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });

    const rangeOnlyTasks = plan.tasks.filter(
      (t) => t.sectionId === "sec-range-only",
    );
    expect(rangeOnlyTasks.length).toBeGreaterThan(0);
    // 全体範囲 P1~P302 が二重表記されず「富井の古典文法 (P1〜...)」形式になること
    expect(rangeOnlyTasks[0].title).not.toContain("P1~P302");
    expect(rangeOnlyTasks[0].title).toMatch(/^富井の古典文法 \(P\d+〜\d+\)$/);

    const namedTasks = plan.tasks.filter((t) => t.sectionId === "sec-named");
    expect(namedTasks.length).toBeGreaterThan(0);
    // 意味のある単元名は維持されること
    expect(namedTasks[0].title).toMatch(
      /^富井の古典文法: 第1章 助動詞 \(P\d+〜\d+\)$/,
    );
  });

  it("completeTaskWithFeedback で実測時間ありのとき対象教材の paceFactor が更新され feedback も保存されること", () => {
    const material: Material = {
      id: "mat-pace-1",
      name: "青チャート",
      subject: "math",
      unit: "page",
      totalAmount: 100,
      completedAmount: 0,
      currentLap: 1,
      minutesPerUnit: 10,
      paceFactor: 1.0,
      priority: "medium",
      sections: [],
      eventIds: [],
      updatedAt: 1000,
    };
    const task: StudyTask = {
      id: "task-pace-1",
      date: "2026-12-26",
      title: "青チャート (P1〜6)",
      subject: "math",
      materialId: "mat-pace-1",
      estimatedMinutes: 60,
      isCompleted: false,
      isBufferSlot: false,
    };

    useStudyStore.setState({ materials: [material], tasks: [task] });

    useStudyStore
      .getState()
      .completeTaskWithFeedback("task-pace-1", 90, "too_slow", {
        rating: "triangle",
        actualMinutes: 90,
        commentChips: ["思ったより難しかった"],
        freeComment: "例題12で詰まった",
        reviewIntervalDays: 3,
      });

    const state = useStudyStore.getState();
    const updatedMat = state.materials.find((m) => m.id === "mat-pace-1");
    const updatedTask = state.tasks.find((t) => t.id === "task-pace-1");

    // 1.0 * 0.7 + (90 / 60) * 0.3 = 1.15
    expect(updatedMat?.paceFactor).toBe(1.15);
    expect(updatedTask?.isCompleted).toBe(true);
    expect(updatedTask?.actualMinutes).toBe(90);
    expect(updatedTask?.paceFeedback).toBe("too_slow");
    expect(updatedTask?.feedback).toEqual({
      rating: "triangle",
      actualMinutes: 90,
      commentChips: ["思ったより難しかった"],
      freeComment: "例題12で詰まった",
      reviewIntervalDays: 3,
    });

    useStudyStore.setState({ materials: [], tasks: [] });
  });

  it("completeTaskWithFeedback で実測時間が空欄（undefined）のときは paceFactor を更新せず完了できること", () => {
    const material: Material = {
      id: "mat-pace-2",
      name: "ターゲット1900",
      subject: "english",
      unit: "word",
      totalAmount: 1900,
      completedAmount: 0,
      currentLap: 1,
      minutesPerUnit: 1,
      paceFactor: 1.0,
      priority: "medium",
      sections: [],
      eventIds: [],
      updatedAt: 1000,
    };
    const task: StudyTask = {
      id: "task-pace-2",
      date: "2026-12-26",
      title: "ターゲット1900 (1〜100)",
      subject: "english",
      materialId: "mat-pace-2",
      estimatedMinutes: 30,
      isCompleted: false,
      isBufferSlot: false,
    };

    useStudyStore.setState({ materials: [material], tasks: [task] });

    useStudyStore
      .getState()
      .completeTaskWithFeedback("task-pace-2", undefined, undefined, {
        rating: "circle",
        actualMinutes: undefined,
        commentChips: [],
        freeComment: undefined,
      });

    const state = useStudyStore.getState();
    const updatedMat = state.materials.find((m) => m.id === "mat-pace-2");
    const updatedTask = state.tasks.find((t) => t.id === "task-pace-2");

    expect(updatedMat?.paceFactor).toBe(1.0);
    expect(updatedTask?.isCompleted).toBe(true);
    expect(updatedTask?.actualMinutes).toBeUndefined();
    expect(updatedTask?.feedback?.rating).toBe("circle");

    useStudyStore.setState({ materials: [], tasks: [] });
  });
});

describe("understanding priority allocation tests", () => {
  it("同条件・同優先度・同締切の単元が複数あるとき、ng / shaky が ok / perfect より先に配置されること（allocateSchedule）", () => {
    const dates = ["2026-12-26", "2026-12-27"];
    const items: PlannerInputItem[] = [
      {
        id: "u-perfect",
        materialId: "mat-a",
        title: "単元A（◎）",
        subject: "math",
        category: "mock_exam",
        deadlineDate: "2026-12-27",
        estimatedMinutesTotal: 60,
        understanding: "perfect",
      },
      {
        id: "u-ok",
        materialId: "mat-b",
        title: "単元B（○）",
        subject: "math",
        category: "mock_exam",
        deadlineDate: "2026-12-27",
        estimatedMinutesTotal: 60,
        understanding: "ok",
      },
      {
        id: "u-shaky",
        materialId: "mat-c",
        title: "単元C（△）",
        subject: "math",
        category: "mock_exam",
        deadlineDate: "2026-12-27",
        estimatedMinutesTotal: 60,
        understanding: "shaky",
      },
      {
        id: "u-ng",
        materialId: "mat-d",
        title: "単元D（×）",
        subject: "math",
        category: "mock_exam",
        deadlineDate: "2026-12-27",
        estimatedMinutesTotal: 60,
        understanding: "ng",
      },
    ];

    const result = allocateSchedule({
      items,
      dates,
      getRawMaxMinutes: () => 300, // buffer=30, usable=270 (教科上限50%=135分 -> 1日あたり60分×2件)
      bufferRatio: 0.1,
    });

    const ngTask = result.tasks.find((t) => t.itemId === "u-ng")!;
    const shakyTask = result.tasks.find((t) => t.itemId === "u-shaky")!;
    const okTask = result.tasks.find((t) => t.itemId === "u-ok")!;
    const perfectTask = result.tasks.find((t) => t.itemId === "u-perfect")!;

    expect(ngTask).toBeDefined();
    expect(shakyTask).toBeDefined();
    expect(okTask).toBeDefined();
    expect(perfectTask).toBeDefined();

    // ng / shaky が 1日目、ok / perfect が 2日目に配置されること
    expect(ngTask.date).toBe("2026-12-26");
    expect(shakyTask.date).toBe("2026-12-26");
    expect(okTask.date).toBe("2026-12-27");
    expect(perfectTask.date).toBe("2026-12-27");

    // 同日内でも ng が shaky より先、ok が perfect より先に並ぶこと
    expect(ngTask.orderInDay).toBeLessThan(shakyTask.orderInDay);
    expect(okTask.orderInDay).toBeLessThan(perfectTask.orderInDay);
  });

  it("balanced モードの generateStudyPlanWithEngine でも、同条件・同締切の単元で ng / shaky が ok / perfect より先に配置されること", () => {
    const cap: DayCapacity = {
      profileName: "vacation",
      weekdayMinutes: {
        mon: 300,
        tue: 300,
        wed: 300,
        thu: 300,
        fri: 300,
        sat: 300,
        sun: 300,
      },
      overrides: {},
      bufferRatio: 0.1,
      bufferWeekdays: [],
    };
    const events: StudyEvent[] = [
      {
        id: "ev-mock",
        title: "冬休み模試",
        type: "mock",
        targetDate: "2026-12-29",
        isArchived: false,
      },
    ];
    const materials: Material[] = [
      {
        id: "m-perfect",
        name: "数学問題集A",
        subject: "math",
        unit: "page",
        totalAmount: 10,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 6,
        priority: "medium",
        eventIds: ["ev-mock"],
        sections: [
          {
            id: "sec-perfect",
            title: "二次関数",
            startUnit: 0,
            endUnit: 0,
            isExamScope: true,
            estimatedMinutes: 60,
            understanding: "perfect",
            eventIds: ["ev-mock"],
          },
        ],
        updatedAt: 1,
      },
      {
        id: "m-ok",
        name: "数学問題集B",
        subject: "math",
        unit: "page",
        totalAmount: 10,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 6,
        priority: "medium",
        eventIds: ["ev-mock"],
        sections: [
          {
            id: "sec-ok",
            title: "三角比",
            startUnit: 0,
            endUnit: 0,
            isExamScope: true,
            estimatedMinutes: 60,
            understanding: "ok",
            eventIds: ["ev-mock"],
          },
        ],
        updatedAt: 1,
      },
      {
        id: "m-shaky",
        name: "数学問題集C",
        subject: "math",
        unit: "page",
        totalAmount: 10,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 6,
        priority: "medium",
        eventIds: ["ev-mock"],
        sections: [
          {
            id: "sec-shaky",
            title: "場合の数",
            startUnit: 0,
            endUnit: 0,
            isExamScope: true,
            estimatedMinutes: 60,
            understanding: "shaky",
            eventIds: ["ev-mock"],
          },
        ],
        updatedAt: 1,
      },
      {
        id: "m-ng",
        name: "数学問題集D",
        subject: "math",
        unit: "page",
        totalAmount: 10,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 6,
        priority: "medium",
        eventIds: ["ev-mock"],
        sections: [
          {
            id: "sec-ng",
            title: "確率",
            startUnit: 0,
            endUnit: 0,
            isExamScope: true,
            estimatedMinutes: 60,
            understanding: "ng",
            eventIds: ["ev-mock"],
          },
        ],
        updatedAt: 1,
      },
      {
        id: "m-unset",
        name: "数学問題集E",
        subject: "math",
        unit: "page",
        totalAmount: 10,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 6,
        priority: "medium",
        eventIds: ["ev-mock"],
        sections: [
          {
            id: "sec-unset",
            title: "ベクトル",
            startUnit: 0,
            endUnit: 0,
            isExamScope: true,
            estimatedMinutes: 60,
            understanding: undefined,
            eventIds: ["ev-mock"],
          },
        ],
        updatedAt: 1,
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials,
      events,
      homeworks: [],
      capacity: cap,
      planMode: "balanced",
      todayKey: "2026-12-26",
    });

    const idxNg = plan.tasks.findIndex((t) => t.sectionId === "sec-ng");
    const idxShaky = plan.tasks.findIndex((t) => t.sectionId === "sec-shaky");
    const idxUnset = plan.tasks.findIndex((t) => t.sectionId === "sec-unset");
    const idxOk = plan.tasks.findIndex((t) => t.sectionId === "sec-ok");
    const idxPerfect = plan.tasks.findIndex(
      (t) => t.sectionId === "sec-perfect",
    );

    expect(idxNg).toBeGreaterThanOrEqual(0);
    expect(idxShaky).toBeGreaterThanOrEqual(0);
    expect(idxUnset).toBeGreaterThanOrEqual(0);
    // 完了済み（ok / perfect）の単元は balanced モードでもスキップされること
    expect(idxOk).toBe(-1);
    expect(idxPerfect).toBe(-1);

    // 全体の配置順（日付昇順→日内順）で ng < shaky < 未設定 の順に配置されること
    expect(idxNg).toBeLessThan(idxShaky);
    expect(idxShaky).toBeLessThan(idxUnset);
  });
});

describe("phase C: triangle auto-review & AI consult feedback context", () => {
  it("triangle + reviewIntervalDays: 3 で完了したときに3日後に復習タスクが1件生成され、同一条件での重複生成が防がれること", () => {
    const prevTasks = useStudyStore.getState().tasks;
    const prevMaterials = useStudyStore.getState().materials;

    try {
      const baseTask: StudyTask = {
        id: "task-tri-1",
        date: "2026-12-26",
        title: "青チャート 1A: 例題12",
        subject: "math",
        materialId: "mat-ao",
        sectionId: "sec-12",
        estimatedMinutes: 45, // 半分=22.5 -> 5分単位切り上げで25分
        isCompleted: false,
        isBufferSlot: false,
      };
      const shortTask: StudyTask = {
        id: "task-tri-short",
        date: "2026-12-26",
        title: "英単語 1-50",
        subject: "english",
        materialId: "mat-word",
        estimatedMinutes: 15, // 半分=7.5 -> 最低10分
        isCompleted: false,
        isBufferSlot: false,
      };

      useStudyStore.setState({
        tasks: [baseTask, shortTask],
        materials: [],
      });

      // 1回目の完了（triangle + 3日後）
      useStudyStore
        .getState()
        .completeTaskWithFeedback("task-tri-1", 50, "just", {
          rating: "triangle",
          actualMinutes: 50,
          reviewIntervalDays: 3,
          commentChips: ["思ったより難しかった"],
          freeComment: "例題12の誘導で詰まった",
        });

      const tasksAfterFirst = useStudyStore.getState().tasks;
      const reviewTasks = tasksAfterFirst.filter((t) =>
        t.id.startsWith("review_task-tri-1_"),
      );
      expect(reviewTasks).toHaveLength(1);
      expect(reviewTasks[0]).toMatchObject({
        date: "2026-12-29",
        title: "[復習] 青チャート 1A: 例題12",
        subject: "math",
        materialId: "mat-ao",
        sectionId: "sec-12",
        estimatedMinutes: 25,
        isCompleted: false,
        isBufferSlot: false,
      });

      // 短いタスクは最低10分にクランプされること
      useStudyStore
        .getState()
        .completeTaskWithFeedback("task-tri-short", 15, "just", {
          rating: "triangle",
          actualMinutes: 15,
          reviewIntervalDays: 1,
        });
      const shortReview = useStudyStore
        .getState()
        .tasks.find((t) => t.id.startsWith("review_task-tri-short_"));
      expect(shortReview).toBeDefined();
      expect(shortReview!.date).toBe("2026-12-27");
      expect(shortReview!.estimatedMinutes).toBe(10);

      // 未完了に戻してから同じ条件で再完了しても、同日の復習タスクが二重作成されないこと
      useStudyStore.getState().toggleTaskCompleted("task-tri-1");
      useStudyStore
        .getState()
        .completeTaskWithFeedback("task-tri-1", 50, "just", {
          rating: "triangle",
          actualMinutes: 50,
          reviewIntervalDays: 3,
        });

      const reviewTasksAfterSecond = useStudyStore
        .getState()
        .tasks.filter(
          (t) =>
            t.date === "2026-12-29" &&
            t.title === "[復習] 青チャート 1A: 例題12",
        );
      expect(reviewTasksAfterSecond).toHaveLength(1);
    } finally {
      useStudyStore.setState({ tasks: prevTasks, materials: prevMaterials });
    }
  });

  it("consultPrompt.ts の出力に直近7日以内の完了タスクの commentChips / freeComment が含まれ、範囲外やコメントなしタスクは含まれないこと", () => {
    const cap: DayCapacity = {
      profileName: "regular",
      weekdayMinutes: {
        mon: 120,
        tue: 120,
        wed: 120,
        thu: 120,
        fri: 120,
        sat: 240,
        sun: 240,
      },
      overrides: {},
      bufferRatio: 0.1,
      bufferWeekdays: ["sun"],
    };

    const tasks: StudyTask[] = [
      {
        id: "done-recent-1",
        date: "2026-12-25",
        title: "青チャート 1A: 二次関数",
        subject: "math",
        materialId: "mat-ao",
        estimatedMinutes: 60,
        actualMinutes: 75,
        isCompleted: true,
        isBufferSlot: false,
        feedback: {
          rating: "triangle",
          actualMinutes: 75,
          commentChips: ["思ったより難しかった", "計算ミス多い"],
          freeComment: "例題12の場合分けでつまずいた",
        },
      },
      {
        id: "done-old",
        date: "2026-12-10", // 16日前（直近7日外）
        title: "古い完了タスク",
        subject: "english",
        estimatedMinutes: 30,
        isCompleted: true,
        isBufferSlot: false,
        feedback: {
          rating: "circle",
          commentChips: ["簡単だった"],
          freeComment: "古いメモは除外されるべき",
        },
      },
      {
        id: "done-no-comment",
        date: "2026-12-26",
        title: "コメントなしの完了タスク",
        subject: "japanese",
        estimatedMinutes: 30,
        isCompleted: true,
        isBufferSlot: false,
        feedback: {
          rating: "double_circle",
          commentChips: [],
          freeComment: "   ",
        },
      },
    ];

    const promptText = buildConsultAiPlanPrompt({
      prompt: "来週の計画を見直したい",
      todayKey: "2026-12-26",
      planMode: "balanced",
      events: [],
      materials: [],
      homeworks: [],
      tasks,
      capacity: cap,
    });

    expect(promptText).toContain(
      "直近の完了タスクの振り返り（つまずき・メモ）",
    );
    expect(promptText).toContain("思ったより難しかった");
    expect(promptText).toContain("計算ミス多い");
    expect(promptText).toContain("例題12の場合分けでつまずいた");
    expect(promptText).not.toContain("古いメモは除外されるべき");
    expect(promptText).not.toContain("コメントなしの完了タスク");
  });
});

describe("Step 5: completed & locked task protection tests", () => {
  it("isCompleted: true のタスクが計画再生成時に消えたり重複したりしないこと", () => {
    const completedPlanTask: StudyTask = {
      id: "plan_2026-12-26_done_1",
      date: "2026-12-26",
      title: "完了済みの自動生成タスク",
      subject: "math",
      estimatedMinutes: 45,
      isCompleted: true,
      isBufferSlot: false,
    };
    const uncompletedPlanTask: StudyTask = {
      id: "plan_2026-12-26_todo_1",
      date: "2026-12-27",
      title: "未完了の自動生成タスク",
      subject: "english",
      estimatedMinutes: 30,
      isCompleted: false,
      isBufferSlot: false,
    };

    useStudyStore.setState({ tasks: [completedPlanTask, uncompletedPlanTask] });

    const regeneratedTasks: StudyTask[] = [
      {
        id: "plan_2026-12-27_new_1",
        date: "2026-12-27",
        title: "再生成されたタスク",
        subject: "english",
        estimatedMinutes: 30,
        isCompleted: false,
        isBufferSlot: false,
      },
    ];

    useStudyStore.getState().replaceTasks(regeneratedTasks, "2026-12-27");
    const resultTasks = useStudyStore.getState().tasks;

    const completedMatches = resultTasks.filter(
      (t) => t.id === completedPlanTask.id,
    );
    expect(completedMatches).toHaveLength(1);
    expect(completedMatches[0].isCompleted).toBe(true);
    expect(
      resultTasks.some((t) => t.id === uncompletedPlanTask.id),
    ).toBe(false);
    expect(resultTasks.some((t) => t.id === "plan_2026-12-27_new_1")).toBe(
      true,
    );
  });

  it("isLockedDate: true の未完了タスクが計画再生成時に別日へ移動されず、その分数が該当日の利用可能容量から差し引かれること", () => {
    const lockedTask: StudyTask = {
      id: "plan_2026-12-26_locked_1",
      date: "2026-12-27",
      title: "ピン留め固定タスク",
      subject: "science",
      estimatedMinutes: 90,
      isCompleted: false,
      isBufferSlot: false,
      isLockedDate: true,
    };

    // filterPreservedTasksOnRegenerate でピン留めタスクが保持されること
    const preserved = filterPreservedTasksOnRegenerate([lockedTask]);
    expect(preserved).toHaveLength(1);
    expect(preserved[0].date).toBe("2026-12-27");
    expect(preserved[0].isLockedDate).toBe(true);

    const cap: DayCapacity = {
      profileName: "vacation",
      weekdayMinutes: {
        mon: 120,
        tue: 120,
        wed: 120,
        thu: 120,
        fri: 120,
        sat: 120,
        sun: 120,
      },
      overrides: {},
      bufferRatio: 0,
      bufferWeekdays: [],
    };
    const homeworks: Homework[] = [
      {
        id: "hw-cap-check",
        title: "新規宿題",
        subject: "math",
        rangeText: "P.1-5",
        dueDate: "2026-12-28",
        estimatedMinutes: 60,
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
    ];

    const plan = generateStudyPlanWithEngine({
      materials: [],
      events: [],
      breaks: [],
      homeworks,
      capacity: cap,
      planMode: "balanced",
      todayKey: "2026-12-27",
      previousTasks: [lockedTask],
    });

    // 2026-12-27 の残り容量は 120 - 90 = 30分 なので、60分の新規宿題は 2026-12-28 に回るか、
    // 2026-12-27 に入る分は 30分以内に収まること
    const assignedOnLockedDate = plan.tasks
      .filter((t) => t.date === "2026-12-27")
      .reduce((sum, t) => sum + t.estimatedMinutes, 0);
    expect(assignedOnLockedDate).toBeLessThanOrEqual(30);
  });

  it("dayConstraints: allowedSubjects: ['japanese'] は kobun / kanbun も同一扱いし、fillRemaining: false なら他教科を入れないこと", () => {
    const dates = ["2026-12-27", "2026-12-28"];
    const items: PlannerInputItem[] = [
      {
        id: "kobun-1",
        materialId: "mat-kobun",
        title: "古文単語",
        subject: "kobun",
        category: "homework",
        deadlineDate: "2026-12-28",
        estimatedMinutesTotal: 40,
      },
      {
        id: "math-1",
        materialId: "mat-math",
        title: "青チャート",
        subject: "math",
        category: "homework",
        deadlineDate: "2026-12-28",
        estimatedMinutesTotal: 60,
      },
    ];

    const out = allocateSchedule({
      items,
      dates,
      getRawMaxMinutes: () => 180,
      dayConstraints: {
        "2026-12-27": {
          allowedSubjects: ["japanese"],
          fillRemaining: false,
        },
      },
    });

    const day27 = out.tasks.filter((t) => t.date === "2026-12-27");
    expect(day27.some((t) => t.subject === "kobun")).toBe(true);
    expect(day27.some((t) => t.subject === "math")).toBe(false);
    const day28 = out.tasks.filter((t) => t.date === "2026-12-28");
    expect(day28.some((t) => t.subject === "math")).toBe(true);
  });

  it("dayConstraints: excludedSubjects: ['math'] かつ fillRemaining: false の日は math を除外すること", () => {
    const dates = ["2026-12-27", "2026-12-28"];
    const items: PlannerInputItem[] = [
      {
        id: "math-1",
        materialId: "mat-math",
        title: "青チャート",
        subject: "math",
        category: "homework",
        deadlineDate: "2026-12-28",
        estimatedMinutesTotal: 60,
      },
      {
        id: "eng-1",
        materialId: "mat-eng",
        title: "英単語",
        subject: "english",
        category: "homework",
        deadlineDate: "2026-12-28",
        estimatedMinutesTotal: 40,
      },
    ];

    const out = allocateSchedule({
      items,
      dates,
      getRawMaxMinutes: () => 180,
      dayConstraints: {
        "2026-12-27": {
          excludedSubjects: ["math"],
          fillRemaining: false,
        },
      },
    });

    const day27 = out.tasks.filter((t) => t.date === "2026-12-27");
    expect(day27.some((t) => t.subject === "math")).toBe(false);
    expect(day27.some((t) => t.subject === "english")).toBe(true);
  });

  it("dayConstraints: onlyPaired: true の日にセット紐づきのある端数・余りチャンクも許可されること", () => {
    const dates = ["2026-12-27", "2026-12-28"];
    const items: PlannerInputItem[] = [
      {
        id: "paired-leftover",
        materialId: "mat-kobun",
        title: "古文単語インプット（端数）",
        subject: "kobun",
        category: "paired_input",
        linkedHomeworkId: "hw-kobun-1",
        linkMode: "pair_ratio",
        pairRatio: 1,
        deadlineDate: "2026-12-28",
        estimatedMinutesTotal: 30,
      },
      {
        id: "unpaired-other",
        materialId: "mat-math",
        title: "青チャート（単独）",
        subject: "math",
        category: "homework",
        deadlineDate: "2026-12-28",
        estimatedMinutesTotal: 40,
      },
    ];

    const out = allocateSchedule({
      items,
      dates,
      getRawMaxMinutes: () => 180,
      dayConstraints: {
        "2026-12-27": {
          onlyPaired: true,
          fillRemaining: false,
        },
      },
    });

    const day27 = out.tasks.filter((t) => t.date === "2026-12-27");
    expect(day27.some((t) => t.itemId === "paired-leftover")).toBe(true);
    expect(day27.some((t) => t.itemId === "unpaired-other")).toBe(false);
  });

  it("dayConstraints: 対象タスクが当日キャパを超える場合に超過許容で押し込まれること", () => {
    const dates = ["2026-12-27", "2026-12-28"];
    const items: PlannerInputItem[] = [
      {
        id: "math-heavy",
        materialId: "mat-math",
        title: "重い数学タスク",
        subject: "math",
        category: "homework",
        deadlineDate: "2026-12-27",
        estimatedMinutesTotal: 60,
      },
    ];

    const out = allocateSchedule({
      items,
      dates,
      getRawMaxMinutes: (d) => (d === "2026-12-27" ? 30 : 120),
      bufferRatio: 0,
      dayConstraints: {
        "2026-12-27": {
          allowedSubjects: ["math"],
          fillRemaining: false,
        },
      },
    });

    const day27 = out.tasks.filter((t) => t.date === "2026-12-27");
    expect(day27.some((t) => t.itemId === "math-heavy")).toBe(true);
    expect(
      out.diagnostics.some(
        (d) =>
          d.code === "CAPACITY_EXCEEDED" &&
          d.date === "2026-12-27" &&
          d.itemId === "math-heavy",
      ),
    ).toBe(true);
  });

  it("dayConstraints: isLockedDate: true の未完了タスクが教科除外・限定より優先されて元の日に残ること", () => {
    const todayKey = "2026-12-27";
    const lockedTask: StudyTask = {
      id: "locked-math-task",
      date: todayKey,
      orderInDay: 0,
      title: "数学ロック課題",
      subject: "math",
      estimatedMinutes: 30,
      category: "homework",
      homeworkId: "hw-math-locked",
      isCompleted: false,
      isBufferSlot: false,
      isLockedDate: true,
    };
    const preserved = filterPreservedTasksOnRegenerate([lockedTask]);
    expect(preserved).toHaveLength(1);
    expect(preserved[0].isLockedDate).toBe(true);

    const out = generateStudyPlanWithEngine({
      todayKey,
      planMode: "balanced",
      materials: [],
      events: [],
      breaks: [],
      homeworks: [
        {
          id: "hw-math-locked",
          title: "数学ロック課題",
          subject: "math",
          rangeText: "",
          dueDate: "2026-12-28",
          estimatedMinutes: 30,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
        {
          id: "hw-eng",
          title: "英語課題",
          subject: "english",
          rangeText: "",
          dueDate: "2026-12-28",
          estimatedMinutes: 30,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
      ],
      capacity: {
        profileName: "vacation",
        weekdayMinutes: {
          sun: 120,
          mon: 120,
          tue: 120,
          wed: 120,
          thu: 120,
          fri: 120,
          sat: 120,
        },
        overrides: {},
        bufferRatio: 0,
        bufferWeekdays: [],
      },
      plannerOverrides: {
        dayConstraints: {
          [todayKey]: {
            allowedSubjects: ["english"],
            excludedSubjects: ["math"],
            fillRemaining: false,
          },
        },
      },
      previousTasks: preserved,
    });

    const combined = [...preserved, ...out.tasks];
    const lockedOnDay = combined.filter(
      (t) => t.id === "locked-math-task" && t.date === todayKey,
    );
    expect(lockedOnDay).toHaveLength(1);
    expect(lockedOnDay[0].isLockedDate).toBe(true);
    expect(
      out.tasks.some((t) => t.date === todayKey && t.subject === "math"),
    ).toBe(false);
  });

  it("dayConstraints: 制約により他教科が締切超過する場合でも制約が守られ、deadline_exceeded 診断が出ること", () => {
    const todayKey = "2026-12-27";
    const out = generateStudyPlanWithEngine({
      todayKey,
      planMode: "balanced",
      materials: [],
      events: [],
      breaks: [],
      homeworks: [
        {
          id: "hw-eng-1",
          title: "英語宿題",
          subject: "english",
          rangeText: "",
          dueDate: todayKey,
          estimatedMinutes: 30,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
        {
          id: "hw-math-1",
          title: "数学宿題（締切当日）",
          subject: "math",
          rangeText: "",
          dueDate: todayKey,
          estimatedMinutes: 60,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
      ],
      capacity: {
        profileName: "vacation",
        weekdayMinutes: {
          sun: 120,
          mon: 120,
          tue: 120,
          wed: 120,
          thu: 120,
          fri: 120,
          sat: 120,
        },
        overrides: {},
        bufferRatio: 0,
        bufferWeekdays: [],
      },
      plannerOverrides: {
        dayConstraints: {
          [todayKey]: {
            allowedSubjects: ["english"],
            fillRemaining: false,
          },
        },
      },
    });

    const day27 = out.tasks.filter((t) => t.date === todayKey);
    expect(day27.some((t) => t.subject === "english")).toBe(true);
    expect(day27.some((t) => t.subject === "math")).toBe(false);
    expect(out.diffSummary).toBeDefined();
    expect(out.diffSummary!.unscheduled).toBeGreaterThan(0);
    expect(
      out.diffSummary!.unscheduledItems.some(
        (item) => item.reason === "deadline_exceeded",
      ),
    ).toBe(true);
  });
});

describe("dependsOnSectionId / round (周数・前提単元機能)", () => {
  const dates = [
    "2026-12-27",
    "2026-12-28",
    "2026-12-29",
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
  ];

  it("1. 2周目が1周目の最終配置日より前・同じ日に配置されず、翌日以降に配置されること", () => {
    const result = allocateSchedule({
      items: [
        {
          id: "sec_eiken_r1",
          materialId: "eiken-past",
          sectionId: "sec-r1",
          title: "英検過去問 1周目",
          subject: "english",
          category: "eiken",
          round: 1,
          estimatedMinutesTotal: 120,
          deadlineDate: "2026-12-30",
        },
        {
          id: "sec_eiken_r2",
          materialId: "eiken-past",
          sectionId: "sec-r2",
          dependsOnSectionId: "sec-r1",
          title: "英検過去問 2周目",
          subject: "english",
          category: "eiken",
          round: 2,
          estimatedMinutesTotal: 60,
          deadlineDate: "2027-01-02",
        },
      ],
      dates,
      getRawMaxMinutes: () => 120,
      bufferRatio: 0,
    });

    const r1Tasks = result.tasks.filter((t) => t.sectionId === "sec-r1");
    const r2Tasks = result.tasks.filter((t) => t.sectionId === "sec-r2");
    expect(r1Tasks.length).toBeGreaterThan(0);
    expect(r2Tasks.length).toBeGreaterThan(0);

    const r1LastDate = r1Tasks.reduce(
      (max, t) => (t.date > max ? t.date : max),
      "",
    );
    const r2FirstDate = r2Tasks.reduce(
      (min, t) => (t.date < min ? t.date : min),
      "9999-12-31",
    );
    expect(r2FirstDate > r1LastDate).toBe(true);
  });

  it("2. 1周目のキャパ変更等で後ろにズレたとき、2周目も自動で後ろにズレること", () => {
    const baseItems: PlannerInputItem[] = [
      {
        id: "sec_eiken_r1",
        materialId: "eiken-past",
        sectionId: "sec-r1",
        title: "英検過去問 1周目",
        subject: "english",
        category: "eiken",
        round: 1,
        estimatedMinutesTotal: 60,
        deadlineDate: "2026-12-30",
      },
      {
        id: "sec_eiken_r2",
        materialId: "eiken-past",
        sectionId: "sec-r2",
        dependsOnSectionId: "sec-r1",
        title: "英検過去問 2周目",
        subject: "english",
        category: "eiken",
        round: 2,
        estimatedMinutesTotal: 60,
        deadlineDate: "2027-01-02",
      },
    ];

    const normal = allocateSchedule({
      items: baseItems,
      dates,
      getRawMaxMinutes: () => 120,
      bufferRatio: 0,
    });
    const delayed = allocateSchedule({
      items: baseItems,
      dates,
      // 初日2日を0分にして1周目を後ろにズラす
      getRawMaxMinutes: (d) =>
        d === "2026-12-27" || d === "2026-12-28" ? 0 : 120,
      bufferRatio: 0,
    });

    const normalR1 = normal.tasks.find((t) => t.sectionId === "sec-r1")!;
    const normalR2 = normal.tasks.find((t) => t.sectionId === "sec-r2")!;
    const delayedR1 = delayed.tasks.find((t) => t.sectionId === "sec-r1")!;
    const delayedR2 = delayed.tasks.find((t) => t.sectionId === "sec-r2")!;

    expect(delayedR1.date > normalR1.date).toBe(true);
    expect(delayedR2.date > normalR2.date).toBe(true);
    expect(delayedR2.date > delayedR1.date).toBe(true);
  });

  it("3. 1周目がすべて完了済みの場合、2周目が計画開始日から配置可能になること", () => {
    const result = allocateSchedule({
      items: [
        {
          id: "sec_eiken_r2",
          materialId: "eiken-past",
          sectionId: "sec-r2",
          dependsOnSectionId: "sec-r1",
          title: "英検過去問 2周目",
          subject: "english",
          category: "eiken",
          round: 2,
          estimatedMinutesTotal: 60,
          deadlineDate: "2027-01-02",
        },
      ],
      dates,
      getRawMaxMinutes: () => 120,
      bufferRatio: 0,
      completedSectionIds: ["sec-r1"],
      completedSectionLastDates: {
        "sec-r1": "2026-12-20", // 計画開始日(2026-12-27)より前に完了済み
      },
    });

    const r2Tasks = result.tasks.filter((t) => t.sectionId === "sec-r2");
    expect(r2Tasks).toHaveLength(1);
    expect(r2Tasks[0].date).toBe("2026-12-27");
  });

  it("4. 循環参照（A→B→A）でも無限ループせず安全にフォールバックすること", () => {
    const result = allocateSchedule({
      items: [
        {
          id: "sec_a",
          materialId: "mat-cycle",
          sectionId: "sec-a",
          dependsOnSectionId: "sec-b",
          title: "単元A",
          subject: "english",
          category: "eiken",
          estimatedMinutesTotal: 30,
          deadlineDate: "2026-12-30",
        },
        {
          id: "sec_b",
          materialId: "mat-cycle",
          sectionId: "sec-b",
          dependsOnSectionId: "sec-a",
          title: "単元B",
          subject: "english",
          category: "eiken",
          estimatedMinutesTotal: 30,
          deadlineDate: "2026-12-30",
        },
      ],
      dates,
      getRawMaxMinutes: () => 120,
      bufferRatio: 0,
    });

    expect(result.tasks.length).toBe(2);
    expect(result.unscheduled).toHaveLength(0);
    expect(
      result.diagnostics.some((d) => d.message.includes("循環参照")),
    ).toBe(true);
  });
});

describe("task completion and StudyLog auto-sync tests", () => {
  it("完了時にStudyLogが自動追加・集計反映され、スキップ除外・二重計上防止・未完了戻し時の除去・既存ログ互換性が保たれること", () => {
    const prevState = useStudyStore.getState();
    try {
      // 1. taskId を持たない既存の StudyLog データが StudyLogSchema を通ること
      const legacyLogParse = StudyLogSchema.safeParse({
        id: "log_legacy_1",
        appId: "studyroute",
        subject: "english",
        materialName: "ターゲット1900",
        durationSec: 600,
        isUnplanned: false,
        date: "2026-12-27",
        timestamp: 1700000000000,
      });
      expect(legacyLogParse.success).toBe(true);

      const tasks: StudyTask[] = [
        {
          id: "task-log-1",
          date: "2026-12-28",
          title: "青チャート P.10〜20",
          subject: "math",
          materialId: "mat-1",
          estimatedMinutes: 30,
          isCompleted: false,
          isBufferSlot: false,
        },
        {
          id: "task-log-skip",
          date: "2026-12-28",
          title: "スキップ対象タスク",
          subject: "english",
          estimatedMinutes: 25,
          isCompleted: false,
          isBufferSlot: false,
        },
        {
          id: "task-log-timer",
          date: "2026-12-28",
          title: "タイマー計測済みタスク",
          subject: "science",
          estimatedMinutes: 40,
          isCompleted: false,
          isBufferSlot: false,
        },
      ];

      useStudyStore.setState({
        tasks,
        logs: [legacyLogParse.data!],
        materials: [],
      });

      // 2. completeTaskWithFeedback（実測45分）で (45 * 60 = 2700秒) のログが自動追加されること
      useStudyStore
        .getState()
        .completeTaskWithFeedback("task-log-1", 45, "too_slow", {
          rating: "circle",
          actualMinutes: 45,
        });

      let curLogs = useStudyStore.getState().logs;
      const autoLog = curLogs.find((l) => l.taskId === "task-log-1");
      expect(autoLog).toBeDefined();
      expect(autoLog?.durationSec).toBe(2700);
      expect(autoLog?.date).toBe("2026-12-28");

      // HomeView / WeeklyReviewCard / AnalyticsSection が使う集計関数にそのまま反映されること
      const streak = getStudyStreak(curLogs, "2026-12-28");
      expect(streak.currentStreak).toBe(2); // 12/27(legacy) + 12/28(auto)
      const weekly = getWeeklyStudyMinutes(curLogs, "2026-12-28");
      expect(weekly[weekly.length - 1]?.minutes).toBe(45);
      const summary = getWeeklyReviewSummary(
        curLogs,
        useStudyStore.getState().tasks,
        [],
        "2026-12-28",
      );
      expect(summary.totalMinutes).toBe(55); // 10分 + 45分

      // 3. スキップ扱い（rating: "square"）での完了時はログが追加されないこと
      useStudyStore
        .getState()
        .completeTaskWithFeedback("task-log-skip", undefined, undefined, {
          rating: "square",
        });
      expect(
        useStudyStore.getState().logs.find((l) => l.taskId === "task-log-skip"),
      ).toBeUndefined();

      // 4. 手動・タイマー計測済みログ（同一 taskId）がある状態で toggleTaskCompleted しても二重計上されないこと
      const manualTimerLog: StudyLog = {
        id: "log_manual_timer_1",
        appId: "studyroute",
        taskId: "task-log-timer",
        subject: "science",
        materialName: "タイマー計測済みタスク",
        durationSec: 754,
        isUnplanned: false,
        date: "2026-12-28",
        timestamp: 1700000001000,
      };
      useStudyStore.setState((s) => ({ logs: [manualTimerLog, ...s.logs] }));
      useStudyStore.getState().toggleTaskCompleted("task-log-timer");

      const timerLogs = useStudyStore
        .getState()
        .logs.filter((l) => l.taskId === "task-log-timer");
      expect(timerLogs).toHaveLength(1);
      expect(timerLogs[0].durationSec).toBe(754);

      // 5. 完了 → 未完了に戻したとき、自動生成ログ（task-log-1）が除去されること
      useStudyStore.getState().toggleTaskCompleted("task-log-1");
      expect(
        useStudyStore.getState().logs.find((l) => l.taskId === "task-log-1"),
      ).toBeUndefined();

      // 6. 実測時間未指定（toggleTaskCompleted）で再完了したときは estimatedMinutes * 60 秒が追加されること
      useStudyStore.getState().toggleTaskCompleted("task-log-1");
      const toggledLog = useStudyStore
        .getState()
        .logs.find((l) => l.taskId === "task-log-1");
      expect(toggledLog?.durationSec).toBe(1800);

      // 7. すでに同じ taskId のログが存在する状態で再完了・実測更新された場合、重複追加せずそのログが更新されること
      useStudyStore.setState((s) => ({
        tasks: s.tasks.map((t) =>
          t.id === "task-log-1" ? { ...t, isCompleted: false } : t,
        ),
      }));
      useStudyStore
        .getState()
        .completeTaskWithFeedback("task-log-1", 20, "too_fast", {
          rating: "double_circle",
          actualMinutes: 20,
        });
      const updatedTask1Logs = useStudyStore
        .getState()
        .logs.filter((l) => l.taskId === "task-log-1");
      expect(updatedTask1Logs).toHaveLength(1);
      expect(updatedTask1Logs[0].durationSec).toBe(1200);
    } finally {
      useStudyStore.setState({
        tasks: prevState.tasks,
        logs: prevState.logs,
        materials: prevState.materials,
      });
    }
  });
});

describe("Batch 2: regeneration accuracy, dayConstraints bounds, and clearDayConstraints", () => {
  const cap120: DayCapacity = {
    profileName: "vacation",
    weekdayMinutes: {
      mon: 120,
      tue: 120,
      wed: 120,
      thu: 120,
      fri: 120,
      sat: 120,
      sun: 120,
    },
    overrides: {},
    bufferRatio: 0,
    bufferWeekdays: [],
  };

  it("1. 一部チャンク完了済み／日付固定済みタスクがある状態で再生成しても、完了済み・固定済み範囲が二重配置されず復習・手動タスク分の容量も天引きされること", () => {
    const todayKey = "2026-12-28";
    const homeworks: Homework[] = [
      {
        id: "hw-range-100",
        title: "青チャート1A",
        subject: "math",
        rangeText: "P.1〜100",
        dueDate: "2027-01-04",
        estimatedMinutes: 100, // 1分/p -> P.1〜50(50m), P.51〜100(50m)
        isDone: false,
        priority: "high",
        createdAt: 1,
      },
      {
        id: "hw-split-180",
        title: "英語長文プリント",
        subject: "english",
        rangeText: "",
        dueDate: "2027-01-04",
        estimatedMinutes: 180, // 60m * 3チャンク
        isDone: false,
        priority: "high",
        createdAt: 2,
      },
    ];

    const materials: Material[] = [
      {
        id: "mat-sec",
        name: "物理エッセンス",
        subject: "science",
        unit: "page",
        totalAmount: 100,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 2,
        priority: "high",
        eventIds: [],
        updatedAt: 1,
        sections: [
          {
            id: "sec-done",
            title: "力学（完了済み）",
            startUnit: 1,
            endUnit: 20,
            isExamScope: true,
            understanding: "perfect",
            eventIds: [],
          },
          {
            id: "sec-partial",
            title: "波動",
            rangeText: "P.21〜80", // 60p * 2m = 120m -> P.21〜50(60m), P.51〜80(60m)
            startUnit: 21,
            endUnit: 80,
            isExamScope: true,
            eventIds: [],
          },
        ],
      },
    ];

    const first = generateStudyPlanWithEngine({
      materials,
      events: [],
      homeworks,
      capacity: cap120,
      planMode: "balanced",
      todayKey,
    });

    // 初回生成では sec-done（perfect）は既にスキップされていること
    expect(first.tasks.some((t) => t.sectionId === "sec-done")).toBe(false);

    const hwRangeFirstChunk = first.tasks.find(
      (t) => t.homeworkId === "hw-range-100" && t.title.includes("1〜50"),
    )!;
    const hwSplitFirstChunk = first.tasks.find(
      (t) => t.homeworkId === "hw-split-180" && t.title.includes("(1/3)"),
    )!;
    const secPartialFirstChunk = first.tasks.find(
      (t) => t.sectionId === "sec-partial" && t.title.includes("21〜50"),
    )!;
    expect(hwRangeFirstChunk).toBeDefined();
    expect(hwSplitFirstChunk).toBeDefined();
    expect(secPartialFirstChunk).toBeDefined();

    // P.1〜50 を完了済み、(1/3) を完了済み、波動 P.21〜50 を 12/29 にピン留め固定し、さらに 12/28 に復習タスク(40m)＋手動タスク(40m)がある状態で同日再生成
    const existingTasks: StudyTask[] = [
      { ...hwRangeFirstChunk, isCompleted: true },
      { ...hwSplitFirstChunk, isCompleted: true },
      {
        ...secPartialFirstChunk,
        date: "2026-12-29",
        isLockedDate: true,
        isCompleted: false,
      },
      {
        id: "review_prev_2026-12-28",
        date: todayKey,
        title: "[復習] 青チャート1A (P.1〜50)",
        subject: "math",
        materialId: "mat-sec",
        sectionId: "sec-partial",
        estimatedMinutes: 40,
        isCompleted: false,
        isBufferSlot: false,
      },
      {
        id: "task_manual_1",
        date: todayKey,
        title: "小テスト見直し",
        subject: "other",
        estimatedMinutes: 40,
        isCompleted: false,
        isBufferSlot: false,
      },
      ...first.tasks.filter(
        (t) =>
          t.id !== hwRangeFirstChunk.id &&
          t.id !== hwSplitFirstChunk.id &&
          t.id !== secPartialFirstChunk.id,
      ),
    ];

    const second = generateStudyPlanWithEngine({
      materials,
      events: [],
      homeworks,
      capacity: cap120,
      planMode: "balanced",
      todayKey,
      previousTasks: existingTasks,
    });

    const preserved = filterPreservedTasksOnRegenerate(existingTasks);
    const combined = [...preserved, ...second.tasks];

    // 1) 青チャート1A: P.1〜50 は再生成タスクに含まれず、P.51〜100 の1チャンク(50m)のみ新規生成されること
    const regenHwRange = second.tasks.filter(
      (t) => t.homeworkId === "hw-range-100",
    );
    expect(regenHwRange).toHaveLength(1);
    expect(regenHwRange[0].title).toContain("51〜100");
    expect(regenHwRange[0].estimatedMinutes).toBe(50);

    // 2) 英語長文プリント: 完了した60m分が差し引かれ、残り120m（60m×2チャンク）のみ新規生成されること
    const regenHwSplit = second.tasks.filter(
      (t) => t.homeworkId === "hw-split-180",
    );
    expect(regenHwSplit).toHaveLength(2);
    expect(
      regenHwSplit.reduce((sum, t) => sum + t.estimatedMinutes, 0),
    ).toBe(120);

    // 3) 物理エッセンス 波動: ピン留め済みの P.21〜50 は再生成されず、P.51〜80 の1チャンク(60m)のみ新規生成されること
    const regenSecPartial = second.tasks.filter(
      (t) => t.sectionId === "sec-partial",
    );
    expect(regenSecPartial).toHaveLength(1);
    expect(regenSecPartial[0].title).toContain("51〜80");

    // 4) 同日再生成でも保持タスクと新規生成タスクの間で task.id の重複が一切ないこと
    const allIds = combined.map((t) => t.id);
    expect(new Set(allIds).size).toBe(allIds.length);

    // 5) 12/28 は復習(40m)＋手動(40m)＝80m天引きされるため、新規配置分は残り40m以下に抑えられること
    const newlyAssignedOnToday = second.tasks
      .filter((t) => t.date === todayKey)
      .reduce((sum, t) => sum + t.estimatedMinutes, 0);
    expect(newlyAssignedOnToday).toBeLessThanOrEqual(40);
  });

  it("2. dayConstraints 設定日でも dependsOnSectionId の順序が守られ、当日キャパを無制限に超過しないこと", () => {
    const dates = [
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ];
    const items: PlannerInputItem[] = [
      {
        id: "eng-r2",
        materialId: "mat-eiken",
        sectionId: "sec-eng-r2",
        dependsOnSectionId: "sec-eng-r1",
        round: 2,
        title: "英検過去問 2周目",
        subject: "english",
        category: "eiken",
        understanding: "ng", // 理解度優先度が高くても1周目より先に入らないことを検証
        rangeText: "P.1〜30",
        minutesPerUnit: 2, // 60m
        deadlineDate: "2027-01-02",
      },
      {
        id: "eng-r1",
        materialId: "mat-eiken",
        sectionId: "sec-eng-r1",
        round: 1,
        title: "英検過去問 1周目",
        subject: "english",
        category: "eiken",
        rangeText: "P.1〜30",
        minutesPerUnit: 2, // 60m
        deadlineDate: "2027-01-01",
      },
      {
        id: "eng-bulk",
        materialId: "mat-eng-vocab",
        title: "英単語総復習",
        subject: "english",
        category: "eiken",
        estimatedMinutesTotal: 300, // 60m * 5チャンク（合計英語 420m）
        deadlineDate: "2027-01-02",
      },
    ];

    const out = allocateSchedule({
      items,
      dates,
      getRawMaxMinutes: () => 120, // usable = 120m/日
      bufferRatio: 0,
      dayConstraints: {
        "2026-12-28": {
          allowedSubjects: ["english"],
          fillRemaining: false,
        },
      },
    });

    // 1) 12/28 の配置合計が usableMinutes (120分) 以内に収まり、420分すべてが押し込まれないこと
    const day28Tasks = out.tasks.filter((t) => t.date === "2026-12-28");
    const day28Minutes = day28Tasks.reduce(
      (sum, t) => sum + t.estimatedMinutes,
      0,
    );
    expect(day28Minutes).toBeLessThanOrEqual(120);
    expect(out.unscheduled).toHaveLength(0);

    // 2) 1周目完了日の翌日以降に2周目が配置されていること（12/28 に1周目と2周目が同時押し込みされない）
    const r1Task = out.tasks.find((t) => t.sectionId === "sec-eng-r1")!;
    const r2Task = out.tasks.find((t) => t.sectionId === "sec-eng-r2")!;
    expect(r1Task).toBeDefined();
    expect(r2Task).toBeDefined();
    expect(r2Task.date > r1Task.date).toBe(true);
  });

  it("3. clearDayConstraints が mergePlannerOverrides で正しく削除され、診断コードが warnings に付与されること", () => {
    const base = {
      ignoreBuffer: true,
      dayConstraints: {
        "2026-12-28": { allowedSubjects: ["english"], fillRemaining: false },
        "2026-12-29": { onlyPaired: true },
      },
    };

    // 12/28 のみ解除 -> 12/29 は残る
    const partialCleared = mergePlannerOverrides(base, {
      clearDayConstraints: ["2026-12-28"],
    });
    expect(partialCleared.dayConstraints).toEqual({
      "2026-12-29": { onlyPaired: true },
    });
    expect(partialCleared.ignoreBuffer).toBe(true);

    // 残りもすべて解除 -> dayConstraints は undefined に正規化
    const allCleared = mergePlannerOverrides(partialCleared, {
      clearDayConstraints: ["2026-12-29"],
    });
    expect(allCleared.dayConstraints).toBeUndefined();

    // adapter.ts の warnings に診断コードが含まれること
    const missedPlan = generateStudyPlanWithEngine({
      materials: [],
      events: [],
      homeworks: [
        {
          id: "hw-overflow-warn",
          title: "当日超過宿題",
          subject: "math",
          rangeText: "",
          dueDate: "2026-12-28",
          estimatedMinutes: 300,
          isDone: false,
          priority: "high",
          createdAt: 1,
        },
      ],
      capacity: cap120,
      planMode: "balanced",
      todayKey: "2026-12-28",
    });
    expect(
      missedPlan.warnings.some((w) => w.startsWith("[DEADLINE_MISSED]")),
    ).toBe(true);
  });

  it("saveSectionRange 相当の範囲編集パース分岐で startUnit / endUnit が誤消去されないこと", () => {
    const computeNextSectionRangePatch = (
      existing: { startUnit: number; endUnit: number; rangeText?: string },
      rawInput: string,
    ) => {
      const trimmed = rawInput.trim();
      const parsed = trimmed ? parseRangeUnits(trimmed) : null;
      const nextUnits =
        parsed && parsed.units.length > 0
          ? {
              startUnit: parsed.units[0],
              endUnit: parsed.units[parsed.units.length - 1],
            }
          : {};
      return {
        ...existing,
        rangeText: trimmed || undefined,
        ...nextUnits,
      };
    };

    const base = { startUnit: 10, endUnit: 20, rangeText: "P.10〜20" };

    // 1. 通常の範囲文字列へ変更 -> startUnit / endUnit も新範囲へ更新
    expect(computeNextSectionRangePatch(base, "P.30〜45")).toEqual({
      startUnit: 30,
      endUnit: 45,
      rangeText: "P.30〜45",
    });

    // 2. パースできない自由記述へ変更 -> 既存の startUnit / endUnit を維持
    expect(computeNextSectionRangePatch(base, "第3章 演習")).toEqual({
      startUnit: 10,
      endUnit: 20,
      rangeText: "第3章 演習",
    });

    // 3. 空文字で保存 -> rangeText は undefined、startUnit / endUnit は既存を維持
    expect(computeNextSectionRangePatch(base, "   ")).toEqual({
      startUnit: 10,
      endUnit: 20,
      rangeText: undefined,
    });
  });

  it("複数イベントがあるとき sec.eventIds / mat.eventIds の締切日解決と minimum モードの priority=high 保持が正しく機能すること", () => {
    const todayKey = "2026-12-20";
    const events: StudyEvent[] = [
      {
        id: "evt-eiken",
        title: "英検",
        type: "eiken",
        targetDate: "2026-12-25",
        isArchived: false,
      },
      {
        id: "evt-exam",
        title: "期末考査",
        type: "exam",
        targetDate: "2027-01-10",
        isArchived: false,
      },
    ];
    const materials: Material[] = [
      {
        id: "mat-high",
        name: "数II問題集",
        subject: "math",
        unit: "page",
        totalAmount: 20,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 5,
        priority: "high",
        eventIds: ["evt-exam"],
        sections: [
          {
            id: "sec-linked",
            title: "微積分",
            startUnit: 1,
            endUnit: 6,
            isExamScope: true,
            eventIds: ["evt-exam"],
          },
          {
            id: "sec-fallback",
            title: "ベクトル",
            startUnit: 7,
            endUnit: 12,
            isExamScope: true,
            eventIds: [],
          },
        ],
        updatedAt: Date.now(),
      },
      {
        id: "mat-low",
        name: "サブ教材",
        subject: "other",
        unit: "page",
        totalAmount: 10,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 5,
        priority: "low",
        eventIds: [],
        sections: [
          {
            id: "sec-low",
            title: "雑学",
            startUnit: 1,
            endUnit: 4,
            isExamScope: true,
            eventIds: [],
          },
        ],
        updatedAt: Date.now(),
      },
    ];
    const capacity: DayCapacity = {
      profileName: "regular",
      weekdayMinutes: {
        mon: 60,
        tue: 60,
        wed: 60,
        thu: 60,
        fri: 60,
        sat: 60,
        sun: 60,
      },
      overrides: {},
      bufferRatio: 0.1,
      bufferWeekdays: [],
    };

    const result = generateStudyPlanWithEngine({
      materials,
      events,
      homeworks: [],
      capacity,
      planMode: "minimum",
      todayKey,
    });

    // priority: "high" の単元のみ残り、priority: "low" は minimum モードで除外される
    expect(result.tasks.some((t) => t.sectionId === "sec-linked")).toBe(true);
    expect(result.tasks.some((t) => t.sectionId === "sec-fallback")).toBe(true);
    expect(result.tasks.some((t) => t.sectionId === "sec-low")).toBe(false);

    // 期末考査 (2027-01-10) に紐づいているため、英検 (2026-12-25) 以降にも配置可能（締切超過にならない）
    const linkedTasks = result.tasks.filter((t) => t.sectionId === "sec-linked");
    expect(linkedTasks.every((t) => t.date <= "2027-01-10")).toBe(true);
  });

  it("任意の教材で linkedHomeworkId を解除した後に再生成しても、新規生成タスクに paired_input / linkedHomeworkId / isPairedLocked が付かないこと", () => {
    const todayKey = "2026-12-20";
    const capacity: DayCapacity = {
      profileName: "regular",
      weekdayMinutes: {
        mon: 120,
        tue: 120,
        wed: 120,
        thu: 120,
        fri: 120,
        sat: 120,
        sun: 120,
      },
      overrides: {},
      bufferRatio: 0.1,
      bufferWeekdays: [],
    };
    const homeworks: Homework[] = [
      {
        id: "hw-math-1",
        title: "数学問題集",
        subject: "math",
        rangeText: "P.1〜10",
        dueDate: "2026-12-25",
        estimatedMinutes: 30,
        isDone: false,
        priority: "high",
        createdAt: Date.now(),
      },
    ];
    const linkedMaterials: Material[] = [
      {
        id: "mat-math-input",
        name: "数学基礎インプット",
        subject: "math",
        unit: "page",
        totalAmount: 0,
        completedAmount: 0,
        currentLap: 1,
        minutesPerUnit: 3,
        priority: "high",
        eventIds: [],
        sections: [
          {
            id: "sec-math-1",
            title: "二次関数",
            startUnit: 1,
            endUnit: 10,
            rangeText: "P.1〜10",
            isExamScope: true,
            category: "paired_input",
            linkedHomeworkId: "hw-math-1",
            linkMode: "pair_ratio",
            pairRatio: 1,
            eventIds: [],
          },
        ],
        updatedAt: Date.now(),
      },
    ];

    // 1. セット設定時は paired_input / linkedHomeworkId / isPairedLocked が付く
    const pairedResult = generateStudyPlanWithEngine({
      materials: linkedMaterials,
      events: [],
      homeworks,
      capacity,
      planMode: "balanced",
      todayKey,
    });
    const pairedSecTasks = pairedResult.tasks.filter(
      (t) => t.sectionId === "sec-math-1",
    );
    expect(pairedSecTasks.length).toBeGreaterThan(0);
    expect(pairedSecTasks.some((t) => t.category === "paired_input")).toBe(true);
    expect(pairedSecTasks.some((t) => t.linkedHomeworkId === "hw-math-1")).toBe(
      true,
    );

    // 2. MaterialsView の解除処理と同等に linkedHomeworkId / category / linkMode / pairRatio をクリアして再生成
    const unlinkedMaterials: Material[] = linkedMaterials.map((m) => ({
      ...m,
      sections: m.sections.map((s) => ({
        ...s,
        linkedHomeworkId: undefined,
        category: undefined,
        linkMode: undefined,
        pairRatio: undefined,
      })),
    }));
    const unlinkedResult = generateStudyPlanWithEngine({
      materials: unlinkedMaterials,
      events: [],
      homeworks,
      capacity,
      planMode: "balanced",
      todayKey,
      previousTasks: pairedResult.tasks,
    });
    const unlinkedSecTasks = unlinkedResult.tasks.filter(
      (t) => t.sectionId === "sec-math-1",
    );
    expect(unlinkedSecTasks.length).toBeGreaterThan(0);
    expect(unlinkedSecTasks.every((t) => t.category !== "paired_input")).toBe(
      true,
    );
    expect(unlinkedSecTasks.every((t) => !t.linkedHomeworkId)).toBe(true);
    expect(unlinkedSecTasks.every((t) => !t.isPairedLocked)).toBe(true);

    // 宿題側の新規生成タスクにもペアロックが付かないこと
    const unlinkedHwTasks = unlinkedResult.tasks.filter(
      (t) => t.homeworkId === "hw-math-1",
    );
    expect(unlinkedHwTasks.length).toBeGreaterThan(0);
    expect(unlinkedHwTasks.every((t) => !t.isPairedLocked)).toBe(true);
  });
});

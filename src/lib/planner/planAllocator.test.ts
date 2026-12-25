// src/lib/planner/planAllocator.test.ts
import { describe, expect, it } from "vitest";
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
});

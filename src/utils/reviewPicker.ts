import type {
  Material,
  MaterialSection,
  StudyEvent,
  Subject,
} from "../types/schemas";

export interface ReviewPickerConfig {
  mode: "weekly_buffer" | "next_day_plus_weekly" | "off";
  lookbackDays: number;
  maxCapacityRatio: number;
  reviewTimeMultiplier?: number;
}

export const DEFAULT_REVIEW_PICKER_CONFIG: ReviewPickerConfig = {
  mode: "weekly_buffer",
  lookbackDays: 7,
  maxCapacityRatio: 0.6,
  reviewTimeMultiplier: 0.5,
};

export interface ReviewCandidate {
  materialId: string;
  materialName: string;
  subject: Subject;
  section: MaterialSection;
  estimatedMinutes: number;
  nearestEventDate: string | null;
  nearestEventTitle: string | null;
}

export interface ReviewPickResult {
  picked: ReviewCandidate[];
  overflowCount: number;
  totalMinutes: number;
  budgetMinutes: number;
  totalEligibleCount: number;
}

export function pickReviewCandidates({
  materials,
  events,
  capacityMinutes,
  todayKey,
  config = DEFAULT_REVIEW_PICKER_CONFIG,
}: {
  materials: Material[];
  events: StudyEvent[];
  capacityMinutes: number;
  todayKey: string;
  config?: ReviewPickerConfig;
}): ReviewPickResult {
  const budgetMinutes = Math.max(
    0,
    Math.floor(capacityMinutes * config.maxCapacityRatio),
  );

  if (config.mode === "off") {
    return {
      picked: [],
      overflowCount: 0,
      totalMinutes: 0,
      budgetMinutes,
      totalEligibleCount: 0,
    };
  }

  const activeEvents = events.filter(
    (e) => !e.isArchived && e.targetDate >= todayKey,
  );
  const eventMap = new Map(activeEvents.map((e) => [e.id, e]));
  const multiplier = config.reviewTimeMultiplier ?? 0.5;

  const candidates: ReviewCandidate[] = [];

  for (const m of materials) {
    for (const sec of m.sections) {
      if (sec.understanding !== "ng" && sec.understanding !== "shaky") continue;

      const linkedEventIds = Array.from(
        new Set([...(sec.eventIds ?? []), ...(m.eventIds ?? [])]),
      );
      let nearestEvent: StudyEvent | null = null;
      for (const eid of linkedEventIds) {
        const ev = eventMap.get(eid);
        if (!ev) continue;
        if (!nearestEvent || ev.targetDate < nearestEvent.targetDate) {
          nearestEvent = ev;
        }
      }

      const span = Math.max(1, sec.endUnit - sec.startUnit + 1);
      const estimatedMinutes = Math.max(
        1,
        Math.round(span * m.minutesPerUnit * multiplier),
      );

      candidates.push({
        materialId: m.id,
        materialName: m.name,
        subject: m.subject,
        section: sec,
        estimatedMinutes,
        nearestEventDate: nearestEvent?.targetDate ?? null,
        nearestEventTitle: nearestEvent?.title ?? null,
      });
    }
  }

  // Sort: "ng" first, then nearest event deadline ascending (nulls last), then shorter estimatedMinutes
  candidates.sort((a, b) => {
    const aNg = a.section.understanding === "ng" ? 0 : 1;
    const bNg = b.section.understanding === "ng" ? 0 : 1;
    if (aNg !== bNg) return aNg - bNg;

    const aDate = a.nearestEventDate ?? "9999-12-31";
    const bDate = b.nearestEventDate ?? "9999-12-31";
    if (aDate !== bDate) return aDate.localeCompare(bDate);

    return a.estimatedMinutes - b.estimatedMinutes;
  });

  const picked: ReviewCandidate[] = [];
  let totalMinutes = 0;

  for (const c of candidates) {
    if (totalMinutes + c.estimatedMinutes <= budgetMinutes) {
      picked.push(c);
      totalMinutes += c.estimatedMinutes;
    }
  }

  // Fallback: if nothing fit within budget but candidates exist, include the top-priority item
  if (picked.length === 0 && candidates.length > 0) {
    picked.push(candidates[0]);
    totalMinutes = candidates[0].estimatedMinutes;
  }

  const overflowCount = Math.max(0, candidates.length - picked.length);

  return {
    picked,
    overflowCount,
    totalMinutes,
    budgetMinutes,
    totalEligibleCount: candidates.length,
  };
}

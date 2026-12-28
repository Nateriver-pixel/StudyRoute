import { z } from "zod";

export const SubjectSchema = z.enum([
  "english",
  "math",
  "japanese",
  "science",
  "social",
  "info",
  "other",
]);
export type Subject = z.infer<typeof SubjectSchema>;

export const MaterialUnitSchema = z.enum([
  "page",
  "question",
  "example",
  "word",
  "section",
  "minute",
]);
export type MaterialUnit = z.infer<typeof MaterialUnitSchema>;

export const UnderstandingSchema = z.enum(["perfect", "ok", "shaky", "ng"]);
export type Understanding = z.infer<typeof UnderstandingSchema>;

export const PlanCategorySchema = z.enum([
  "fixed",
  "homework",
  "paired_input",
  "eiken",
  "mock_exam",
  "other",
]);
export type PlanCategory = z.infer<typeof PlanCategorySchema>;

export const TaskRatingSchema = z.enum([
  "double_circle",
  "circle",
  "triangle",
  "square",
]);
export type TaskRating = z.infer<typeof TaskRatingSchema>;

export const TaskFeedbackSchema = z.object({
  rating: TaskRatingSchema,
  actualMinutes: z.number().min(0).optional(),
  commentChips: z.array(z.string()).optional(),
  freeComment: z.string().optional(),
  reviewIntervalDays: z.number().min(1).optional(),
});
export type TaskFeedback = z.infer<typeof TaskFeedbackSchema>;

export const StudyLogSchema = z.object({
  id: z.string(),
  appId: z.enum(["tagetomo", "studyroute", "kobun", "chemistry", "other"]),
  taskId: z.string().optional(),
  subject: SubjectSchema,
  materialId: z.string().optional(),
  materialName: z.string(),
  durationSec: z.number().min(0),
  amount: z.number().min(0).optional(),
  unit: MaterialUnitSchema.optional(),
  isUnplanned: z.boolean().default(false),
  memo: z.string().optional(),
  date: z.string(),
  timestamp: z.number(),
  externalSource: z.string().optional(),
});
export type StudyLog = z.infer<typeof StudyLogSchema>;

export const LinkModeSchema = z.enum([
  "pair_ratio",
  "frontload_before_homework",
]);
export type LinkMode = z.infer<typeof LinkModeSchema>;

export const MaterialSectionSchema = z.object({
  id: z.string(),
  title: z.string(),
  startUnit: z.number(),
  endUnit: z.number(),
  rangeText: z.string().optional(),
  isExamScope: z.boolean().optional(),
  isMiniGoal: z.boolean().optional(),
  miniGoalEventId: z.string().optional(),
  miniGoalTargetDate: z.string().optional(),
  estimatedMinutes: z.number().min(1).optional(),
  durationFactor: z.number().min(0.2).max(2.0).optional(),
  unitCount: z.number().positive().optional(),
  unitLabel: z.string().optional(),
  minutesPerUnit: z.number().positive().optional(),
  understanding: UnderstandingSchema.optional(),
  eventIds: z.array(z.string()).default([]),
  category: PlanCategorySchema.optional(),
  prerequisiteItemId: z.string().optional(),
  dependsOnSectionId: z.string().optional(),
  round: z.number().int().min(1).optional(),
  linkedHomeworkId: z.string().optional(),
  linkMode: LinkModeSchema.optional(),
  pairRatio: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  memo: z.string().optional(),
  lastStudiedAt: z.number().optional(),
  updatedAt: z.number().optional(),
});
export type MaterialSection = z.infer<typeof MaterialSectionSchema>;

export const MaterialSchema = z.object({
  id: z.string(),
  name: z.string(),
  subject: SubjectSchema,
  subjectName: z.string().optional(),
  unit: MaterialUnitSchema,
  totalAmount: z.number().min(0),
  completedAmount: z.number().min(0).default(0),
  currentLap: z.number().min(1).default(1),
  minutesPerUnit: z.number().positive(),
  paceFactor: z.number().positive().optional(),
  priority: z.enum(["high", "medium", "low"]).default("medium"),
  reviewRule: z.string().optional(),
  sections: z.array(MaterialSectionSchema).default([]),
  eventIds: z.array(z.string()).default([]),
  updatedAt: z.number(),
});
export type Material = z.infer<typeof MaterialSchema>;

export const EventTimeBlockModeSchema = z.enum([
  "none",
  "all_day",
  "time_range",
]);
export type EventTimeBlockMode = z.infer<typeof EventTimeBlockModeSchema>;

export const StudyEventSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.enum(["exam", "mock", "eiken", "vacation_end", "admission", "other"]),
  targetDate: z.string(),
  endDate: z.string().optional(),
  timeBlockMode: EventTimeBlockModeSchema.optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  manualPriority: z.enum(["high", "medium", "low"]).optional(),
  isArchived: z.boolean().default(false),
  reflectionMemo: z.string().optional(),
  scoreResult: z.string().optional(),
  targetScores: z.record(z.string(), z.string()).optional(),
  actualResults: z
    .record(
      z.string(),
      z.object({
        score: z.string().optional(),
        deviation: z.string().optional(),
      }),
    )
    .optional(),
  resultMemo: z.string().optional(),
  resultPdf: z
    .object({
      id: z.string(),
      name: z.string(),
      size: z.number(),
      uploadedAt: z.number(),
    })
    .optional(),
});
export type StudyEvent = z.infer<typeof StudyEventSchema>;

export const StudyBreakKindSchema = z.enum(["school_holiday", "long_break"]);
export type StudyBreakKind = z.infer<typeof StudyBreakKindSchema>;

export const StudyBreakSchema = z.object({
  id: z.string(),
  title: z.string(),
  startDate: z.string(),
  endDate: z.string(),
  kind: StudyBreakKindSchema,
  linkedEventId: z.string().optional(),
});
export type StudyBreak = z.infer<typeof StudyBreakSchema>;

export const HomeworkSchema = z.object({
  id: z.string(),
  title: z.string(),
  subject: SubjectSchema,
  materialId: z.string().optional(),
  rangeText: z.string(),
  dueDate: z.string(),
  linkedEventId: z.string().optional(),
  eventIds: z.array(z.string()).optional(),
  estimatedMinutes: z.number().min(1).optional(),
  unitCount: z.number().positive().optional(),
  unitLabel: z.string().optional(),
  minutesPerUnit: z.number().positive().optional(),
  isDone: z.boolean().default(false),
  priority: z.enum(["high", "medium"]).default("high"),
  category: PlanCategorySchema.optional(),
  prerequisiteItemId: z.string().optional(),
  linkedHomeworkId: z.string().optional(),
  createdAt: z.number(),
});
export type Homework = z.infer<typeof HomeworkSchema>;

export const StudyTaskSchema = z.object({
  id: z.string(),
  date: z.string(),
  title: z.string(),
  subject: SubjectSchema,
  materialId: z.string().optional(),
  sectionId: z.string().optional(),
  homeworkId: z.string().optional(),
  plannedAmount: z.number().optional(),
  unit: MaterialUnitSchema.optional(),
  estimatedMinutes: z.number().min(1),
  isCompleted: z.boolean().default(false),
  isBufferSlot: z.boolean().default(false),
  actualMinutes: z.number().min(0).optional(),
  paceFeedback: z.enum(["too_fast", "just", "too_slow"]).optional(),
  category: PlanCategorySchema.optional(),
  prerequisiteItemId: z.string().optional(),
  linkedHomeworkId: z.string().optional(),
  isPairedLocked: z.boolean().optional(),
  isLockedDate: z.boolean().optional(),
  orderInDay: z.number().int().min(0).optional(),
  understanding: UnderstandingSchema.optional(),
  feedback: TaskFeedbackSchema.optional(),
});
export type StudyTask = z.infer<typeof StudyTaskSchema>;

export const PriorityBoostsSchema = z.object({
  subjects: z.array(SubjectSchema).default([]),
  materialIds: z.array(z.string()).default([]),
  homeworkIds: z.array(z.string()).default([]),
  prioritizePairedTasks: z.boolean().optional(),
});
export type PriorityBoosts = z.infer<typeof PriorityBoostsSchema>;

export const DayConstraintSchema = z.object({
  allowedSubjects: z.array(z.string()).optional(),
  excludedSubjects: z.array(z.string()).optional(),
  onlyPaired: z.boolean().optional(),
  fillRemaining: z.boolean().optional(),
});
export type DayConstraint = z.infer<typeof DayConstraintSchema>;

export const PlannerOverridesSchema = z.object({
  ignoreBuffer: z.boolean().optional(),
  priorityBoosts: PriorityBoostsSchema.optional(),
  pairRatioOverrides: z
    .record(z.string(), z.union([z.literal(1), z.literal(2), z.literal(3)]))
    .optional(),
  dayConstraints: z.record(z.string(), DayConstraintSchema).optional(),
  startDateKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type PlannerOverrides = z.infer<typeof PlannerOverridesSchema>;

export const DayCapacitySchema = z.object({
  profileName: z.enum(["regular", "vacation"]),
  weekdayMinutes: z.object({
    mon: z.number().min(0),
    tue: z.number().min(0),
    wed: z.number().min(0),
    thu: z.number().min(0),
    fri: z.number().min(0),
    sat: z.number().min(0),
    sun: z.number().min(0),
  }),
  overrides: z.record(z.string(), z.number().min(0)).default({}),
  bufferRatio: z.number().min(0).max(1).optional(),
  bufferWeekdays: z
    .array(z.enum(["mon", "tue", "wed", "thu", "fri", "sat", "sun"]))
    .default(["sun"]),
});
export type DayCapacity = z.infer<typeof DayCapacitySchema>;

export const SuggestedEventSchema = z.object({
  title: z.string().min(1),
  targetDate: z.string().min(1),
  type: z.string().optional(),
});
export type SuggestedEvent = z.infer<typeof SuggestedEventSchema>;

export const SuggestedHomeworkSchema = z.object({
  title: z.string().min(1),
  subject: z.string().default("other"),
  dueDate: z.string().min(1),
  rangeText: z.string().optional(),
  estimatedMinutes: z.number().finite().positive().optional(),
});
export type SuggestedHomework = z.infer<typeof SuggestedHomeworkSchema>;

export const SuggestedMiniGoalSchema = z.object({
  title: z.string().min(1),
  subject: z.string().optional(),
  targetDate: z.string().optional(),
  eventTitle: z.string().optional(),
  note: z.string().optional(),
});
export type SuggestedMiniGoal = z.infer<typeof SuggestedMiniGoalSchema>;

export const StudyFrameworkResultSchema = z.object({
  adviceMarkdown: z.string(),
  suggestedEvents: z.array(SuggestedEventSchema).default([]),
  suggestedHomeworks: z.array(SuggestedHomeworkSchema).default([]),
  suggestedMiniGoals: z.array(SuggestedMiniGoalSchema).default([]),
});
export type StudyFrameworkResult = z.infer<typeof StudyFrameworkResultSchema>;

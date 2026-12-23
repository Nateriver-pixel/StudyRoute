import { z } from "zod";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  DayCapacitySchema,
  HomeworkSchema,
  MaterialSchema,
  StudyBreakSchema,
  StudyEventSchema,
  StudyLogSchema,
  StudyTaskSchema,
  type DayCapacity,
  type Homework,
  type Material,
  type MaterialSection,
  type StudyBreak,
  type StudyEvent,
  type StudyLog,
  type StudyTask,
  type TaskFeedback,
} from "../types/schemas";
import { roundMinutes, compareStudyTasks } from "../utils/planner";

export type PlanMode = "minimum" | "balanced";
export type ThemeMode = "light" | "dark";
export type ProfileName = "regular" | "vacation";
export type WeekdayKey = keyof DayCapacity["weekdayMinutes"];

export const FrameworkHistoryEntrySchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  userPrompt: z.string(),
  adviceMarkdown: z.string(),
  suggestedEventsCount: z.number().optional(),
  suggestedHomeworksCount: z.number().optional(),
  suggestedMiniGoalsCount: z.number().optional(),
});

export type FrameworkHistoryEntry = z.infer<typeof FrameworkHistoryEntrySchema>;

const MAX_FRAMEWORK_HISTORY = 10;

const BackupPayloadSchema = z.object({
  materials: z.array(MaterialSchema),
  events: z.array(StudyEventSchema),
  breaks: z.array(StudyBreakSchema).optional(),
  homeworks: z.array(HomeworkSchema),
  tasks: z.array(StudyTaskSchema),
  logs: z.array(StudyLogSchema),
  activeProfile: z.enum(["regular", "vacation"]),
  capacityProfiles: z.object({
    regular: DayCapacitySchema,
    vacation: DayCapacitySchema,
  }),
  planMode: z.enum(["minimum", "balanced"]),
  theme: z.enum(["light", "dark"]),
  showMajorGoalCountdown: z.boolean().optional(),
  frameworkHistory: z.array(FrameworkHistoryEntrySchema).optional(),
});

export type ImportBackupResult = { ok: true } | { ok: false; error: string };

const DEFAULT_REGULAR: DayCapacity = {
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
  bufferRatio: 0.15,
  bufferWeekdays: ["sun"],
};

const DEFAULT_VACATION: DayCapacity = {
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
  bufferRatio: 0.15,
  bufferWeekdays: ["sun"],
};

const genId = (p: string) =>
  `${p}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export interface StudyStoreState {
  materials: Material[];
  events: StudyEvent[];
  breaks: StudyBreak[];
  homeworks: Homework[];
  tasks: StudyTask[];
  previousTasks: StudyTask[] | null;
  previousCapacityOverrides: {
    profile: ProfileName;
    overrides: Record<string, number>;
  } | null;
  logs: StudyLog[];
  activeProfile: ProfileName;
  capacityProfiles: { regular: DayCapacity; vacation: DayCapacity };
  planMode: PlanMode;
  theme: ThemeMode;
  showMajorGoalCountdown: boolean;
  frameworkHistory: FrameworkHistoryEntry[];

  addMaterial: (input: Omit<Material, "id" | "updatedAt">) => string;
  updateMaterial: (id: string, patch: Partial<Omit<Material, "id">>) => void;
  deleteMaterial: (id: string) => void;
  addMaterialSection: (
    materialId: string,
    section: Omit<MaterialSection, "id">,
  ) => void;
  updateMaterialSection: (
    materialId: string,
    sectionId: string,
    patch: Partial<Omit<MaterialSection, "id">>,
  ) => void;
  deleteMaterialSection: (materialId: string, sectionId: string) => void;

  addEvent: (input: Omit<StudyEvent, "id">) => string;
  updateEvent: (id: string, patch: Partial<Omit<StudyEvent, "id">>) => void;
  deleteEvent: (id: string) => void;

  addBreak: (input: Omit<StudyBreak, "id">) => string;
  updateBreak: (id: string, patch: Partial<Omit<StudyBreak, "id">>) => void;
  deleteBreak: (id: string) => void;

  addHomework: (input: Omit<Homework, "id" | "createdAt">) => void;
  updateHomework: (id: string, patch: Partial<Omit<Homework, "id">>) => void;
  deleteHomework: (id: string) => void;
  toggleHomeworkDone: (id: string) => void;

  addTask: (input: Omit<StudyTask, "id">) => void;
  updateTask: (id: string, patch: Partial<Omit<StudyTask, "id">>) => void;
  deleteTask: (id: string) => void;
  completeTaskWithFeedback: (
    id: string,
    actualMinutes?: number,
    paceFeedback?: "too_fast" | "just" | "too_slow",
    feedback?: TaskFeedback,
  ) => void;
  toggleTaskCompleted: (id: string) => void;

  replaceTasks: (tasks: StudyTask[], todayKey?: string) => void;
  applyAiProposal: (proposal: {
    tasksToAdd: StudyTask[];
    taskIdsToRemove: string[];
    capacityOverrides: Record<string, number>;
  }) => void;
  undoLastAiProposal: () => void;

  addLog: (input: Omit<StudyLog, "id" | "timestamp">) => void;
  updateLog: (id: string, patch: Partial<Omit<StudyLog, "id">>) => void;
  deleteLog: (id: string) => void;
  mergeExternalLogs: (incoming: StudyLog[]) => number;

  setActiveProfile: (profile: ProfileName) => void;
  updateWeekdayCapacity: (
    profile: ProfileName,
    day: WeekdayKey,
    minutes: number,
  ) => void;
  setCapacityOverride: (
    profile: ProfileName,
    date: string,
    minutes: number | null,
  ) => void;
  setPlanMode: (mode: PlanMode) => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setShowMajorGoalCountdown: (show: boolean) => void;
  addFrameworkHistory: (
    entry: Omit<FrameworkHistoryEntry, "id" | "createdAt"> & {
      createdAt?: string;
    },
  ) => void;
  deleteFrameworkHistory: (id: string) => void;
  importBackupData: (data: unknown) => ImportBackupResult;
}

export const useStudyStore = create<StudyStoreState>()(
  persist(
    (set) => ({
      materials: [],
      events: [],
      breaks: [],
      homeworks: [],
      tasks: [],
      previousTasks: null,
      previousCapacityOverrides: null,
      logs: [],
      activeProfile: "regular",
      capacityProfiles: {
        regular: DEFAULT_REGULAR,
        vacation: DEFAULT_VACATION,
      },
      planMode: "balanced",
      theme: "dark",
      showMajorGoalCountdown: true,
      frameworkHistory: [],

      addMaterial: (input) => {
        const id = genId("mat");
        set((s) => ({
          materials: [
            ...s.materials,
            {
              ...input,
              paceFactor: input.paceFactor ?? 1.0,
              id,
              updatedAt: Date.now(),
            },
          ],
        }));
        return id;
      },
      updateMaterial: (id, patch) =>
        set((s) => ({
          materials: s.materials.map((m) =>
            m.id === id ? { ...m, ...patch, updatedAt: Date.now() } : m,
          ),
        })),
      deleteMaterial: (id) =>
        set((s) => ({ materials: s.materials.filter((m) => m.id !== id) })),
      addMaterialSection: (materialId, section) =>
        set((s) => ({
          materials: s.materials.map((m) =>
            m.id === materialId
              ? {
                  ...m,
                  sections: [...m.sections, { ...section, id: genId("sec") }],
                  updatedAt: Date.now(),
                }
              : m,
          ),
        })),
      updateMaterialSection: (materialId, sectionId, patch) =>
        set((s) => ({
          materials: s.materials.map((m) =>
            m.id === materialId
              ? {
                  ...m,
                  sections: m.sections.map((sec) =>
                    sec.id === sectionId ? { ...sec, ...patch } : sec,
                  ),
                  updatedAt: Date.now(),
                }
              : m,
          ),
        })),
      deleteMaterialSection: (materialId, sectionId) =>
        set((s) => ({
          materials: s.materials.map((m) =>
            m.id === materialId
              ? {
                  ...m,
                  sections: m.sections.filter((sec) => sec.id !== sectionId),
                  updatedAt: Date.now(),
                }
              : m,
          ),
        })),

      addEvent: (input) => {
        const id = genId("evt");
        set((s) => ({ events: [...s.events, { ...input, id }] }));
        return id;
      },
      updateEvent: (id, patch) =>
        set((s) => ({
          events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        })),
      deleteEvent: (id) =>
        set((s) => ({
          events: s.events.filter((e) => e.id !== id),
          breaks: s.breaks.map((b) =>
            b.linkedEventId === id ? { ...b, linkedEventId: undefined } : b,
          ),
          homeworks: s.homeworks.map((h) => ({
            ...h,
            linkedEventId: h.linkedEventId === id ? undefined : h.linkedEventId,
            eventIds: h.eventIds?.filter((eid) => eid !== id),
          })),
        })),

      addBreak: (input) => {
        const id = genId("brk");
        set((s) => ({ breaks: [...s.breaks, { ...input, id }] }));
        return id;
      },
      updateBreak: (id, patch) =>
        set((s) => ({
          breaks: s.breaks.map((b) => (b.id === id ? { ...b, ...patch } : b)),
        })),
      deleteBreak: (id) =>
        set((s) => ({ breaks: s.breaks.filter((b) => b.id !== id) })),

      addHomework: (input) =>
        set((s) => ({
          homeworks: [
            ...s.homeworks,
            { ...input, id: genId("hw"), createdAt: Date.now() },
          ],
        })),
      updateHomework: (id, patch) =>
        set((s) => ({
          homeworks: s.homeworks.map((h) =>
            h.id === id ? { ...h, ...patch } : h,
          ),
        })),
      deleteHomework: (id) =>
        set((s) => ({ homeworks: s.homeworks.filter((h) => h.id !== id) })),
      toggleHomeworkDone: (id) =>
        set((s) => ({
          homeworks: s.homeworks.map((h) =>
            h.id === id ? { ...h, isDone: !h.isDone } : h,
          ),
        })),

      addTask: (input) =>
        set((s) => ({ tasks: [...s.tasks, { ...input, id: genId("task") }] })),
      updateTask: (id, patch) =>
        set((s) => ({
          tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)),
        })),
      deleteTask: (id) =>
        set((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) })),
      toggleTaskCompleted: (id) =>
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id ? { ...t, isCompleted: !t.isCompleted } : t,
          ),
        })),
      completeTaskWithFeedback: (id, actualMinutes, paceFeedback, feedback) =>
        set((s) => ({
          tasks: s.tasks.map((t) => {
            if (t.id !== id) return t;
            const nextCompleted = !t.isCompleted;
            return {
              ...t,
              isCompleted: nextCompleted,
              actualMinutes: nextCompleted
                ? (actualMinutes ?? t.actualMinutes)
                : undefined,
              paceFeedback: nextCompleted
                ? (paceFeedback ?? t.paceFeedback)
                : undefined,
              feedback: nextCompleted ? (feedback ?? t.feedback) : undefined,
            };
          }),
        })),
      replaceTasks: (nextTasks, todayKey) =>
        set((s) => {
          const processedNext = nextTasks.map((t) => ({
            ...t,
            estimatedMinutes: roundMinutes(t.estimatedMinutes),
          }));
          processedNext.sort(compareStudyTasks);
          if (!todayKey) return { tasks: processedNext };
          const preserved = s.tasks.filter(
            (t) => t.date < todayKey || t.isCompleted,
          );
          const combined = [...preserved, ...processedNext];
          combined.sort(compareStudyTasks);
          return { tasks: combined };
        }),
      applyAiProposal: ({ tasksToAdd, taskIdsToRemove, capacityOverrides }) =>
        set((s) => {
          const removeSet = new Set(taskIdsToRemove);
          const remaining = s.tasks.filter((t) => !removeSet.has(t.id));
          const normalizedNew = tasksToAdd.map((t) => ({
            ...t,
            id: t.id || genId("task"),
            estimatedMinutes: roundMinutes(t.estimatedMinutes),
          }));
          const profile = s.activeProfile;
          const nextOverrides = { ...s.capacityProfiles[profile].overrides };
          Object.entries(capacityOverrides).forEach(([date, mins]) => {
            nextOverrides[date] = Math.max(0, Math.round(mins));
          });
          const combinedTasks = [...remaining, ...normalizedNew];
          combinedTasks.sort(compareStudyTasks);
          return {
            previousTasks: s.tasks,
            previousCapacityOverrides: {
              profile,
              overrides: { ...s.capacityProfiles[profile].overrides },
            },
            tasks: combinedTasks,
            capacityProfiles: {
              ...s.capacityProfiles,
              [profile]: {
                ...s.capacityProfiles[profile],
                overrides: nextOverrides,
              },
            },
          };
        }),
      undoLastAiProposal: () =>
        set((s) => {
          if (!s.previousTasks) return s;
          const nextCapacityProfiles = s.previousCapacityOverrides
            ? {
                ...s.capacityProfiles,
                [s.previousCapacityOverrides.profile]: {
                  ...s.capacityProfiles[s.previousCapacityOverrides.profile],
                  overrides: s.previousCapacityOverrides.overrides,
                },
              }
            : s.capacityProfiles;
          return {
            tasks: s.previousTasks,
            previousTasks: null,
            previousCapacityOverrides: null,
            capacityProfiles: nextCapacityProfiles,
          };
        }),

      addLog: (input) =>
        set((s) => ({
          logs: [
            { ...input, id: genId("log"), timestamp: Date.now() },
            ...s.logs,
          ],
        })),
      updateLog: (id, patch) =>
        set((s) => ({
          logs: s.logs.map((l) => (l.id === id ? { ...l, ...patch } : l)),
        })),
      deleteLog: (id) =>
        set((s) => ({ logs: s.logs.filter((l) => l.id !== id) })),
      mergeExternalLogs: (incoming) => {
        let addedCount = 0;
        set((s) => {
          const existingIds = new Set(s.logs.map((l) => l.id));
          const existingFingerprints = new Set(
            s.logs.map(
              (l) => `${l.date}|${l.durationSec}|${(l.memo ?? "").trim()}`,
            ),
          );
          const toAdd: StudyLog[] = [];
          for (const log of incoming) {
            const fp = `${log.date}|${log.durationSec}|${(log.memo ?? "").trim()}`;
            if (existingIds.has(log.id) || existingFingerprints.has(fp))
              continue;
            existingIds.add(log.id);
            existingFingerprints.add(fp);
            toAdd.push(log);
          }
          addedCount = toAdd.length;
          if (toAdd.length === 0) return s;
          return { logs: [...toAdd, ...s.logs] };
        });
        return addedCount;
      },

      setActiveProfile: (activeProfile) => set({ activeProfile }),
      updateWeekdayCapacity: (profile, day, minutes) =>
        set((s) => ({
          capacityProfiles: {
            ...s.capacityProfiles,
            [profile]: {
              ...s.capacityProfiles[profile],
              weekdayMinutes: {
                ...s.capacityProfiles[profile].weekdayMinutes,
                [day]: Math.max(0, minutes),
              },
            },
          },
        })),
      setCapacityOverride: (profile, date, minutes) =>
        set((s) => {
          const next = { ...s.capacityProfiles[profile].overrides };
          if (minutes === null) delete next[date];
          else next[date] = Math.max(0, minutes);
          return {
            capacityProfiles: {
              ...s.capacityProfiles,
              [profile]: { ...s.capacityProfiles[profile], overrides: next },
            },
          };
        }),
      setPlanMode: (planMode) => set({ planMode }),
      setTheme: (theme) => set({ theme }),
      toggleTheme: () =>
        set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),
      setShowMajorGoalCountdown: (showMajorGoalCountdown) =>
        set({ showMajorGoalCountdown }),
      addFrameworkHistory: (entry) =>
        set((s) => {
          const d = new Date();
          const defaultCreatedAt = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
          const nextEntry: FrameworkHistoryEntry = {
            id: genId("fwh"),
            createdAt: entry.createdAt ?? defaultCreatedAt,
            userPrompt: entry.userPrompt,
            adviceMarkdown: entry.adviceMarkdown,
            suggestedEventsCount: entry.suggestedEventsCount,
            suggestedHomeworksCount: entry.suggestedHomeworksCount,
            suggestedMiniGoalsCount: entry.suggestedMiniGoalsCount,
          };
          return {
            frameworkHistory: [nextEntry, ...s.frameworkHistory].slice(
              0,
              MAX_FRAMEWORK_HISTORY,
            ),
          };
        }),
      deleteFrameworkHistory: (id) =>
        set((s) => ({
          frameworkHistory: s.frameworkHistory.filter((h) => h.id !== id),
        })),
      importBackupData: (data) => {
        const parsed = BackupPayloadSchema.safeParse(data);
        if (!parsed.success) {
          const firstIssue = parsed.error.issues[0];
          const path = firstIssue?.path.join(".") || "root";
          return {
            ok: false,
            error: `バックアップデータの形式が不正です（${path}: ${firstIssue?.message ?? "検証エラー"}）`,
          };
        }
        set({
          materials: parsed.data.materials,
          events: parsed.data.events,
          breaks: parsed.data.breaks ?? [],
          homeworks: parsed.data.homeworks,
          tasks: parsed.data.tasks,
          logs: parsed.data.logs,
          activeProfile: parsed.data.activeProfile,
          capacityProfiles: parsed.data.capacityProfiles,
          planMode: parsed.data.planMode,
          theme: parsed.data.theme,
          frameworkHistory: (parsed.data.frameworkHistory ?? []).slice(
            0,
            MAX_FRAMEWORK_HISTORY,
          ),
        });
        return { ok: true };
      },
    }),
    {
      name: "studyroute_storage_v1",
      partialize: (state) => {
        const {
          previousTasks: _omitTasks,
          previousCapacityOverrides: _omitOverrides,
          ...rest
        } = state;
        return rest;
      },
    },
  ),
);

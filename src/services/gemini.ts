import { z } from "zod";
import { StudyTaskSchema, SubjectSchema, type DayCapacity, type Homework, type Material, type StudyEvent, type StudyTask } from "../types/schemas";
import type { PlanMode } from "../store/useStudyStore";
import { callGeminiBackend, cleanCodeFence } from "../utils/geminiClient";

export const ExtractedHomeworkItemSchema = z.object({
  title: z.string().min(1),
  subject: SubjectSchema.catch("other"),
  rangeText: z.string().default(""),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  estimatedMinutes: z.number().finite().min(1).default(30),
});
export type ExtractedHomeworkItem = z.infer<typeof ExtractedHomeworkItemSchema>;

export const ExtractedSectionItemSchema = z.object({
  title: z.string().min(1),
  startUnit: z.number().finite().min(0).default(1),
  endUnit: z.number().finite().min(0).default(1),
});
export type ExtractedSectionItem = z.infer<typeof ExtractedSectionItemSchema>;

function stripDataUrlPrefix(base64: string): string {
  return base64.includes(",") ? base64.split(",")[1].trim() : base64.trim();
}

function assertAiResponseOk(raw: string): void {
  if (raw.startsWith("【接続エラー】") || raw.startsWith("【エラー】")) {
    throw new Error(raw);
  }
}

function parseJsonArray(raw: string): unknown[] {
  assertAiResponseOk(raw);
  const cleaned = cleanCodeFence(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // 応答の前後に説明文が混ざっていた場合、最初の [ から最後の ] を切り出して再試行
    const start = cleaned.indexOf("[");
    const end = cleaned.lastIndexOf("]");
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        throw new Error("AIの応答をJSONとして解析できませんでした。別の画像または再試行をお試しください。");
      }
    } else {
      throw new Error("AIの応答をJSON配列として解析できませんでした。別の画像または再試行をお試しください。");
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error("AIの応答が配列形式ではありませんでした。");
  }
  return parsed;
}

/**
 * 画像（スクショ・写真）から宿題リストを抽出する。
 */
export async function extractHomeworkFromImage(imageBase64: string, mimeType: string, todayKey: string): Promise<ExtractedHomeworkItem[]> {
  const prompt = [
    "あなたは学習管理アプリ StudyRoute の宿題抽出アシスタントです。",
    "添付された画像（課題一覧のスクリーンショット、黒板、プリント、ノートなど）から宿題の項目をすべて抽出してください。",
    `今日の日付は ${todayKey} です。`,
    "",
    "【出力ルール】",
    "- 説明文やマークダウンのコードフェンスは付けず、JSON 配列のみを返してください。",
    "- 各要素は以下のキーを持つオブジェクトにしてください：",
    '  - "title": 宿題のタイトル（文字列）',
    '  - "subject": 次のいずれかの文字列のみ許可 -> "english" | "math" | "japanese" | "science" | "social" | "info" | "other"',
    '  - "rangeText": 範囲のテキスト（例: "p.12-18", "No.1〜10" など。不明なら ""）',
    `  - "dueDate": 締切日（"YYYY-MM-DD" 形式）。年が省略されている場合は ${todayKey} を基準に補完し、締切が読み取れない場合は ${todayKey} を入れてください`,
    '  - "estimatedMinutes": 見積もり所要時間（分、正の整数。不明なら 30）',
    "- 宿題が1件も見つからない場合は [] を返してください。",
  ].join("\n");

  const raw = await callGeminiBackend(prompt, {
    images: [{ mimeType, data: stripDataUrlPrefix(imageBase64) }],
  });

  const arr = parseJsonArray(raw);
  const result = z.array(ExtractedHomeworkItemSchema).safeParse(arr);
  if (!result.success) {
    throw new Error("抽出された宿題データの形式が正しくありませんでした。もう一度お試しください。");
  }
  return result.data;
}

/**
 * 教材の目次・問題一覧の画像から単元リストを抽出する。
 */
export async function extractSectionsFromImage(imageBase64: string, mimeType: string): Promise<ExtractedSectionItem[]> {
  const prompt = [
    "あなたは学習管理アプリ StudyRoute の教材目次抽出アシスタントです。",
    "添付された教材の目次・問題一覧の画像から、単元リストをすべて抽出してください。",
    "",
    "【出力ルール】",
    "- 説明文やマークダウンのコードフェンスは付けず、JSON 配列のみを返してください。",
    "- 各要素は以下のキーを持つオブジェクトにしてください：",
    '  - "title": 単元名・章名（文字列）',
    '  - "startUnit": 開始番号（ページ番号や問題番号の数値。不明なら 1）',
    '  - "endUnit": 終了番号（ページ番号や問題番号の数値。単一番号なら startUnit と同じ値、不明なら startUnit）',
    "- 単元が1件も見つからない場合は [] を返してください。",
  ].join("\n");

  const raw = await callGeminiBackend(prompt, {
    images: [{ mimeType, data: stripDataUrlPrefix(imageBase64) }],
  });

  const arr = parseJsonArray(raw);
  const result = z.array(ExtractedSectionItemSchema).safeParse(arr);
  if (!result.success) {
    throw new Error("抽出された単元データの形式が正しくありませんでした。もう一度お試しください。");
  }
  return result.data;
}

export const AiConsultResultSchema = z.object({
  summary: z.string().min(1),
  changeScope: z.enum(["minor", "major"]),
  tasksToAdd: z.array(StudyTaskSchema).default([]),
  taskIdsToRemove: z.array(z.string()).default([]),
  capacityOverrides: z.record(z.string(), z.number().finite().min(0)).default({}),
});
export type AiConsultResult = z.infer<typeof AiConsultResultSchema>;

export interface ConsultAiPlanInput {
  prompt: string;
  todayKey: string;
  planMode: PlanMode;
  events: StudyEvent[];
  materials: Material[];
  homeworks: Homework[];
  tasks: StudyTask[];
  capacity: DayCapacity;
}

function parseJsonObject(raw: string): unknown {
  assertAiResponseOk(raw);
  const cleaned = cleanCodeFence(raw);
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        throw new Error("AIの応答をJSONとして解析できませんでした。もう一度お試しください。");
      }
    }
    throw new Error("AIの応答をJSONオブジェクトとして解析できませんでした。もう一度お試しください。");
  }
}

/**
 * 学習計画の相談・リスケ提案を取得する。
 */
export async function consultAiPlan(input: ConsultAiPlanInput): Promise<AiConsultResult> {
  const { prompt, todayKey, planMode, events, materials, homeworks, tasks, capacity } = input;
  const upcomingTasks = tasks.filter((t) => t.date >= todayKey && !t.isCompleted).slice(0, 40);
  const activeEvents = events.filter((e) => !e.isArchived && e.targetDate >= todayKey).slice(0, 10);
  const pendingHomeworks = homeworks.filter((h) => !h.isDone).slice(0, 20);
  const matSummaries = materials.slice(0, 20).map((m) => ({
    id: m.id,
    name: m.name,
    subject: m.subject,
    remaining: Math.max(0, m.totalAmount - m.completedAmount),
    unit: m.unit,
    minutesPerUnit: m.minutesPerUnit,
    priority: m.priority,
  }));

  const fullPrompt = [
    "あなたは学習管理アプリ StudyRoute のAIプランナーです。",
    "ユーザーの相談内容と現在の学習データをもとに、リスケジュール・計画調整案を JSON のみで返してください。",
    `今日の日付: ${todayKey}`,
    `現在のモード: ${planMode === "minimum" ? "最低限(highのみ/締切3日前/キャパ75%)" : "バランス(high+medium/締切7日前/キャパ100%)"}`,
    `現在のキャパ設定: ${JSON.stringify(capacity)}`,
    `直近イベント: ${JSON.stringify(activeEvents)}`,
    `未完了宿題: ${JSON.stringify(pendingHomeworks)}`,
    `教材一覧: ${JSON.stringify(matSummaries)}`,
    `今日以降の未完了タスク: ${JSON.stringify(upcomingTasks)}`,
    "",
    `ユーザーの相談: ${prompt}`,
    "",
    "【出力ルール】",
    "- 説明文やマークダウンのコードフェンスは付けず、JSON オブジェクトのみを返してください。",
    "- 必ず以下のキーを含めてください：",
    '  - "summary": 短いアドバイス・変更理由（日本語）',
    '  - "changeScope": "minor" | "major"（1日の枠内の微修正か、複数日にまたがる大きな変更か）',
    '  - "tasksToAdd": 追加する StudyTask の配列（id, date(YYYY-MM-DD), title, subject, estimatedMinutes(>=1), isCompleted(false), isBufferSlot(boolean) を必須とする）',
    '  - "taskIdsToRemove": 削除・差し替える既存タスクの id 配列',
    '  - "capacityOverrides": 日付ごとのキャパ変更提案（例: { "2026-12-20": 150 }。変更なしなら {}）',
  ].join("\n");

  const raw = await callGeminiBackend(fullPrompt);
  const obj = parseJsonObject(raw);
  const result = AiConsultResultSchema.safeParse(obj);
  if (!result.success) {
    throw new Error("AI提案データの形式が正しくありませんでした。もう一度お試しください。");
  }
  return result.data;
}

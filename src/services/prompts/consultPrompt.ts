import { z } from "zod";
import {
  DayConstraintSchema,
  PriorityBoostsSchema,
  StudyFrameworkResultSchema,
  type DayCapacity,
  type Homework,
  type Material,
  type PlannerOverrides,
  type StudyBreak,
  type StudyEvent,
  type StudyFrameworkResult,
  type StudyTask,
} from "../../types/schemas";
import type { PlanMode } from "../../store/useStudyStore";
import { callGeminiBackend, cleanCodeFence } from "../../utils/geminiClient";
import {
  addDays,
  getEffectiveDayCapacity,
} from "../../lib/planner/dateAndTypes";
import { assertAiResponseOk, parseJsonObject } from "../geminiHelpers";

const PairRatioValueSchema = z.preprocess((val) => {
  if (typeof val === "string") {
    const n = Number(val);
    if (n === 1 || n === 2 || n === 3) return n;
  }
  return val;
}, z.union([z.literal(1), z.literal(2), z.literal(3)]));

export const AiConsultResultSchema = z.object({
  summary: z.string().min(1),
  changeScope: z.enum(["minor", "major"]).default("minor"),
  capacityOverrides: z
    .record(z.string(), z.number().finite().min(0))
    .default({}),
  ignoreBuffer: z.boolean().optional(),
  priorityBoosts: PriorityBoostsSchema.optional(),
  pairRatioOverrides: z.record(z.string(), PairRatioValueSchema).optional(),
  dayConstraints: z.record(z.string(), DayConstraintSchema).optional(),
  clearDayConstraints: z.array(z.string()).optional(),
  startDateKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type AiConsultResult = z.infer<typeof AiConsultResultSchema>;

export interface ConsultAiPlanInput {
  prompt: string;
  todayKey: string;
  planMode: PlanMode;
  events: StudyEvent[];
  breaks?: StudyBreak[];
  materials: Material[];
  homeworks: Homework[];
  tasks: StudyTask[];
  capacity: DayCapacity;
  vacationCapacity?: DayCapacity;
  currentPlannerOverrides?: PlannerOverrides;
  targetStartDate?: string;
  targetEndDate?: string;
  targetSubject?: string;
  previousProposal?: AiConsultResult;
  refinementInstruction?: string;
}

/**
 * 学習計画の相談・リスケ提案用プロンプトを構築する（パラメータ変更差分出力方式）。
 */
export function buildConsultAiPlanPrompt(input: ConsultAiPlanInput): string {
  const {
    prompt,
    todayKey,
    planMode,
    events,
    breaks = [],
    materials,
    homeworks,
    tasks,
    capacity,
    vacationCapacity,
    currentPlannerOverrides,
    targetStartDate,
    targetEndDate,
    targetSubject,
    previousProposal,
    refinementInstruction,
  } = input;

  const startBound = targetStartDate || todayKey;
  const endBound = targetEndDate || addDays(startBound, 14);

  // 1. 対象期間の日別キャパシティ・現在の配置合計サマリー（最大21日分）
  const dailyCapacitySummaries: Array<{
    date: string;
    effectiveCapacityMinutes: number;
    overrideMinutes?: number;
    currentlyAssignedMinutes: number;
    pendingTaskCount: number;
  }> = [];
  let cursorDate = startBound;
  for (let i = 0; i < 21 && cursorDate <= endBound; i++) {
    const dayTasks = tasks.filter(
      (t) => !t.isCompleted && t.date === cursorDate,
    );
    dailyCapacitySummaries.push({
      date: cursorDate,
      effectiveCapacityMinutes: getEffectiveDayCapacity(
        capacity,
        cursorDate,
        events,
        breaks,
        vacationCapacity,
      ),
      overrideMinutes: capacity.overrides[cursorDate],
      currentlyAssignedMinutes: dayTasks.reduce(
        (sum, t) => sum + t.estimatedMinutes,
        0,
      ),
      pendingTaskCount: dayTasks.length,
    });
    cursorDate = addDays(cursorDate, 1);
  }

  // 2. 教科・教材ごとの未完了タスク残り量サマリー（全タスク明細は渡さず軽量集計）
  const pendingTasks = tasks.filter(
    (t) =>
      !t.isCompleted && (!targetSubject || t.subject === targetSubject),
  );
  const pendingBySubject: Record<
    string,
    { taskCount: number; totalMinutes: number; earliestDate?: string; latestDate?: string }
  > = {};
  for (const t of pendingTasks) {
    const entry = pendingBySubject[t.subject] ?? {
      taskCount: 0,
      totalMinutes: 0,
    };
    entry.taskCount += 1;
    entry.totalMinutes += t.estimatedMinutes;
    if (!entry.earliestDate || t.date < entry.earliestDate) {
      entry.earliestDate = t.date;
    }
    if (!entry.latestDate || t.date > entry.latestDate) {
      entry.latestDate = t.date;
    }
    pendingBySubject[t.subject] = entry;
  }

  // 3. 未完了宿題（ID・教科・締切・目安時間）
  const pendingHomeworks = homeworks
    .filter((h) => !h.isDone)
    .slice(0, 25)
    .map((h) => ({
      id: h.id,
      title: h.title,
      subject: h.subject,
      dueDate: h.dueDate,
      rangeText: h.rangeText || undefined,
      estimatedMinutes: h.estimatedMinutes,
      priority: h.priority,
    }));

  // 4. 教材・単元の残り量とセット紐づき（linkedHomeworkId / pairRatio / linkMode）サマリー
  const matSummaries = materials.slice(0, 25).map((m) => {
    const pairedSections = m.sections
      .filter((s) => Boolean(s.linkedHomeworkId))
      .map((s) => ({
        sectionId: s.id,
        title: s.title,
        rangeText: s.rangeText,
        linkedHomeworkId: s.linkedHomeworkId,
        linkMode: s.linkMode ?? "pair_ratio",
        pairRatio: s.pairRatio ?? 1,
      }));
    return {
      id: m.id,
      name: m.name,
      subject: m.subject,
      remaining: Math.max(0, m.totalAmount - m.completedAmount),
      unit: m.unit,
      minutesPerUnit: m.minutesPerUnit,
      paceFactor: m.paceFactor ?? 1.0,
      priority: m.priority,
      activeSectionCount: m.sections.filter(
        (s) => s.isExamScope || s.isMiniGoal,
      ).length,
      pairedSections: pairedSections.length > 0 ? pairedSections : undefined,
    };
  });

  // 5. ミニ目標サマリー
  const miniGoalSummaries = materials.flatMap((m) =>
    m.sections
      .filter((s) => s.isMiniGoal)
      .map((s) => ({
        sectionId: s.id,
        title: s.title,
        subject: m.subject,
        materialId: m.id,
        materialName: m.name,
        targetDate: s.miniGoalTargetDate,
        eventId: s.miniGoalEventId,
        understanding: s.understanding,
        linkedHomeworkId: s.linkedHomeworkId,
      })),
  );

  // 6. 直近7日以内の完了タスクの振り返り（つまずき・メモ）最大10件
  const feedbackStartDate = addDays(todayKey, -7);
  const recentFeedbacks = tasks
    .filter((t) => {
      if (!t.isCompleted || !t.feedback) return false;
      if (t.date < feedbackStartDate || t.date > todayKey) return false;
      const hasChips =
        Array.isArray(t.feedback.commentChips) &&
        t.feedback.commentChips.length > 0;
      const hasComment =
        typeof t.feedback.freeComment === "string" &&
        t.feedback.freeComment.trim().length > 0;
      return hasChips || hasComment;
    })
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 10)
    .map((t) => ({
      date: t.date,
      title: t.title,
      subject: t.subject,
      materialId: t.materialId,
      rating: t.feedback?.rating,
      actualMinutes: t.actualMinutes ?? t.feedback?.actualMinutes,
      commentChips: t.feedback?.commentChips ?? [],
      freeComment: t.feedback?.freeComment?.trim() ?? "",
    }));

  const activeEvents = events
    .filter((e) => !e.isArchived && e.targetDate >= todayKey)
    .slice(0, 10)
    .map((e) => ({
      id: e.id,
      title: e.title,
      type: e.type,
      targetDate: e.targetDate,
      endDate: e.endDate,
      timeBlockMode: e.timeBlockMode,
    }));

  const refinementBlock =
    previousProposal && refinementInstruction
      ? [
          "",
          "【反復調整モード（前回の提案パラメータに対する追加修正指示）】",
          "以下の「直前の提案パラメータ」をベースにし、今回の「追加の修正指示」を反映した新しいパラメータ変更案を生成すること：",
          `直前の提案パラメータ: ${JSON.stringify(previousProposal)}`,
          `追加の修正指示: ${refinementInstruction}`,
        ].join("\n")
      : "";

  return [
    "あなたは学習管理アプリ StudyRoute のAIプランナーです。",
    "ユーザーの相談内容と現在の学習サマリーをもとに、決定論的スケジューラ（planAllocator）へ渡す「設定パラメータの変更差分」のみを JSON で返してください。",
    `今日の日付: ${todayKey}`,
    `現在のモード: ${planMode === "minimum" ? "最低限(highのみ)" : "バランス(high+medium)"}`,
    `現在のキャパ設定: ${JSON.stringify(capacity)}`,
    `現在適用中のプランナー上書き設定: ${JSON.stringify(currentPlannerOverrides ?? {})}`,
    `対象期間の日別実効キャパ・配置状況サマリー: ${JSON.stringify(dailyCapacitySummaries)}`,
    `教科別の未完了タスク残り量サマリー: ${JSON.stringify(pendingBySubject)}`,
    `直近イベント: ${JSON.stringify(activeEvents)}`,
    `未完了宿題一覧（ID・締切・教科）: ${JSON.stringify(pendingHomeworks)}`,
    `教材・セット紐づきサマリー（ID・残り量・pairedSections）: ${JSON.stringify(matSummaries)}`,
    `登録済みミニ目標サマリー: ${JSON.stringify(miniGoalSummaries)}`,
    `直近の完了タスクの振り返り（つまずき・メモ）: ${JSON.stringify(recentFeedbacks)}`,
    `対象期間: ${targetStartDate || todayKey} 〜 ${targetEndDate || "未指定"}`,
    `対象教科: ${targetSubject || "全教科"}`,
    refinementBlock,
    "",
    `ユーザーの相談: ${prompt}`,
    "",
    "【出力ルール（厳守）】",
    "- AIはタスク配列の生成・削除・移動（tasksToAdd / taskIdsToRemove 等）を一切行わず、下記のパラメータ変更 JSON のみを返すこと。実際のタスク配置・前倒し・ペアリング・分割順序はアプリ側の決定論的エンジンが再計算します。",
    "- 直近の完了タスクの振り返り（つまずき・メモ）がある場合は、どの教科・教材を優先すべきかや1日のキャパ調整・アドバイス（summary）に反映すること。",
    "- 「今日（または特定日）はやらない・休みにする・時間を減らす／増やす」という相談には、該当日の `capacityOverrides`（例: 休む日は 0、3時間にする日は 180）を設定するか、「明日以降から開始」なら `startDateKey` を設定すること。",
    "- 「バッファ枠を無視して詰めたい」「空き枠までフルに使って前倒ししたい」「溢れ分を収めたい」という相談には `ignoreBuffer: true` を設定すること。",
    "- 特定の教科・教材・宿題・セット課題を「最優先にしたい」「前倒ししたい」（余ったら他も入れてよい）という相談には `priorityBoosts` に実在の `subjects`（\"english\"|\"math\"|\"japanese\"|\"science\"|\"social\"|\"info\"|\"other\"）、`materialIds`、`homeworkIds`、または `prioritizePairedTasks: true` を指定すること（存在しない架空のIDは指定しないこと）。",
    "- 「〜だけ／〜のみ／〜なし／〜を入れない」といった特定日の絞り込み制約には `dayConstraints` を使うこと（`priorityBoosts` と役割を分ける）。ユーザーが明示した具体的な日付（YYYY-MM-DD）にだけ付け、期間全体にばらまかないこと。",
    "- `dayConstraints[date]` の `fillRemaining` は、ユーザーが「余白を残して」「他教科は絶対に入れないで」と明示したときだけ `false` にし、それ以外は `true`（または省略）とすること（対象タスク配置後に空き枠があれば通常タスクで埋める）。",
    "- 「27日の制限を解除して」「普通に戻して」のように既存の日別制約の解除を求められたら `clearDayConstraints` に該当の日付（YYYY-MM-DD）を入れること。",
    "- セット課題の比率（宿題1回に対するインプット回数 1〜3）を変更したい相談には、`pairRatioOverrides` に実在の宿題ID（`linkedHomeworkId`）をキーとして `1` | `2` | `3` を指定すること。",
    "- 必ず指定の JSON スキーマのみを返し、前置き・後書き・マークダウンのコードフェンス（```json ... ```）は一切書かないこと。",
    "- 必ず以下のキーを含めてください：",
    '  - "summary": 変更方針・アドバイスの説明文（日本語、必須）',
    '  - "changeScope": "minor" | "major"（1〜2日程度の微調整なら "minor"、全体優先度や複数日にまたがる変更なら "major"）',
    '  - "capacityOverrides": 日付(YYYY-MM-DD)ごとの利用可能時間（分、0以上の数値）の上書きオブジェクト（変更なしなら {}）',
    '  - "ignoreBuffer": バッファ枠を無視して詰める場合は true（変更なしなら省略）',
    '  - "priorityBoosts": { "subjects"?: string[], "materialIds"?: string[], "homeworkIds"?: string[], "prioritizePairedTasks"?: boolean }（変更なしなら省略）',
    '  - "pairRatioOverrides": { "<homeworkId>": 1 | 2 | 3 }（変更なしなら省略）',
    '  - "dayConstraints": { "<YYYY-MM-DD>": { "allowedSubjects"?: string[], "excludedSubjects"?: string[], "onlyPaired"?: boolean, "fillRemaining"?: boolean } }（変更なしなら省略）',
    '  - "clearDayConstraints": ["YYYY-MM-DD", ...]（解除対象の日付がある場合のみ指定、なければ省略）',
    '  - "startDateKey": 再計算の開始日を指定する場合のみ "YYYY-MM-DD"（指定なしなら省略）',
  ].join("\n");
}

/**
 * 学習計画の相談・リスケ提案を取得する。
 */
export async function consultAiPlan(
  input: ConsultAiPlanInput,
): Promise<AiConsultResult> {
  const fullPrompt = buildConsultAiPlanPrompt(input);
  const raw = await callGeminiBackend(fullPrompt);
  const obj = parseJsonObject(raw);
  const result = AiConsultResultSchema.safeParse(obj);
  if (!result.success) {
    throw new Error(
      "AI提案データの形式が正しくありませんでした。もう一度お試しください。",
    );
  }
  return result.data;
}

export interface ConsultStudyFrameworkInput {
  prompt: string;
  todayKey: string;
  events: StudyEvent[];
  materials: Material[];
  homeworks: Homework[];
}

/**
 * 学習の骨組み作成（相談）を行い、Markdownアドバイスと新規登録候補を返す。
 * JSONパースやZod検証に失敗しても画面を落とさず、生テキストを adviceMarkdown として返す。
 */
export async function consultStudyFramework(
  input: ConsultStudyFrameworkInput,
): Promise<StudyFrameworkResult> {
  const { prompt, todayKey, events, materials, homeworks } = input;

  const eventSummaries = events
    .filter((e) => !e.isArchived)
    .slice(0, 30)
    .map((e) => ({
      title: e.title,
      targetDate: e.targetDate,
      type: e.type,
    }));

  const homeworkSummaries = homeworks
    .filter((h) => !h.isDone)
    .slice(0, 30)
    .map((h) => ({
      title: h.title,
      subject: h.subject,
      dueDate: h.dueDate,
      rangeText: h.rangeText,
    }));

  const materialSummaries = materials.slice(0, 30).map((m) => ({
    name: m.name,
    subject: m.subject,
    remaining: Math.max(0, m.totalAmount - m.completedAmount),
    unit: m.unit,
    priority: m.priority,
  }));

  const miniGoalSummaries = materials.flatMap((m) =>
    m.sections
      .filter((s) => s.isMiniGoal)
      .map((s) => ({
        title: s.title,
        subject: m.subject,
        materialName: m.name,
        targetDate: s.miniGoalTargetDate,
        eventId: s.miniGoalEventId,
      })),
  );

  const fullPrompt = [
    "あなたは学習管理アプリ StudyRoute の学習戦略コンサルタントです。",
    "ユーザーの相談内容と現在の登録済みデータをもとに、学習計画の骨組み（フェーズ分け・時間割・優先度・削る基準など）をアドバイスし、新規追加すべき候補を JSON で返してください。",
    `今日の日付: ${todayKey}`,
    "",
    "【現在の登録済みデータ（重複禁止）】",
    `登録済みイベント: ${JSON.stringify(eventSummaries)}`,
    `未完了の宿題: ${JSON.stringify(homeworkSummaries)}`,
    `登録済み教材: ${JSON.stringify(materialSummaries)}`,
    `登録済みミニ目標: ${JSON.stringify(miniGoalSummaries)}`,
    "",
    `ユーザーの相談（自由入力）:\n${prompt}`,
    "",
    "【出力ルール（厳守）】",
    "- 説明文やマークダウンのコードフェンス（```json ... ```）は付けず、JSON オブジェクトのみを返してください。",
    "- 既に登録済みのイベント・宿題・ミニ目標と重複する項目（同じtitle等）は、suggested* 配列に絶対に含めないでください。",
    "- インプット教材（例：「富井の古典文法」「漢文早覚え速答法」等の解説・インプット教材）とアウトプット（例：「国語の宿題」「問題演習」等）がセット配置として指定された場合、別日に分離させず必ず同一日にペアで配置するルールをアドバイスや構成に明記してください。",
    "- 必ず以下のキーを含めてください：",
    '  - "adviceMarkdown": フェーズ分け・時間割・優先度・削る基準などをまとめた読みやすい Markdown テキスト',
    '  - "suggestedEvents": 新規イベント候補の配列（各要素: { "title": string, "targetDate": "YYYY-MM-DD", "type"?: "exam"|"mock"|"eiken"|"vacation_end"|"admission"|"other" }）',
    '  - "suggestedHomeworks": 新規宿題候補の配列（各要素: { "title": string, "subject": "english"|"math"|"japanese"|"science"|"social"|"info"|"other", "dueDate": "YYYY-MM-DD", "rangeText"?: string, "estimatedMinutes"?: number }）',
    '  - "suggestedMiniGoals": 新規ミニ目標候補の配列（各要素: { "title": string, "subject"?: string, "targetDate"?: "YYYY-MM-DD", "eventTitle"?: string, "note"?: string }）',
    "- 新規候補がない配列は [] を返してください。",
  ].join("\n");

  const raw = await callGeminiBackend(fullPrompt);
  assertAiResponseOk(raw);

  const fallback = (): StudyFrameworkResult => ({
    adviceMarkdown: raw.trim() || "AIからの応答が空でした。",
    suggestedEvents: [],
    suggestedHomeworks: [],
    suggestedMiniGoals: [],
  });

  const cleaned = cleanCodeFence(raw);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return fallback();
      }
    } else {
      return fallback();
    }
  }

  const result = StudyFrameworkResultSchema.safeParse(parsed);
  if (!result.success) {
    return fallback();
  }
  return result.data;
}

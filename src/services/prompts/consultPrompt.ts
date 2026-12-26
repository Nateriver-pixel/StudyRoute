import { z } from "zod";
import {
  StudyFrameworkResultSchema,
  StudyTaskSchema,
  type DayCapacity,
  type Homework,
  type Material,
  type StudyEvent,
  type StudyFrameworkResult,
  type StudyTask,
} from "../../types/schemas";
import type { PlanMode } from "../../store/useStudyStore";
import { callGeminiBackend, cleanCodeFence } from "../../utils/geminiClient";
import { formatUnitsToRange } from "../../utils/rangeParser";
import { addDays } from "../../lib/planner/dateAndTypes";
import { assertAiResponseOk, parseJsonObject } from "../geminiHelpers";

export const AiConsultResultSchema = z.object({
  summary: z.string().min(1),
  changeScope: z.enum(["minor", "major"]),
  tasksToAdd: z
    .preprocess((val) => {
      if (!Array.isArray(val)) return val;
      // 万が一50P超のタスクがAIから返ってきた場合に50P以下に再分割するガード処理
      const expandedTasks: StudyTask[] = [];
      for (const t of val) {
        if (!t || typeof t !== "object") {
          expandedTasks.push(t);
          continue;
        }
        const taskObj = t as StudyTask;
        const title = taskObj.title ?? "";
        // タイトルやrangeからページ範囲を検出（例: (P1〜P304) など）
        const rangeMatch = title.match(
          /\((?:[PｐP.　]*)([0-9０-９]+)\s*[〜〜\-ー〜～]\s*([0-9０-９]+)\)/i,
        );
        if (rangeMatch) {
          const toNum = (s: string) =>
            parseInt(
              s.replace(/[０-９]/g, (ch) =>
                String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
              ),
              10,
            );
          const start = toNum(rangeMatch[1]);
          const end = toNum(rangeMatch[2]);
          if (
            Number.isFinite(start) &&
            Number.isFinite(end) &&
            end - start + 1 > 50
          ) {
            // 50ページごとに分割
            const units: number[] = [];
            for (let u = start; u <= end; u++) units.push(u);
            const prefix = "P";
            const baseTitle = title.replace(/\s*\([^)]+\)$/, "").trim();

            const maxP = 50;
            const numChunks = Math.ceil(units.length / maxP);
            let startIdx = 0;
            const totalMin = taskObj.estimatedMinutes ?? units.length * 2;
            let remainingMin = totalMin;

            for (let c = 0; c < numChunks; c++) {
              const isLast = c === numChunks - 1;
              const endIdx = isLast
                ? units.length
                : Math.min(units.length, startIdx + maxP);
              const slice = units.slice(startIdx, endIdx);
              startIdx = endIdx;

              const chunkRangeStr = formatUnitsToRange(slice, prefix);
              const chunkTitle = `${baseTitle} (${chunkRangeStr})`;
              const chunkMin = isLast
                ? remainingMin
                : Math.max(
                    5,
                    Math.round((totalMin * slice.length) / units.length),
                  );
              remainingMin -= chunkMin;

              expandedTasks.push({
                ...taskObj,
                id: c === 0 && taskObj.id ? taskObj.id : `${taskObj.id}_c${c}`,
                title: chunkTitle,
                plannedAmount: slice.length,
                estimatedMinutes: Math.max(5, Math.round(chunkMin / 5) * 5),
              });
            }
            continue;
          }
        }
        expandedTasks.push(taskObj);
      }
      return expandedTasks;
    }, z.array(StudyTaskSchema))
    .default([]),
  taskIdsToRemove: z.array(z.string()).default([]),
  capacityOverrides: z
    .record(z.string(), z.number().finite().min(0))
    .default({}),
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
  materials: Material[];
  homeworks: Homework[];
  tasks: StudyTask[];
  capacity: DayCapacity;
  targetStartDate?: string;
  targetEndDate?: string;
  targetSubject?: string;
  previousProposal?: AiConsultResult;
  refinementInstruction?: string;
}

/**
 * 学習計画の相談・リスケ提案用プロンプトを構築する。
 */
export function buildConsultAiPlanPrompt(input: ConsultAiPlanInput): string {
  const {
    prompt,
    todayKey,
    planMode,
    events,
    materials,
    homeworks,
    tasks,
    capacity,
    targetStartDate,
    targetEndDate,
    targetSubject,
    previousProposal,
    refinementInstruction,
  } = input;
  const upcomingTasks = tasks
    .filter((t) => {
      if (t.isCompleted) return false;
      if (targetStartDate && t.date < targetStartDate) return false;
      if (!targetStartDate && t.date < todayKey) return false;
      if (targetEndDate && t.date > targetEndDate) return false;
      if (targetSubject && t.subject !== targetSubject) return false;
      return true;
    })
    .slice(0, 40);
  // 直近7日以内の完了済みタスクから commentChips または freeComment があるものを最大10件抽出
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
    .slice(0, 10);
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
  const miniGoalSummaries = materials.flatMap((m) =>
    m.sections
      .filter((s) => s.isMiniGoal)
      .map((s) => ({
        title: s.title,
        subject: m.subject,
        materialName: m.name,
        targetDate: s.miniGoalTargetDate,
        eventId: s.miniGoalEventId,
        understanding: s.understanding,
      })),
  );

  const refinementBlock =
    previousProposal && refinementInstruction
      ? [
          "",
          "【反復調整モード（前回の提案に対する追加修正指示）】",
          "ゼロから計画を作り直さず、以下の「直前の提案案」をベースにし、今回の「追加の修正指示」を反映した差分・調整案を生成すること：",
          `直前の提案サマリー: ${previousProposal.summary}`,
          `直前の追加予定タスク: ${JSON.stringify(previousProposal.tasksToAdd)}`,
          `直前の削除予定タスクID: ${JSON.stringify(previousProposal.taskIdsToRemove)}`,
          `追加の修正指示: ${refinementInstruction}`,
        ].join("\n")
      : "";

  return [
    "あなたは学習管理アプリ StudyRoute のAIプランナーです。",
    "ユーザーの相談内容と現在の学習データをもとに、リスケジュール・計画調整案を JSON のみで返してください。",
    `今日の日付: ${todayKey}`,
    `現在のモード: ${planMode === "minimum" ? "最低限(highのみ/締切3日前/キャパ75%)" : "バランス(high+medium/締切7日前/キャパ100%)"}`,
    `現在のキャパ設定: ${JSON.stringify(capacity)}（※曜日別設定・長期休暇キャパシティおよび個別 overrides の設定が最優先されます。180分などの低い上限で勝手に打ち切らず、設定された分数やoverridesを100%（minimumモード時は75%）そのまま尊重してください）`,
    `直近イベント: ${JSON.stringify(activeEvents)}`,
    `未完了宿題: ${JSON.stringify(pendingHomeworks)}`,
    `教材一覧: ${JSON.stringify(matSummaries)}`,
    `登録済みミニ目標（期限・対象教材・達成条件）: ${JSON.stringify(miniGoalSummaries)}`,
    `今日以降の未完了タスク: ${JSON.stringify(upcomingTasks)}`,
    `直近の完了タスクの振り返り（つまずき・メモ）: ${JSON.stringify(recentFeedbacks)}`,
    `対象期間: ${targetStartDate || todayKey} 〜 ${targetEndDate || "未指定"}`,
    `対象教科: ${targetSubject || "全教科"}`,
    refinementBlock,
    "",
    `ユーザーの相談: ${prompt}`,
    "",
    "【出力ルール（厳守）】",
    "- 直近の完了タスクの振り返り（つまずき・メモ）がある場合は、どの教材でつまずいたか・残されたメモを踏まえて時間配分や復習配置・アドバイスに反映すること。",
    "- 1タスクの estimatedMinutes は必ず最大60分以下にし、60分を超える場合は複数タスクに分割すること。",
    "- ページ範囲を持つタスク（P.〜等）は1タスクあたり絶対に50ページ以下（最大50P）に分割すること。",
    "- インプット教材（例：「富井の古典文法」「漢文早覚え速答法」等の解説・インプット教材）とアウトプット（例：「国語の宿題」「問題演習」等）がセット配置として指定された場合、別日に分離させず必ず同一日にペアで配置すること。",
    '- 渡された対象範囲（対象期間・対象教科）のタスクのみ最小限の差分で変更し、範囲外のタスクは追加・削除しないこと。大幅な変更でない限り "changeScope": "minor" とすること。',
    "- タスクを移動・変更・削除・追加する際のルール：",
    "  - タスクの日程移動・時間変更・タイトル変更・分割を行う場合は、既存タスクを「taskIdsToRemove に既存タスクの id を指定して削除」し、「tasksToAdd に変更後の新しいタスクを追加」することで表現してください。",
    '  - 既存の未完了タスクを消す・変更する際は、必ず提供された「今日以降の未完了タスク」内にある正確な "id" を "taskIdsToRemove" に指定してください（存在しない架空のIDは絶対に含めないこと）。',
    '  - 新しいタスクを作る、または移動・変更先のタスクを作るなら、必ず "tasksToAdd" に完全な StudyTask オブジェクトを含めてください。',
    '- タスクの追加・削除を行わない場合（アドバイスのみの場合や、capacityOverrides のみの変更のときなど）は、なぜタスクを追加・削除しないのか、現状維持でよい理由やアドバイスの根拠を必ず "summary" に明記してください。',
    "- 必ず指定の JSON スキーマのみを返し、スキーマ外の自由レポート、前置き、後書き、補足文、マークダウンのコードフェンス（```json ... ```）は一切書かないでください。",
    '- 短いアドバイス・変更理由は必ず JSON 内の "summary" フィールドにのみ記載してください。',
    "- 必ず以下のキーを含めてください：",
    '  - "summary": 短いアドバイス・変更理由（日本語）',
    '  - "changeScope": "minor" | "major"（1日の枠内の微修正か、複数日にまたがる大きな変更か）',
    '  - "tasksToAdd": 追加する StudyTask の配列（id, date(YYYY-MM-DD), title, subject, estimatedMinutes(>=1), isCompleted(false), isBufferSlot(boolean) を必須とする）',
    '  - "taskIdsToRemove": 削除・差し替える既存タスクの id 配列',
    '  - "capacityOverrides": 日付ごとのキャパ変更提案（例: { "2026-12-20": 150 }。変更なしなら {}）',
    '  - "startDateKey": ユーザーが計画の開始日を指定した場合は YYYY-MM-DD 形式で設定（指定がなければ省略）',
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

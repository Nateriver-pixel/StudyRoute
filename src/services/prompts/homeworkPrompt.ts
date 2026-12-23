import { z } from "zod";
import { SubjectSchema } from "../../types/schemas";
import { callGeminiBackend } from "../../utils/geminiClient";
import {
  MASTER_SUBJECTS,
  normalizeSubjectName,
  type MasterSubject,
} from "../../utils/subjects";
import { parseJsonArray, stripDataUrlPrefix } from "../geminiHelpers";

export const ExtractedHomeworkItemSchema = z.object({
  title: z.string().min(1),
  subject: SubjectSchema.catch("other"),
  rangeText: z.string().default(""),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  estimatedMinutes: z.number().finite().min(1).optional(),
});
export type ExtractedHomeworkItem = z.infer<typeof ExtractedHomeworkItemSchema>;

export const ExtractedSectionItemSchema = z.object({
  title: z.string().min(1),
  startUnit: z.number().finite().min(0).default(1),
  endUnit: z.number().finite().min(0).default(1),
});
export type ExtractedSectionItem = z.infer<typeof ExtractedSectionItemSchema>;

export const ExtractedExamScopeItemSchema = z.object({
  subjectRaw: z.string().default(""),
  normalizedSubject: z.string().nullable().default(null),
  materialName: z.string().default(""),
  unitName: z.string().default(""),
  rangeText: z.string().default(""),
  note: z.string().default(""),
  confidence: z.enum(["high", "low"]).default("low"),
});
export type ExtractedExamScopeItem = Omit<
  z.infer<typeof ExtractedExamScopeItemSchema>,
  "normalizedSubject"
> & {
  normalizedSubject: MasterSubject | null;
};

/**
 * 画像（スクショ・写真）またはPDFから宿題リストを抽出する。
 */
export async function extractHomeworkFromImage(
  imageBase64: string,
  mimeType: string,
  todayKey: string,
  customInstruction?: string,
): Promise<ExtractedHomeworkItem[]> {
  const trimmedInstruction = customInstruction?.trim() ?? "";
  const instructionBlock = trimmedInstruction
    ? [
        "",
        "【ユーザーからの補足指示（最優先）】",
        "ユーザーからの以下の補足指示を最優先で反映して抽出すること：",
        trimmedInstruction,
      ].join("\n")
    : "";

  const prompt = [
    "あなたは学習管理アプリ StudyRoute の宿題抽出アシスタントです。",
    "添付された画像またはPDF（課題一覧のスクリーンショット、黒板、プリント、ノート、PDF内のテキスト・表など）から宿題の項目をすべて抽出してください。",
    `今日の日付は ${todayKey} です。`,
    instructionBlock,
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
    throw new Error(
      "抽出された宿題データの形式が正しくありませんでした。もう一度お試しください。",
    );
  }
  return result.data;
}

/**
 * 教材の目次・問題一覧の画像から単元リストを抽出する。
 */
export async function extractSectionsFromImage(
  imageBase64: string,
  mimeType: string,
): Promise<ExtractedSectionItem[]> {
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
    throw new Error(
      "抽出された単元データの形式が正しくありませんでした。もう一度お試しください。",
    );
  }
  return result.data;
}

/**
 * 考査範囲表・目次の画像から範囲データを構造化JSONとして抽出する。
 * ※ 戻り値は必ずステージング画面で確認・修正し、ユーザー承認後にのみ本登録すること。
 */
export async function extractExamScopeFromImage(
  imageBase64: string,
  mimeType: string,
): Promise<ExtractedExamScopeItem[]> {
  const masterListText = MASTER_SUBJECTS.join(", ");
  const prompt = [
    "あなたは学習管理アプリ StudyRoute の考査範囲表抽出アシスタントです。",
    "添付された画像（定期考査の範囲表、授業プリント、教材の目次など）から、各教科・教材・単元・範囲を読み取ってください。",
    "",
    "【マスター教科リスト】",
    masterListText,
    "",
    "【出力ルール】",
    "- 説明文やマークダウンのコードフェンスは付けず、JSON 配列のみを返してください。",
    "- 各要素は以下のキーを持つオブジェクトにしてください：",
    '  - "subjectRaw": 画像に書かれている教科名の表記そのまま（例: "数学C", "論理国語", "古文"）',
    '  - "normalizedSubject": マスター教科リストのいずれかの文字列。一致しない場合は null',
    '  - "materialName": 教材名・問題集名（例: "4STEP", "リードLight"）。不明なら ""',
    '  - "unitName": 単元名・章名（例: "微分", "共通接線"）。不明なら ""',
    '  - "rangeText": 範囲・単位のテキスト（例: "P.100〜112", "問438〜445", "例題220〜232"）。不明なら ""',
    '  - "note": 条件メモ（例: "丸印のみ", "発展除外", "廣瀬スライドのみ"）。なければ ""',
    '  - "confidence": "high" または "low"。手書き・不鮮明・推測が多い・教科名がマスターに一致しない場合は必ず "low"',
    "- 項目が1件も見つからない場合は [] を返してください。",
  ].join("\n");

  const raw = await callGeminiBackend(prompt, {
    images: [{ mimeType, data: stripDataUrlPrefix(imageBase64) }],
  });

  const arr = parseJsonArray(raw);
  const result = z.array(ExtractedExamScopeItemSchema).safeParse(arr);
  if (!result.success) {
    throw new Error(
      "抽出された考査範囲データの形式が正しくありませんでした。もう一度お試しください。",
    );
  }

  return result.data.map((item) => {
    const normalized =
      normalizeSubjectName(item.normalizedSubject ?? item.subjectRaw) ??
      normalizeSubjectName(item.subjectRaw);
    return {
      ...item,
      normalizedSubject: normalized,
      confidence: normalized === null ? "low" : item.confidence,
    };
  });
}

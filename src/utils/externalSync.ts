import type { StudyLog } from "../types/schemas";

const DEFAULT_MATERIAL_NAME = "ターゲット1900";
const DEFAULT_SUBJECT: StudyLog["subject"] = "english";
const DEFAULT_SOURCE = "tagetomo";

function toDateKey(value: unknown, fallbackTimestamp: number): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    const ymd = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (ymd) {
      return `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`;
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) {
      const d = new Date(parsed);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
  }
  const d = new Date(fallbackTimestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function toTimestamp(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    // 10桁のUnix秒はミリ秒へ変換
    return value < 1e12 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return Date.now();
}

function toDurationSec(record: Record<string, unknown>): number {
  const secCandidate =
    record.durationSec ??
    record.duration_sec ??
    record.elapsedSec ??
    record.seconds;
  if (
    typeof secCandidate === "number" &&
    Number.isFinite(secCandidate) &&
    secCandidate >= 0
  ) {
    return Math.round(secCandidate);
  }
  const minCandidate =
    record.durationMin ?? record.durationMinutes ?? record.minutes;
  if (
    typeof minCandidate === "number" &&
    Number.isFinite(minCandidate) &&
    minCandidate >= 0
  ) {
    return Math.round(minCandidate * 60);
  }
  return 0;
}

function extractRawEntries(rawData: unknown): unknown[] {
  if (Array.isArray(rawData)) return rawData;
  if (!rawData || typeof rawData !== "object") return [];

  const obj = rawData as Record<string, unknown>;
  for (const key of [
    "logs",
    "history",
    "records",
    "sessions",
    "studyLogs",
    "items",
    "data",
  ]) {
    const candidate = obj[key];
    if (Array.isArray(candidate)) return candidate;
  }

  // 単一レコードオブジェクトが直接渡された場合
  if (
    "date" in obj ||
    "timestamp" in obj ||
    "createdAt" in obj ||
    "durationSec" in obj ||
    "durationMin" in obj ||
    "word" in obj ||
    "materialName" in obj
  ) {
    return [obj];
  }

  return [];
}

function getFingerprint(
  log: Pick<StudyLog, "date" | "durationSec" | "memo">,
): string {
  return `${log.date}|${log.durationSec}|${(log.memo ?? "").trim()}`;
}

/**
 * タゲ友（Tagetomo-react）側の学習ログ・単語履歴データ（JSON配列やオブジェクト）を
 * StudyRoute の StudyLog 形式へ安全に変換し、重複排除して返す純粋関数。
 */
export function convertTagetomoLogsToStudyLogs(
  rawData: unknown,
  existingLogs: StudyLog[] = [],
): StudyLog[] {
  const entries = extractRawEntries(rawData);
  if (entries.length === 0) return [];

  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();

  for (const existing of existingLogs) {
    seenIds.add(existing.id);
    seenFingerprints.add(getFingerprint(existing));
  }

  const converted: StudyLog[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!entry || typeof entry !== "object") continue;

    const rec = entry as Record<string, unknown>;
    const timestamp = toTimestamp(
      rec.timestamp ??
        rec.studiedAt ??
        rec.createdAt ??
        rec.updatedAt ??
        rec.date,
    );
    const date = toDateKey(
      rec.date ?? rec.studiedAt ?? rec.createdAt,
      timestamp,
    );
    const durationSec = toDurationSec(rec);

    const materialName =
      typeof rec.materialName === "string" && rec.materialName.trim()
        ? rec.materialName.trim()
        : typeof rec.deckName === "string" && rec.deckName.trim()
          ? rec.deckName.trim()
          : DEFAULT_MATERIAL_NAME;

    const rawMemo = rec.memo ?? rec.note ?? rec.comment;
    const wordText =
      typeof rec.word === "string" && rec.word.trim() ? rec.word.trim() : "";
    const memo =
      typeof rawMemo === "string" && rawMemo.trim()
        ? rawMemo.trim()
        : wordText
          ? `単語: ${wordText}`
          : undefined;

    const rawAmount =
      rec.amount ?? rec.count ?? rec.wordCount ?? rec.reviewedCount;
    const amount =
      typeof rawAmount === "number" &&
      Number.isFinite(rawAmount) &&
      rawAmount >= 0
        ? rawAmount
        : undefined;

    const rawId = rec.id ?? rec.logId ?? rec.externalId;
    const id =
      typeof rawId === "string" && rawId.trim()
        ? `tagetomo_${rawId.trim()}`
        : `tagetomo_${date}_${durationSec}_${i}`;

    const fingerprint = getFingerprint({ date, durationSec, memo });

    if (seenIds.has(id) || seenFingerprints.has(fingerprint)) {
      continue;
    }

    seenIds.add(id);
    seenFingerprints.add(fingerprint);

    converted.push({
      id,
      appId: "tagetomo",
      subject: DEFAULT_SUBJECT,
      materialName,
      durationSec,
      amount,
      unit: amount !== undefined ? "word" : undefined,
      isUnplanned: Boolean(rec.isUnplanned ?? false),
      memo,
      date,
      timestamp,
      externalSource: DEFAULT_SOURCE,
    });
  }

  return converted;
}

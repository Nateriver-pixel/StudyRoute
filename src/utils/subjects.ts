import type { Subject } from "../types/schemas";

export const MASTER_SUBJECTS = [
  "数I・A",
  "数C",
  "数IIB探求",
  "物理基礎",
  "化学",
  "生物基礎",
  "論国",
  "保健",
  "古典",
  "論表",
  "公共",
  "英コミュ",
  "情報",
  "その他",
] as const;

export type MasterSubject = (typeof MASTER_SUBJECTS)[number];

/**
 * 表記ゆれを吸収するための前処理
 * - NFKC正規化（全角英数→半角、半角カナ→全角等）
 * - 空白・中黒・スラッシュ・括弧・ハイフン類の除去
 * - 小文字化
 */
function canonicalize(raw: string): string {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s　・･/／()（）「」『』\-ー―–—_.]/g, "");
}

/**
 * エイリアス辞書（正式名・別名・略称 → マスター教科名）
 */
const SUBJECT_ALIASES: Record<MasterSubject, string[]> = {
  "数I・A": [
    "数I・A",
    "数1A",
    "数1・A",
    "数学I・A",
    "数学1A",
    "数学1・A",
    "数I",
    "数学I",
    "数学1",
    "数1",
    "数ia",
  ],
  数C: ["数C", "数学C", "数学c", "すうC", "数c", "MathC"],
  数IIB探求: [
    "数IIB探求",
    "数II・B探求",
    "数2B探求",
    "数IIB",
    "数2B",
    "数学II・B",
    "数学IIB",
    "数学2B",
    "数学II",
    "数学B",
    "数II",
    "数B",
    "数学2",
    "数2",
    "数学b",
    "数b",
    "数学II・B探究",
    "数IIB探究",
    "探究数学",
    "探求数学",
  ],
  物理基礎: ["物理基礎", "物基", "物理基"],
  化学: ["化学", "化学基礎", "化基", "理論化学", "無機化学", "有機化学"],
  生物基礎: ["生物基礎", "生基", "生物基"],
  論国: ["論国", "論理国語", "現代文", "現国", "国語総合"],
  保健: ["保健", "保健体育", "保体", "体育"],
  古典: ["古典", "古典探究", "古典探求", "古文", "漢文", "古漢"],
  論表: [
    "論表",
    "論理・表現",
    "論理表現",
    "論理・表現II",
    "論理・表現I",
    "英表",
    "英語表現",
    "ライティング",
  ],
  公共: ["公共", "現代社会", "現社", "公民", "倫理", "政治経済", "政経"],
  英コミュ: [
    "英コミュ",
    "英語コミュニケーション",
    "英語コミュニケーションII",
    "英語コミュニケーションI",
    "英語コミュニケーション2",
    "英語コミュニケーション1",
    "英コミ",
    "コミュ英",
    "C英",
    "EC",
    "ECII",
    "ECI",
    "英語",
  ],
  情報: ["情報", "情報I", "情報1", "情I"],
  その他: ["その他", "総合", "探究", "LHR"],
};

const ALIAS_MAP = new Map<string, MasterSubject>();
for (const [master, aliases] of Object.entries(SUBJECT_ALIASES) as [
  MasterSubject,
  string[],
][]) {
  ALIAS_MAP.set(canonicalize(master), master);
  for (const alias of aliases) {
    ALIAS_MAP.set(canonicalize(alias), master);
  }
}

/**
 * 任意の教科名文字列をマスター教科名に正規化する。
 * どれにも一致しない場合は安全側として `null` を返す。
 */
export function normalizeSubjectName(
  raw: string | null | undefined,
): MasterSubject | null {
  if (!raw) return null;
  const key = canonicalize(raw);
  if (!key) return null;

  // 1. エイリアス辞書による完全一致
  const exact = ALIAS_MAP.get(key);
  if (exact) return exact;

  // 2. 部分一致フォールバック（長いエイリアスを優先して誤爆を防ぐ）
  let bestMatch: { master: MasterSubject; len: number } | null = null;
  for (const [aliasKey, master] of ALIAS_MAP.entries()) {
    if (aliasKey.length < 2) continue;
    if (key.includes(aliasKey) || (key.length >= 2 && aliasKey.includes(key))) {
      if (!bestMatch || aliasKey.length > bestMatch.len) {
        bestMatch = { master, len: aliasKey.length };
      }
    }
  }
  return bestMatch ? bestMatch.master : null;
}

/**
 * マスター教科名を既存の `Subject` カテゴリへ変換する（後方互換・分析連携用）。
 */
export function toSubjectCategory(
  master: MasterSubject | null | undefined,
): Subject {
  switch (master) {
    case "数I・A":
    case "数C":
    case "数IIB探求":
      return "math";
    case "物理基礎":
    case "化学":
    case "生物基礎":
      return "science";
    case "論国":
    case "古典":
      return "japanese";
    case "論表":
    case "英コミュ":
      return "english";
    case "公共":
      return "social";
    case "情報":
      return "info";
    case "保健":
    case "その他":
    default:
      return "other";
  }
}

const FALLBACK_CATEGORY_LABEL: Record<Subject, string> = {
  english: "英コミュ",
  math: "数IIB探求",
  japanese: "論国",
  science: "化学",
  social: "公共",
  info: "情報",
  other: "その他",
};

/**
 * 既存教材・単元の表示用教科名を取得する。
 */
export function getDisplaySubjectName(
  subject: Subject,
  subjectName?: string,
): string {
  if (subjectName && subjectName.trim()) return subjectName;
  return FALLBACK_CATEGORY_LABEL[subject] ?? "その他";
}

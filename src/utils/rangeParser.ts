export interface ParsedRange {
  prefix: string;
  units: number[];
  originalText: string;
}

/**
 * rangeText（例: P.10-103, P24~45, P26~37、60・61, 1~800 など）から
 * 接頭辞（P.、P、問、No. 等）と数値配列を展開するヘルパー。
 * パースできない場合は null を返す。
 */
export function parseRangeUnits(text: string): ParsedRange | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  // 先頭の接頭辞（数字および区間記号の手前まで）を抽出
  const match = trimmed.match(/^([^0-9~〜\-ー–—]+)?(.*)$/);
  if (!match) return null;

  const prefix = match[1] ?? "";
  const rawBody = match[2] ?? "";
  if (!rawBody || !/\d/.test(rawBody)) return null;

  // 区間記号前後の空白を詰める（例: "10 - 20" -> "10-20"）
  const normalizedBody = rawBody.replace(/\s*([~〜\-ー–—]|to)\s*/gi, "$1");

  // 区切り文字（カンマ, 読点, 中黒, セミコロン, 空白）で分割
  const rawSegments = normalizedBody.split(/[,、・;\s]+/);
  const units: number[] = [];

  for (const seg of rawSegments) {
    const s = seg.trim();
    if (!s) continue;

    // 区間: 10-20, 10~20, 10〜20, 10ー20, 10to20
    const rangeMatch = s.match(/^(\d+)(?:[~〜\-ー–—]|to)(\d+)$/i);
    if (rangeMatch) {
      const start = parseInt(rangeMatch[1], 10);
      const end = parseInt(rangeMatch[2], 10);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
      const from = Math.min(start, end);
      const to = Math.max(start, end);
      if (to - from > 50000) return null; // 異常な巨大レンジはパース不可扱い
      for (let u = from; u <= to; u++) {
        units.push(u);
      }
    } else {
      // 単一数値: 10
      const singleMatch = s.match(/^(\d+)$/);
      if (singleMatch) {
        units.push(parseInt(singleMatch[1], 10));
      } else {
        // パースできないトークンが含まれる場合は無理に分割せず null
        return null;
      }
    }
  }

  if (units.length === 0) return null;

  // 重複排除（元の出現順を維持）
  const uniqueUnits: number[] = [];
  const seen = new Set<number>();
  for (const u of units) {
    if (!seen.has(u)) {
      seen.add(u);
      uniqueUnits.push(u);
    }
  }

  return {
    prefix,
    units: uniqueUnits,
    originalText: trimmed,
  };
}

/**
 * MaterialSection の rangeText を優先し、未指定またはパース不可時は
 * startUnit / endUnit（1 <= startUnit <= endUnit）をフォールバックとして展開する。
 */
export function parseSectionRange(
  rangeText?: string,
  startUnit?: number,
  endUnit?: number,
): ParsedRange | null {
  if (rangeText && rangeText.trim()) {
    const parsed = parseRangeUnits(rangeText);
    if (parsed) return parsed;
  }
  if (
    typeof startUnit === "number" &&
    typeof endUnit === "number" &&
    startUnit >= 1 &&
    endUnit >= startUnit
  ) {
    if (endUnit - startUnit > 50000) return null;
    const units: number[] = [];
    for (let u = startUnit; u <= endUnit; u++) {
      units.push(u);
    }
    return {
      prefix: "",
      units,
      originalText: `${startUnit}〜${endUnit}`,
    };
  }
  return null;
}

/**
 * 切り出された単位リストを連続区間ごとにまとめ、接頭辞を付与して整形する。
 * 連番は「〜」、飛び飛びは「、」で接続する。
 * 例: prefix "P.", units [26..37, 60, 61] -> "P.26〜37、60〜61"
 */
export function formatUnitsToRange(
  units: number[],
  prefix: string = "",
): string {
  if (units.length === 0) return "";

  const chunks: string[] = [];
  let start = units[0];
  let prev = units[0];

  for (let i = 1; i < units.length; i++) {
    const cur = units[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      chunks.push(start === prev ? `${start}` : `${start}〜${prev}`);
      start = cur;
      prev = cur;
    }
  }
  chunks.push(start === prev ? `${start}` : `${start}〜${prev}`);

  return `${prefix}${chunks.join("、")}`;
}

/**
 * 単位種別や接頭辞から、1スロットあたりの推奨最大ユニット数を判定する。
 * 例: 単語 -> 80語, ページ -> 15ページ, 問題/章 -> 10問, デフォルト -> 20単位
 */
export function resolveMaxUnitsPerSlot(unit?: string, prefix?: string): number {
  const normUnit = (unit ?? "").toLowerCase().trim();
  const normPrefix = (prefix ?? "").toLowerCase().trim();

  // 単語・語
  if (
    normUnit.includes("word") ||
    normUnit.includes("単語") ||
    normUnit.includes("語") ||
    normPrefix.includes("no.") ||
    normPrefix.includes("番号")
  ) {
    return 80;
  }

  // ページ
  if (
    normUnit.includes("page") ||
    normUnit.includes("ページ") ||
    normPrefix.startsWith("p") ||
    normPrefix.includes("ページ")
  ) {
    return 15;
  }

  // 問題・問・小問・題
  if (
    normUnit.includes("問") ||
    normUnit.includes("question") ||
    normUnit.includes("題") ||
    normPrefix.includes("問") ||
    normPrefix.includes("ex")
  ) {
    return 10;
  }

  // 章・セクション・レッスン
  if (
    normUnit.includes("章") ||
    normUnit.includes("section") ||
    normUnit.includes("chapter") ||
    normUnit.includes("lesson")
  ) {
    return 3;
  }

  return 20;
}

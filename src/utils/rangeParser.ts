export interface ParsedRange {
  prefix: string;
  units: number[];
  originalText: string;
}

/**
 * rangeText（例: P.10-103, P24~45, P26~37、60・61, 1~800, P1〜P150 など）から
 * 接頭辞（P.、P、問、No. 等）と数値配列を展開するヘルパー。
 * パースできない場合は null を返す。
 */
export function parseRangeUnits(text: string): ParsedRange | null {
  // NFKC 正規化で全角英数・記号（例: Ｐ．１０〜２０）を半角へ揃える
  const trimmed = text.normalize("NFKC").trim();
  if (!trimmed) return null;

  // 括弧や前後の装飾を考慮しつつ、先頭の接頭辞（数字および区間記号の手前まで）を抽出
  // 例: "P1〜P150" -> prefix: "P", rawBody: "1〜150"
  // 例: "(P1〜P150)" -> trimmedから括弧を除去するか、あるいはマッチングを調整
  const cleanText = trimmed.replace(/^[（(]\s*/, "").replace(/\s*[）)]$/, "");

  // 先頭の接頭辞（英字、全角英字、P、ページ、問など）と本文に分割
  const match = cleanText.match(/^([A-Za-zａ-ｚＡ-ＺＰｐ.]+)?\s*(.*)$/);
  if (!match) return null;

  let prefix = (match[1] ?? "").trim();
  let rawBody = (match[2] ?? "").trim();

  // もし prefix に数字が含まれている、または rawBody が数字を含まない場合のフォールバック
  if (!rawBody || !/\d/.test(rawBody)) {
    const fallbackMatch = cleanText.match(/^([^0-9~〜\-ー–—]+)?(.*)$/);
    if (fallbackMatch) {
      prefix = (fallbackMatch[1] ?? "").trim();
      rawBody = (fallbackMatch[2] ?? "").trim();
    }
  }

  if (!rawBody || !/\d/.test(rawBody)) return null;

  // 区間記号前後の空白や、二重プレフィックス（例: P1〜P150の2つ目のP）を綺麗にする
  // 例: "1〜P150" や "1〜150"
  const normalizedBody = rawBody
    // 英単語の一部（例: Step）を削らないよう、英字に続かない数字直前の P / P. のみ除去
    .replace(/(?<![A-Za-z])[Pp]\.?\s*(?=\d)/g, "")
    .replace(/\s*([~〜\-ー–—～to]|TO)\s*/gi, "$1");

  // 区切り文字（カンマ, 読点, 中黒, セミコロン, 空白）で分割
  const rawSegments = normalizedBody.split(/[,、・;\s]+/);
  const units: number[] = [];

  for (const seg of rawSegments) {
    const s = seg.trim();
    if (!s) continue;

    // 区間: 10-20, 10~20, 10〜20, 10～20, 10ー20, 10to20
    const rangeMatch = s.match(/^(\d+)(?:[~〜\-ー–—～]|to)(\d+)$/i);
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
    prefix: prefix || "P",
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
      prefix: "P",
      units,
      originalText: `${startUnit}〜${endUnit}`,
    };
  }
  return null;
}

/**
 * 切り出された単位リストを連続区間ごとにまとめ、接頭辞を付与して整形する。
 * 連番は「〜」、飛び飛びは「、」で接続する。
 * 例: prefix "P", units [26..37, 60, 61] -> "P26〜37、60〜61"
 */
export function formatUnitsToRange(
  units: number[],
  prefix: string = "P",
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

  const cleanPrefix = prefix.trim();
  return `${cleanPrefix}${chunks.join("、")}`;
}

/**
 * 単位種別や接頭辞から、1スロットあたりの推奨最大ユニット数を判定する。
 * 例: 単語 -> 80語, ページ -> 15ページ, 問題/章 -> 10問, デフォルト -> 20単位
 */
export function resolveMaxUnitsPerSlot(unit?: string, prefix?: string): number {
  const normUnit = (unit ?? "").toLowerCase().trim();
  const normPrefix = (prefix ?? "").toLowerCase().trim();

  // 単語やターゲット等の場合は、チャンクに分割せず全範囲（例: 1〜1900や1〜2000など）を1つとして扱いたい、
  // あるいはユーザーが1つの宿題や教材としてまとめて計画できるように非常に大きな上限とする
  if (
    normUnit.includes("word") ||
    normUnit.includes("単語") ||
    normUnit.includes("語") ||
    normUnit.includes("target") ||
    normUnit.includes("ターゲット") ||
    normPrefix.includes("no.") ||
    normPrefix.includes("番号")
  ) {
    return 5000;
  }

  if (
    normUnit.includes("page") ||
    normUnit.includes("ページ") ||
    normUnit === "section" || // 教材のデフォルトunitがsectionであっても、Pやページプレフィックス、あるいはページ範囲であれば50P上限を適用
    normPrefix.startsWith("p") ||
    normPrefix.includes("ページ") ||
    normPrefix === "" // プレフィックス未指定やP系の場合もページとして扱う
  ) {
    return 50;
  }

  return 5000;
}

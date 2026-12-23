import { cleanCodeFence } from "../utils/geminiClient";

export function stripDataUrlPrefix(base64: string): string {
  return base64.includes(",") ? base64.split(",")[1].trim() : base64.trim();
}

export function assertAiResponseOk(raw: string): void {
  if (raw.startsWith("【接続エラー】") || raw.startsWith("【エラー】")) {
    throw new Error(raw);
  }
}

export function parseJsonArray(raw: string): unknown[] {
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
        throw new Error(
          "AIの応答をJSONとして解析できませんでした。別の画像または再試行をお試しください。",
        );
      }
    } else {
      throw new Error(
        "AIの応答をJSON配列として解析できませんでした。別の画像または再試行をお試しください。",
      );
    }
  }
  if (!Array.isArray(parsed)) {
    throw new Error("AIの応答が配列形式ではありませんでした。");
  }
  return parsed;
}

export function parseJsonObject(raw: string): unknown {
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
        throw new Error(
          "AIの応答をJSONとして解析できませんでした。もう一度お試しください。",
        );
      }
    }
    throw new Error(
      "AIの応答をJSONオブジェクトとして解析できませんでした。もう一度お試しください。",
    );
  }
}

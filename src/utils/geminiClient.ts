export interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  text?: string;
  error?: {
    message?: string;
  };
}

export interface GeminiImagePart {
  mimeType: string;
  data: string;
}

export interface CallGeminiOptions {
  images?: GeminiImagePart[];
  model?: string;
}

/**
 * 既存のエンドポイント `/api/gemini`（または環境変数 `VITE_GEMINI_API_URL`）へ POST でプロンプトを送り、
 * テキストを受け取る汎用ラッパー関数。
 */
export async function callGeminiBackend(
  prompt: string,
  options?: CallGeminiOptions,
): Promise<string> {
  const endpoint = import.meta.env.VITE_GEMINI_API_URL || "/api/gemini";

  const payload: Record<string, unknown> = { prompt };
  if (options?.model) {
    payload.model = options.model;
  }
  if (options?.images && options.images.length > 0) {
    payload.images = options.images;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `サーバーエラー (ステータス: ${response.status}) ${errBody}`,
      );
    }

    const data = await response.json();

    // サーバーレス関数やプロキシ、SDKのレスポンス形式を柔軟に解釈
    if (typeof data.text === "string" && data.text.trim()) {
      return data.text.trim();
    }
    if (data.candidates?.[0]?.content?.parts?.[0]?.text) {
      return data.candidates[0].content.parts[0].text.trim();
    }
    if (data.result && typeof data.result === "string") {
      return data.result.trim();
    }
    if (data.error?.message) {
      throw new Error(data.error.message);
    }

    // 予期しないJSON形式だが中身がある場合
    if (typeof data === "string") {
      return data;
    }

    return JSON.stringify(data, null, 2);
  } catch (err: unknown) {
    console.error("Gemini API 呼び出しエラー:", err);
    const message = err instanceof Error ? err.message : String(err);
    if (
      message.includes("Failed to fetch") ||
      message.includes("NetworkError")
    ) {
      return "【接続エラー】Gemini APIエンドポイントに接続できませんでした。ネットワーク環境またはAPI設定（/api/gemini）をご確認ください。";
    }
    return `【エラー】AIの応答取得に失敗しました: ${message}`;
  }
}

/**
 * コードフェンス (```json ... ``` や ``` ... ```) を除去して JSON 文字列を抽出する。
 * 前後に説明文が混ざっている場合でも、コードフェンス内の内容を優先して抽出する。
 */
export function cleanCodeFence(text: string): string {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1] !== undefined) {
    return fencedMatch[1].trim();
  }
  let cleaned = trimmed;
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "");
    cleaned = cleaned.replace(/\s*```$/, "");
  }
  return cleaned.trim();
}

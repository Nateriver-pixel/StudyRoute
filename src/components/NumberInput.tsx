import { useEffect, useRef, useState } from "react";
import type { InputHTMLAttributes } from "react";

type NumberInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "value" | "onChange" | "min" | "max"
> & {
  /** 現在の数値 */
  value: number;
  /** 確定した数値を親へ返すコールバック */
  onChange: (value: number) => void;
  /** 最小値（未指定時はクランプなし。空欄時のフォールバックは 0） */
  min?: number;
  /** 最大値（未指定時はクランプなし） */
  max?: number;
};

/**
 * 先頭ゼロ（例: "0400"）を防ぎ、入力中は空文字や途中入力を許容する数値入力コンポーネント。
 * onBlur で数値として確定し、min / max があればクランプして親へ通知する。
 */
export function NumberInput({
  value,
  onChange,
  min,
  max,
  step,
  onFocus,
  onBlur,
  inputMode,
  ...rest
}: NumberInputProps) {
  const [text, setText] = useState<string>(String(value));
  const isFocusedRef = useRef(false);

  // フォーカス中でないときに親から value が更新されたら表示テキストを同期する
  useEffect(() => {
    if (!isFocusedRef.current) {
      setText(String(value));
    }
  }, [value]);

  const resolvedInputMode =
    inputMode ?? (step === "any" ? "decimal" : "numeric");

  return (
    <input
      {...rest}
      type="text"
      inputMode={resolvedInputMode}
      value={text}
      onFocus={(e) => {
        isFocusedRef.current = true;
        if (text === "0") {
          e.currentTarget.select();
        }
        onFocus?.(e);
      }}
      onChange={(e) => {
        const raw = e.target.value;
        // 先頭に余分な 0 が続く場合（例: "0400"）は即座に "400" へ正規化する
        const normalized = raw.replace(/^0+(?=\d)/, "");
        setText(normalized);

        // フォーカスを外さずにタブ移動・ボタン押下しても変更が失われないよう、
        // 有効な数値が入力されたタイミングで親へ即時通知する
        const trimmed = normalized.trim();
        if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
          let next = Number(trimmed);
          if (min !== undefined) {
            next = Math.max(min, next);
          }
          if (max !== undefined) {
            next = Math.min(max, next);
          }
          onChange(next);
        }
      }}
      onBlur={(e) => {
        isFocusedRef.current = false;
        const trimmed = text.trim();
        let next =
          trimmed === "" || !Number.isFinite(Number(trimmed))
            ? (min ?? 0)
            : Number(trimmed);

        if (min !== undefined) {
          next = Math.max(min, next);
        }
        if (max !== undefined) {
          next = Math.min(max, next);
        }

        setText(String(next));
        onChange(next);
        onBlur?.(e);
      }}
    />
  );
}

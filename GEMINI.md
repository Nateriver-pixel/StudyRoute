# プロジェクト開発ルール（React移行版）

## 1. 技術スタック（厳守）

- フロントエンド: Vite + React + TypeScript
- 状態管理: Zustand
- バリデーション・型定義: Zod
- スタイリング: Tailwind CSS v4
- バンドル構成: vite-plugin-singlefile（将来のGAS対応を見据えた単一HTML出力対応）
- スコープ: まずはローカルと Vercel での完全動作を最優先し、GAS対応は後回しにする。

## 2. 移行の進め方

- 仕様の正解は `legacy/` フォルダ内の旧コード（`index.html`, `main.js`, `words.js`, `api/gemini.js`, `style.css`）にある。必ず該当箇所を読んでから移植すること。
- `legacy/main.js` の `document.getElementById` や `onclick` などの DOM 操作は持ち込まず、純粋なロジック（Zustand / utils）と UI（Reactコンポーネント）に分離すること。
- 実装前に必ず「変更対象ファイル」と「方針」を日本語で提示し、確認をとること。
- コミュニケーションとコード内コメントは日本語で行うこと。

import { useEffect, useState } from "react";

type HelpTab = "basic" | "materials" | "priority" | "other";

const TABS: { key: HelpTab; label: string; icon: string }[] = [
  { key: "basic", label: "① 基本", icon: "fa-route" },
  { key: "materials", label: "② 教材・単元", icon: "fa-book-open" },
  { key: "priority", label: "③ 優先度", icon: "fa-layer-group" },
  { key: "other", label: "④ AI・記録", icon: "fa-circle-info" },
];

const PRIORITY_TIERS = [
  {
    tier: "T0",
    label: "固定・復習枠（reviewPicker・手動固定予定）",
    cls: "bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30",
  },
  {
    tier: "T1",
    label: "宿題（締切厳守）",
    cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30",
  },
  {
    tier: "T2",
    label: "前提インプット（宿題と紐付くと T1 相当に昇格）",
    cls: "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30",
  },
  {
    tier: "T3",
    label: "英検対策",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  },
  {
    tier: "T4",
    label: "模試対策",
    cls: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30",
  },
  {
    tier: "T5",
    label: "その他（容量に余裕がある日のみ）",
    cls: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30",
  },
];

const SUBJECT_WEIGHTS = [
  { subjects: "英語 / 数学", weight: "100" },
  { subjects: "理科 / 物理 / 化学", weight: "70" },
  { subjects: "生物", weight: "50" },
  { subjects: "国語 / 古文 / 漢文", weight: "40" },
  { subjects: "その他", weight: "20" },
];

const BASIC_STEPS = [
  {
    step: "1",
    title: "教材・宿題・イベントを登録",
    desc: "「教材」タブで問題集・単元・宿題・考査範囲を登録します。目次・宿題・考査範囲表は「画像から追加」でまとめて抽出できます。",
  },
  {
    step: "2",
    title: "決定論エンジンで自動計画生成",
    desc: "1日のキャパの10%をバッファとして天引きし、1タスク最大50ページ・60分での自動分割と5分単位切り上げを行ってスケジュールを配置します。",
  },
  {
    step: "3",
    title: "完了記録で学習ログを自動連動",
    desc: "タスクを完了すると StudyLog（今日の学習時間・連続日数・週間振り返り・分析グラフ）に自動反映されます。完了後は ◎○△□ で手応えを記録しましょう。",
  },
];

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function HelpModal({ isOpen, onClose }: HelpModalProps) {
  const [activeTab, setActiveTab] = useState<HelpTab>("basic");

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-modal-title"
    >
      <div
        className="w-full max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[88vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-indigo-600/15 border border-indigo-500/30 text-indigo-500 flex items-center justify-center">
              <i className="fa-solid fa-circle-question text-sm"></i>
            </div>
            <h2 id="help-modal-title" className="text-base font-black">
              使い方ガイド
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="w-8 h-8 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#181d2c] flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark"></i>
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#181d2c] shrink-0">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`py-1.5 px-1 rounded-lg text-[11px] font-bold transition flex flex-col sm:flex-row items-center justify-center gap-1 cursor-pointer ${
                activeTab === tab.key
                  ? "bg-indigo-600 text-white"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              }`}
            >
              <i className={`fa-solid ${tab.icon} text-[10px]`}></i>
              <span className="truncate">{tab.label}</span>
            </button>
          ))}
        </div>

        <div className="overflow-y-auto space-y-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
          {activeTab === "basic" && (
            <>
              <p className="font-bold text-slate-900 dark:text-white">
                最短3ステップで学習計画をスタートできます。
              </p>
              {BASIC_STEPS.map((s) => (
                <div
                  key={s.step}
                  className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 flex items-start gap-3"
                >
                  <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-[11px] font-black flex items-center justify-center shrink-0">
                    {s.step}
                  </span>
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {s.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {s.desc}
                    </p>
                  </div>
                </div>
              ))}
            </>
          )}
          {activeTab === "materials" && (
            <>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-plus text-indigo-500 mr-1.5 text-[11px]"></i>
                  教材の登録とペース補正
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  教材は「教材名・教科・優先度」から登録でき、編集画面から優先度の変更や対象イベント（<code>eventIds</code>）の紐付けも行えます。ペース補正係数（<code>paceFactor</code>）は初期値 1.0 から始まり、完了フィードバックの実測時間に応じて 0.6〜1.8 の範囲で EMA 自動調整されます。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-list-check text-indigo-500 mr-1.5 text-[11px]"></i>
                  単元・範囲・メモ・ペア配置
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  単元ごとに名前・範囲・メモ・理解度（◎/〇/△/×）・考査範囲ON/OFF・ミニ目標・対象イベント（<code>eventIds</code>）を設定できます。前提単元（<code>dependsOnSectionId</code>）や周数（<code>round</code>）を指定すると順序を守って配置され、宿題に紐付けた前提インプット教材は同日ペアロック（比率1〜3）または前倒し配置されます。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-camera text-indigo-500 mr-1.5 text-[11px]"></i>
                  目次・宿題・考査範囲表の画像抽出
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  「画像から追加」→ 確認・修正画面で内容をチェックして登録します。目次画像から読み込んだ単元は、手入力と同様に考査範囲（<code>isExamScope</code>）がデフォルトONで登録されます。
                </p>
              </div>
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-1 text-[11px] text-amber-800 dark:text-amber-200">
                <p className="font-bold">
                  <i className="fa-solid fa-circle-exclamation mr-1.5"></i>
                  宿題の完了トグルに関する注意
                </p>
                <p>
                  宿題本体の完了トグルは「宿題の完了管理のみ」で、<code>StudyLog</code> には自動連動しません。学習時間の記録を残す場合はタスク側で完了記録を行ってください。
                </p>
              </div>
            </>
          )}
          {activeTab === "priority" && (
            <>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1 text-[11px]">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  競合時の並び順ルール（決定論エンジン）
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  1.{" "}
                  <b className="text-slate-900 dark:text-slate-100">
                    T0 固定・復習枠 ＞ 優先ブースト対象
                  </b>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  2.{" "}
                  <b className="text-slate-900 dark:text-slate-100">
                    カテゴリティア（T0〜T5）
                  </b>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  3.{" "}
                  <b className="text-slate-900 dark:text-slate-100">
                    締切の近さ ＞ ペア紐付き課題 ＞ 教科ウェイト
                  </b>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  4. 理解度（
                  <b className="text-slate-900 dark:text-slate-100">
                    × ＞ △ ＞ 未設定 ＞ ○ ＞ ◎
                  </b>
                  ）
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  絶対優先ティア（T0〜T5）
                </p>
                {PRIORITY_TIERS.map((t) => (
                  <div
                    key={t.tier}
                    className="flex items-center gap-2 text-[11px]"
                  >
                    <span
                      className={`px-2 py-0.5 rounded-md border font-bold shrink-0 ${t.cls}`}
                    >
                      {t.tier}
                    </span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {t.label}
                    </span>
                  </div>
                ))}
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  教科ウェイト（同一ティア・同締切時の基準）
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {SUBJECT_WEIGHTS.map((w) => (
                    <span
                      key={w.subjects}
                      className="px-2 py-0.5 rounded-md bg-white dark:bg-[#121622] border border-slate-200 dark:border-slate-700 text-[11px] font-medium"
                    >
                      {w.subjects}{" "}
                      <b className="text-indigo-600 dark:text-indigo-400">
                        {w.weight}
                      </b>
                    </span>
                  ))}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  バッファ率 10% と診断警告バッジ
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  各日のキャパから<b>10%のバッファ枠</b>
                  （5分単位切り上げ）とT0枠を天引きして配分します。入りきらない場合や制約緩和時は警告バッジ（
                  <code className="text-[10px]">CAPACITY_EXCEEDED</code> /{" "}
                  <code className="text-[10px]">DEADLINE_MISSED</code> /{" "}
                  <code className="text-[10px]">PAIRING_RELAXED</code> /{" "}
                  <code className="text-[10px]">PREREQUISITE_BLOCKED</code>
                  ）が表示されます。
                </p>
              </div>
            </>
          )}
          {activeTab === "other" && (
            <>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-clipboard-check text-indigo-500 mr-1.5 text-[11px]"></i>
                  タスク完了と StudyLog 自動連動
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  タスクを完了すると自動で <code>StudyLog</code> が記録され、連続日数・今日の学習時間・週間振り返り・分析グラフに反映されます（未完了に戻す／<b>□ スキップ</b>時は自動ログを除去）。<b>◎</b> 完璧 / <b>○</b> 普通 / <b>△</b> 要復習（指定日数後に復習タスクを自動生成）/ <b>□</b> スキップ（係数計算から除外）。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-wand-magic-sparkles text-indigo-500 mr-1.5 text-[11px]"></i>
                  AI相談でできる変更・できない指示
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  <b>できること：</b>日別のキャパ上書き（<code>capacityOverrides</code>）、日別制約の追加・解除（<code>dayConstraints</code> / <code>clearDayConstraints</code>）、バッファ無視（<code>ignoreBuffer</code>）、優先ブースト（<code>priorityBoosts</code>）、セット比率変更（<code>pairRatioOverrides</code>）、開始日指定（<code>startDateKey</code>）、学習の骨組み作成。反映前は差分プレビューで確認でき、直前の状態に戻す（Undo）にも対応します。
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1">
                  <b>できないこと：</b>所要時間倍率の直接変更や、AIによる個別タスクの追加・削除・分割数の直接変更は行えません（再配置は決定論エンジンが計算します）。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-shield-halved text-indigo-500 mr-1.5 text-[11px]"></i>
                  クラウド同期保護・JSONバックアップ（13項目）
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  バックアップおよび同期は、教材・イベント・休み期間・宿題・タスク・ログ・プロファイル・キャパ設定・計画モード・プランナー上書き設定・テーマ・大目標表示・骨組み履歴の<b>13項目</b>に対応しています。Undo履歴などの一時状態は含まれません。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-arrows-rotate text-indigo-500 mr-1.5 text-[11px]"></i>
                  タゲ友ログ取り込み
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  「設定」タブから『タゲ友』の学習ログJSONを重複排除しつつ取り込み、まとめて管理できます。
                </p>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0 cursor-pointer"
        >
          閉じる
        </button>
      </div>
    </div>
  );
}

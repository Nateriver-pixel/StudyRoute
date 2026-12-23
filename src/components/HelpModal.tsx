import { useEffect, useState } from "react";

type HelpTab = "basic" | "materials" | "priority" | "other";

const TABS: { key: HelpTab; label: string; icon: string }[] = [
  { key: "basic", label: "① 基本", icon: "fa-route" },
  { key: "materials", label: "② 教材・画像", icon: "fa-book-open" },
  { key: "priority", label: "③ 優先度", icon: "fa-layer-group" },
  { key: "other", label: "④ 記録・他", icon: "fa-circle-info" },
];

const EXAM_PHASES = [
  {
    phase: "Phase 1",
    subjects: "数C",
    cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30",
  },
  {
    phase: "Phase 2",
    subjects: "数IIB探求 / 物理基礎 / 化学",
    cls: "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30",
  },
  {
    phase: "Phase 3",
    subjects: "生物基礎",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
  },
  {
    phase: "Phase 4",
    subjects: "論国 / 保健 / 古典 / 論表",
    cls: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30",
  },
  {
    phase: "Phase 5",
    subjects: "公共 / 英コミュ",
    cls: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30",
  },
];

const BASIC_STEPS = [
  {
    step: "1",
    title: "教材を登録（略称でOK）",
    desc: "「教材」タブで問題集・参考書を追加します。名前は略称（例：青チャ2B、富井の古典文法）で大丈夫ですが、表記を統一しておくとペア配置やAI相談の精度が上がります。",
  },
  {
    step: "2",
    title: "単元・宿題・イベントを設定",
    desc: "単元や考査範囲、宿題の締切を登録します。宿題や範囲表は「画像から追加」でまとめて抽出できます。",
  },
  {
    step: "3",
    title: "自動計画生成・フィードバック記録",
    desc: "1日のキャパの15%をバッファとして自動確保し、50ページ超の自動分割・5分単位丸めを行ってスケジュールを生成します。完了後は ◎○△□ で手応えを記録しましょう。",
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
                  教材は「教材名・教科」だけで登録できます（総量は任意）。ペース補正係数（paceFactor）は初期値1.0から始まり、完了フィードバックの実測時間に応じて自動で調整されます。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-list-check text-indigo-500 mr-1.5 text-[11px]"></i>
                  単元・ミニ目標・ペア配置
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  カードを展開して単元・理解度（◎/〇/△/×）・考査範囲ON/OFFを追加できます。インプット教材（富井の古典文法・漢文早覚え等）が前提の場合、国語宿題と同日ペア配置されます。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-camera text-indigo-500 mr-1.5 text-[11px]"></i>
                  宿題・考査範囲表の画像抽出
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  「画像から追加」→
                  確認・修正画面でチェックしてから本登録します。
                </p>
              </div>
            </>
          )}
          {activeTab === "priority" && (
            <>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1 text-[11px]">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  競合時の並び順ルール
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  1.{" "}
                  <b className="text-slate-900 dark:text-slate-100">
                    宿題 ＞ 模試 ＞ 定期考査 ＞ 共通テスト
                  </b>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  2.{" "}
                  <b className="text-slate-900 dark:text-slate-100">
                    期限の近さ
                  </b>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  3.{" "}
                  <b className="text-slate-900 dark:text-slate-100">
                    考査先行度（Phase 1〜5）
                  </b>
                </p>
                <p className="text-slate-500 dark:text-slate-400">
                  4. 理解度（
                  <b className="text-slate-900 dark:text-slate-100">
                    × ＞ △ ＞ 〇 ＞ ◎
                  </b>
                  ）
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  自動配置・警告バッジの意味
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  各日のキャパから<b>15%のバッファ枠</b>
                  を残して配分します。入りきらない分がある場合は赤字・アンバーの警告バッジ（
                  <code className="text-[10px]">CAPACITY_EXCEEDED</code> /{" "}
                  <code className="text-[10px]">DEADLINE_MISSED</code>{" "}
                  等）が表示されるので、「溢れ分をAIで再配置する」かキャパ・締切を調整してください。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  考査先行度（全教科高得点前提の着手順）
                </p>
                {EXAM_PHASES.map((p) => (
                  <div
                    key={p.phase}
                    className="flex items-center gap-2 text-[11px]"
                  >
                    <span
                      className={`px-2 py-0.5 rounded-md border font-bold shrink-0 ${p.cls}`}
                    >
                      {p.phase}
                    </span>
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {p.subjects}
                    </span>
                  </div>
                ))}
              </div>
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-center gap-2 text-[11px] text-amber-800 dark:text-amber-200 font-medium">
                <i className="fa-solid fa-moon text-amber-500 shrink-0"></i>
                <span>
                  睡眠確保のため <b>23:20</b> までが学習上限です。
                </span>
              </div>
            </>
          )}
          {activeTab === "other" && (
            <>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-clipboard-check text-indigo-500 mr-1.5 text-[11px]"></i>
                  完了フィードバック（◎・○・△・□）
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  <b>◎</b> 完璧 / <b>○</b> 普通 / <b>△</b>{" "}
                  要復習（1・2・3・7日後を選んで復習枠へ投入） / <b>□</b>{" "}
                  スキップ（係数計算から除外）。実測時間・ショートコメント・自由メモを記録すると、AI再相談やペース補正に活用されます。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-calendar-week text-indigo-500 mr-1.5 text-[11px]"></i>
                  自動計画生成・週間カレンダー
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  50ページ超の範囲は自動で分割され、所要時間は5分単位に丸めて配置されます。週間カレンダーでは1日4件以上のタスクは折りたたまれ、必要に応じて展開できます。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-wand-magic-sparkles text-indigo-500 mr-1.5 text-[11px]"></i>
                  AI相談・骨組み作成・差分確認
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  期間フィルターは「今日〜7日/14日」に加え、
                  <b>イベントの開始日〜終了日</b>
                  や長期休暇期間でも絞り込めます。AI提案は <code>
                    taskId
                  </code>{" "}
                  ベースの Before / After
                  差分プレビューで確認でき、反映後の「直前の状態に戻す（Undo）」にも対応しています。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-shield-halved text-indigo-500 mr-1.5 text-[11px]"></i>
                  クラウド同期保護・JSONバックアップ
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  通信エラー時や初期の空データ状態ではクラウドへの自動上書きをブロックします。大きな変更の前は「設定」タブからJSONバックアップを保存しておくと安心です。
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  <i className="fa-solid fa-arrows-rotate text-indigo-500 mr-1.5 text-[11px]"></i>
                  タゲ友ログ取り込み
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  「設定」タブから『タゲ友』の学習ログを取り込み、まとめて管理できます。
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

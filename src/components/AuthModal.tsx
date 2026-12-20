import { useState, useEffect } from "react";
import { useStudyStore } from "../store/useStudyStore";
import {
  isFirebaseConfigured,
  loginWithGoogle,
  loginWithEmail,
  registerWithEmail,
  logoutFirebase,
  syncStateToCloud,
  type FirebaseUser,
} from "../utils/firebaseClient";

function getAuthErrorMessage(err: unknown, fallback: string): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  switch (code) {
    case "auth/email-already-in-use":
      return "このメールアドレスは既に登録されています。「ログイン」タブからログインしてください。";
    case "auth/invalid-email":
      return "メールアドレスの形式が正しくありません。";
    case "auth/weak-password":
      return "パスワードは6文字以上で入力してください。";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "メールアドレスまたはパスワードが正しくありません。";
    case "auth/too-many-requests":
      return "試行回数が多すぎます。しばらく時間を置いてから再度お試しください。";
    case "auth/network-request-failed":
      return "ネットワークエラーが発生しました。接続環境を確認してください。";
    default:
      return err instanceof Error ? err.message : fallback;
  }
}

export type SyncStatus = "idle" | "syncing" | "synced" | "error";

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: FirebaseUser | null;
  syncStatus: SyncStatus;
  lastSyncedAt: number | null;
  onSyncComplete?: (syncedAt: number) => void;
}

export function AuthModal({
  isOpen,
  onClose,
  currentUser,
  syncStatus,
  lastSyncedAt,
  onSyncComplete,
}: AuthModalProps) {
  const {
    materials,
    events,
    homeworks,
    tasks,
    logs,
    activeProfile,
    capacityProfiles,
    planMode,
    theme,
  } = useStudyStore();
  const [nickname, setNickname] = useState("");
  const [inputNickname, setInputNickname] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    if (currentUser?.displayName && !nickname) {
      setNickname(currentUser.displayName);
      setInputNickname(currentUser.displayName);
    }
  }, [currentUser, nickname]);

  if (!isOpen) return null;

  const ownerUid = currentUser?.uid ?? "";

  const handleSaveNickname = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputNickname.trim()) return;
    setNickname(inputNickname.trim());
    setStatusMsg("ニックネームを保存しました。");
  };

  const handleGoogleLogin = async () => {
    try {
      const user = await loginWithGoogle();
      if (user.displayName) {
        setNickname(user.displayName);
        setInputNickname(user.displayName);
      }
      setStatusMsg("Googleでログインしました。");
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "ログイン失敗");
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setStatusMsg("メールアドレスを入力してください。");
      return;
    }
    if (!password) {
      setStatusMsg("パスワードを入力してください。");
      return;
    }
    if (authMode === "register" && password.length < 6) {
      setStatusMsg("パスワードは6文字以上で入力してください。");
      return;
    }
    try {
      const user =
        authMode === "register"
          ? await registerWithEmail(trimmedEmail, password)
          : await loginWithEmail(trimmedEmail, password);
      if (user.displayName) {
        setNickname(user.displayName);
        setInputNickname(user.displayName);
      }
      setStatusMsg(
        authMode === "register"
          ? "アカウントを新規登録してログインしました。"
          : "ログインしました。",
      );
    } catch (e: unknown) {
      setStatusMsg(
        getAuthErrorMessage(
          e,
          authMode === "register"
            ? "新規登録に失敗しました。"
            : "ログインに失敗しました。",
        ),
      );
    }
  };

  const handleLogout = async () => {
    await logoutFirebase();
    setStatusMsg("ログアウトしました。");
  };

  const handleManualSync = async () => {
    if (!ownerUid) return;
    setIsSyncing(true);
    try {
      const ok = await syncStateToCloud(ownerUid, {
        nickname,
        materials,
        events,
        homeworks,
        tasks,
        logs,
        activeProfile,
        capacityProfiles,
        planMode,
        theme,
      });
      if (ok) {
        onSyncComplete?.(Date.now());
        setStatusMsg("同期が完了しました。");
      } else {
        setStatusMsg("同期に失敗しました。");
      }
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "同期に失敗しました。");
    } finally {
      setIsSyncing(false);
    }
  };

  const lastSyncLabel = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString("ja-JP", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "未同期";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="w-full max-w-md bg-white dark:bg-[#151926] rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl p-5 relative max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
          <div className="flex items-center gap-2">
            <i className="fa-solid fa-user-circle text-indigo-500 text-lg"></i>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              アカウント &amp; クラウド
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center cursor-pointer"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {!isFirebaseConfigured ? (
          <div className="mb-4 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs">
            <p className="font-bold">ローカル保存モードで動作中</p>
            <p className="text-[11px] mt-0.5">
              環境変数設定後にクラウド同期が有効になります。現在は端末内に安全に自動保存されています。
            </p>
          </div>
        ) : (
          <div className="mb-4 p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
            Firebase クラウド同期対応
          </div>
        )}

        {statusMsg && (
          <div className="mb-3 p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 text-xs font-bold text-center">
            {statusMsg}
          </div>
        )}

        {ownerUid ? (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#1a2030] text-xs space-y-1">
              <div className="font-bold text-slate-800 dark:text-white">
                {nickname || currentUser?.email || "名称未設定"}
              </div>
              <div className="text-[10px] text-slate-400 font-mono">
                UID: {ownerUid.slice(0, 10)}...
              </div>
              <div className="text-[10px] text-slate-500">
                自動同期:{" "}
                {syncStatus === "syncing"
                  ? "同期中..."
                  : syncStatus === "error"
                    ? "エラー"
                    : `最終同期 ${lastSyncLabel}`}
              </div>
            </div>
            <button
              type="button"
              onClick={handleManualSync}
              disabled={isSyncing}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs cursor-pointer"
            >
              {isSyncing ? "同期中..." : "今すぐクラウド同期"}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold text-xs cursor-pointer"
            >
              ログアウト
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              onClick={handleGoogleLogin}
              className="w-full py-2 px-3 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <i className="fa-brands fa-google text-red-500"></i>{" "}
              Googleでログイン
            </button>
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1a2030]">
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setStatusMsg(null);
                }}
                className={`py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  authMode === "login"
                    ? "bg-white dark:bg-[#151926] text-indigo-600 dark:text-indigo-400 shadow-sm"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                ログイン
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("register");
                  setStatusMsg(null);
                }}
                className={`py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  authMode === "register"
                    ? "bg-white dark:bg-[#151926] text-indigo-600 dark:text-indigo-400 shadow-sm"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                新規登録
              </button>
            </div>
            <form onSubmit={handleEmailAuth} className="space-y-2">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="メールアドレス"
                className="w-full px-3 py-1.5 text-xs rounded-xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-800"
              />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  authMode === "register"
                    ? "パスワード（6文字以上）"
                    : "パスワード"
                }
                className="w-full px-3 py-1.5 text-xs rounded-xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-800"
              />
              <button
                type="submit"
                className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs cursor-pointer"
              >
                {authMode === "register" ? "新規登録" : "ログイン"}
              </button>
            </form>
          </div>
        )}

        <form
          onSubmit={handleSaveNickname}
          className="mt-4 pt-3 border-t border-slate-200 dark:border-slate-800 flex gap-2"
        >
          <input
            type="text"
            value={inputNickname}
            onChange={(e) => setInputNickname(e.target.value)}
            placeholder="表示ニックネーム"
            className="flex-1 px-3 py-1.5 text-xs rounded-xl bg-slate-50 dark:bg-[#1a2030] border border-slate-200 dark:border-slate-800"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-xl bg-slate-800 dark:bg-slate-700 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer"
          >
            更新
          </button>
        </form>
      </div>
    </div>
  );
}

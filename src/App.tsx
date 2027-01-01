import { useEffect, useRef, useState } from "react";
import { buildBackupPayload, useStudyStore } from "./store/useStudyStore";
import { HomeView } from "./components/HomeView";
import { CalendarView } from "./components/CalendarView";
import { MaterialsView } from "./components/MaterialsView";
import { AiConsultView } from "./components/AiConsultView";
import { SettingsView } from "./components/SettingsView";
import { AuthModal, type SyncStatus } from "./components/AuthModal";
import { HelpModal } from "./components/HelpModal";
import {
  fetchStateFromCloud,
  subscribeAuthState,
  syncStateToCloud,
  type FirebaseUser,
} from "./utils/firebaseClient";

type TabKey = "home" | "calendar" | "materials" | "ai" | "settings";

const NAV_TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: "home", label: "ホーム", icon: "fa-house" },
  { key: "calendar", label: "カレンダー", icon: "fa-calendar-days" },
  { key: "materials", label: "教材", icon: "fa-book-open" },
  { key: "ai", label: "AI相談", icon: "fa-sparkles" },
  { key: "settings", label: "設定", icon: "fa-gear" },
];

export default function App() {
  const {
    materials,
    events,
    breaks,
    homeworks,
    tasks,
    logs,
    activeProfile,
    capacityProfiles,
    planMode,
    plannerOverrides,
    theme,
    showMajorGoalCountdown,
    frameworkHistory,
    toggleTheme,
    importBackupData,
  } = useStudyStore();
  const [activeTab, setActiveTab] = useState<TabKey>("home");
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [isCloudLoaded, setIsCloudLoaded] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("idle");
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const syncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeAuthState(async (user) => {
      if (!active) return;
      setCurrentUser(user);
      if (!user) {
        setIsCloudLoaded(false);
        setSyncStatus("idle");
        return;
      }
      setIsCloudLoaded(false);
      try {
        const cloudData = await fetchStateFromCloud(user.uid);
        if (!active) return;
        if (cloudData) {
          const result = importBackupData(cloudData);
          if (result.ok) {
            // クラウドデータの読み込み・検証に成功した場合のみ自動保存を許可する
            setIsCloudLoaded(true);
          } else {
            // 形式不正時はローカルデータでクラウド側を誤って上書きしないよう自動同期を止める
            console.warn("クラウドデータの検証に失敗しました:", result.error);
            setSyncStatus("error");
          }
        } else {
          // クラウド未作成（新規アカウント等）の場合は以降の自動同期を有効化する
          setIsCloudLoaded(true);
          setSyncStatus("idle");
        }
      } catch (err) {
        if (!active) return;
        console.warn("クラウドからの初回データ取得に失敗しました:", err);
        setSyncStatus("error");
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [importBackupData]);

  useEffect(() => {
    if (!currentUser || !isCloudLoaded) return;
    // 主要データがすべて空の初期状態ではクラウドデータを上書きしない
    if (
      materials.length === 0 &&
      events.length === 0 &&
      breaks.length === 0 &&
      homeworks.length === 0 &&
      tasks.length === 0 &&
      logs.length === 0 &&
      frameworkHistory.length === 0
    ) {
      return;
    }
    if (syncTimerRef.current !== null)
      window.clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(async () => {
      setSyncStatus("syncing");
      try {
        const ok = await syncStateToCloud(
          currentUser.uid,
          buildBackupPayload({
            materials,
            events,
            breaks,
            homeworks,
            tasks,
            logs,
            activeProfile,
            capacityProfiles,
            planMode,
            plannerOverrides,
            theme,
            showMajorGoalCountdown,
            frameworkHistory,
          }),
        );
        if (ok) {
          setLastSyncedAt(Date.now());
          setSyncStatus("synced");
        } else {
          setSyncStatus("error");
        }
      } catch {
        setSyncStatus("error");
      }
    }, 2000);
    return () => {
      if (syncTimerRef.current !== null)
        window.clearTimeout(syncTimerRef.current);
    };
  }, [
    currentUser,
    isCloudLoaded,
    materials,
    events,
    breaks,
    homeworks,
    tasks,
    logs,
    activeProfile,
    capacityProfiles,
    planMode,
    plannerOverrides,
    theme,
    showMajorGoalCountdown,
    frameworkHistory,
  ]);

  const syncLabel = !currentUser
    ? null
    : syncStatus === "syncing"
      ? "同期中..."
      : syncStatus === "error"
        ? "同期エラー"
        : lastSyncedAt
          ? `同期済 ${new Date(lastSyncedAt).toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" })}`
          : "同期待機";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const renderContent = () => {
    switch (activeTab) {
      case "home":
        return (
          <HomeView onNavigateToMaterials={() => setActiveTab("materials")} />
        );
      case "calendar":
        return <CalendarView />;
      case "materials":
        return <MaterialsView />;
      case "ai":
        return <AiConsultView />;
      case "settings":
        return <SettingsView />;
    }
  };

  return (
    <div className="w-full min-h-screen bg-slate-100 dark:bg-[#090b10] text-slate-800 dark:text-slate-100 flex flex-col items-center transition-colors duration-200">
      <header className="w-full bg-white/95 dark:bg-[#10131e]/95 border-b border-slate-200 dark:border-slate-800 sticky top-0 z-40 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-4 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-600/15 border border-indigo-500/30 text-indigo-500 flex items-center justify-center shrink-0">
              <i className="fa-solid fa-route text-sm"></i>
            </div>
            <div className="leading-tight">
              <h1 className="text-sm font-black text-slate-900 dark:text-white">
                StudyRoute
              </h1>
              <p className="text-[10px] font-bold text-indigo-500">
                学習計画・記録・目標管理
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowAuthModal(true)}
              title={syncLabel ?? "アカウント"}
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 text-[11px] font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 cursor-pointer"
            >
              <i className="fa-solid fa-user text-xs"></i>
              {syncStatus === "error" && (
                <span
                  className="w-2 h-2 rounded-full bg-rose-500 sm:hidden"
                  aria-label="同期エラー"
                />
              )}
              <span className="hidden sm:inline">
                {syncLabel ?? "アカウント"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowHelpModal(true)}
              className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              title="使い方ガイド"
              aria-label="使い方ガイド"
            >
              <i className="fa-solid fa-question text-xs"></i>
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="w-8 h-8 rounded-xl bg-slate-100 dark:bg-[#181d2c] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center cursor-pointer"
              title="テーマ切替"
            >
              <i
                className={`fa-solid ${theme === "dark" ? "fa-sun text-amber-400" : "fa-moon text-indigo-500"} text-xs`}
              ></i>
            </button>
          </div>
        </div>
      </header>

      <main className="w-full max-w-3xl mx-auto px-3 sm:px-4 py-4 pb-24 flex-1">
        {renderContent()}
      </main>

      <nav className="fixed bottom-0 inset-x-0 z-40 bg-white/95 dark:bg-[#10131e]/95 border-t border-slate-200 dark:border-slate-800 backdrop-blur-md">
        <div className="max-w-3xl mx-auto grid grid-cols-5 h-16">
          {NAV_TABS.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer ${
                  isActive
                    ? "text-indigo-600 dark:text-indigo-400"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                }`}
              >
                <i className={`fa-solid ${tab.icon} text-base`}></i>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        currentUser={currentUser}
        syncStatus={syncStatus}
        lastSyncedAt={lastSyncedAt}
        onSyncComplete={(ts) => {
          setLastSyncedAt(ts);
          setSyncStatus("synced");
        }}
      />
      <HelpModal
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
      />
    </div>
  );
}

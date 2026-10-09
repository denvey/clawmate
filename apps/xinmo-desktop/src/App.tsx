import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarCheck, CheckCircle2, CircleAlert, Columns3, History, Inbox, Menu, Plus, Settings, Target, TimerReset, X } from "lucide-react";
import { LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import {
  connectCodexController,
  endFocusSession,
  getDashboardState,
  isTauri,
  openAiTask,
  openExternalUrl,
  pauseFocusSession,
  resumeFocusSession,
  setPetTemporarilyHidden,
  startFocusSession,
  syncNow,
} from "./lib/backend";
import { taskExternalTarget } from "./lib/external-links";
import { headerDate } from "./lib/format";
import { syncStatus } from "./lib/sync-status";
import { executionWindowSize } from "./lib/window-layout";
import type { ActionRunner } from "./lib/actions";
import {
  offerAiLaunchCommand,
  ConfirmationContext,
  ConfirmationDialog,
  type ConfirmationOptions,
  type ConfirmationRequester,
} from "./components/Confirmation";
import { DeviationAlertBanner } from "./components/AppChrome";
import { CaptureToast } from "./components/CaptureToast";
import { CompanionCard } from "./components/CompanionCard";
import { DraftGallery } from "./components/DraftGallery";
import { InboxView } from "./components/InboxDrawer";
import { PetWindow } from "./components/PetWindow";
import { QuickCapture } from "./components/QuickCapture";
import { TaskEditor } from "./components/TaskEditor";
import { TodayView } from "./views/TodayView";
import { GoalsView } from "./views/GoalsView";
import { ExecutionView } from "./views/ExecutionView";
import { RecordsView } from "./views/RecordsView";
import { SettingsView, type SettingsGroup } from "./views/SettingsView";
import type { DashboardState, DesktopTask, SupervisionDeviationAlert } from "./types";

// Re-exports kept stable for App.test.tsx
export { ConfirmationDialog } from "./components/Confirmation";
export { DeviationAlertBanner } from "./components/AppChrome";
export { TaskRow } from "./components/TaskRow";
export { LegacyTimeEntryBanner } from "./components/LegacyBanner";
export { TodayView } from "./views/TodayView";
export { GoalsView } from "./views/GoalsView";

type View = "today" | "inbox" | "execution" | "goals" | "records" | "settings";

function initialView(): View {
  const view = new URLSearchParams(window.location.search).get("view");
  return view === "inbox" || view === "execution" || view === "goals" || view === "records" || view === "settings" ? view : "today";
}

function emptyTaskDraft(): DesktopTask {
  return {
    id: "new-task-draft",
    title: "",
    status: "todo",
    priority: 1,
    tier: "side",
    completedPomodoros: 0,
    classificationStatus: "unclassified",
    classificationReason: "保存后等待 AI 归类",
    classificationLocked: false,
    originType: "desktop",
    originChannel: "direct_create",
    provider: "local",
    revision: 0,
    syncState: "pending",
  };
}

function MainApp() {
  const [dashboard, setDashboard] = useState<DashboardState>();
  const [view, setView] = useState<View>(initialView);
  const [error, setError] = useState<string>();
  const [busyAction, setBusyAction] = useState<string>();
  const [actionNotice, setActionNotice] = useState<{ message: string; error?: boolean }>();
  const [deviationAlert, setDeviationAlert] = useState<SupervisionDeviationAlert>();
  const [editingTaskId, setEditingTaskId] = useState<string>();
  const [creatingTask, setCreatingTask] = useState(false);
  const [returnView, setReturnView] = useState<Exclude<View, "settings">>("today");
  const [settingsGroup, setSettingsGroup] = useState<SettingsGroup>("focus");
  const [confirmation, setConfirmation] = useState<ConfirmationOptions>();
  const [sideDrawerOpen, setSideDrawerOpen] = useState(false);
  const [globalCaptureOpen, setGlobalCaptureOpen] = useState(false);
  const [quickAddRequest, setQuickAddRequest] = useState(0);
  const compactWindowLayout = useRef<{ size: PhysicalSize; position: PhysicalPosition } | undefined>(undefined);
  const windowResizeQueue = useRef<Promise<void>>(Promise.resolve());

  const refresh = useCallback(async () => {
    try {
      setDashboard(await getDashboardState());
      setError(undefined);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (dashboard?.recoveryNotice) setActionNotice({ message: dashboard.recoveryNotice });
  }, [dashboard?.recoveryNotice]);

  useEffect(() => {
    if (!actionNotice) return;
    const timer = window.setTimeout(
      () => setActionNotice(undefined),
      actionNotice.error ? 8000 : 3600,
    );
    return () => window.clearTimeout(timer);
  }, [actionNotice]);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = listen<SupervisionDeviationAlert>("supervision://deviation", (event) => {
      setDeviationAlert(event.payload);
      void refresh();
    });
    return () => { void cleanup.then((unlisten) => unlisten()); };
  }, [refresh]);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = listen("codex://state-changed", () => {
      void refresh();
    });
    return () => { void cleanup.then((unlisten) => unlisten()); };
  }, [refresh]);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [view]);

  const taskEditorOpen = Boolean(editingTaskId);
  useEffect(() => {
    if (!isTauri) return;
    void setPetTemporarilyHidden(taskEditorOpen).catch(() => undefined);
  }, [taskEditorOpen]);

  useEffect(() => {
    if (!isTauri || view !== "execution") return;
    void connectCodexController()
      .then(() => refresh())
      .catch((reason) => {
        setActionNotice({
          message: reason instanceof Error ? reason.message : String(reason),
          error: true,
        });
      });
  }, [refresh, view]);

  useEffect(() => {
    if (!isTauri) return;
    const appWindow = getCurrentWindow();
    windowResizeQueue.current = windowResizeQueue.current
      .catch(() => undefined)
      .then(async () => {
        if (view === "execution") {
          if (!compactWindowLayout.current) {
            const [size, position] = await Promise.all([
              appWindow.innerSize(),
              appWindow.outerPosition(),
            ]);
            compactWindowLayout.current = { size, position };
          }

          const monitor = await currentMonitor();
          if (!monitor) return;
          const target = executionWindowSize(
            monitor.workArea.size.width,
            monitor.workArea.size.height,
            monitor.scaleFactor,
          );
          await appWindow.setSize(new LogicalSize(target.width, target.height));

          const outerSize = await appWindow.outerSize();
          const x = monitor.workArea.position.x
            + Math.max(0, Math.round((monitor.workArea.size.width - outerSize.width) / 2));
          const y = monitor.workArea.position.y
            + Math.max(0, Math.round((monitor.workArea.size.height - outerSize.height) / 2));
          await appWindow.setPosition(new PhysicalPosition(x, y));
          return;
        }

        const compact = compactWindowLayout.current;
        if (!compact) return;
        compactWindowLayout.current = undefined;
        await appWindow.setSize(compact.size);
        await appWindow.setPosition(compact.position);
      });
  }, [view]);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = listen<{ alignment: "aligned" | "misaligned" | "uncertain"; note: string }>("supervision://analysis", (event) => {
      const prefix = event.payload.alignment === "aligned"
        ? "监督检查完成：与当前任务一致"
        : event.payload.alignment === "misaligned"
          ? "监督检查完成：可能已经偏离任务"
          : "监督检查完成：暂时无法确定是否偏离";
      setActionNotice({ message: `${prefix} · ${event.payload.note}` });
      void refresh();
    });
    return () => { void cleanup.then((unlisten) => unlisten()); };
  }, [refresh]);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = listen<string | null>("supervision://finished", (event) => {
      if (!event.payload) return;
      setActionNotice({ message: `监督检查未完成：${event.payload}`, error: true });
      void refresh();
    });
    return () => { void cleanup.then((unlisten) => unlisten()); };
  }, [refresh]);

  const run = useCallback<ActionRunner>(async (key, action, success) => {
    if (busyAction) return false;
    setBusyAction(key);
    setActionNotice(undefined);
    try {
      await action();
      await refresh();
      if (success) setActionNotice({ message: success });
      return true;
    } catch (reason) {
      setActionNotice({ message: reason instanceof Error ? reason.message : String(reason), error: true });
      return false;
    } finally {
      setBusyAction(undefined);
    }
  }, [busyAction, refresh]);

  const openSettings = (group: SettingsGroup = "focus") => {
    if (view !== "settings") setReturnView(view);
    setSettingsGroup(group);
    setView("settings");
    setSideDrawerOpen(false);
    setGlobalCaptureOpen(false);
  };

  const navigate = (nextView: View) => {
    setView(nextView);
    setSideDrawerOpen(false);
    setGlobalCaptureOpen(false);
  };

  const openQuickCapture = () => {
    setSideDrawerOpen(false);
    if (view === "today") {
      setGlobalCaptureOpen(false);
      setQuickAddRequest((request) => request + 1);
      return;
    }
    setGlobalCaptureOpen(true);
  };

  useEffect(() => {
    if (!sideDrawerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSideDrawerOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [sideDrawerOpen]);

  const requestConfirmation = useCallback<ConfirmationRequester>((options) => {
    setConfirmation(options);
  }, []);

  const confirmCurrentAction = (selectedAction?: () => void | Promise<void>) => {
    const action = selectedAction ?? confirmation?.action;
    setConfirmation(undefined);
    if (action) void action();
  };

  const startTask = (task: DesktopTask) => {
    if (!dashboard) return;
    const focus = dashboard.focusSession;
    if (focus.taskId === task.id && focus.status === "paused") {
      void run("resume-focus", resumeFocusSession, "已继续专注");
      return;
    }
    const replaceCurrent = focus.phase === "focus" && focus.status !== "idle" && focus.taskId !== task.id;
    const execute = () => void run(
      `start-${task.id}`,
      () => startFocusSession(task.id, replaceCurrent),
      `已开始专注：${task.title}`,
    );
    if (replaceCurrent) {
      requestConfirmation({
        title: "切换专注任务？",
        message: `结束“${focus.taskTitle ?? "当前任务"}”并开始“${task.title}”。已经记录的时间会保留。`,
        confirmLabel: "结束并开始",
        action: execute,
      });
    } else {
      execute();
    }
  };

  const pauseCurrent = () => {
    const isBreak = dashboard?.focusSession.phase !== "focus";
    void run("pause-focus", pauseFocusSession, isBreak ? "休息已暂停" : "专注与监督已暂停");
  };
  const resumeCurrent = () => {
    const focus = dashboard?.focusSession;
    const isBreak = focus?.phase !== "focus";
    const success = isBreak
      ? focus?.status === "idle" ? "已开始休息" : "已继续休息"
      : dashboard?.legacyTimeEntry ? "已保存独立计时并继续专注" : "已继续专注";
    void run(
      "resume-focus",
      resumeFocusSession,
      success,
    );
  };
  const endCurrent = () => {
    if (!dashboard) return;
    const isBreak = dashboard.focusSession.phase !== "focus";
    const execute = () => void run("end-focus", () => endFocusSession("cancelled"), isBreak ? "已跳过休息" : "本轮专注已结束");
    if (isBreak) {
      execute();
    } else {
      requestConfirmation({
        title: "结束本轮专注？",
        message: "已经记录的时间会保存，监督会立即停止。",
        confirmLabel: "结束本轮",
        destructive: true,
        action: execute,
      });
    }
  };

  const sync = useMemo(() => syncStatus(dashboard?.sync), [dashboard?.sync]);

  // The companion only becomes an entry point when the task it names still
  // exists — a deleted or already-synced-away anchor falls back to a plain card.
  const companionAnchor = useMemo(() => {
    const anchorId = dashboard?.companion?.anchorTaskId;
    if (!anchorId) return undefined;
    const task = dashboard?.tasks.find((item) => item.id === anchorId);
    return task ? { title: task.title, onOpen: () => setEditingTaskId(task.id) } : undefined;
  }, [dashboard?.companion?.anchorTaskId, dashboard?.tasks]);

  if (!dashboard) return <main className="loading-state"><TimerReset size={24} /><span>{error ?? "正在读取本地状态"}</span></main>;

  return (
    <ConfirmationContext.Provider value={requestConfirmation}>
    <main className="app-shell">
      <header className="app-header">
        <div className="header-leading">
          <button
            className="icon-button header-menu"
            type="button"
            onClick={() => setSideDrawerOpen(true)}
            aria-label="打开侧边栏"
            aria-expanded={sideDrawerOpen}
            title="收件箱与设置"
          >
            <Menu size={18} />
          </button>
          <div className="brand-copy"><strong>心魔</strong><span>Xinmo</span></div>
        </div>
        <button
          className="header-status"
          onClick={() => {
            if (sync.action === "openSyncSettings") openSettings("sync");
            else void run("header-sync-now", syncNow, "已请求立即同步");
          }}
          aria-label={`${headerDate()}，${sync.detail}`}
          title={sync.title}
        >
          <strong>{headerDate()}</strong>
          <span className={`sync-label is-${sync.kind}`}>{sync.label}</span>
        </button>
        <div className="header-actions">
          <button
            className="icon-button header-quick-add"
            type="button"
            onClick={openQuickCapture}
            aria-label="快速添加"
            aria-expanded={view === "today" ? undefined : globalCaptureOpen}
            title={view === "today" ? "聚焦快速输入" : "展开快速输入"}
          >
            <Plus size={19} />
          </button>
        </div>
      </header>

      {sideDrawerOpen && (
        <div className="side-drawer-layer">
          <button className="side-drawer__backdrop" type="button" onClick={() => setSideDrawerOpen(false)} aria-label="点击外部关闭侧边栏" />
          <aside className="side-drawer" aria-label="侧边栏">
            <header>
              <div className="brand-copy"><strong>心魔</strong><span>工作台</span></div>
              <button className="icon-button" type="button" onClick={() => setSideDrawerOpen(false)} aria-label="关闭侧边栏"><X size={17} /></button>
            </header>
            <nav aria-label="管理入口">
              <button type="button" className={view === "inbox" ? "is-active" : ""} onClick={() => navigate("inbox")}>
                <Inbox size={18} />
                <span><strong>收件箱</strong><small>整理稍后处理的想法</small></span>
                <em>{dashboard.inboxItems?.length ?? 0}</em>
              </button>
              <button type="button" className={view === "settings" ? "is-active" : ""} onClick={() => openSettings("focus")}>
                <Settings size={18} />
                <span><strong>设置</strong><small>专注、监督与同步</small></span>
              </button>
            </nav>
          </aside>
        </div>
      )}

      {globalCaptureOpen && view !== "today" && (
        <div className="global-capture-bar">
          <QuickCapture
            busy={Boolean(busyAction)}
            run={run}
            autoFocus
            onCompleted={() => setGlobalCaptureOpen(false)}
            onCreateTask={() => {
              setGlobalCaptureOpen(false);
              setEditingTaskId(undefined);
              setCreatingTask(true);
            }}
          />
        </div>
      )}

      {error && <div className="error-banner">{error}</div>}
      {actionNotice && (
        <div className={`action-notice ${actionNotice.error ? "is-error" : ""}`} role={actionNotice.error ? "alert" : "status"} aria-live="polite">
          {actionNotice.error ? <CircleAlert size={14} aria-hidden="true" /> : <CheckCircle2 size={14} aria-hidden="true" />}
          <span>{actionNotice.message}</span>
          <button type="button" onClick={() => setActionNotice(undefined)} aria-label="关闭提示"><X size={13} /></button>
        </div>
      )}
      {deviationAlert && (
        <DeviationAlertBanner
          alert={deviationAlert}
          onReturnToTask={() => { navigate("today"); setDeviationAlert(undefined); }}
          onDismiss={() => setDeviationAlert(undefined)}
        />
      )}

      <div className="app-content">
        {view !== "settings" && view !== "execution" && view !== "inbox" && dashboard.companion && (
          <CompanionCard
            companion={dashboard.companion}
            compact={view === "today" && dashboard.focusSession.status !== "idle"}
            anchor={companionAnchor}
          />
        )}
        {view === "today" && <TodayView dashboard={dashboard} busy={Boolean(busyAction)} run={run} onOpenSettings={() => openSettings("focus")} onOpenTask={setEditingTaskId} onCreateTask={() => { setEditingTaskId(undefined); setCreatingTask(true); }} onOpenInbox={() => navigate("inbox")} onStartTask={startTask} onPause={pauseCurrent} onResume={resumeCurrent} onEnd={endCurrent} quickAddRequest={quickAddRequest} />}
        {view === "inbox" && <InboxView dashboard={dashboard} busy={Boolean(busyAction)} run={run} onClose={() => navigate("today")} onOpenTask={setEditingTaskId} />}
        {view === "execution" && <ExecutionView dashboard={dashboard} busy={Boolean(busyAction)} run={run} onOpenTask={setEditingTaskId} />}
        {view === "goals" && <GoalsView dashboard={dashboard} busy={Boolean(busyAction)} run={run} onOpenTask={setEditingTaskId} onStartTask={startTask} onPause={pauseCurrent} onResume={resumeCurrent} />}
        {view === "records" && <RecordsView dashboard={dashboard} busy={Boolean(busyAction)} run={run} onGoToday={() => navigate("today")} onPause={pauseCurrent} onResume={resumeCurrent} onEnd={endCurrent} />}
        {view === "settings" && <SettingsView dashboard={dashboard} refresh={refresh} initialGroup={settingsGroup} onBack={() => navigate(returnView)} />}
      </div>

      {view !== "settings" && <nav className="app-nav" aria-label="主导航">
        <button className={view === "today" || view === "inbox" ? "is-active" : ""} onClick={() => navigate("today")}><CalendarCheck size={18} /><span>今天</span></button>
        <button className={view === "execution" ? "is-active" : ""} onClick={() => navigate("execution")}><Columns3 size={18} /><span>执行</span></button>
        <button className={view === "goals" ? "is-active" : ""} onClick={() => navigate("goals")}><Target size={18} /><span>目标</span></button>
        <button className={view === "records" ? "is-active" : ""} onClick={() => navigate("records")}><History size={18} /><span>记录</span></button>
      </nav>}

      {editingTaskId && dashboard.tasks.find((task) => task.id === editingTaskId) && (
        <TaskEditor
          key={editingTaskId}
          task={dashboard.tasks.find((task) => task.id === editingTaskId)!}
          dashboard={dashboard}
          onClose={() => setEditingTaskId(undefined)}
          onSaved={async () => { setEditingTaskId(undefined); await refresh(); setActionNotice({ message: "任务已保存" }); }}
          onDeleted={async (task) => {
            setEditingTaskId(undefined);
            if (task.provider === "feishu") await run(`delete-feishu-task-${task.id}`, syncNow, "飞书任务已删除");
            else { await refresh(); setActionNotice({ message: "任务已删除" }); }
          }}
          onOpenExternal={(task) => {
            const target = taskExternalTarget(task);
            if (target) void run(
              `open-external-${task.id}`,
              () => openExternalUrl(target),
              task.externalUrl ? "已在飞书中打开" : "飞书未提供该任务的直达链接，已打开飞书任务",
            );
          }}
          onOpenCodex={(task) => {
            if (!task.aiSession && !task.codexThreadId) return;
            void run(
              `open-codex-${task.id}`,
              async () => offerAiLaunchCommand(await openAiTask(task), requestConfirmation),
            );
          }}
        />
      )}
      {creatingTask && (
        <TaskEditor
          key="new-task"
          task={emptyTaskDraft()}
          dashboard={dashboard}
          creating
          addToTodayOnCreate
          onClose={() => setCreatingTask(false)}
          onSaved={async () => { setCreatingTask(false); await refresh(); setActionNotice({ message: "任务已创建并加入今天" }); }}
          onDeleted={async () => undefined}
          onOpenExternal={() => undefined}
          onOpenCodex={(task) => {
            if (!task.aiSession && !task.codexThreadId) return;
            void run(`open-codex-${task.id}`, async () => offerAiLaunchCommand(await openAiTask(task), requestConfirmation));
          }}
        />
      )}
      {confirmation && (
        <ConfirmationDialog
          options={confirmation}
          busy={Boolean(busyAction)}
          onCancel={() => setConfirmation(undefined)}
          onConfirm={confirmCurrentAction}
        />
      )}
    </main>
    </ConfirmationContext.Provider>
  );
}

export default function App() {
  const isCaptureWindow = isTauri && getCurrentWindow().label === "capture-toast";
  const isPetWindow = isTauri
    ? getCurrentWindow().label === "pet"
    : new URLSearchParams(window.location.search).get("view") === "pet";
  const isDraftGallery = !isTauri && new URLSearchParams(window.location.search).get("draft") === "1";
  const isFloatingWindow = isCaptureWindow || isPetWindow;
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("capture-window-root", isFloatingWindow);
    document.body.classList.toggle("capture-window-root", isFloatingWindow);
    document.getElementById("root")?.classList.toggle("capture-window-root", isFloatingWindow);
    document.documentElement.classList.toggle("pet-window-root", isPetWindow);
    document.body.classList.toggle("pet-window-root", isPetWindow);
    document.getElementById("root")?.classList.toggle("pet-window-root", isPetWindow);
    return () => {
      document.documentElement.classList.remove("capture-window-root");
      document.body.classList.remove("capture-window-root");
      document.getElementById("root")?.classList.remove("capture-window-root");
      document.documentElement.classList.remove("pet-window-root");
      document.body.classList.remove("pet-window-root");
      document.getElementById("root")?.classList.remove("pet-window-root");
    };
  }, [isFloatingWindow, isPetWindow]);
  if (isDraftGallery) return <DraftGallery />;
  if (isPetWindow) return <PetWindow />;
  return isCaptureWindow ? <CaptureToast /> : <MainApp />;
}

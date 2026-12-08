import { useEffect, useRef, useState } from "react";
import { CalendarCheck, ChevronRight, Inbox as InboxIcon, ListTodo, Plus, ShieldCheck } from "lucide-react";
import {
  convertLegacyTimeEntry,
  endLegacyTimeEntry,
  openExternalUrl,
  syncNow,
  toggleTask,
} from "../lib/backend";
import { taskExternalTarget } from "../lib/external-links";
import { isFocusTaskMissing } from "../lib/focus-intent";
import { homeState, showsSupervisionResult } from "../lib/home-state";
import { supervisionCopy, supervisionResultCopy } from "../lib/supervision-copy";
import type { ActionRunner } from "../lib/actions";
import { useConfirmation } from "../components/Confirmation";
import { DailyCandidates } from "../components/DailyCandidates";
import { FocusCard } from "../components/FocusCard";
import { InboxView } from "../components/InboxDrawer";
import { LegacyTimeEntryBanner, isDuplicateLegacyTimer } from "../components/LegacyBanner";
import { QuickCapture, type QuickCaptureHandle } from "../components/QuickCapture";
import { TaskRow } from "../components/TaskRow";
import { DailyPlanEditor } from "../components/TaskEditor";
import type { DashboardState, DesktopTask } from "../types";

function DailyProgress({ dashboard }: { dashboard: DashboardState }) {
  const summary = dashboard.dailySummary;
  const progress = Math.round(summary.completionRate * 100);
  const remaining = Math.max(0, summary.planned - summary.completed);
  const message = summary.overdue > 0
    ? `${summary.overdue} 项已逾期，先处理最关键的一项`
    : remaining > 0 ? `还差 ${remaining} 项，保持节奏` : "今日计划已完成";
  return (
    <div className="day-summary" aria-label={`今日计划完成 ${progress}%`}>
      <span className="day-summary__main">
        <strong>今天</strong>
        <span className="day-summary__meter" aria-hidden="true"><i style={{ width: `${progress}%` }} /></span>
        <span className="day-summary__count">{summary.completed}/{summary.planned}</span>
        <CalendarCheck size={15} aria-hidden="true" />
      </span>
      {/* The planned/completed/tracked/streak matrix lived here and in the
          Records stats card. Records keeps it: Today needs the day's shape,
          not a readout the companion is explicitly told never to narrate. */}
      <span className={`day-summary__message ${summary.overdue > 0 ? "has-overdue" : ""}`}>
        {message}
      </span>
      {dashboard.dailyPlan?.note && <span className="day-summary__message">{dashboard.dailyPlan.note}</span>}
    </div>
  );
}

export function TodayView({ dashboard, busy, run, onOpenSettings, onOpenTask, onCreateTask = () => {}, onOpenInbox, onStartTask, onPause, onResume, onEnd, quickAddRequest }: {
  dashboard: DashboardState;
  busy: boolean;
  run: ActionRunner;
  onOpenSettings: () => void;
  onOpenTask: (id: string) => void;
  onCreateTask?: () => void;
  onOpenInbox?: () => void;
  onStartTask: (task: DesktopTask) => void;
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
  quickAddRequest?: number;
}) {
  const confirm = useConfirmation();
  const [localInboxOpen, setLocalInboxOpen] = useState(false);
  const [planEditorOpen, setPlanEditorOpen] = useState(false);
  const [completedOpen, setCompletedOpen] = useState(true);
  const quickCaptureRef = useRef<QuickCaptureHandle>(null);
  const inboxItems = dashboard.inboxItems ?? [];
  const activeTasks = dashboard.tasks.filter((task) => task.status !== "completed" && task.status !== "cancelled");
  const plannedIds = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
  const todayTasks = plannedIds.map((id) => dashboard.tasks.find((task) => task.id === id)).filter((task): task is DesktopTask => Boolean(task));
  const activeTodayTasks = todayTasks
    .filter((task) => task.status !== "completed" && task.status !== "cancelled")
    .sort((left, right) => {
      const rank = (task: DesktopTask) => task.workflowState === "awaiting_acceptance"
        ? 0
        : task.workflowState === "changes_requested" ? 1 : 2;
      const rankDelta = rank(left) - rank(right);
      if (rankDelta !== 0) return rankDelta;
      if (rank(left) < 2) {
        const leftContext = left.projectId ?? left.keyResultId ?? left.objectiveId ?? left.id;
        const rightContext = right.projectId ?? right.keyResultId ?? right.objectiveId ?? right.id;
        const contextDelta = leftContext.localeCompare(rightContext);
        if (contextDelta !== 0) return contextDelta;
      }
      return plannedIds.indexOf(left.id) - plannedIds.indexOf(right.id);
    });
  const endedTasks = todayTasks.filter((task) => task.status === "completed" || task.status === "cancelled");
  const completedTodayCount = endedTasks.filter((task) => task.status === "completed").length;
  const cancelledTodayCount = endedTasks.length - completedTodayCount;
  const previousEndedCount = useRef(endedTasks.length);
  const unplannedActiveTasks = activeTasks.filter((task) => !plannedIds.includes(task.id));
  const focusableTask = (task: DesktopTask) => {
    if (task.workflowState === "executing") return false;
    const runtime = dashboard.taskRuntimes?.find((item) => item.taskId === task.id);
    return !runtime
      || !["queued", "running", "waiting_approval", "waiting_input"].includes(runtime.state);
  };
  const focusableActiveTasks = activeTasks.filter(focusableTask);
  const focusableTodayTasks = activeTodayTasks.filter(focusableTask);
  const recommendation = dashboard.recommendations[0];
  const recommendedTask = focusableActiveTasks.find((task) => task.id === recommendation?.taskId);
  const fallbackTask = focusableTodayTasks[0] ?? recommendedTask ?? focusableActiveTasks[0];
  const focus = dashboard.focusSession;
  const focusTaskMissing = isFocusTaskMissing(focus, dashboard.tasks);
  const supervision = supervisionCopy(dashboard);
  const latestSupervisionResult = focus.id
    ? dashboard.activitySummaries.find((summary) => summary.focusSessionId === focus.id)
    : undefined;
  const pendingClassificationCount = dashboard.tasks.filter((task) => task.status !== "cancelled" && ["unclassified", "classifying", "needs_confirmation", "failed"].includes(task.classificationStatus)).length;
  const pendingAcceptanceCount = dashboard.tasks.filter((task) => task.workflowState === "awaiting_acceptance").length;
  const candidateCount = dashboard.dailyCandidates.length;
  const state = homeState(focus);
  const needsPlanning = activeTodayTasks.length === 0 && unplannedActiveTasks.length > 0;
  const planEntry = {
    label: needsPlanning ? "选择任务加入今天" : "安排今天",
    action: needsPlanning ? "选择" : "安排",
    detail: candidateCount > 0 || unplannedActiveTasks.length > 0 || pendingClassificationCount > 0 || pendingAcceptanceCount > 0
      ? [
          candidateCount > 0 ? `AI 建议 ${candidateCount}` : undefined,
          inboxItems.length > 0 ? `收件箱 ${inboxItems.length}` : undefined,
          `未加入今日 ${unplannedActiveTasks.length}`,
          pendingClassificationCount > 0 ? `待确认归属 ${pendingClassificationCount}` : undefined,
          pendingAcceptanceCount > 0 ? `待验收 ${pendingAcceptanceCount}` : undefined,
        ].filter(Boolean).join(" · ")
      : dashboard.tasks.length === 0
        ? "查看 AI 建议、编辑今日备注，或先添加第一项任务"
        : "查看 AI 建议、调整今日计划或清理任务",
  };

  // Supervision only produces a result inside a running session; outside one it
  // is a settings entry, so it drops to the end of the page instead of holding
  // a slot next to the timer.
  const supervisionPanel = (integrated = false) => (
    <section className={`${integrated ? "focus-supervision" : "card supervision-panel"} ${dashboard.supervision.enabled ? "is-active" : ""}`} aria-label="截屏监督状态">
      <button type="button" className="supervision-strip" onClick={onOpenSettings}>
        <ShieldCheck size={18} />
        <div><strong>{supervision.title}</strong><span>{supervision.detail}</span></div>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
      {showsSupervisionResult(state) && latestSupervisionResult && (
        <div className={`supervision-result status-${latestSupervisionResult.alignment}`} role="status" aria-live="polite">
          <div className="supervision-result__meta">
            <span>最近检查</span>
            <time>{new Date(latestSupervisionResult.capturedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time>
          </div>
          <strong>{supervisionResultCopy(latestSupervisionResult.alignment)}</strong>
          <p>{latestSupervisionResult.note ?? latestSupervisionResult.applications.join("、")}</p>
        </div>
      )}
    </section>
  );

  useEffect(() => {
    if (endedTasks.length > previousEndedCount.current) setCompletedOpen(true);
    previousEndedCount.current = endedTasks.length;
  }, [endedTasks.length]);

  const openTaskExternal = (task: DesktopTask) => {
    const target = taskExternalTarget(task);
    if (!target) return;
    void run(
      `open-external-${task.id}`,
      () => openExternalUrl(target),
      task.externalUrl ? "已在飞书中打开" : "飞书未提供该任务的直达链接，已打开飞书任务",
    );
  };

  const focusTaskAction = (task: DesktopTask) => {
    const isCurrent = focus.taskId === task.id && focus.status !== "idle";
    if (isCurrent && focus.status === "running") onPause();
    else if (isCurrent && focus.status === "paused") onResume();
    else onStartTask(task);
  };

  const toggleTaskAction = (task: DesktopTask, completed: boolean) => {
    const completingActive = completed && focus.taskId === task.id && focus.status !== "idle";
    const execute = () => void run(
      `${completed ? "complete" : "reopen"}-${task.id}`,
      async () => {
        await toggleTask(task.id, completed, task.revision, completingActive);
      },
      completed ? "任务已完成" : "任务已重开",
    );
    if (completingActive) {
      confirm({
        title: "完成任务并结束专注？",
        message: "已经记录的专注时间会保存，监督也会随本轮结束。",
        confirmLabel: "完成并结束",
        action: execute,
      });
    } else {
      execute();
    }
  };

  const activeFrogCount = activeTodayTasks.filter((task) => task.tier === "frog").length;

  const openInbox = () => {
    if (onOpenInbox) onOpenInbox();
    else setLocalInboxOpen(true);
  };

  if (localInboxOpen) {
    return (
      <InboxView
        dashboard={dashboard}
        busy={busy}
        run={run}
        onClose={() => setLocalInboxOpen(false)}
        onOpenTask={onOpenTask}
      />
    );
  }

  return (
    <>
      {dashboard.legacyTimeEntry && !isDuplicateLegacyTimer(dashboard.legacyTimeEntry, focus) && (
        <LegacyTimeEntryBanner
          entry={dashboard.legacyTimeEntry}
          focus={focus}
          busy={busy}
          onContinue={onResume}
          onConvert={() => void run("convert-legacy", convertLegacyTimeEntry, "已将这段计时转为专注")}
          onEnd={() => void run("end-legacy", endLegacyTimeEntry, "已保存并结束独立计时")}
        />
      )}

      {/* Planning puts the day first; a running session puts the session first. */}
      {state === "planning" && <div className="day-band"><DailyProgress dashboard={dashboard} /></div>}

      <FocusCard
        focus={focus}
        busy={busy}
        fallbackTask={fallbackTask}
        focusTaskMissing={focusTaskMissing}
        onStartTask={onStartTask}
        onPause={onPause}
        onResume={onResume}
        onEnd={onEnd}
        onNeedTask={() => quickCaptureRef.current?.focus()}
        supervisionSlot={state === "focusing" ? supervisionPanel(true) : undefined}
      />

      {state !== "planning" && <div className="day-band"><DailyProgress dashboard={dashboard} /></div>}

      <section className="card task-section" aria-labelledby="tasks-heading">
        <div className="section-heading">
          <h2 id="tasks-heading">今日任务</h2>
          <span className="count-label">{pendingAcceptanceCount > 0 ? `${pendingAcceptanceCount} 待验收 · ` : ""}{activeFrogCount > 0 ? `${activeFrogCount} 只青蛙 · ` : ""}{activeTodayTasks.length} 未完成</span>
        </div>
        <QuickCapture
          ref={quickCaptureRef}
          busy={busy}
          run={run}
          onCreateTask={onCreateTask}
          codexProjects={dashboard.codexProjects}
          focusRequest={quickAddRequest}
        />
        <div className="task-list">
          {activeTodayTasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              active={focus.taskId === task.id && focus.status !== "idle"}
              paused={focus.status === "paused"}
              planned={dashboard.dailySummary.plannedTaskIds.includes(task.id)}
              busy={busy}
              onOpen={onOpenTask}
              onFocus={focusTaskAction}
              onOpenExternal={openTaskExternal}
              onToggle={(item) => toggleTaskAction(item, true)}
            />
          ))}
          {activeTodayTasks.length === 0 && (
            <div className="empty-state">
              <strong>{unplannedActiveTasks.length > 0 ? "今天还没安排任务" : "今天还没有待执行任务"}</strong>
              <span>{unplannedActiveTasks.length > 0
                ? `待办池还有 ${unplannedActiveTasks.length} 项未完成任务，选好后即可开始。`
                : inboxItems.length > 0
                  ? "收件箱里已有想法，整理并确认后再加入今天。"
                  : "直接在上方添加任务，保存后会自动加入今天。"}</span>
            </div>
          )}
        </div>
        {endedTasks.length > 0 && (
          <details
            className="completed-group"
            open={completedOpen}
            onToggle={(event) => setCompletedOpen(event.currentTarget.open)}
          >
            <summary>
              今日已完成 {completedTodayCount}
              {cancelledTodayCount > 0 ? ` · 已取消 ${cancelledTodayCount}` : ""}
            </summary>
            {endedTasks.map((task) => (
              <TaskRow key={task.id} task={task} active={false} paused={false} planned={dashboard.dailySummary.plannedTaskIds.includes(task.id)} busy={busy} onOpen={onOpenTask} onFocus={focusTaskAction} onOpenExternal={openTaskExternal} onToggle={(item) => toggleTaskAction(item, false)} />
            ))}
          </details>
        )}
        <button
          className="task-pool-entry"
          type="button"
          onClick={() => setPlanEditorOpen(true)}
          aria-label={planEntry.label}
        >
          <ListTodo size={17} />
          <span>
            <strong>{planEntry.label}</strong>
            <small>{planEntry.detail}</small>
          </span>
          <span className="task-pool-entry__action">
            {candidateCount > 0 && <span className="task-pool-entry__badge">{candidateCount}</span>}
            {planEntry.action}<ChevronRight size={15} />
          </span>
        </button>
      </section>

      {state === "planning" && supervisionPanel()}

      {planEditorOpen && (
        <DailyPlanEditor
          dashboard={dashboard}
          candidatesSlot={<>
            <button type="button" className="plan-inbox-entry plan-create-task-entry" onClick={() => { setPlanEditorOpen(false); onCreateTask(); }}>
              <Plus size={16} /><span><strong>新建任务</strong><small>直接填写定义，保存后加入今天</small></span><ChevronRight size={15} />
            </button>
            {inboxItems.length > 0 && (
              <button type="button" className="plan-inbox-entry" onClick={() => { setPlanEditorOpen(false); openInbox(); }}>
                <InboxIcon size={16} /><span><strong>收件箱 {inboxItems.length}</strong><small>挑选想法，整理后加入今天</small></span><ChevronRight size={15} />
              </button>
            )}
            <DailyCandidates dashboard={dashboard} busy={busy} run={run} onOpenTask={onOpenTask} />
          </>}
          onClose={() => setPlanEditorOpen(false)}
          onSaved={async () => { setPlanEditorOpen(false); await run("save-task-manager", async () => undefined, "任务设置已保存"); }}
          onDeleted={async (task) => { await run(`task-manager-deleted-${task.id}`, task.provider === "feishu" ? syncNow : async () => undefined, task.provider === "feishu" ? "飞书任务已删除" : "任务已删除"); }}
          onStatusChanged={async (task, completed) => { await run(`${completed ? "task-manager-completed" : "task-manager-reopened"}-${task.id}`, async () => undefined, completed ? "任务已完成" : "任务已重开"); }}
        />
      )}
    </>
  );
}

export { DailyProgress };

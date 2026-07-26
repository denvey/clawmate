import { useEffect, useRef, useState } from "react";
import { CalendarCheck, Check, ChevronDown, ChevronRight, ListTodo, Pause, Play, Plus, RefreshCcw, ShieldCheck, Sparkles, Square } from "lucide-react";
import {
  acceptDailyCandidates,
  convertLegacyTimeEntry,
  createTask,
  dismissDailyCandidates,
  endLegacyTimeEntry,
  improveTaskDraft,
  openExternalUrl,
  refreshDailyCandidates,
  syncNow,
  toggleTask,
} from "../lib/backend";
import { taskExternalTarget } from "../lib/external-links";
import { formatTimer, formatTrackedTime } from "../lib/format";
import { supervisionCopy, supervisionResultCopy } from "../lib/supervision-copy";
import type { ActionRunner } from "../lib/actions";
import { useConfirmation } from "../components/Confirmation";
import { LegacyTimeEntryBanner, isDuplicateLegacyTimer } from "../components/LegacyBanner";
import { TaskRow } from "../components/TaskRow";
import { ProgressRing } from "../components/ProgressRing";
import { DailyPlanEditor } from "../components/TaskEditor";
import type { DashboardState, DesktopTask, TaskDraftImprovement } from "../types";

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
      <span className="day-summary__stats">
        <span><small>计划</small><strong>{summary.planned}</strong></span>
        <span><small>完成</small><strong>{summary.completed}</strong></span>
        <span><small>专注</small><strong>{formatTrackedTime(summary.trackedSeconds)}</strong></span>
        {dashboard.gamification && dashboard.gamification.currentStreak > 0 && (
          <span><small>连续</small><strong>{dashboard.gamification.currentStreak} 天</strong></span>
        )}
      </span>
      <span className={`day-summary__message ${summary.overdue > 0 ? "has-overdue" : ""}`}>
        {message}
      </span>
      {dashboard.dailyPlan?.note && <span className="day-summary__message">{dashboard.dailyPlan.note}</span>}
    </div>
  );
}

export function TodayView({ dashboard, busy, run, onOpenSettings, onOpenTask, onStartTask, onPause, onResume, onEnd }: {
  dashboard: DashboardState;
  busy: boolean;
  run: ActionRunner;
  onOpenSettings: () => void;
  onOpenTask: (id: string) => void;
  onStartTask: (task: DesktopTask) => void;
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
}) {
  const confirm = useConfirmation();
  const [newTask, setNewTask] = useState("");
  const [taskImprovement, setTaskImprovement] = useState<TaskDraftImprovement>();
  const [improvingTask, setImprovingTask] = useState(false);
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<Set<string>>(new Set());
  const [planEditorOpen, setPlanEditorOpen] = useState(false);
  const [completedOpen, setCompletedOpen] = useState(true);
  const newTaskInputRef = useRef<HTMLInputElement>(null);
  const activeTasks = dashboard.tasks.filter((task) => task.status !== "completed" && task.status !== "cancelled");
  const plannedIds = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
  const candidateIdsKey = dashboard.dailyCandidates.map((candidate) => candidate.id).sort().join("\u0000");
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
  const recommendation = dashboard.recommendations[0];
  const recommendedTask = activeTasks.find((task) => task.id === recommendation?.taskId);
  const fallbackTask = activeTodayTasks[0] ?? recommendedTask ?? activeTasks[0];
  const focus = dashboard.focusSession;
  const isBreak = focus.phase !== "focus";
  const focusTaskMissing = !isBreak
    && focus.status !== "idle"
    && Boolean(focus.taskId)
    && !dashboard.tasks.some((task) => task.id === focus.taskId);
  const supervision = supervisionCopy(dashboard);
  const latestSupervisionResult = focus.id
    ? dashboard.activitySummaries.find((summary) => summary.focusSessionId === focus.id)
    : undefined;
  const pendingClassificationCount = dashboard.tasks.filter((task) => task.status !== "cancelled" && ["unclassified", "classifying", "needs_confirmation", "failed"].includes(task.classificationStatus)).length;
  const pendingAcceptanceCount = dashboard.tasks.filter((task) => task.workflowState === "awaiting_acceptance").length;

  useEffect(() => {
    const availableIds = new Set(dashboard.dailyCandidates.map((candidate) => candidate.id));
    setSelectedCandidateIds((current) => {
      const next = new Set([...current].filter((id) => availableIds.has(id)));
      if (dashboard.dailyCandidates.length === 1 && next.size === 0) {
        next.add(dashboard.dailyCandidates[0].id);
      }
      if (next.size === current.size && [...next].every((id) => current.has(id))) return current;
      return next;
    });
  }, [candidateIdsKey]);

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

  const submitTask = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = newTask.trim();
    if (!title) return;
    const completed = await run(
      "create-task",
      () => createTask(title, { addToToday: true }),
      "任务已加入今日，目标路径将在后台归类",
    );
    if (completed) {
      setNewTask("");
      setTaskImprovement(undefined);
    }
  };

  const improveTask = async () => {
    const title = newTask.trim();
    if (!title || improvingTask) return;
    let improvement: TaskDraftImprovement | undefined;
    setImprovingTask(true);
    const completed = await run(
      "improve-task-draft",
      async () => { improvement = await improveTaskDraft(title); },
      "任务草稿已由 AI 完善",
    );
    setImprovingTask(false);
    if (!completed || !improvement) return;
    setNewTask(improvement.title);
    setTaskImprovement(improvement);
    window.requestAnimationFrame(() => newTaskInputRef.current?.focus());
  };

  const adoptBreakdown = async () => {
    const steps = taskImprovement?.suggestedSteps ?? [];
    if (steps.length < 2) return;
    const completed = await run(
      "create-task-breakdown",
      async () => {
        for (const step of steps) await createTask(step, { addToToday: true });
      },
      `已拆成 ${steps.length} 项今日任务，目标路径将在后台归类`,
    );
    if (completed) {
      setNewTask("");
      setTaskImprovement(undefined);
    }
  };

  const sessionProgress = focus.totalSeconds > 0
    ? Math.round((1 - focus.remainingSeconds / focus.totalSeconds) * 100)
    : 0;

  const activeFrogCount = activeTodayTasks.filter((task) => task.tier === "frog").length;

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

      <section className={`card focus-card status-${focus.status} ${isBreak ? "is-break" : ""}`} aria-labelledby="focus-heading">
        <DailyProgress dashboard={dashboard} />
        <div className="focus-status">
          <span id="focus-heading">{isBreak ? (focus.status === "running" ? "休息中" : focus.status === "paused" ? "休息已暂停" : "准备休息") : focus.status === "running" ? "专注中" : focus.status === "paused" ? "专注已暂停" : "准备专注"}</span>
          <i aria-hidden="true" />
          <span className={`phase phase-${focus.phase}`}>{isBreak ? (focus.phase === "long_break" ? "长休息" : "短休息") : "专注"}</span>
        </div>
        <div className="timer-line">
          <time>{formatTimer(focus.remainingSeconds)}</time>
          <ProgressRing progress={focus.status === "idle" && !isBreak ? 0 : sessionProgress} size={64} thickness={3} className="focus-ring">
            <button
              className="primary-icon focus-control"
              disabled={busy}
              onClick={() => {
                if (focus.status === "running") onPause();
                else if (focus.status === "paused" && focusTaskMissing) {
                  if (fallbackTask) onStartTask(fallbackTask);
                  else newTaskInputRef.current?.focus();
                }
                else if (focus.status === "paused" || isBreak) onResume();
                else if (fallbackTask) onStartTask(fallbackTask);
                else newTaskInputRef.current?.focus();
              }}
              aria-label={focus.status === "running"
                ? "暂停"
                : focus.status === "paused" && focusTaskMissing
                  ? fallbackTask ? "原任务已移除，开始推荐任务" : "原任务已移除，添加任务"
                  : focus.status === "paused"
                    ? "继续"
                    : isBreak ? "开始休息" : fallbackTask ? "开始推荐任务" : "添加任务"}
            >
              {focus.status === "running"
                ? <Pause size={22} fill="currentColor" />
                : !isBreak && focus.status === "idle" && !fallbackTask
                  ? <Plus size={22} />
                  : <Play size={22} fill="currentColor" />}
            </button>
          </ProgressRing>
        </div>
        <div className="focus-task">
          <strong>{isBreak
            ? "离开屏幕，活动一下"
            : focus.status !== "idle"
              ? focus.taskTitle ?? "原专注任务已移除"
              : fallbackTask?.title ?? "添加一项任务开始"}</strong>
          <span>{isBreak
            ? focus.status === "idle"
              ? "准备好后开始休息"
              : `本轮已休息 ${formatTrackedTime(focus.totalSeconds - focus.remainingSeconds)}`
            : focusTaskMissing
            ? "原任务已从任务列表移除，可结束本轮或开始下一项"
            : focus.status === "idle" && !isBreak
              ? `今日已完成 ${focus.completedFocusSessions} 个番茄`
              : `本轮已专注 ${formatTrackedTime(focus.elapsedSeconds)}`}</span>
        </div>
        {(focus.status !== "idle" || isBreak) && (
          <div className="focus-actions">
            <button className="focus-end-action" onClick={onEnd} disabled={busy}>
              <Square size={13} fill="currentColor" />
              <span>{isBreak ? "跳过休息" : "结束本轮"}</span>
            </button>
          </div>
        )}
      </section>

      <section className="card task-section" aria-labelledby="tasks-heading">
        <div className="section-heading"><h2 id="tasks-heading">今日任务</h2><span className="count-label">{pendingAcceptanceCount > 0 ? `${pendingAcceptanceCount} 待验收 · ` : ""}{activeFrogCount > 0 ? `${activeFrogCount} 只青蛙 · ` : ""}{activeTodayTasks.length} 未完成</span></div>
        <form className="quick-add" onSubmit={submitTask}>
          <Plus size={16} />
          <input
            ref={newTaskInputRef}
            value={newTask}
            onChange={(event) => {
              setNewTask(event.target.value);
              setTaskImprovement(undefined);
            }}
            placeholder="输入任务，可先让 AI 写清楚"
            aria-label="任务标题"
          />
          <button
            type="button"
            className={`quick-add-ai ${improvingTask ? "is-loading" : ""}`}
            onClick={() => void improveTask()}
            disabled={busy || improvingTask || !newTask.trim()}
            aria-label={improvingTask ? "AI 正在完善任务" : "AI 完善任务"}
            title="润色任务；任务过大时给出拆解建议"
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>{improvingTask ? "完善中" : "AI"}</span>
          </button>
          <button className="quick-add-submit" type="submit" disabled={busy || !newTask.trim()}>添加</button>
        </form>
        {taskImprovement && taskImprovement.suggestedSteps.length > 1 && (
          <div className="quick-add-assist" aria-live="polite">
            <div className="quick-add-assist__intro">
              <Sparkles size={14} aria-hidden="true" />
              <span>
                <strong>这项任务值得拆开</strong>
                <small>{taskImprovement.reason ?? "拆成独立动作后，更容易开始和验收。"}</small>
              </span>
            </div>
            <ol>
              {taskImprovement.suggestedSteps.map((step) => <li key={step}>{step}</li>)}
            </ol>
            <div className="quick-add-assist__actions">
              <button type="button" onClick={() => setTaskImprovement(undefined)} disabled={busy}>保留单项</button>
              <button type="button" className="is-primary" onClick={() => void adoptBreakdown()} disabled={busy}>
                拆成 {taskImprovement.suggestedSteps.length} 项
              </button>
            </div>
          </div>
        )}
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
          aria-label={activeTodayTasks.length === 0 && unplannedActiveTasks.length > 0 ? "选择任务加入今天" : "管理任务"}
        >
          <ListTodo size={17} />
          <span>
            <strong>{activeTodayTasks.length === 0 && unplannedActiveTasks.length > 0 ? "选择任务加入今天" : "管理任务"}</strong>
            <small>{unplannedActiveTasks.length > 0 || pendingClassificationCount > 0 || pendingAcceptanceCount > 0
              ? `未加入今日 ${unplannedActiveTasks.length} · 待确认归属 ${pendingClassificationCount} · 待验收 ${pendingAcceptanceCount}`
              : dashboard.tasks.length === 0
                ? "编辑今日计划备注，或先添加第一项任务"
                : "调整今日计划、查看历史或清理任务"}</small>
          </span>
          <span className="task-pool-entry__action">{activeTodayTasks.length === 0 && unplannedActiveTasks.length > 0 ? "选择" : "管理"}<ChevronRight size={15} /></span>
        </button>
      </section>

      {dashboard.dailyCandidates.length > 0 && (
        <details className="card candidate-section" open>
          <summary className="section-heading candidate-summary">
            <div><span className="section-kicker">由目标推导</span><h2 id="candidate-heading">AI 今日候选</h2></div>
            <span className="candidate-summary__tools">
              <button className="icon-button" onClick={(event) => { event.preventDefault(); void run("refresh-candidates", refreshDailyCandidates, "已请求更新今日候选"); }} disabled={busy} aria-label="更新 AI 今日候选"><RefreshCcw size={14} /></button>
              <ChevronDown size={15} aria-hidden="true" />
            </span>
          </summary>
          <div className="candidate-list">
            {dashboard.dailyCandidates.map((candidate) => {
              const task = candidate.taskId ? dashboard.tasks.find((item) => item.id === candidate.taskId) : undefined;
              const title = task?.title ?? candidate.proposedTitle ?? "未命名行动";
              const selected = selectedCandidateIds.has(candidate.id);
              const alreadyPlanned = Boolean(candidate.taskId && plannedIds.includes(candidate.taskId));
              return (
                <label className={`candidate-row ${selected ? "is-selected" : ""}`} key={candidate.id}>
                  <input type="checkbox" checked={selected} onChange={(event) => setSelectedCandidateIds((current) => {
                    const next = new Set(current); if (event.target.checked) next.add(candidate.id); else next.delete(candidate.id); return next;
                  })} />
                  <span><strong>{title}</strong><small>{candidate.kind === "new_action" ? "AI 建议的新行动 · 确认后才创建" : alreadyPlanned ? "已在今日 · 确认后移除候选" : "已有任务"} · {candidate.estimatedPomodoros ?? 1} 个番茄</small><p>{candidate.reason}</p></span>
                  {task && <button type="button" className="candidate-open" onClick={(event) => { event.preventDefault(); onOpenTask(task.id); }} aria-label={`打开任务 ${title}`}><ChevronRight size={16} /></button>}
                </label>
              );
            })}
            <div className="candidate-actions">
              <button type="button" className="text-button is-secondary" disabled={busy || selectedCandidateIds.size === 0} onClick={() => void run("dismiss-candidates", () => dismissDailyCandidates([...selectedCandidateIds]), "已移除所选候选").then((ok) => { if (ok) setSelectedCandidateIds(new Set()); })}>暂不考虑</button>
              <button type="button" className="save-task" disabled={busy || selectedCandidateIds.size === 0} onClick={() => void run("accept-candidates", () => acceptDailyCandidates([...selectedCandidateIds]), "已加入今日任务").then((ok) => { if (ok) setSelectedCandidateIds(new Set()); })}><Check size={16} />{selectedCandidateIds.size === 0 ? "先选择候选" : selectedCandidateIds.size > 1 ? `加入今日 ${selectedCandidateIds.size}` : "加入今日"}</button>
            </div>
          </div>
        </details>
      )}
      {dashboard.dailyCandidates.length === 0 && (
        <div className="candidate-hint">
          <span>还没有 AI 今日候选，连接后由规划助手生成。</span>
          <button className="text-button is-secondary" onClick={() => void run("refresh-candidates", refreshDailyCandidates, "已请求更新今日候选")} disabled={busy} aria-label="更新 AI 今日候选">生成候选</button>
        </div>
      )}

      <section className={`card supervision-panel ${dashboard.supervision.enabled ? "is-active" : ""}`} aria-label="截屏监督状态">
        <button type="button" className="supervision-strip" onClick={onOpenSettings}>
          <ShieldCheck size={18} />
          <div><strong>{supervision.title}</strong><span>{supervision.detail}</span></div>
          <ChevronRight size={15} aria-hidden="true" />
        </button>
        {latestSupervisionResult && (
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

      {planEditorOpen && (
        <DailyPlanEditor
          dashboard={dashboard}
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

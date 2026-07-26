import { useEffect, useState } from "react";
import { AlertTriangle, CalendarCheck, Check, ChevronDown, CircleCheck, Code2, Compass, Copy, ExternalLink, RotateCcw, Save, Trash2, X } from "lucide-react";
import { acceptTask, deleteTask, endFocusSession, endLegacyTimeEntry, toggleTask, updateDailyPlan, updateTask } from "../lib/backend";
import { dateInputToIso, dateInputValue, priorityLabel, taskTierMark } from "../lib/format";
import { taskExternalTarget } from "../lib/external-links";
import { useConfirmation } from "./Confirmation";
import { DatePickerField, NumberStepperField, SelectField } from "./FormControls";
import type { DashboardState, DesktopTask } from "../types";

export function DailyPlanEditor({ dashboard, onClose, onSaved, onDeleted, onStatusChanged }: {
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: (task: DesktopTask) => Promise<void>;
  onStatusChanged: (task: DesktopTask, completed: boolean) => Promise<void>;
}) {
  const confirm = useConfirmation();
  const initialTaskIds = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set(initialTaskIds));
  const [paths, setPaths] = useState<Record<string, string>>(() => Object.fromEntries(dashboard.tasks.map((task) => [
    task.id,
    task.projectId ? `project:${task.projectId}` : task.keyResultId ? `kr:${task.keyResultId}` : "",
  ])));
  const [note, setNote] = useState(dashboard.dailyPlan?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [removedTaskIds, setRemovedTaskIds] = useState<Set<string>>(() => new Set());
  const [statusOverrides, setStatusOverrides] = useState<Record<string, DesktopTask["status"]>>({});
  const availableTasks = dashboard.tasks
    .filter((task) => task.status !== "cancelled" && !removedTaskIds.has(task.id))
    .map((task) => statusOverrides[task.id] ? { ...task, status: statusOverrides[task.id] } : task);
  const activeTasks = availableTasks.filter((task) => task.status !== "completed");
  const completedPlanTasks = availableTasks.filter((task) => task.status === "completed" && initialTaskIds.includes(task.id));
  const historicalCompletedTasks = availableTasks.filter((task) => task.status === "completed" && !initialTaskIds.includes(task.id));
  const selectedActiveCount = activeTasks.filter((task) => selectedTaskIds.has(task.id)).length;
  const allActiveSelected = activeTasks.length > 0 && selectedActiveCount === activeTasks.length;
  const pendingClassification = (task: DesktopTask) => ["unclassified", "classifying", "needs_confirmation", "failed"].includes(task.classificationStatus);
  const currentPath = (task: DesktopTask) => task.projectId ? `project:${task.projectId}` : task.keyResultId ? `kr:${task.keyResultId}` : "";

  const toggleAllActive = () => {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      for (const task of activeTasks) {
        if (allActiveSelected) next.delete(task.id);
        else next.add(task.id);
      }
      return next;
    });
  };

  const taskOption = (task: DesktopTask, plannable = true) => {
    const selected = selectedTaskIds.has(task.id);
    const completed = task.status === "completed";
    const conflict = task.syncState === "conflict";
    const acceptanceRequired = Boolean(task.codexThreadId && !completed && task.workflowState !== "accepted");
    const status = completed ? "已完成" : task.status === "in_progress" ? "进行中" : "待办";
    const provider = task.provider === "feishu"
      ? "飞书"
      : task.provider === "local" && task.externalUrl
        ? "本地 + 飞书"
        : task.provider === "local" ? "本地" : task.provider;
    const tierMark = taskTierMark(task.tier);
    const inputId = `plan-task-${task.id}`;
    return (
      <div key={task.id} className={`plan-task-option ${selected ? "is-selected" : ""} ${completed ? "is-completed" : ""}`}>
        <span className="plan-task-check-slot">
          {plannable ? (
            <input
              id={inputId}
              type="checkbox"
              checked={selected}
              disabled={busy}
              aria-label={`${selected ? "从今日移除" : "加入今日"} ${task.title}`}
              onChange={(event) => {
                setSelectedTaskIds((current) => {
                  const next = new Set(current);
                  if (event.target.checked) next.add(task.id);
                  else next.delete(task.id);
                  return next;
                });
              }}
            />
          ) : <Check size={15} aria-hidden="true" />}
        </span>
        <div className="plan-task-option__main">
          {plannable
            ? <label className="plan-task-title" htmlFor={inputId} title={task.title}>
                {tierMark && <span className="task-tier-mark" aria-hidden="true">{tierMark}</span>}
                {task.title}
              </label>
            : <strong title={task.title}>
                {tierMark && <span className="task-tier-mark" aria-hidden="true">{tierMark}</span>}
                {task.title}
              </strong>}
          <small><span className={`task-status-copy status-${task.status}`}>{status}</span> · {priorityLabel(task.priority)} · {provider}</small>
          {pendingClassification(task) && (
            conflict
              ? <small className="plan-task-conflict"><AlertTriangle size={12} />同步冲突，目标归属暂不可修改；仍可删除任务</small>
              : <div className="path-select plan-task-path">
                <select
                  value={paths[task.id] ?? ""}
                  disabled={busy}
                  aria-label={`目标归属 ${task.title}`}
                  onChange={(event) => setPaths((current) => ({ ...current, [task.id]: event.target.value }))}
                >
                  <option value="">目标归属：暂不确认</option>
                  <optgroup label="项目">
                    {dashboard.projects.map((project) => <option key={project.id} value={`project:${project.id}`}>{project.title}</option>)}
                  </optgroup>
                  <optgroup label="KR 下独立行动">
                    {dashboard.goals.flatMap((goal) => goal.keyResults.map((kr) => <option key={kr.id} value={`kr:${kr.id}`}>{goal.title} / {kr.title}</option>))}
                  </optgroup>
                </select>
                <ChevronDown size={14} aria-hidden="true" />
              </div>
          )}
        </div>
        <div className="plan-task-option__actions">
          <span className={`plan-task-state ${completed ? "is-completed" : selected ? "is-selected" : ""}`} aria-hidden="true">
            {completed && <Check size={13} />}
            {completed ? "已完成" : selected ? "已加入今日" : "未加入"}
          </span>
          <button
            type="button"
            className={`plan-task-status-action ${completed ? "is-completed" : ""}`}
            onClick={() => changeTaskStatus(task, !completed)}
            disabled={busy || acceptanceRequired}
            aria-label={acceptanceRequired ? `${task.title} 需要先完成人工验收` : `${completed ? "重新打开任务" : "标记任务已完成"} ${task.title}`}
            title={acceptanceRequired ? "打开任务，确认人工验收后完成" : completed ? "重新打开任务" : "标记任务已完成"}
          >
            {completed ? <RotateCcw size={15} /> : <CircleCheck size={15} />}
          </button>
          <button
            type="button"
            className="plan-task-delete"
            onClick={() => remove(task)}
            disabled={busy}
            aria-label={`${task.provider === "feishu" ? "删除飞书任务" : "删除任务"} ${task.title}`}
            title={task.provider === "feishu" ? "删除飞书任务" : "删除任务"}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
    );
  };

  const applyTaskStatus = async (task: DesktopTask, completed: boolean) => {
    setBusy(true);
    setError(undefined);
    try {
      const completingActiveFocus = completed
        && dashboard.focusSession.taskId === task.id
        && dashboard.focusSession.status !== "idle";
      await toggleTask(task.id, completed, task.revision, completingActiveFocus);
      setStatusOverrides((current) => ({ ...current, [task.id]: completed ? "completed" : "todo" }));
      await onStatusChanged(task, completed);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const changeTaskStatus = (task: DesktopTask, completed: boolean) => {
    const completingActiveFocus = completed
      && dashboard.focusSession.taskId === task.id
      && dashboard.focusSession.status !== "idle";
    if (completingActiveFocus) {
      confirm({
        title: "完成任务并结束专注？",
        message: "已经记录的专注时间会保存，监督也会随本轮结束。",
        confirmLabel: "完成并结束",
        action: () => applyTaskStatus(task, completed),
      });
      return;
    }
    void applyTaskStatus(task, completed);
  };

  const remove = (task: DesktopTask) => {
    const deletesFeishuTask = task.provider === "feishu";
    const deletesLinkedTask = task.linkedProvider === "feishu";
    const stopsFocus = dashboard.focusSession.taskId === task.id && dashboard.focusSession.status !== "idle";
    const stopsLegacyTimer = dashboard.legacyTimeEntry?.taskId === task.id;
    const timerNote = stopsFocus || stopsLegacyTimer
      ? " 当前任务正在计时；删除前会先结束计时，已经记录的时间会保留。"
      : "";
    const executeDelete = async (scope: "local" | "feishu" | "all") => {
      setBusy(true);
      setError(undefined);
      try {
        if (stopsFocus) await endFocusSession("cancelled");
        if (stopsLegacyTimer) await endLegacyTimeEntry();
        await deleteTask(task.id, scope);
        setRemovedTaskIds((current) => new Set(current).add(task.id));
        setSelectedTaskIds((current) => {
          const next = new Set(current);
          next.delete(task.id);
          return next;
        });
        await onDeleted(task);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setBusy(false);
      }
    };
    confirm({
      title: deletesLinkedTask ? "选择关联任务的删除范围" : deletesFeishuTask ? "永久删除飞书任务？" : "删除任务？",
      message: deletesLinkedTask
        ? `“${task.title}”在心魔和飞书各有一份关联记录。请选择只删除一端，或两端都永久删除。${timerNote}`
        : deletesFeishuTask
        ? `“${task.title}”将从飞书和心魔中永久删除，此操作不可撤销。${timerNote}`
        : `“${task.title}”将从心魔任务列表中删除。${timerNote}`,
      confirmLabel: deletesLinkedTask ? "选择范围" : deletesFeishuTask ? "删除飞书任务" : "删除任务",
      destructive: true,
      action: () => executeDelete(deletesFeishuTask ? "feishu" : "local"),
      choices: deletesLinkedTask ? [
        { label: "仅删除心魔副本", destructive: true, action: () => executeDelete("local") },
        { label: "仅删除飞书副本", destructive: true, action: () => executeDelete("feishu") },
        { label: "两端都删除", destructive: true, action: () => executeDelete("all") },
      ] : undefined,
    });
  };

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !busy) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onClose]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const pathUpdates = availableTasks.filter((task) => pendingClassification(task)
        && Boolean(paths[task.id])
        && paths[task.id] !== currentPath(task));
      for (const task of pathUpdates) {
        const [kind, id] = paths[task.id].split(":", 2);
        const project = kind === "project" ? dashboard.projects.find((item) => item.id === id) : undefined;
        const keyResultId = project?.primaryKeyResultId ?? (kind === "kr" ? id : undefined);
        const keyResult = dashboard.goals.flatMap((goal) => goal.keyResults).find((item) => item.id === keyResultId);
        await updateTask(task.id, {
          expectedRevision: task.revision,
          title: task.title,
          description: task.description,
          priority: task.priority,
          dueAt: task.dueAt,
          estimatedPomodoros: task.estimatedPomodoros,
          objectiveId: keyResult?.objectiveId,
          keyResultId,
          projectId: project?.id,
        });
      }
      const orderedTaskIds = availableTasks
        .filter((task) => selectedTaskIds.has(task.id))
        .map((task) => task.id);
      await updateDailyPlan(orderedTaskIds, note.trim() || undefined);
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="task-editor-backdrop">
      <section className="task-editor daily-plan-editor" role="dialog" aria-modal="true" aria-labelledby="daily-plan-title">
        <header className="task-editor__header">
          <div>
            <span className="section-kicker">任务与执行</span>
            <h2 id="daily-plan-title">管理任务</h2>
          </div>
          <button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭任务管理" title="关闭">
            <X size={18} />
          </button>
        </header>
        <form onSubmit={save} aria-describedby="daily-plan-help">
          <p className="daily-plan-help" id="daily-plan-help">
            <CalendarCheck size={16} aria-hidden="true" />
            <span><strong>在一处处理任务</strong><small>勾选加入今天；完成、目标归属和删除都在对应任务行内处理。</small></span>
          </p>
          <section className="plan-task-panel" aria-labelledby="active-task-pool-title">
            <header className="plan-task-panel__header">
              <span><strong id="active-task-pool-title">未完成任务</strong><small>待办池 {activeTasks.length} 项 · 今日已选 {selectedActiveCount} 项</small></span>
              {activeTasks.length > 0 && (
                <button type="button" className="plan-task-bulk" onClick={toggleAllActive} disabled={busy}>
                  {allActiveSelected ? "清空未完成" : "全部加入"}
                </button>
              )}
            </header>
            <div className="plan-task-list" aria-label="未完成任务待办池">
              {activeTasks.map((task) => taskOption(task))}
              {activeTasks.length === 0 && <div className="empty-state compact">待办池为空，可回到今日页添加任务。</div>}
            </div>
          </section>
          {completedPlanTasks.length > 0 && (
            <section className="plan-task-panel completed-plan-panel" aria-labelledby="completed-today-title">
              <header className="plan-task-panel__header">
                <span><strong id="completed-today-title">今日已完成</strong><small>保留后计入今日完成进度</small></span>
              </header>
              <div className="plan-task-list" aria-label="今日已完成任务">
                {completedPlanTasks.map((task) => taskOption(task))}
              </div>
            </section>
          )}
          {historicalCompletedTasks.length > 0 && (
            <details className="plan-history">
              <summary>
                <span><strong>历史已完成</strong><small>{historicalCompletedTasks.length} 项，可查看归属或清理</small></span>
                <ChevronDown size={15} aria-hidden="true" />
              </summary>
              <div className="plan-task-list" aria-label="历史已完成任务">
                {historicalCompletedTasks.map((task) => taskOption(task, false))}
              </div>
            </details>
          )}
          <label className="editor-field">
            <span>今日备注</span>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} />
          </label>
          {error && <div className="editor-error" role="alert">{error}</div>}
          <footer className="task-editor__actions">
            <span className="selected-count" aria-live="polite">今日计划已选 {selectedTaskIds.size} 项</span>
            <button type="submit" className="save-task" disabled={busy}>
              <Save size={16} />
              <span>{busy ? "保存中" : "保存更改"}</span>
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export function ClassificationReview({ dashboard, onClose, onSaved, onDeleted }: {
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: (task: DesktopTask) => Promise<void>;
}) {
  const confirm = useConfirmation();
  const pending = dashboard.tasks.filter((task) => ["unclassified", "classifying", "needs_confirmation", "failed"].includes(task.classificationStatus));
  const [paths, setPaths] = useState<Record<string, string>>(() => Object.fromEntries(pending.map((task) => [task.id, task.projectId ? `project:${task.projectId}` : task.keyResultId ? `kr:${task.keyResultId}` : ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !busy) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onClose]);

  const selectedCount = Object.values(paths).filter(Boolean).length;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    const chosen = pending.filter((task) => paths[task.id]);
    if (chosen.length === 0) {
      setError("请至少为一项任务选择目标路径");
      setBusy(false);
      return;
    }
    // Save each task independently so one conflicting task can't block the
    // rest — Promise.all would reject the whole batch on a single failure.
    const results = await Promise.allSettled(chosen.map((task) => {
      const [kind, id] = paths[task.id].split(":", 2);
      const project = kind === "project" ? dashboard.projects.find((item) => item.id === id) : undefined;
      const keyResultId = project?.primaryKeyResultId ?? (kind === "kr" ? id : undefined);
      const keyResult = dashboard.goals.flatMap((goal) => goal.keyResults).find((item) => item.id === keyResultId);
      return updateTask(task.id, {
        expectedRevision: task.revision,
        title: task.title, description: task.description, priority: task.priority, dueAt: task.dueAt,
        estimatedPomodoros: task.estimatedPomodoros, objectiveId: keyResult?.objectiveId,
        keyResultId, projectId: project?.id,
      });
    }));
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length > 0) {
      const succeeded = chosen.length - failed.length;
      const reason = (failed[0] as PromiseRejectedResult).reason;
      const detail = reason instanceof Error ? reason.message : String(reason);
      setError(succeeded > 0
        ? `已确认 ${succeeded} 项，${failed.length} 项失败：${detail}`
        : detail);
      setBusy(false);
      if (succeeded > 0) await onSaved();
      return;
    }
    await onSaved();
  };

  const isConflict = (task: DesktopTask) => task.syncState === "conflict";
  const remove = (task: DesktopTask) => {
    const deletesFeishuTask = task.provider === "feishu";
    const deletesLinkedTask = task.linkedProvider === "feishu";
    const executeDelete = async (scope: "local" | "feishu" | "all") => {
      setBusy(true);
      setError(undefined);
      try {
        await deleteTask(task.id, scope);
        await onDeleted(task);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setBusy(false);
      }
    };
    confirm({
      title: deletesLinkedTask ? "选择关联任务的删除范围" : deletesFeishuTask ? "永久删除飞书任务？" : "删除任务？",
      message: deletesLinkedTask
        ? `“${task.title}”在心魔和飞书各有一份关联记录。请选择只删除一端，或两端都永久删除。`
        : deletesFeishuTask
        ? `“${task.title}”将从飞书和心魔中永久删除，此操作不可撤销。`
        : `“${task.title}”将从心魔任务列表中删除。`,
      confirmLabel: deletesLinkedTask ? "选择范围" : deletesFeishuTask ? "删除飞书任务" : "删除任务",
      destructive: true,
      action: () => executeDelete(deletesFeishuTask ? "feishu" : "local"),
      choices: deletesLinkedTask ? [
        { label: "仅删除心魔副本", destructive: true, action: () => executeDelete("local") },
        { label: "仅删除飞书副本", destructive: true, action: () => executeDelete("feishu") },
        { label: "两端都删除", destructive: true, action: () => executeDelete("all") },
      ] : undefined,
    });
  };

  return <div className="task-editor-backdrop">
    <section className="task-editor classification-review" role="dialog" aria-modal="true" aria-labelledby="classification-review-title">
      <header className="task-editor__header">
        <div><span className="section-kicker">执行路径</span><h2 id="classification-review-title">确认任务归属</h2></div>
        <button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭归类确认"><X size={18} /></button>
      </header>
      <form onSubmit={save}>
        <div className="classification-review-list">
          {pending.map((task) => {
            const conflict = isConflict(task);
            const chosen = Boolean(paths[task.id]);
            return (
              <div key={task.id} className={`classification-row ${chosen ? "is-chosen" : ""} ${conflict ? "is-conflict" : ""}`}>
                <div className="classification-row__main">
                  <strong title={task.title}>{task.title}</strong>
                  {conflict
                    ? <small className="classification-row__conflict"><AlertTriangle size={12} />同步冲突，请先在设置中逐条处理</small>
                    : <small>{task.classificationReason ?? "AI 尚未给出可靠路径"}</small>}
                </div>
                <div className="classification-row__actions">
                  <div className="path-select">
                    <select
                      value={paths[task.id] ?? ""}
                      disabled={conflict || busy}
                      onChange={(event) => setPaths((current) => ({ ...current, [task.id]: event.target.value }))}
                    >
                      <option value="">暂不确认</option>
                      <optgroup label="项目">
                        {dashboard.projects.map((project) => <option key={project.id} value={`project:${project.id}`}>{project.title}</option>)}
                      </optgroup>
                      <optgroup label="KR 下独立行动">
                        {dashboard.goals.flatMap((goal) => goal.keyResults.map((kr) => <option key={kr.id} value={`kr:${kr.id}`}>{goal.title} / {kr.title}</option>))}
                      </optgroup>
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </div>
                  <button type="button" className="icon-button delete-task classification-row__delete" onClick={() => remove(task)} disabled={busy} aria-label={`${task.provider === "feishu" ? "删除飞书任务" : "删除任务"} ${task.title}`} title={task.provider === "feishu" ? "删除飞书任务" : "删除任务"}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </div>
            );
          })}
          {pending.length === 0 && <div className="empty-state">所有任务都已归类，无需确认。</div>}
        </div>
        {error && <div className="editor-error" role="alert">{error}</div>}
        <footer className="task-editor__actions">
          <span className="selected-count">已选择 {selectedCount} 项</span>
          <button type="submit" className="save-task" disabled={busy || selectedCount === 0}>
            <Check size={16} />
            <span>{busy ? "确认中" : "确认所选"}</span>
          </button>
        </footer>
      </form>
    </section>
  </div>;
}

const workflowCopy: Record<NonNullable<DesktopTask["workflowState"]>, string> = {
  defining: "定义需求与验收标准",
  ready: "已就绪，等待执行",
  executing: "Codex 执行中",
  awaiting_acceptance: "等待人工验收",
  changes_requested: "验收退回，等待返工",
  accepted: "已通过验收",
};

export function TaskEditor({ task, dashboard, onClose, onSaved, onDeleted, onOpenExternal, onOpenCodex }: {
  task: DesktopTask;
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: (task: DesktopTask) => Promise<void>;
  onDeleted: (task: DesktopTask) => Promise<void>;
  onOpenExternal: (task: DesktopTask) => void;
  onOpenCodex: (task: DesktopTask) => void;
}) {
  const confirm = useConfirmation();
  const [title, setTitle] = useState(task.title);
  const [dueAt, setDueAt] = useState(dateInputValue(task.dueAt));
  const [estimatedPomodoros, setEstimatedPomodoros] = useState(
    task.estimatedPomodoros ? String(task.estimatedPomodoros) : "",
  );
  const [objectiveId, setObjectiveId] = useState(task.objectiveId ?? "");
  const [keyResultId, setKeyResultId] = useState(task.keyResultId ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [taskIdCopied, setTaskIdCopied] = useState(false);
  const [acceptanceNote, setAcceptanceNote] = useState(task.acceptanceNote ?? "");
  const [baseRevision] = useState(task.revision);
  const repairAcceptance = task.workflowState === "accepted" && task.status !== "completed";
  const alreadyAcceptedAndCompleted = task.workflowState === "accepted" && task.status === "completed";
  const canAccept = task.status !== "cancelled"
    && !alreadyAcceptedAndCompleted
    && Boolean(task.codexThreadId || task.workflowState || task.originType === "migration");
  const manualAcceptance = task.workflowState !== "awaiting_acceptance" && !repairAcceptance;
  const recordsManualAcceptance = repairAcceptance
    ? task.acceptanceSource !== "workflow" || !task.codexThreadId
    : manualAcceptance;
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !busy) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onClose]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      setError("任务标题不能为空");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const saved = await updateTask(task.id, {
        expectedRevision: baseRevision,
        title: normalizedTitle,
        description: task.description,
        priority: task.priority,
        dueAt: dateInputToIso(dueAt),
        estimatedPomodoros: estimatedPomodoros ? Number(estimatedPomodoros) : undefined,
        objectiveId: objectiveId || undefined,
        keyResultId: keyResultId || undefined,
        projectId: projectId || undefined,
      });
      await onSaved(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    const deletesFeishuTask = task.provider === "feishu";
    const deletesLinkedTask = task.linkedProvider === "feishu";
    const executeDelete = async (scope: "local" | "feishu" | "all") => {
      setBusy(true);
      setError(undefined);
      try {
        await deleteTask(task.id, scope);
        await onDeleted(task);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        setBusy(false);
      }
    };
    confirm({
      title: deletesLinkedTask ? "选择关联任务的删除范围" : deletesFeishuTask ? "永久删除飞书任务？" : "删除任务？",
      message: deletesLinkedTask
        ? `“${task.title}”在心魔和飞书各有一份关联记录。请选择只删除一端，或两端都永久删除。`
        : deletesFeishuTask
        ? `“${task.title}”将从飞书和心魔中永久删除，此操作不可撤销。`
        : `“${task.title}”将从心魔任务列表中删除。`,
      confirmLabel: deletesLinkedTask ? "选择范围" : deletesFeishuTask ? "删除飞书任务" : "删除任务",
      destructive: true,
      action: () => executeDelete(deletesFeishuTask ? "feishu" : "local"),
      choices: deletesLinkedTask ? [
        { label: "仅删除心魔副本", destructive: true, action: () => executeDelete("local") },
        { label: "仅删除飞书副本", destructive: true, action: () => executeDelete("feishu") },
        { label: "两端都删除", destructive: true, action: () => executeDelete("all") },
      ] : undefined,
    });
  };

  const copyTaskId = async () => {
    try {
      await navigator.clipboard.writeText(task.id);
      setTaskIdCopied(true);
    } catch {
      setError("无法自动复制，请手动选择 taskId");
    }
  };

  const accept = () => {
    const finishingActiveFocus = dashboard.focusSession.taskId === task.id
      && dashboard.focusSession.status !== "idle";
    const focusSuffix = finishingActiveFocus ? " 当前专注也会同时结束并保存。" : "";
    confirm({
      title: repairAcceptance ? "修复验收完成状态？" : manualAcceptance ? "确认人工验收并完成？" : "确认验收通过并完成？",
      message: repairAcceptance
        ? `任务已有验收记录，但完成状态未同步。此操作只补齐完成状态，不会追加重复验收记录。${focusSuffix}`
        : manualAcceptance
        ? `这会补录真实的人工验收，直接将原任务标记为已验收和已完成；不会伪造 Codex 执行阶段或测试证据。${focusSuffix}`
        : `请确认你已经按验收标准检查并通过。原任务会标记为已验收和已完成。${focusSuffix}`,
      confirmLabel: repairAcceptance ? "修复并完成" : manualAcceptance ? "确认人工验收并完成" : "确认验收并完成",
      action: async () => {
        setBusy(true);
        setError(undefined);
        try {
          const accepted = await acceptTask(
            task.id,
            acceptanceNote,
            recordsManualAcceptance,
            task.revision,
            finishingActiveFocus,
          );
          await onSaved(accepted);
        } catch (reason) {
          setError(reason instanceof Error ? reason.message : String(reason));
        } finally {
          setBusy(false);
        }
      },
    });
  };

  return (
    <div className="task-editor-backdrop">
      <section className="task-editor" role="dialog" aria-modal="true" aria-labelledby="task-editor-title">
        <header className="task-editor__header">
          <div>
            <span className="section-kicker">任务详情</span>
            <h2 id="task-editor-title">编辑任务</h2>
          </div>
          <div className="task-editor__header-actions">
            {task.codexThreadId && (
              <button className="text-button codex-detail-link" onClick={() => onOpenCodex(task)} disabled={busy}>
                <Code2 size={14} />
                <span>返回 Codex</span>
              </button>
            )}
            {taskExternalTarget(task) && (
              <button className="text-button external-detail-link" onClick={() => onOpenExternal(task)} disabled={busy}>
                <ExternalLink size={14} />
                <span>{task.externalUrl ? "在飞书中打开" : "打开飞书任务"}</span>
              </button>
            )}
            <button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭任务编辑" title="关闭">
              <X size={18} />
            </button>
          </div>
        </header>
        <form onSubmit={save}>
          <div className="codex-binding-row">
            <span><strong>心魔 taskId</strong><small>{task.codexThreadId ? "已关联 Codex 主任务" : "复制到新 Codex 任务以建立关联"}</small></span>
            <code title={task.id}>{task.id}</code>
            <button type="button" className="text-button" onClick={() => void copyTaskId()} disabled={busy} aria-label="复制心魔 taskId">
              <Copy size={14} />{taskIdCopied ? "已复制" : "复制"}
            </button>
          </div>
          <label className="editor-field">
            <span>标题</span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={500} autoFocus />
          </label>
          <div className="editor-field-pair">
            <DatePickerField label="截止日期" value={dueAt} onValueChange={setDueAt} disabled={busy} />
            <NumberStepperField
              label="预计番茄"
              value={estimatedPomodoros}
              onValueChange={setEstimatedPomodoros}
              min={1}
              max={100}
              placeholder="未估算"
              disabled={busy}
            />
          </div>
          <div className="editor-field-pair">
            <SelectField
              label="项目"
              value={projectId}
              disabled={busy}
              groups={[{
                options: [
                  { value: "", label: "不属于项目" },
                  ...dashboard.projects.map((project) => ({ value: project.id, label: project.title })),
                ],
              }]}
              onValueChange={(nextProjectId) => {
                setProjectId(nextProjectId);
                const project = dashboard.projects.find((item) => item.id === nextProjectId);
                if (!project) return;
                setKeyResultId(project.primaryKeyResultId);
                const keyResult = dashboard.goals
                  .flatMap((objective) => objective.keyResults)
                  .find((item) => item.id === project.primaryKeyResultId);
                if (keyResult) setObjectiveId(keyResult.objectiveId);
              }}
            />
            <SelectField
              label="目标路径"
              value={keyResultId}
              disabled={busy}
              groups={[
                { options: [{ value: "", label: "待确认" }] },
                ...dashboard.goals.map((objective) => ({
                  label: objective.title,
                  options: objective.keyResults.map((keyResult) => ({
                    value: keyResult.id,
                    label: keyResult.title,
                    displayLabel: `${objective.title} / ${keyResult.title}`,
                  })),
                })),
              ]}
              onValueChange={(nextKeyResultId) => {
                setKeyResultId(nextKeyResultId);
                setProjectId("");
                const keyResult = dashboard.goals
                  .flatMap((objective) => objective.keyResults)
                  .find((item) => item.id === nextKeyResultId);
                setObjectiveId(keyResult?.objectiveId ?? "");
              }}
            />
          </div>
          <div className={`classification-note status-${task.classificationStatus}`}>
            <Compass size={15} /><span>{task.classificationStatus === "classified" ? "目标路径已确认" : task.classificationStatus === "classifying" ? "AI 正在归类" : task.classificationStatus === "failed" ? "AI 归类暂时失败，可手动选择" : "请选择对应的 KR 或项目"}{task.classificationReason ? ` · ${task.classificationReason}` : ""}</span>
          </div>
          {task.workflowState && (
            <section className={`codex-workflow-card state-${task.workflowState}`} aria-label="Codex 执行状态">
              <header><Code2 size={16} /><strong>{workflowCopy[task.workflowState]}</strong></header>
              {(task.acceptanceCriteria ?? []).length > 0 && (
                <div><span>人工验收标准</span><ol>{task.acceptanceCriteria?.map((item) => <li key={item}>{item}</li>)}</ol></div>
              )}
              {(task.acceptanceEvidence ?? []).length > 0 && (
                <div><span>AI 交付证据</span><ul>{task.acceptanceEvidence?.map((item) => <li key={item}>{item}</li>)}</ul></div>
              )}
              {task.reviewNote && <p><strong>验收反馈：</strong>{task.reviewNote}</p>}
            </section>
          )}
          {canAccept && (
            <section className="manual-acceptance" aria-label={manualAcceptance ? "人工验收补录" : "人工验收"}>
              <label className="editor-field">
                <span>验收说明（可选）</span>
                <textarea
                  value={acceptanceNote}
                  onChange={(event) => setAcceptanceNote(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="记录实际检查内容或历史验收背景"
                  disabled={busy}
                />
              </label>
              <button type="button" className="accept-task" onClick={accept} disabled={busy}>
                <CircleCheck size={16} />
                {repairAcceptance ? "修复验收完成状态" : manualAcceptance ? "确认人工验收并完成" : "确认验收并完成"}
              </button>
            </section>
          )}
          {error && <div className="editor-error" role="alert">{error}</div>}
          <footer className="task-editor__actions">
            <button type="button" className="icon-button delete-task" onClick={remove} disabled={busy} aria-label={task.provider === "feishu" ? "删除飞书任务" : "删除任务"} title={task.provider === "feishu" ? "删除飞书任务" : "删除任务"}>
              <Trash2 size={17} />
            </button>
            <button type="submit" className="save-task" disabled={busy || !title.trim()}>
              <Save size={16} />
              <span>{busy ? "保存中" : "保存"}</span>
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

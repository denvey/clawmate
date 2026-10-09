import { taskAiSession, aiProviderLabel } from "../lib/execution-board";
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, CalendarCheck, Check, ChevronDown, CircleCheck, Code2, Compass, Copy, ExternalLink, FolderPlus, Image as ImageIcon, Link2, ListChecks, Play, Plus, RotateCcw, Save, Search, Sparkles, Trash2, X } from "lucide-react";
import { acceptTask, createTask, deleteTask, endFocusSession, endLegacyTimeEntry, improveTaskDraft, openCodexPlanning, openClaudeTask, pickAndRegisterCodexProject, saveCodexTaskDefinition, startCodexTask, taskAttachmentPreviewUrl, toggleTask, updateDailyPlan, updateTask } from "../lib/backend";
import { dateInputToIso, dateInputToStartIso, dateInputValue, priorityLabel, taskTierMark } from "../lib/format";
import { taskExternalTarget } from "../lib/external-links";
import { useConfirmation, offerAiLaunchCommand } from "./Confirmation";
import { DatePickerField, NumberStepperField, SelectField } from "./FormControls";
import type { CodexProject, DashboardState, DesktopTask, TaskDraftImprovement } from "../types";

export function DailyPlanEditor({ dashboard, onClose, onSaved, onDeleted, onStatusChanged, candidatesSlot }: {
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDeleted: (task: DesktopTask) => Promise<void>;
  onStatusChanged: (task: DesktopTask, completed: boolean) => Promise<void>;
  /** AI suggestions, rendered as the drawer's first section. */
  candidatesSlot?: ReactNode;
}) {
  const confirm = useConfirmation();
  const initialTaskIds = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set(initialTaskIds));
  const plannedIds = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
  const plannedIdsKey = plannedIds.join("\0");

  // Accepting an AI suggestion adds tasks to today while this drawer is open.
  // Without merging them in, the local selection would still hold the older
  // plan and saving would silently drop what was just accepted. Merge only —
  // never remove — so an external change cannot undo the user's own unchecking.
  useEffect(() => {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      let changed = false;
      for (const id of plannedIds) {
        if (!next.has(id)) {
          next.add(id);
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [plannedIdsKey]);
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
    const acceptanceRequired = Boolean(taskAiSession(task) && !completed && task.workflowState !== "accepted");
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
          plannedStartAt: task.plannedStartAt,
          plannedEndAt: task.plannedEndAt,
          blockedByTaskIds: task.blockedByTaskIds,
          relatedTaskIds: task.relatedTaskIds,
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
            <h2 id="daily-plan-title">安排今天</h2>
          </div>
          <button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭任务管理" title="关闭">
            <X size={18} />
          </button>
        </header>
        <form onSubmit={save} aria-describedby="daily-plan-help">
          <p className="daily-plan-help" id="daily-plan-help">
            <CalendarCheck size={16} aria-hidden="true" />
            <span><strong>在一处安排今天</strong><small>先看 AI 建议，再从待办池勾选加入今天；完成、目标归属和删除都在对应任务行内处理。</small></span>
          </p>
          {candidatesSlot}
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
        plannedStartAt: task.plannedStartAt, plannedEndAt: task.plannedEndAt,
        blockedByTaskIds: task.blockedByTaskIds, relatedTaskIds: task.relatedTaskIds,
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
  executing: "AI 执行中",
  awaiting_acceptance: "等待人工验收",
  changes_requested: "验收退回，等待返工",
  accepted: "已通过验收",
};

function TaskLinkPicker({
  label,
  hint,
  addLabel,
  tasks,
  value,
  conflictingValue,
  busy,
  onValueChange,
}: {
  label: string;
  hint: string;
  addLabel: string;
  tasks: DesktopTask[];
  value: Set<string>;
  conflictingValue: Set<string>;
  busy: boolean;
  onValueChange: (value: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const selectedTasks = tasks.filter((item) => value.has(item.id));
  const visibleTasks = normalizedQuery
    ? tasks.filter((item) => item.title.toLocaleLowerCase("zh-CN").includes(normalizedQuery))
    : tasks;
  const setChecked = (taskId: string, checked: boolean) => {
    const next = new Set(value);
    if (checked) next.add(taskId);
    else next.delete(taskId);
    onValueChange(next);
  };

  return (
    <fieldset className={`task-link-picker ${open ? "is-open" : ""}`}>
      <legend><span>{label}</span><small>{hint}</small></legend>
      <div className="task-link-picker__summary">
        <div className="task-link-chips">
          {selectedTasks.length > 0
            ? selectedTasks.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="task-link-chip"
                  disabled={busy}
                  onClick={() => setChecked(item.id, false)}
                  aria-label={`移除${label} ${item.title}`}
                  title={item.title}
                >
                  <span>{item.title}</span><X size={11} aria-hidden="true" />
                </button>
              ))
            : <span className="task-link-empty">未设置</span>}
        </div>
        <button
          type="button"
          className="task-link-add"
          aria-expanded={open}
          disabled={busy || tasks.length === 0}
          onClick={() => setOpen((current) => !current)}
        >
          <Plus size={13} aria-hidden="true" />{open ? "收起" : addLabel}
        </button>
      </div>
      {open && (
        <div className="task-link-picker__panel">
          <label className="task-link-search">
            <Search size={13} aria-hidden="true" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`搜索${label}`}
              aria-label={`搜索${label}`}
              autoFocus
            />
          </label>
          <div className="task-link-options">
            {visibleTasks.map((item) => {
              const checked = value.has(item.id);
              const conflicting = conflictingValue.has(item.id);
              const optionDisabled = busy || (!checked && conflicting);
              return (
                <label key={item.id} className={conflicting && !checked ? "is-disabled" : ""} title={item.title}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={optionDisabled}
                    onChange={(event) => setChecked(item.id, event.target.checked)}
                  />
                  <span>{item.title}</span>
                </label>
              );
            })}
            {visibleTasks.length === 0 && <span className="task-link-empty">没有匹配的任务</span>}
          </div>
        </div>
      )}
    </fieldset>
  );
}

export function TaskEditor({
  task,
  dashboard,
  creating = false,
  addToTodayOnCreate = false,
  onClose,
  onSaved,
  onDeleted,
  onOpenExternal,
  onOpenCodex,
  onPickCodexProject = pickAndRegisterCodexProject,
}: {
  task: DesktopTask;
  dashboard: DashboardState;
  creating?: boolean;
  addToTodayOnCreate?: boolean;
  onClose: () => void;
  onSaved: (task: DesktopTask) => Promise<void>;
  onDeleted: (task: DesktopTask) => Promise<void>;
  onOpenExternal: (task: DesktopTask) => void;
  onOpenCodex: (task: DesktopTask) => void;
  onPickCodexProject?: () => Promise<CodexProject | undefined>;
}) {
  const confirm = useConfirmation();
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description ?? "");
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(() => (
    (task.acceptanceCriteria ?? []).length > 0 ? [...task.acceptanceCriteria!] : [""]
  ));
  const [priority, setPriority] = useState(() => (
    Number.isInteger(task.priority) && task.priority >= 0 && task.priority <= 3 ? task.priority : 1
  ));
  const [dueAt, setDueAt] = useState(dateInputValue(task.dueAt));
  const [plannedStartAt, setPlannedStartAt] = useState(dateInputValue(task.plannedStartAt));
  const [plannedEndAt, setPlannedEndAt] = useState(dateInputValue(task.plannedEndAt));
  const [blockedByTaskIds, setBlockedByTaskIds] = useState(() => new Set(task.blockedByTaskIds ?? []));
  const [relatedTaskIds, setRelatedTaskIds] = useState(() => new Set(task.relatedTaskIds ?? []));
  const [estimatedPomodoros, setEstimatedPomodoros] = useState(
    task.estimatedPomodoros ? String(task.estimatedPomodoros) : "",
  );
  const [objectiveId, setObjectiveId] = useState(task.objectiveId ?? "");
  const [keyResultId, setKeyResultId] = useState(task.keyResultId ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [codexProjects, setCodexProjects] = useState(dashboard.codexProjects ?? []);
  const [codexProjectId, setCodexProjectId] = useState(task.codexProjectId ?? "");
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<"save" | "ready" | "planning" | "start" | "ai">();
  const [error, setError] = useState<string>();
  const [aiNote, setAiNote] = useState<string>();
  const [aiPreview, setAiPreview] = useState<TaskDraftImprovement>();
  const [advancedOpen, setAdvancedOpen] = useState(() => Boolean(
    task.plannedStartAt || task.plannedEndAt
    || (task.blockedByTaskIds ?? []).length > 0
    || (task.relatedTaskIds ?? []).length > 0
    || task.projectId || task.keyResultId,
  ));
  const [codexOpen, setCodexOpen] = useState(() => Boolean(taskAiSession(task) || task.codexProjectId));
  const [aiProvider, setAiProvider] = useState(() => taskAiSession(task)?.provider ?? "codex");
  const aiBinding = taskAiSession(task);
  const [taskIdCopied, setTaskIdCopied] = useState(false);
  const [acceptanceNote, setAcceptanceNote] = useState(task.acceptanceNote ?? "");
  const [baseRevision] = useState(task.revision);
  const repairAcceptance = task.workflowState === "accepted" && task.status !== "completed";
  const alreadyAcceptedAndCompleted = task.workflowState === "accepted" && task.status === "completed";
  const canAccept = task.status !== "cancelled"
    && !alreadyAcceptedAndCompleted
    && Boolean(taskAiSession(task) || task.workflowState || task.originType === "migration");
  const manualAcceptance = task.workflowState !== "awaiting_acceptance" && !repairAcceptance;
  const recordsManualAcceptance = repairAcceptance
    ? task.acceptanceSource !== "workflow" || !taskAiSession(task)
    : manualAcceptance;
  const codexProjectLocked = Boolean(taskAiSession(task) && task.codexProjectId);
  const controlledActive = (dashboard.taskRuntimes ?? []).some((runtime) => runtime.taskId === task.id && runtime.source !== "hooks" && aiBinding?.provider !== "claude-code" && ["queued", "running", "waiting_input", "waiting_approval"].includes(runtime.state));
  const selectedCodexProject = codexProjects.find((project) => project.id === codexProjectId);
  const selectedProject = dashboard.projects.find((project) => project.id === projectId);
  const selectedKeyResult = dashboard.goals
    .flatMap((objective) => objective.keyResults)
    .find((keyResult) => keyResult.id === keyResultId);
  const selectedObjective = dashboard.goals.find((objective) => objective.id === selectedKeyResult?.objectiveId);
  const selectedPathLabel = selectedKeyResult
    ? `${selectedObjective?.title ?? "目标"} / ${selectedKeyResult.title}`
    : undefined;
  const taskAssignmentValue = projectId
    ? `project:${projectId}`
    : keyResultId
      ? `kr:${keyResultId}`
      : "";
  const availableLinkTasks = dashboard.tasks.filter((item) => item.id !== task.id && item.status !== "cancelled");
  const linkCount = blockedByTaskIds.size + relatedTaskIds.size;
  const planningSummary = plannedStartAt || plannedEndAt
    ? `${plannedStartAt || "开始待定"} → ${plannedEndAt || "完成待定"}`
    : "未排期";
  const alignmentSummary = selectedProject?.title ?? (selectedKeyResult ? "已选择目标路径" : "目标待确认");
  const advancedSummary = `${planningSummary} · ${alignmentSummary}${linkCount > 0 ? ` · ${linkCount} 项关联` : ""}`;
  const plannedAfterDue = Boolean(dueAt && plannedEndAt && plannedEndAt > dueAt);
  const normalizedCriteria = [...new Set(acceptanceCriteria.map((item) => item.trim()).filter(Boolean))];
  const hasDefinitionContent = Boolean(description.trim() || normalizedCriteria.length > 0);
  const definitionLocked = task.workflowState === "executing"
    || task.workflowState === "awaiting_acceptance"
    || task.workflowState === "accepted";
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !busy) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onClose]);

  const persist = async (intent: "save" | "ready" | "planning" | "start") => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      setError("任务标题不能为空");
      return undefined;
    }
    if (plannedStartAt && plannedEndAt && plannedEndAt < plannedStartAt) {
      setError("计划完成日期不能早于计划开始日期");
      return undefined;
    }
    if ((intent === "ready" || intent === "start") && normalizedCriteria.length === 0) {
      setError("保存为待执行前，至少添加一条验收标准");
      return undefined;
    }
    if ((intent === "planning" || intent === "start") && !codexProjectId && aiBinding?.provider !== "claude-code") {
      setCodexOpen(true);
      setError("请先选择 AI 工作目录");
      return undefined;
    }
    setBusy(true);
    setBusyAction(intent);
    setError(undefined);
    let createdTaskId: string | undefined;
    let initializedCreatedTask = false;
    try {
      const taskUpdate = (expectedRevision: number) => ({
        expectedRevision,
        title: normalizedTitle,
        description,
        priority,
        dueAt: dateInputToIso(dueAt),
        plannedStartAt: dateInputToStartIso(plannedStartAt) ?? "",
        plannedEndAt: dateInputToIso(plannedEndAt) ?? "",
        blockedByTaskIds: [...blockedByTaskIds],
        relatedTaskIds: [...relatedTaskIds],
        estimatedPomodoros: estimatedPomodoros ? Number(estimatedPomodoros) : undefined,
        objectiveId: objectiveId || undefined,
        keyResultId: keyResultId || undefined,
        projectId: projectId || undefined,
        codexProjectId: aiBinding?.provider === "claude-code" ? null : codexProjectId || null,
      });
      let saved: DesktopTask;
      if (creating) {
        saved = await createTask(normalizedTitle, {
          projectId: projectId || undefined,
          keyResultId: keyResultId || undefined,
          addToToday: addToTodayOnCreate,
        });
        createdTaskId = saved.id;
        saved = await updateTask(saved.id, taskUpdate(saved.revision));
        initializedCreatedTask = true;
      } else {
        saved = await updateTask(task.id, taskUpdate(baseRevision));
      }
      const originalCriteria = [...new Set((task.acceptanceCriteria ?? []).map((item) => item.trim()).filter(Boolean))];
      const definitionChanged = JSON.stringify(originalCriteria) !== JSON.stringify(normalizedCriteria);
      if (definitionChanged || intent === "ready" || intent === "start") {
        saved = await saveCodexTaskDefinition(
          saved.id,
          saved.revision,
          normalizedCriteria,
          intent === "ready" || intent === "start",
        );
      }
      if (intent === "planning") {
        if (aiProvider === "claude-code") { const launch = await openClaudeTask(saved, "planning"); saved = launch.task; offerAiLaunchCommand(launch, confirm); }
        else await openCodexPlanning(saved.id);
      } else if (intent === "start") {
        if (aiProvider === "claude-code") { const launch = await openClaudeTask(saved, "execution"); saved = launch.task; offerAiLaunchCommand(launch, confirm); }
        else saved = await startCodexTask(saved.id, saved.revision);
      }
      await onSaved(saved);
      return saved;
    } catch (reason) {
      if (createdTaskId && !initializedCreatedTask) {
        try { await deleteTask(createdTaskId, "local"); } catch { /* Best-effort rollback of an incomplete draft. */ }
      }
      setError(reason instanceof Error ? reason.message : String(reason));
      return undefined;
    } finally {
      setBusy(false);
      setBusyAction(undefined);
    }
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    await persist("save");
  };

  const clearAiSuggestion = () => {
    setAiPreview(undefined);
    setAiNote(undefined);
  };

  const applyAiImprovement = (improvement: TaskDraftImprovement, mode: "fill" | "optimize") => {
    setTitle(improvement.title);
    setDescription(improvement.description);
    setAcceptanceCriteria(improvement.acceptanceCriteria.length > 0 ? [...improvement.acceptanceCriteria] : [""]);
    setAiPreview(undefined);
    setAiNote(improvement.reason ?? (mode === "fill"
      ? "AI 已补齐任务说明和验收标准，请确认后再保存或开始执行。"
      : "AI 优化建议已应用，请确认后再保存或开始执行。"));
  };

  const improveDefinition = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      setError("请先填写任务标题");
      return;
    }
    setBusy(true);
    setBusyAction("ai");
    setError(undefined);
    setAiNote(undefined);
    setAiPreview(undefined);
    try {
      const isReoptimization = hasDefinitionContent;
      const improvement = await improveTaskDraft({
        title: normalizedTitle,
        description: description.trim() || undefined,
        acceptanceCriteria: normalizedCriteria,
      });
      if (isReoptimization) {
        setAiPreview(improvement);
        setAiNote(improvement.reason ?? "AI 已基于当前内容生成优化建议，确认后才会替换。");
      } else {
        applyAiImprovement(improvement, "fill");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
      setBusyAction(undefined);
    }
  };

  const addCodexProject = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const project = await onPickCodexProject();
      if (!project) return;
      setCodexProjects((current) => current.some((item) => item.id === project.id)
        ? current.map((item) => item.id === project.id ? project : item)
        : [...current, project]);
      setCodexProjectId(project.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const changeTaskAssignment = (assignment: string) => {
    if (assignment.startsWith("project:")) {
      const nextProjectId = assignment.slice("project:".length);
      const project = dashboard.projects.find((item) => item.id === nextProjectId);
      const keyResult = dashboard.goals
        .flatMap((objective) => objective.keyResults)
        .find((item) => item.id === project?.primaryKeyResultId);
      setProjectId(project?.id ?? "");
      setKeyResultId(keyResult?.id ?? "");
      setObjectiveId(keyResult?.objectiveId ?? "");
      return;
    }
    if (assignment.startsWith("kr:")) {
      const nextKeyResultId = assignment.slice("kr:".length);
      const keyResult = dashboard.goals
        .flatMap((objective) => objective.keyResults)
        .find((item) => item.id === nextKeyResultId);
      setProjectId("");
      setKeyResultId(keyResult?.id ?? "");
      setObjectiveId(keyResult?.objectiveId ?? "");
      return;
    }
    setProjectId("");
    setKeyResultId("");
    setObjectiveId("");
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
        ? `这会补录真实的人工验收，直接将原任务标记为已验收和已完成；不会伪造 AI 执行阶段或测试证据。${focusSuffix}`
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
            <span className="section-kicker">{creating ? "今日任务" : "任务详情"}</span>
            <h2 id="task-editor-title">{creating ? "新建任务" : "编辑任务"}</h2>
          </div>
          <div className="task-editor__header-actions">
            {aiBinding && !controlledActive && (
              <button className="text-button codex-detail-link" onClick={() => onOpenCodex(task)} disabled={busy}>
                <Code2 size={14} />
                <span>返回 {aiProviderLabel(task)}</span>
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
          <label className="editor-field">
            <span>标题</span>
            <input value={title} onChange={(event) => {
              setTitle(event.target.value);
              clearAiSuggestion();
            }} maxLength={500} autoFocus />
          </label>
          {(task.attachments ?? []).length > 0 && (
            <section className="task-attachments" aria-label="任务图片附件">
              <header><ImageIcon size={14} /><strong>参考截图</strong><small>{task.attachments!.length} 张</small></header>
              <div>
                {task.attachments!.map((attachment, index) => (
                  <figure key={attachment.id}>
                    <img src={taskAttachmentPreviewUrl(attachment)} alt={`任务参考截图 ${index + 1}`} />
                    <figcaption>{attachment.fileName ?? `截图 ${index + 1}`}</figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}
          <fieldset className="editor-field priority-field">
            <legend>优先级</legend>
            <div className="priority-segment">
              {([
                { value: 1, label: "普通" },
                { value: 2, label: "中" },
                { value: 3, label: "高" },
              ]).map((option) => {
                const active = option.value === 1 ? priority <= 1 : priority === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    className={active ? "is-active" : ""}
                    aria-label={`${option.label}优先级`}
                    aria-pressed={active}
                    disabled={busy}
                    onClick={() => setPriority(option.value)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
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
          <section className="task-definition" aria-labelledby="task-definition-title">
            <header className="task-definition__header">
              <span>
                <strong id="task-definition-title">执行定义</strong>
                <small>说明做什么，并写下完成后如何判断。</small>
              </span>
              {!definitionLocked && (
                <button type="button" className="text-button task-definition__ai" onClick={() => void improveDefinition()} disabled={busy || !title.trim()}>
                  <Sparkles size={14} />{busyAction === "ai"
                    ? hasDefinitionContent ? "优化中" : "补齐中"
                    : hasDefinitionContent ? "AI 再优化" : "AI 补齐"}
                </button>
              )}
            </header>
            <label className="editor-field">
              <span>任务说明</span>
              <textarea
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value);
                  clearAiSuggestion();
                }}
                rows={4}
                maxLength={5_000}
                placeholder="补充范围、背景、约束和期望结果；暂时不清楚也可以去 Codex 规划。"
                disabled={busy || definitionLocked}
              />
            </label>
            <div className="acceptance-definition" role="group" aria-labelledby="acceptance-definition-title">
              <div className="acceptance-definition__heading">
                <span>
                  <strong id="acceptance-definition-title">验收标准</strong>
                  <small>至少一条可观察、可核对的结果，才能进入待执行。</small>
                </span>
                {!definitionLocked && (
                  <button type="button" className="text-button" onClick={() => {
                    setAcceptanceCriteria((current) => [...current, ""]);
                    clearAiSuggestion();
                  }} disabled={busy || acceptanceCriteria.length >= 20}>
                    <Plus size={13} />添加标准
                  </button>
                )}
              </div>
              <div className="acceptance-definition__list">
                {acceptanceCriteria.map((criterion, index) => (
                  <div className="acceptance-definition__item" key={index}>
                    <span aria-hidden="true">{index + 1}</span>
                    <input
                      aria-label={`验收标准 ${index + 1}`}
                      value={criterion}
                      onChange={(event) => {
                        setAcceptanceCriteria((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item));
                        clearAiSuggestion();
                      }}
                      maxLength={500}
                      placeholder="例如：保存后可从执行看板启动，并打开绑定的 Codex 会话"
                      disabled={busy || definitionLocked}
                    />
                    {!definitionLocked && (
                      <button
                        type="button"
                        className="icon-button acceptance-definition__remove"
                        aria-label={`删除验收标准 ${index + 1}`}
                        title="删除这条标准"
                        disabled={busy}
                        onClick={() => {
                          setAcceptanceCriteria((current) => current.length === 1 ? [""] : current.filter((_, itemIndex) => itemIndex !== index));
                          clearAiSuggestion();
                        }}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            {aiNote && <p className="task-definition__ai-note"><Sparkles size={13} />{aiNote}</p>}
            {aiPreview && (
              <section className="task-definition__ai-preview" aria-label="AI 优化预览">
                <header>
                  <span>
                    <strong>AI 优化建议</strong>
                    <small>以下是完整替换稿；确认前不会修改当前内容。</small>
                  </span>
                </header>
                <div className="task-definition__ai-diff">
                  <div>
                    <strong>标题</strong>
                    <p><small>当前</small>{title}</p>
                    <p className="is-suggested"><small>建议</small>{aiPreview.title}</p>
                  </div>
                  <div>
                    <strong>任务说明</strong>
                    <p><small>当前</small>{description.trim() || "尚未填写"}</p>
                    <p className="is-suggested"><small>建议</small>{aiPreview.description}</p>
                  </div>
                  <div>
                    <strong>验收标准</strong>
                    <div className="task-definition__criteria-diff">
                      <span><small>当前</small>{normalizedCriteria.length > 0
                        ? <ol>{normalizedCriteria.map((criterion) => <li key={criterion}>{criterion}</li>)}</ol>
                        : <em>尚未填写</em>}</span>
                      <span className="is-suggested"><small>建议</small><ol>{aiPreview.acceptanceCriteria.map((criterion) => <li key={criterion}>{criterion}</li>)}</ol></span>
                    </div>
                  </div>
                </div>
                <footer>
                  <button type="button" className="text-button" onClick={() => {
                    setAiPreview(undefined);
                    setAiNote("已保留当前内容，你可以继续编辑或重新生成。");
                  }}>暂不采用</button>
                  <button type="button" className="ready-task" onClick={() => applyAiImprovement(aiPreview, "optimize")}>应用优化</button>
                </footer>
              </section>
            )}
          </section>
          <details
            className="codex-settings"
            open={codexOpen}
            onToggle={(event) => setCodexOpen(event.currentTarget.open)}
          >
            <summary>
              <Code2 size={15} aria-hidden="true" />
              <span>
                <strong>AI 工作台</strong>
                <small>{aiBinding?.provider === "claude-code" ? "已关联 Claude Code，恢复原会话" : selectedCodexProject?.name ?? (aiBinding ? "已关联会话，待确认工作目录" : "可先规划，再从同一会话执行")}</small>
              </span>
            </summary>
            <div className="codex-settings__body">
              <SelectField label="AI 工具" value={aiProvider} disabled={busy || Boolean(aiBinding)} groups={[{ options: [{ value: "codex", label: "Codex" }, { value: "claude-code", label: "Claude Code" }] }]} onValueChange={(value) => setAiProvider(value as "codex" | "claude-code")} />
              {aiBinding?.provider === "claude-code" ? <small className="codex-project-picker__hint">恢复时沿用钩子记录的原工作目录；无法确认目录时会显示终端命令，请在原工作目录运行。看板显示最近一次观测，恢复前请确认原会话的当前活动。</small> : <>
              <div className="codex-project-picker__controls">
                <SelectField
                  key={`${codexProjectId}:${codexProjects.map((project) => project.id).join(",")}`}
                  label="AI 工作目录"
                  value={codexProjectId}
                  disabled={busy || codexProjectLocked}
                  groups={[{
                    options: [
                      { value: "", label: "启动前再选择工作目录" },
                      ...codexProjects.map((project) => ({ value: project.id, label: project.name })),
                    ],
                  }]}
                  onValueChange={setCodexProjectId}
                />
                <button
                  type="button"
                  className="text-button codex-project-add"
                  onClick={() => void addCodexProject()}
                  disabled={busy || codexProjectLocked}
                >
                  <FolderPlus size={14} />选择文件夹
                </button>
              </div>
              {codexProjectLocked
                ? <small className="codex-project-picker__hint">已绑定 Codex 会话，工作目录已锁定；如需更换仓库，请新建会话或显式重绑。</small>
                : task.codexThreadId && !task.codexProjectId
                  ? <small className="codex-project-picker__hint">这是旧版已绑定会话，请先补选原会话所在工作目录。</small>
                  : selectedCodexProject
                    ? <small className="codex-project-picker__hint" title={selectedCodexProject.workspacePath}>{selectedCodexProject.workspacePath}</small>
                    : <small className="codex-project-picker__hint is-warning">未选择工作目录时仍可保存任务，但不能启动新的 AI 会话。</small>}
              </>}
              {!creating && <div className="codex-binding-row">
                <span><strong>心魔 taskId</strong><small>{aiBinding ? `已关联 ${aiProviderLabel(task)} 主会话` : "复制后可用于建立关联"}</small></span>
                <code title={task.id}>{task.id}</code>
                <button type="button" className="text-button" onClick={() => void copyTaskId()} disabled={busy} aria-label="复制心魔 taskId">
                  <Copy size={14} />{taskIdCopied ? "已复制" : "复制"}
                </button>
              </div>}
              <div className="codex-workbench-actions">
                <p>规划与执行复用同一条 AI 主会话。外部会话需安装钩子才能显示运行状态，规划和交付通过心魔 MCP 写回。</p>
                <div>
                  <button type="button" className="codex-plan-task" onClick={() => void persist("planning")} disabled={busy || (!codexProjectId && aiBinding?.provider !== "claude-code") || definitionLocked}>
                    <ListChecks size={15} />{busyAction === "planning" ? "正在打开 AI" : aiBinding ? `回 ${aiProviderLabel(task)} 继续规划` : `去 ${aiProvider === "claude-code" ? "Claude Code" : "Codex"} 规划`}
                  </button>
                  <button type="button" className="codex-start-task" onClick={() => void persist("start")} disabled={busy || (!codexProjectId && aiBinding?.provider !== "claude-code") || normalizedCriteria.length === 0 || definitionLocked}>
                    <Play size={15} />{busyAction === "start" ? "正在启动" : aiBinding ? "保存并继续执行" : `保存并开始 ${aiProvider === "claude-code" ? "Claude Code" : "Codex"}`}
                  </button>
                </div>
              </div>
            </div>
          </details>
          <details
            className="editor-advanced"
            open={advancedOpen}
            onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
          >
            <summary>
              <Link2 size={15} aria-hidden="true" />
              <span><strong>排期与任务归属</strong><small>{advancedSummary}</small></span>
            </summary>
            <div className="editor-advanced__body">
              <section className="task-planning-fields" aria-labelledby="task-planning-title">
                <div className="task-planning-heading">
                  <span><strong id="task-planning-title">执行排期</strong><small>计划时间用于看板和甘特图，截止日期仍表示最晚完成时间。</small></span>
                </div>
                <div className="editor-field-pair">
                  <DatePickerField label="计划开始" value={plannedStartAt} onValueChange={setPlannedStartAt} disabled={busy} />
                  <DatePickerField label="计划完成" value={plannedEndAt} onValueChange={setPlannedEndAt} disabled={busy} />
                </div>
                {plannedAfterDue && (
                  <div className="planning-warning" role="status">
                    <AlertTriangle size={14} aria-hidden="true" />计划完成晚于截止日期，任务将按当前计划逾期。
                  </div>
                )}
                <div className="task-link-grid">
                  <TaskLinkPicker
                    label="前置任务"
                    hint="完成后才能开始"
                    addLabel="添加前置任务"
                    tasks={availableLinkTasks}
                    value={blockedByTaskIds}
                    conflictingValue={relatedTaskIds}
                    busy={busy}
                    onValueChange={setBlockedByTaskIds}
                  />
                  <TaskLinkPicker
                    label="关联任务"
                    hint="仅表示上下文相关"
                    addLabel="添加关联任务"
                    tasks={availableLinkTasks}
                    value={relatedTaskIds}
                    conflictingValue={blockedByTaskIds}
                    busy={busy}
                    onValueChange={setRelatedTaskIds}
                  />
                </div>
              </section>
              <section className="task-alignment-fields" aria-labelledby="task-alignment-title">
                <div className="task-planning-heading">
                  <Compass size={15} aria-hidden="true" />
                  <span><strong id="task-alignment-title">任务归属</strong><small>选择项目会继承目标路径，也可直接归入目标。</small></span>
                </div>
                <SelectField
                  label="任务归属"
                  value={taskAssignmentValue}
                  disabled={busy}
                  groups={[
                    { options: [{ value: "", label: "待确认" }] },
                    {
                      label: "项目（自动继承目标路径）",
                      options: dashboard.projects.map((project) => {
                        const keyResult = dashboard.goals
                          .flatMap((objective) => objective.keyResults)
                          .find((item) => item.id === project.primaryKeyResultId);
                        const objective = dashboard.goals.find((item) => item.id === keyResult?.objectiveId);
                        const path = keyResult ? `${objective?.title ?? "目标"} / ${keyResult.title}` : "未设置目标路径";
                        return {
                          value: `project:${project.id}`,
                          label: `${project.title} → ${path}`,
                        };
                      }),
                    },
                    ...dashboard.goals.map((objective) => ({
                      label: `直接归入 · ${objective.title}`,
                      options: objective.keyResults.map((keyResult) => ({
                        value: `kr:${keyResult.id}`,
                        label: keyResult.title,
                        displayLabel: `${objective.title} / ${keyResult.title}`,
                      })),
                    })),
                  ]}
                  onValueChange={changeTaskAssignment}
                />
                <small className="task-alignment-hint">
                  {selectedProject
                    ? selectedPathLabel
                      ? `已选择项目“${selectedProject.title}”，自动继承：${selectedPathLabel}`
                      : `已选择项目“${selectedProject.title}”，但该项目尚未设置目标路径。`
                    : selectedPathLabel
                      ? `独立任务，直接归入：${selectedPathLabel}`
                      : "可选择项目并自动继承目标路径，或将独立任务直接归入某个 KR。"}
                </small>
              </section>
            </div>
          </details>
          {!creating && (task.classificationStatus !== "classified" || task.classificationReason) && (
            <div className={`classification-note status-${task.classificationStatus}`}>
              <Compass size={15} /><span>{task.classificationStatus === "classifying" ? "AI 正在归类" : task.classificationStatus === "failed" ? "AI 归类暂时失败，可展开“排期与任务归属”手动选择" : "目标路径待确认，可展开设置或等待 AI 归类"}{task.classificationReason ? ` · ${task.classificationReason}` : ""}</span>
            </div>
          )}
          {task.workflowState && (
            <section className={`codex-workflow-card state-${task.workflowState}`} aria-label="AI 执行状态">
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
            {!creating && <button type="button" className="icon-button delete-task" onClick={remove} disabled={busy} aria-label={task.provider === "feishu" ? "删除飞书任务" : "删除任务"} title={task.provider === "feishu" ? "删除飞书任务" : "删除任务"}>
              <Trash2 size={17} />
            </button>}
            <button type="submit" className="save-task" disabled={busy || !title.trim()}>
              <Save size={16} />
              <span>{busy ? "保存中" : creating ? "创建任务" : "保存"}</span>
            </button>
            {!definitionLocked && (
              <button type="button" className="ready-task" onClick={() => void persist("ready")} disabled={busy || !title.trim() || normalizedCriteria.length === 0}>
                <ListChecks size={16} />
                <span>{busyAction === "ready" ? "保存中" : creating ? "创建为待执行" : "保存为待执行"}</span>
              </button>
            )}
          </footer>
        </form>
      </section>
    </div>
  );
}

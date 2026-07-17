import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronDown, Compass, ExternalLink, Save, Trash2, X } from "lucide-react";
import { deleteTask, updateDailyPlan, updateTask } from "../lib/backend";
import { dateInputToIso, dateInputValue, priorityLabel } from "../lib/format";
import { useConfirmation } from "./Confirmation";
import { DatePickerField, NumberStepperField, SelectField } from "./FormControls";
import type { DashboardState, DesktopTask } from "../types";

export function DailyPlanEditor({ dashboard, onClose, onSaved }: {
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const initialTaskIds = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
  const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set(initialTaskIds));
  const [note, setNote] = useState(dashboard.dailyPlan?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const availableTasks = dashboard.tasks.filter((task) => task.status !== "cancelled");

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
            <span className="section-kicker">每日监督</span>
            <h2 id="daily-plan-title">管理今日计划</h2>
          </div>
          <button className="icon-button" onClick={onClose} disabled={busy} aria-label="关闭今日计划" title="关闭">
            <X size={18} />
          </button>
        </header>
        <form onSubmit={save}>
          <div className="plan-task-list" aria-label="选择今日任务">
            {availableTasks.map((task) => (
              <label key={task.id} className="plan-task-option">
                <input
                  type="checkbox"
                  checked={selectedTaskIds.has(task.id)}
                  onChange={(event) => {
                    setSelectedTaskIds((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(task.id);
                      else next.delete(task.id);
                      return next;
                    });
                  }}
                />
                <span>
                  <strong>{task.title}</strong>
                  <small>{priorityLabel(task.priority)} · {task.provider}</small>
                </span>
                {task.status === "completed" && <Check size={15} />}
              </label>
            ))}
            {availableTasks.length === 0 && <div className="empty-state">当前没有可加入计划的任务。</div>}
          </div>
          <label className="editor-field">
            <span>今日备注</span>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} />
          </label>
          {error && <div className="editor-error" role="alert">{error}</div>}
          <footer className="task-editor__actions">
            <span className="selected-count">已选择 {selectedTaskIds.size} 项</span>
            <button type="submit" className="save-task" disabled={busy}>
              <Save size={16} />
              <span>{busy ? "保存中" : "保存计划"}</span>
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export function ClassificationReview({ dashboard, onClose, onSaved }: {
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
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
                    ? <small className="classification-row__conflict"><AlertTriangle size={12} />同步冲突，请先在设置中采用服务端状态</small>
                    : <small>{task.classificationReason ?? "AI 尚未给出可靠路径"}</small>}
                </div>
                <div className="path-select">
                  <select
                    value={paths[task.id] ?? ""}
                    disabled={conflict}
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

export function TaskEditor({ task, dashboard, onClose, onSaved, onDeleted, onOpenExternal }: {
  task: DesktopTask;
  dashboard: DashboardState;
  onClose: () => void;
  onSaved: (task: DesktopTask) => Promise<void>;
  onDeleted: (taskId: string) => Promise<void>;
  onOpenExternal: (task: DesktopTask) => void;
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
    confirm({
      title: "删除任务？",
      message: `“${task.title}”将从心魔任务列表中删除。`,
      confirmLabel: "删除任务",
      destructive: true,
      action: async () => {
        setBusy(true);
        setError(undefined);
        try {
          await deleteTask(task.id);
          await onDeleted(task.id);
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
            {task.provider === "feishu" && (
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
          {error && <div className="editor-error" role="alert">{error}</div>}
          <footer className="task-editor__actions">
            <button type="button" className="icon-button delete-task" onClick={remove} disabled={busy} aria-label="删除任务" title="删除任务">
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

import { useState } from "react";
import { ChevronDown, ExternalLink, Plus, Trash2 } from "lucide-react";
import { createKeyResult, createObjective, createProject, createTask, deleteKeyResult, deleteObjective, endFocusSession, openExternalUrl, toggleTask } from "../lib/backend";
import { FEISHU_OKR_HOME_URL, FEISHU_TASK_HOME_URL, hasDirectOkrExternalTarget, okrExternalTarget } from "../lib/external-links";
import { dueLabel } from "../lib/format";
import type { ActionRunner } from "../lib/actions";
import { useConfirmation } from "../components/Confirmation";
import { TaskRow } from "../components/TaskRow";
import type { DashboardState, DesktopTask } from "../types";

export function objectiveProgress(keyResults: DashboardState["goals"][number]["keyResults"]): number {
  if (keyResults.length === 0) return 0;
  const totalWeight = keyResults.reduce((total, item) => total + Math.max(0, item.weight), 0);
  if (totalWeight === 0) {
    return Math.round(keyResults.reduce((total, item) => total + item.progress, 0) / keyResults.length);
  }
  return Math.round(keyResults.reduce(
    (total, item) => total + item.progress * Math.max(0, item.weight),
    0,
  ) / totalWeight);
}

export function GoalsView({ dashboard, busy, onOpenTask, onStartTask, onPause, onResume, run }: {
  dashboard: DashboardState;
  busy: boolean;
  onOpenTask: (id: string) => void;
  onStartTask: (task: DesktopTask) => void;
  onPause: () => void;
  onResume: () => void;
  run: ActionRunner;
}) {
  const confirm = useConfirmation();
  const [expandedObjectiveId, setExpandedObjectiveId] = useState<string | undefined>(dashboard.goals[0]?.id);
  const [addContext, setAddContext] = useState<
    | { kind: "objective" }
    | { kind: "keyResult"; objectiveId: string }
    | { kind: "project" | "task"; keyResultId: string; projectId?: string }
  >();
  const [addTitle, setAddTitle] = useState("");
  const focus = dashboard.focusSession;
  const focusTaskAction = (task: DesktopTask) => {
    const active = focus.taskId === task.id && focus.status !== "idle";
    if (active && focus.status === "running") onPause();
    else if (active && focus.status === "paused") onResume();
    else onStartTask(task);
  };
  const toggleTaskAction = (task: DesktopTask) => {
    const completing = task.status !== "completed" && task.status !== "cancelled";
    const completingActive = completing && focus.taskId === task.id && focus.status !== "idle";
    const execute = () => void run(`goal-toggle-${task.id}`, async () => {
      if (completingActive) await endFocusSession("completed");
      await toggleTask(task.id, completing);
    }, completing ? "任务已完成" : "任务已重开");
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
  const openEntityExternal = (
    id: string,
    url?: string,
    fallbackUrl = FEISHU_OKR_HOME_URL,
    fallbackNotice = "飞书未提供该目标的直达链接，已打开飞书 OKR",
  ) => {
    const isOkrTarget = fallbackUrl === FEISHU_OKR_HOME_URL;
    const target = isOkrTarget ? okrExternalTarget(url) : url ?? fallbackUrl;
    const hasDirectTarget = isOkrTarget ? hasDirectOkrExternalTarget(url) : Boolean(url);
    void run(
      `open-external-${id}`,
      () => openExternalUrl(target),
      hasDirectTarget ? "已在飞书中打开" : fallbackNotice,
    );
  };
  return (
    <section className="goals-view">
      <div className="section-heading">
        <div><span className="section-kicker">长期方向</span><h2>目标与关键结果</h2></div>
        {dashboard.dataSources.okrMode !== "remote" && <button className="text-button goal-create" onClick={() => { setAddContext({ kind: "objective" }); setAddTitle(""); }} disabled={busy}><Plus size={14} />新建目标</button>}
      </div>
      {dashboard.goals.length === 0 && (
        <div className="empty-state goals-empty">当前还没有目标。</div>
      )}
      <div className="objective-list">
        {dashboard.goals.map((objective) => {
          const progress = objectiveProgress(objective.keyResults);
          const expanded = expandedObjectiveId === objective.id;
          return (
            <section className="objective-block" key={objective.id}>
              <div className={`objective-row-shell ${objective.provider === "feishu" ? "has-external" : ""}`}>
                <button className="objective-row" onClick={() => setExpandedObjectiveId(expanded ? undefined : objective.id)} aria-expanded={expanded}>
                  <div className="objective-progress" style={{ "--progress": `${progress}%` } as React.CSSProperties}>
                    <strong>{progress}%</strong>
                  </div>
                  <div>
                    <strong>{objective.title}</strong>
                    <span>{objective.description ?? `${objective.keyResults.length} 个关键结果`}</span>
                    <small>{objective.keyResults.length} 个关键结果 · {objective.provider}</small>
                  </div>
                  <ChevronDown size={17} aria-hidden="true" />
                </button>
                {objective.provider === "feishu" && (
                  <button className="entity-external" onClick={() => openEntityExternal(objective.id, objective.externalUrl)} disabled={busy} aria-label={`在飞书中打开目标 ${objective.title}`} title={hasDirectOkrExternalTarget(objective.externalUrl) ? "在飞书网页版中打开" : "飞书未提供网页版直达链接，将打开飞书 OKR"}>
                    <ExternalLink size={15} />
                    <span>飞书</span>
                  </button>
                )}
              </div>
              {expanded && <div className="objective-detail kr-tree">
                {objective.provider === "local" && <div className="objective-local-actions">
                  <button className="text-button" onClick={() => { setAddContext({ kind: "keyResult", objectiveId: objective.id }); setAddTitle(""); }} disabled={busy}><Plus size={14} />添加关键结果</button>
                  <button className="text-button is-destructive" onClick={() => confirm({
                    title: `删除目标“${objective.title}”？`,
                    message: "只有未关联项目和任务的本地目标可以删除。删除后目标及其空闲关键结果会从本地移除。",
                    confirmLabel: "删除目标",
                    destructive: true,
                    action: () => void run(`delete-objective-${objective.id}`, () => deleteObjective(objective.id), "目标已删除"),
                  })} disabled={busy}><Trash2 size={14} />删除目标</button>
                </div>}
                {objective.keyResults.map((keyResult) => {
                  const projects = dashboard.projects.filter((project) => project.primaryKeyResultId === keyResult.id);
                  const independentTasks = dashboard.tasks.filter((task) => task.keyResultId === keyResult.id && !task.projectId);
                  return (
                    <details className="kr-tree-item" key={keyResult.id} open>
                      <summary>
                        <div><strong>{keyResult.title}</strong><span>{keyResult.dueAt ? `截止 ${dueLabel(keyResult.dueAt)}` : "关键结果"}</span></div>
                        <div className="kr-actions"><span>{Math.round(keyResult.progress)}%</span>{keyResult.provider === "feishu" && <button className="entity-external" onClick={(event) => { event.preventDefault(); openEntityExternal(keyResult.id, keyResult.externalUrl); }} disabled={busy} aria-label={`在飞书中打开关键结果 ${keyResult.title}`} title={hasDirectOkrExternalTarget(keyResult.externalUrl) ? "在飞书网页版中打开" : "飞书未提供网页版直达链接，将打开飞书 OKR"}><ExternalLink size={14} /><span>飞书</span></button>}<ChevronDown size={16} /></div>
                      </summary>
                      <div className="progress-track"><span style={{ width: `${Math.max(0, Math.min(100, keyResult.progress))}%` }} /></div>
                      <div className="kr-tree-actions">
                        <button className="text-button" onClick={() => { setAddContext({ kind: "project", keyResultId: keyResult.id }); setAddTitle(""); }}><Plus size={14} />新建项目</button>
                        <button className="text-button is-secondary" onClick={() => { setAddContext({ kind: "task", keyResultId: keyResult.id }); setAddTitle(""); }}><Plus size={14} />独立行动</button>
                        {keyResult.provider === "local" && <button className="text-button is-destructive" onClick={() => confirm({
                          title: `删除关键结果“${keyResult.title}”？`,
                          message: "只有未关联项目和任务的本地关键结果可以删除。",
                          confirmLabel: "删除关键结果",
                          destructive: true,
                          action: () => void run(`delete-kr-${keyResult.id}`, () => deleteKeyResult(keyResult.id), "关键结果已删除"),
                        })} disabled={busy}><Trash2 size={14} />删除</button>}
                      </div>
                      {projects.map((project) => {
                        const tasks = dashboard.tasks.filter((task) => task.projectId === project.id);
                        const completed = tasks.filter((task) => task.status === "completed").length;
                        const next = tasks.find((task) => task.status !== "completed" && task.status !== "cancelled");
                        return <details className="project-tree-item" key={project.id} open>
                          <summary><span><strong>{project.title}</strong><small>{completed}/{tasks.length} 已完成 · {project.feishuTaskListId ? "已连接飞书清单" : "本地项目"}</small></span><span>{next ? `下一步：${next.title}` : "暂无下一步"}</span><ChevronDown size={15} /></summary>
                          <div className="project-actions"><button className="text-button" onClick={() => { setAddContext({ kind: "task", keyResultId: keyResult.id, projectId: project.id }); setAddTitle(""); }}><Plus size={14} />添加任务</button></div>
                          <div className="linked-task-list">{tasks.map((task) => <TaskRow key={task.id} task={task} active={focus.taskId === task.id && focus.status !== "idle"} paused={focus.status === "paused"} planned={dashboard.dailySummary.plannedTaskIds.includes(task.id)} busy={busy} onOpen={onOpenTask} onFocus={focusTaskAction} onOpenExternal={(item) => openEntityExternal(item.id, item.externalUrl, FEISHU_TASK_HOME_URL, "飞书未提供该任务的直达链接，已打开飞书任务")} onToggle={toggleTaskAction} />)}{tasks.length === 0 && <div className="empty-state compact">项目还没有行动。</div>}</div>
                        </details>;
                      })}
                      {independentTasks.length > 0 && <div className="independent-actions"><span className="section-kicker">独立行动</span>{independentTasks.map((task) => <TaskRow key={task.id} task={task} active={focus.taskId === task.id && focus.status !== "idle"} paused={focus.status === "paused"} planned={dashboard.dailySummary.plannedTaskIds.includes(task.id)} busy={busy} onOpen={onOpenTask} onFocus={focusTaskAction} onOpenExternal={(item) => openEntityExternal(item.id, item.externalUrl, FEISHU_TASK_HOME_URL, "飞书未提供该任务的直达链接，已打开飞书任务")} onToggle={toggleTaskAction} />)}</div>}
                    </details>
                  );
                })}
                {objective.keyResults.length === 0 && <div className="empty-state">尚未设置关键结果。</div>}
              </div>}
            </section>
          );
        })}
      </div>
      {addContext && <div className="inline-add-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setAddContext(undefined); }}>
        <form className="inline-add-dialog" onSubmit={(event) => {
          event.preventDefault(); const title = addTitle.trim(); if (!title) return;
          const action = addContext.kind === "objective"
            ? () => createObjective(title)
            : addContext.kind === "keyResult"
              ? () => createKeyResult(addContext.objectiveId, title)
              : addContext.kind === "project"
                ? () => createProject(title, addContext.keyResultId)
                : () => createTask(title, { keyResultId: addContext.keyResultId, projectId: addContext.projectId });
          const success = addContext.kind === "objective" ? "目标已创建"
            : addContext.kind === "keyResult" ? "关键结果已创建"
              : addContext.kind === "project" ? "项目已创建" : "任务已创建并继承目标路径";
          void run("goal-add", action, success).then((ok) => { if (ok) setAddContext(undefined); });
        }}>
          <div><span className="section-kicker">{addContext.kind === "objective" ? "本地目标" : addContext.kind === "keyResult" ? "本地关键结果" : addContext.kind === "project" ? "新项目" : addContext.projectId ? "项目行动" : "独立行动"}</span><h3>{addContext.kind === "objective" ? "创建目标" : addContext.kind === "keyResult" ? "添加关键结果" : addContext.kind === "project" ? "为 KR 创建项目" : "添加任务"}</h3></div>
          <input autoFocus value={addTitle} onChange={(event) => setAddTitle(event.target.value)} placeholder={addContext.kind === "objective" ? "目标名称" : addContext.kind === "keyResult" ? "关键结果名称" : addContext.kind === "project" ? "项目名称" : "任务名称"} />
          <div><button type="button" className="text-button is-secondary" onClick={() => setAddContext(undefined)}>取消</button><button className="save-task" disabled={busy || !addTitle.trim()}>创建</button></div>
        </form>
      </div>}
    </section>
  );
}

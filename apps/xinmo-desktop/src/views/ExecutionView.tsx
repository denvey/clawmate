import { useConfirmation, offerAiLaunchCommand } from "../components/Confirmation";
import { useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  CalendarRange,
  Code2,
  Columns3,
  ExternalLink,
  GitBranch,
  Link2,
  ListTodo,
  Play,
  PlugZap,
  RotateCcw,
  Send,
  ShieldCheck,
  ShieldX,
  Square,
} from "lucide-react";
import type { ActionRunner } from "../lib/actions";
import {
  connectCodexController,
  interruptCodexTask,
  openAiTask,
  installAiHooks,
  requestCodexChanges,
  respondCodexRequest,
  startCodexTask,
  steerCodexTask,
  updateTask,
} from "../lib/backend";
import {
  EXECUTION_COLUMNS,
  boardDropDecision,
  executionColumnForTask,
  filterExecutionTasks,
  groupExecutionTasks,
  runtimeForTask,
  runtimeLabel,
  taskAiSession,
  aiProviderLabel,
  type ExecutionColumnId,
  type ExecutionFilters,
} from "../lib/execution-board";
import {
  buildTimelineScale,
  plannedRangeLabel,
  shiftPlannedWindow,
  splitScheduledTasks,
  taskPlanBounds,
  timelineBarPlacement,
  type TimelineZoom,
} from "../lib/execution-timeline";
import { SelectField } from "../components/FormControls";
import { dueLabel, priorityLabel } from "../lib/format";
import type {
  CodexPendingRequest,
  DashboardState,
  DesktopTask,
  DesktopTaskUpdate,
} from "../types";

type ExecutionMode = "board" | "timeline";

const workflowLabels: Partial<Record<NonNullable<DesktopTask["workflowState"]>, string>> = {
  defining: "需求定义中",
  ready: "等待执行",
  executing: "AI 执行中",
  awaiting_acceptance: "等待验收",
  changes_requested: "等待返工",
  accepted: "验收通过",
};

const controllerLabels = {
  offline: "未连接",
  connecting: "连接中",
  connected: "已连接",
  error: "连接异常",
} as const;

function taskContext(task: DesktopTask, dashboard: DashboardState): string {
  const project = task.projectId ? dashboard.projects.find((item) => item.id === task.projectId) : undefined;
  if (project) return project.title;
  const keyResult = task.keyResultId
    ? dashboard.goals.flatMap((objective) => objective.keyResults).find((item) => item.id === task.keyResultId)
    : undefined;
  return keyResult?.title ?? "未归入项目";
}

function taskUpdateInput(task: DesktopTask, planning: Pick<DesktopTask, "plannedStartAt" | "plannedEndAt">): DesktopTaskUpdate {
  return {
    expectedRevision: task.revision,
    title: task.title,
    description: task.description,
    priority: task.priority,
    dueAt: task.dueAt,
    plannedStartAt: planning.plannedStartAt,
    plannedEndAt: planning.plannedEndAt,
    blockedByTaskIds: task.blockedByTaskIds ?? [],
    relatedTaskIds: task.relatedTaskIds ?? [],
    estimatedPomodoros: task.estimatedPomodoros,
    objectiveId: task.objectiveId,
    keyResultId: task.keyResultId,
    projectId: task.projectId,
    codexProjectId: task.codexProjectId,
  };
}

function TaskBadges({ task, dashboard }: { task: DesktopTask; dashboard: DashboardState }) {
  const runtime = runtimeForTask(task.id, dashboard.taskRuntimes);
  const status = runtimeLabel(runtime) ?? (task.workflowState ? workflowLabels[task.workflowState] : undefined);
  const unfinishedDependencies = (task.blockedByTaskIds ?? []).filter((taskId) => {
    const dependency = dashboard.tasks.find((item) => item.id === taskId);
    return dependency?.status !== "completed";
  });
  const codexProject = task.codexProjectId
    ? (dashboard.codexProjects ?? []).find((project) => project.id === task.codexProjectId)
    : undefined;
  return (
    <span className="execution-card__badges">
      {status && <span className={`execution-status status-${runtime?.state ?? task.workflowState ?? "local"}`}>{status}</span>}
      {taskAiSession(task) && <span className="execution-dependency">{aiProviderLabel(task)}</span>}
      {task.workflowState && <span className="execution-dependency">交付：{workflowLabels[task.workflowState]}</span>}
      {unfinishedDependencies.length > 0 && <span className="execution-dependency is-blocked"><GitBranch size={11} />被 {unfinishedDependencies.length} 项阻塞</span>}
      {(task.relatedTaskIds ?? []).length > 0 && <span className="execution-dependency"><Link2 size={11} />关联 {task.relatedTaskIds?.length}</span>}
      {codexProject && <span className="execution-dependency"><Code2 size={11} />{codexProject.name}</span>}
    </span>
  );
}

function CodexRequestPanel({ request, busy, run }: {
  request: CodexPendingRequest;
  busy: boolean;
  run: ActionRunner;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  if (request.kind !== "user_input") {
    return (
      <div className="codex-request" onClick={(event) => event.stopPropagation()}>
        <strong>{request.kind === "command" ? "命令审批" : "文件修改审批"}</strong>
        <p>{request.summary}</p>
        <div>
          <button type="button" disabled={busy} onClick={() => void run(
            `codex-approve-${request.id}`,
            () => respondCodexRequest(request.id, "accept"),
            "已批准本次 Codex 请求",
          )}><ShieldCheck size={12} />批准一次</button>
          <button type="button" disabled={busy} className="is-danger" onClick={() => void run(
            `codex-decline-${request.id}`,
            () => respondCodexRequest(request.id, "decline"),
            "已拒绝 Codex 请求",
          )}><ShieldX size={12} />拒绝</button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="codex-request"
      onClick={(event) => event.stopPropagation()}
      onSubmit={(event) => {
        event.preventDefault();
        const mapped = Object.fromEntries(
          request.questions
            .map((question) => [question.id, answers[question.id]?.trim()] as const)
            .filter((entry): entry is readonly [string, string] => Boolean(entry[1]))
            .map(([id, answer]) => [id, [answer]]),
        );
        void run(
          `codex-input-${request.id}`,
          () => respondCodexRequest(request.id, undefined, mapped),
          "已回复 Codex，任务继续执行",
        );
      }}
    >
      <strong>Codex 等待你的输入</strong>
      {request.questions.map((question) => (
        <label key={question.id}>
          <span>{question.prompt}</span>
          <input
            type={question.secret ? "password" : "text"}
            list={question.options.length > 0 ? `codex-options-${request.id}-${question.id}` : undefined}
            value={answers[question.id] ?? ""}
            onChange={(event) => setAnswers((current) => ({ ...current, [question.id]: event.target.value }))}
            autoComplete="off"
          />
          {question.options.length > 0 && (
            <datalist id={`codex-options-${request.id}-${question.id}`}>
              {question.options.map((option) => <option key={option} value={option} />)}
            </datalist>
          )}
        </label>
      ))}
      <button type="submit" disabled={busy}><Send size={12} />发送回答</button>
    </form>
  );
}

function ExecutionCard({ task, dashboard, column, busy, run, onOpenTask, onDragStart, onDragEnd }: {
  task: DesktopTask;
  dashboard: DashboardState;
  column: ExecutionColumnId;
  busy: boolean;
  run: ActionRunner;
  onOpenTask: (id: string) => void;
  onDragStart: (event: DragEvent<HTMLElement>, task: DesktopTask) => void;
  onDragEnd: () => void;
}) {
  const confirm = useConfirmation();
  const runtime = runtimeForTask(task.id, dashboard.taskRuntimes);
  const request = dashboard.codexController?.status === "connected" && taskAiSession(task)?.provider === "codex" && runtime?.source === "controller"
    && ["waiting_input", "waiting_approval"].includes(runtime.state)
    ? dashboard.codexController.pendingRequests.find((item) => item.taskId === task.id && item.threadId === taskAiSession(task)?.sessionId && item.turnId === runtime.turnId) : undefined;
  const [steerOpen, setSteerOpen] = useState(false);
  const [steerText, setSteerText] = useState("");
  const [changesOpen, setChangesOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const dragged = useRef(false);
  const active = runtime && ["queued", "running", "waiting_approval", "waiting_input"].includes(runtime.state);
  const binding = taskAiSession(task);
  const controlled = binding?.provider !== "claude-code" && runtime?.source !== "hooks";
  const needsDefinition = column === "defining";
  const needsUserAction = column === "waiting_user" && !request;
  const canStart = controlled && (column === "ready" || column === "changes_requested"
    || (task.workflowState === "executing" && runtime && ["idle", "completed", "failed", "interrupted"].includes(runtime.state))) && !active;
  const canRequestChanges = task.workflowState === "awaiting_acceptance" && !request;

  return (
    <article
      className="execution-card"
      draggable={task.status !== "completed" && task.status !== "cancelled"}
      onDragStart={(event) => {
        dragged.current = true;
        onDragStart(event, task);
      }}
      onDragEnd={() => {
        onDragEnd();
        window.setTimeout(() => { dragged.current = false; }, 0);
      }}
    >
      <button type="button" className="execution-card__body" aria-label={`打开任务 ${task.title}`} onClick={() => {
        if (!dragged.current) onOpenTask(task.id);
      }}>
        <span className="execution-card__topline">
          <span>{priorityLabel(task.priority)}</span>
          <span>{plannedRangeLabel(task)}</span>
        </span>
        <strong>{task.title}</strong>
        <small>{taskContext(task, dashboard)}{task.dueAt ? ` · 截止 ${dueLabel(task.dueAt)}` : ""}</small>
        <TaskBadges task={task} dashboard={dashboard} />
        {runtime?.detail && <small>{runtime.detail}</small>}
        {runtime?.plan?.length ? <ol className="execution-card__plan">{runtime.plan.map((item, index) => <li key={index}>
          {item.status === "completed" ? "✓ " : item.status === "in_progress" ? "当前：" : "待办："}{item.step}
        </li>)}</ol> : null}
        {runtime && <small title={runtime.correlation === "session-order" ? "Claude Code 未提供轮次 ID；按本机会话事件顺序观测" : undefined}>
          {runtime.source === "hooks" ? "外部会话" : "心魔控制"} · {runtime.updatedAt ? `最后状态 ${new Date(runtime.updatedAt).toLocaleTimeString("zh-CN")}` : "尚未收到状态"}
        </small>}
      </button>
      <div className="execution-card__actions">
        {needsDefinition && <button type="button" disabled={busy} onClick={() => onOpenTask(task.id)}><ListTodo size={12} />补齐定义</button>}
        {canStart && <button type="button" disabled={busy} onClick={() => void run(
          `codex-start-${task.id}`,
          () => startCodexTask(task.id, task.revision),
          task.codexThreadId ? "已继续关联的 Codex 任务" : "已创建并启动 Codex 任务",
        )}><Play size={12} />{task.codexThreadId ? "继续" : "开始 Codex"}</button>}
        {needsUserAction && <button type="button" disabled={busy} onClick={() => onOpenTask(task.id)}><ListTodo size={12} />处理任务</button>}
        {active && controlled && <button type="button" disabled={busy} onClick={() => setSteerOpen((value) => !value)}><Send size={12} />追加要求</button>}
        {active && controlled && <button type="button" disabled={busy} className="is-danger" onClick={() => void run(
          `codex-interrupt-${task.id}`,
          () => interruptCodexTask(task.id, task.revision),
          "已中断 Codex，可稍后继续",
        )}><Square size={11} />中断</button>}
        {canRequestChanges && <button type="button" disabled={busy} onClick={() => setChangesOpen((value) => !value)}><RotateCcw size={12} />退回修改</button>}
        {active && <button type="button" disabled={busy} aria-label={`查看任务进度 ${task.title}`} title="在心魔中查看当前进度" onClick={() => onOpenTask(task.id)}>
          <Code2 size={12} />查看进度
        </button>}
        {binding && (!active || !controlled) && <button type="button" disabled={busy} aria-label={`打开 ${aiProviderLabel(task)} 会话 ${task.title}`} title="打开关联的 AI 主会话" onClick={() => void run(
          `open-codex-${task.id}`,
          async () => offerAiLaunchCommand(await openAiTask(task), confirm),
        )}><ExternalLink size={12} />打开 {aiProviderLabel(task)}</button>}
      </div>
      {steerOpen && (
        <form className="execution-inline-action" onSubmit={(event) => {
          event.preventDefault();
          void run(
            `codex-steer-${task.id}`,
            () => steerCodexTask(task.id, steerText),
            "已向运行中的 Codex 追加要求",
          ).then((success) => { if (success) { setSteerText(""); setSteerOpen(false); } });
        }}>
          <textarea value={steerText} onChange={(event) => setSteerText(event.target.value)} placeholder="补充要求、约束或新信息" />
          <button type="submit" disabled={busy || !steerText.trim()}>发送</button>
        </form>
      )}
      {changesOpen && (
        <form className="execution-inline-action" onSubmit={(event) => {
          event.preventDefault();
          void run(
            `codex-changes-${task.id}`,
            () => requestCodexChanges(task.id, reviewNote, task.revision),
            "任务已退回修改，请在同一 AI 主会话继续",
          ).then((success) => { if (success) { setReviewNote(""); setChangesOpen(false); } });
        }}>
          <textarea value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="具体说明哪里不符合预期" />
          <button type="submit" disabled={busy || !reviewNote.trim()}>确认退回</button>
        </form>
      )}
      {request && <CodexRequestPanel request={request} busy={busy} run={run} />}
    </article>
  );
}

function BoardView({ tasks, dashboard, busy, run, onOpenTask }: {
  tasks: DesktopTask[];
  dashboard: DashboardState;
  busy: boolean;
  run: ActionRunner;
  onOpenTask: (id: string) => void;
}) {
  const grouped = useMemo(() => groupExecutionTasks(tasks, dashboard.taskRuntimes), [dashboard.taskRuntimes, tasks]);
  const [draggedTaskId, setDraggedTaskId] = useState<string>();
  const [dropTarget, setDropTarget] = useState<ExecutionColumnId>();

  const dropTask = (task: DesktopTask, target: ExecutionColumnId) => {
    const decision = boardDropDecision(task, runtimeForTask(task.id, dashboard.taskRuntimes), target);
    if ("reason" in decision) {
      void run(`board-drop-rejected-${task.id}`, async () => { throw new Error(decision.reason); });
      return;
    }
    if (decision.action === "start") {
      void run(`board-start-${task.id}`, () => startCodexTask(task.id, task.revision), "已从看板启动 Codex");
    } else if (decision.action === "interrupt") {
      void run(`board-interrupt-${task.id}`, () => interruptCodexTask(task.id, task.revision), "已从看板中断 Codex");
    } else {
      void run(
        `board-changes-${task.id}`,
        () => requestCodexChanges(task.id, "用户从执行看板将任务退回修改", task.revision),
        "任务已退回修改",
      );
    }
  };

  return (
    <div className="execution-board" aria-label="任务执行看板，可横向滚动查看所有阶段" tabIndex={0}>
      {EXECUTION_COLUMNS.map((column) => (
        <section
          className={`execution-column column-${column.id} ${dropTarget === column.id ? "is-drop-target" : ""}`}
          key={column.id}
          aria-labelledby={`execution-column-${column.id}`}
          onDragEnter={(event) => { event.preventDefault(); setDropTarget(column.id); }}
          onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(undefined);
          }}
          onDrop={(event) => {
            event.preventDefault();
            const taskId = event.dataTransfer.getData("text/x-xinmo-task") || draggedTaskId;
            setDropTarget(undefined);
            setDraggedTaskId(undefined);
            const task = dashboard.tasks.find((item) => item.id === taskId);
            if (task) dropTask(task, column.id);
          }}
        >
          <header>
            <span><i aria-hidden="true" /><strong id={`execution-column-${column.id}`}>{column.label}</strong></span>
            <em>{grouped[column.id].length}</em>
            <small>{column.description}</small>
          </header>
          <div className="execution-column__tasks">
            {grouped[column.id].map((task) => (
              <ExecutionCard
                key={task.id}
                task={task}
                dashboard={dashboard}
                column={column.id}
                busy={busy}
                run={run}
                onOpenTask={onOpenTask}
                onDragStart={(event, value) => {
                  setDraggedTaskId(value.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/x-xinmo-task", value.id);
                  event.dataTransfer.setData("text/plain", value.title);
                }}
                onDragEnd={() => { setDraggedTaskId(undefined); setDropTarget(undefined); }}
              />
            ))}
            {grouped[column.id].length === 0 && <div className="execution-column__empty">拖到这里或等待任务进入</div>}
          </div>
        </section>
      ))}
    </div>
  );
}

function deadlinePosition(task: DesktopTask, start: Date, end: Date): number | undefined {
  if (!task.dueAt) return undefined;
  const due = Date.parse(task.dueAt);
  if (!Number.isFinite(due) || due < start.getTime() || due > end.getTime()) return undefined;
  return ((due - start.getTime()) / Math.max(1, end.getTime() - start.getTime())) * 100;
}

function TimelineBar({ task, scale, cellWidth, busy, onOpenTask, onShift }: {
  task: DesktopTask;
  scale: ReturnType<typeof buildTimelineScale>;
  cellWidth: number;
  busy: boolean;
  onOpenTask: (id: string) => void;
  onShift: (task: DesktopTask, units: number) => void;
}) {
  const [previewUnits, setPreviewUnits] = useState(0);
  const pointer = useRef<{ id: number; startX: number } | undefined>(undefined);
  const suppressClick = useRef(false);
  const previewTask = previewUnits === 0 ? task : { ...task, ...shiftPlannedWindow(task, scale.zoom, previewUnits) };
  const placement = timelineBarPlacement(taskPlanBounds(previewTask)!, scale);

  const finishPointer = (event: ReactPointerEvent<HTMLButtonElement>, cancelled = false) => {
    const active = pointer.current;
    if (!active || active.id !== event.pointerId) return;
    const units = Math.round((event.clientX - active.startX) / cellWidth);
    const moved = Math.abs(event.clientX - active.startX) >= 4;
    pointer.current = undefined;
    setPreviewUnits(0);
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!cancelled && moved && units !== 0) {
      suppressClick.current = true;
      onShift(task, units);
      window.setTimeout(() => { suppressClick.current = false; }, 0);
    }
  };

  return (
    <button
      type="button"
      className={`timeline-bar ${previewUnits !== 0 ? "is-dragging" : ""}`}
      disabled={busy}
      style={{ left: `${placement.left}%`, width: `${placement.width}%` }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        pointer.current = { id: event.pointerId, startX: event.clientX };
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }}
      onPointerMove={(event) => {
        const active = pointer.current;
        if (!active || active.id !== event.pointerId) return;
        const distance = event.clientX - active.startX;
        if (Math.abs(distance) >= 4) setPreviewUnits(Math.round(distance / cellWidth));
      }}
      onPointerUp={(event) => finishPointer(event)}
      onPointerCancel={(event) => finishPointer(event, true)}
      onClick={(event) => {
        if (suppressClick.current) event.preventDefault();
        else onOpenTask(task.id);
      }}
      aria-label={`打开或拖动任务 ${task.title}，计划 ${plannedRangeLabel(previewTask)}`}
      title={`${task.title} · 拖动改期 · ${plannedRangeLabel(previewTask)}`}
    >
      <span>{task.title}</span>
    </button>
  );
}

function TimelineView({ tasks, dashboard, zoom, busy, run, onZoomChange, onOpenTask }: {
  tasks: DesktopTask[];
  dashboard: DashboardState;
  zoom: TimelineZoom;
  busy: boolean;
  run: ActionRunner;
  onZoomChange: (zoom: TimelineZoom) => void;
  onOpenTask: (id: string) => void;
}) {
  const { scheduled, unscheduled } = useMemo(() => splitScheduledTasks(tasks), [tasks]);
  const scale = useMemo(() => buildTimelineScale(scheduled, zoom), [scheduled, zoom]);
  const cellWidth = zoom === "day" ? 48 : zoom === "week" ? 68 : 86;
  const canvasWidth = Math.max(560, scale.cells.length * cellWidth);
  return (
    <div className="execution-timeline">
      <div className="timeline-toolbar">
        <span><CalendarRange size={15} />计划窗口 <strong>{scheduled.length}</strong> 项</span>
        <div className="segmented-control timeline-zoom" aria-label="甘特图时间粒度">
          {(["day", "week", "month"] as TimelineZoom[]).map((item) => (
            <button key={item} type="button" className={zoom === item ? "is-active" : ""} onClick={() => onZoomChange(item)}>
              {item === "day" ? "日" : item === "week" ? "周" : "月"}
            </button>
          ))}
        </div>
      </div>
      <div className="timeline-table">
        <div className="timeline-label-column" aria-hidden="true">
          <div className="timeline-label-heading">任务</div>
          {scheduled.map((task) => (
            <div className="timeline-task-label" key={task.id}>
              <strong>{task.title}</strong>
              <small>{taskContext(task, dashboard)} · {plannedRangeLabel(task)}</small>
            </div>
          ))}
        </div>
        <div className="timeline-scroll" tabIndex={0} aria-label="甘特图时间轴，可水平滚动">
          <div className="timeline-canvas" style={{ width: canvasWidth }}>
            <div className="timeline-axis" style={{ gridTemplateColumns: `repeat(${scale.cells.length}, ${cellWidth}px)` }}>
              {scale.cells.map((cell) => (
                <span key={cell.key}><small>{cell.majorLabel}</small><strong>{cell.label}</strong></span>
              ))}
            </div>
            {scheduled.map((task) => {
              const deadline = deadlinePosition(task, scale.start, scale.end);
              return (
                <div className="timeline-row" key={task.id} style={{ "--timeline-cell": `${cellWidth}px` } as CSSProperties}>
                  <TimelineBar
                    task={task}
                    scale={scale}
                    cellWidth={cellWidth}
                    busy={busy}
                    onOpenTask={onOpenTask}
                    onShift={(value, units) => {
                      const shifted = shiftPlannedWindow(value, zoom, units);
                      void run(
                        `timeline-shift-${value.id}`,
                        () => updateTask(value.id, taskUpdateInput(value, shifted)),
                        `已将“${value.title}”改期 ${Math.abs(units)} ${zoom === "day" ? "天" : zoom === "week" ? "周" : "个月"}`,
                      );
                    }}
                  />
                  {deadline !== undefined && <i className="timeline-deadline" style={{ left: `${deadline}%` }} title={`截止 ${dueLabel(task.dueAt)}`} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <section className="execution-unscheduled" aria-labelledby="unscheduled-title">
        <header><span><ListTodo size={15} /><strong id="unscheduled-title">未排期</strong></span><em>{unscheduled.length}</em></header>
        {unscheduled.length > 0
          ? <div>{unscheduled.map((task) => (
            <ExecutionCard key={task.id} task={task} dashboard={dashboard}
              column={executionColumnForTask(task, runtimeForTask(task.id, dashboard.taskRuntimes))}
              busy={busy} run={run} onOpenTask={onOpenTask}
              onDragStart={() => undefined} onDragEnd={() => undefined} />
          ))}</div>
          : <p>所有筛选结果都已设置计划时间。</p>}
      </section>
      <p className="timeline-legend"><span><i className="is-plan" />计划区间</span><span><i className="is-deadline" />截止日期</span>拖动计划条可按当前粒度改期；保存仍使用任务 revision。</p>
    </div>
  );
}

function ControllerPanel({ dashboard, busy, run }: {
  dashboard: DashboardState;
  busy: boolean;
  run: ActionRunner;
}) {
  const controller = dashboard.codexController ?? {
    status: "offline" as const,
    runtimes: [],
    pendingRequests: [],
  };
  return (
    <section className="execution-controller" aria-label="Codex 本地会话控制器">
      <div>
        <span className={`controller-status is-${controller.status}`}><i />{controllerLabels[controller.status]}</span>
        <p>{controller.detail ?? "连接后可监听由心魔启动的 Codex 会话状态"}</p>
      </div>
      <div className="execution-controller__actions">
        <button type="button" disabled={busy} onClick={() => void run(
          "connect-codex-controller",
          connectCodexController,
          "Codex 本地控制器已连接",
        )}><PlugZap size={13} />{controller.status === "connected" ? "重新连接" : "连接 Codex"}</button>
      </div>
    </section>
  );
}

export function ExecutionView({ dashboard, busy = false, run, onOpenTask }: {
  dashboard: DashboardState;
  busy?: boolean;
  run: ActionRunner;
  onOpenTask: (id: string) => void;
}) {
  const [mode, setMode] = useState<ExecutionMode>("board");
  const [zoom, setZoom] = useState<TimelineZoom>("day");
  const [filters, setFilters] = useState<ExecutionFilters>({});
  const tasks = useMemo(() => filterExecutionTasks(dashboard.tasks, filters), [dashboard.tasks, filters]);
  const scheduledCount = tasks.filter((task) => taskPlanBounds(task)).length;
  const waitingCount = tasks.filter((task) => executionColumnForTask(
    task,
    runtimeForTask(task.id, dashboard.taskRuntimes),
  ) === "waiting_user").length;
  const controllerStatus = dashboard.codexController?.status ?? "offline";
  const assignmentFilterValue = filters.codexProjectId
    ? `codex:${filters.codexProjectId}`
    : filters.projectId
      ? `project:${filters.projectId}`
      : filters.keyResultId
        ? `kr:${filters.keyResultId}`
        : "";
  return (
    <section className="execution-view">
      <header className="execution-heading">
        <div><span className="section-kicker">任务编排</span><h2>执行中心</h2><p>{tasks.length} 项任务 · {waitingCount} 项等你处理 · {scheduledCount} 项已排期</p></div>
        <div className="execution-heading__controls">
          <span
            className={`controller-status is-${controllerStatus}`}
            aria-label={`Codex ${controllerLabels[controllerStatus]}`}
            title={controllerStatus === "connected" ? "Codex 本地会话控制器已连接" : dashboard.codexController?.detail}
          ><i />Codex {controllerLabels[controllerStatus]}</span>
          {controllerStatus === "connected" && (
            <button
              type="button"
              className="controller-reconnect"
              aria-label="重新连接 Codex"
              title="重新连接 Codex"
              disabled={busy}
              onClick={() => void run("connect-codex-controller", connectCodexController, "Codex 本地控制器已连接")}
            >
              <PlugZap size={13} />
            </button>
          )}
          <div className="segmented-control execution-mode" aria-label="执行中心视图">
            <button type="button" className={mode === "board" ? "is-active" : ""} onClick={() => setMode("board")}><Columns3 size={14} />看板</button>
            <button type="button" className={mode === "timeline" ? "is-active" : ""} onClick={() => setMode("timeline")}><CalendarRange size={14} />时间线</button>
          </div>
        </div>
      </header>
      {controllerStatus !== "connected" && <ControllerPanel dashboard={dashboard} busy={busy} run={run} />}
      <details className="execution-controller">
        <summary>接入外部 AI 会话</summary>
        <p>安装钩子后，Codex 和 Claude Code 的运行状态会同步到关联任务。已有会话请重新进入。规划写回还需配置心魔 MCP。</p>
        <div className="execution-controller__actions">
          <button type="button" disabled={busy} onClick={() => void run("install-codex-hooks", () => installAiHooks("codex"), "Codex 钩子已安装；请重新进入会话")}>安装 Codex 钩子</button>
          <button type="button" disabled={busy} onClick={() => void run("install-claude-hooks", () => installAiHooks("claude-code"), "Claude Code 钩子已安装；请重新进入会话")}>安装 Claude Code 钩子</button>
        </div>
      </details>
      <div className="execution-filters" aria-label="筛选执行任务">
        <SelectField
          label="任务归属"
          value={assignmentFilterValue}
          groups={[
            { options: [{ value: "", label: "全部任务" }] },
            {
              label: "Codex 工作目录",
              options: (dashboard.codexProjects ?? []).map((project) => ({
                value: `codex:${project.id}`,
                label: project.name,
              })),
            },
            {
              label: "项目",
              options: dashboard.projects.map((project) => ({
                value: `project:${project.id}`,
                label: project.title,
              })),
            },
            ...dashboard.goals.map((objective) => ({
              label: `目标 · ${objective.title}`,
              options: objective.keyResults.map((keyResult) => ({
                value: `kr:${keyResult.id}`,
                label: keyResult.title,
                displayLabel: `${objective.title} / ${keyResult.title}`,
              })),
            })),
          ]}
          onValueChange={(value) => setFilters({
            codexProjectId: value.startsWith("codex:") ? value.slice("codex:".length) : undefined,
            projectId: value.startsWith("project:") ? value.slice("project:".length) : undefined,
            keyResultId: value.startsWith("kr:") ? value.slice("kr:".length) : undefined,
          })}
        />
        {(filters.codexProjectId || filters.projectId || filters.keyResultId) && <button type="button" onClick={() => setFilters({})}>清除筛选</button>}
      </div>
      {mode === "board"
        ? <BoardView tasks={tasks} dashboard={dashboard} busy={busy} run={run} onOpenTask={onOpenTask} />
        : <TimelineView tasks={tasks} dashboard={dashboard} zoom={zoom} busy={busy} run={run} onZoomChange={setZoom} onOpenTask={onOpenTask} />}
    </section>
  );
}

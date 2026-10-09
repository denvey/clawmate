import { taskAiSession } from "../lib/execution-board";
import { Check, Clock3, ExternalLink, Pause, Play } from "lucide-react";
import { taskExternalTarget } from "../lib/external-links";
import { dueLabel, priorityLabel, taskTierMark } from "../lib/format";
import type { DesktopTask } from "../types";

export function TaskRow({ task, onToggle, active, paused, planned, busy, onOpen, onFocus, onOpenExternal }: {
  task: DesktopTask;
  onToggle: (task: DesktopTask) => void;
  active: boolean;
  paused: boolean;
  planned: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onFocus: (task: DesktopTask) => void;
  onOpenExternal?: (task: DesktopTask) => void;
}) {
  const completed = task.status === "completed";
  const cancelled = task.status === "cancelled";
  const ended = completed || cancelled;
  const acceptanceRequired = Boolean(taskAiSession(task) && !ended && task.workflowState !== "accepted");
  const estimatedMinutes = task.estimatedPomodoros ? task.estimatedPomodoros * 25 : undefined;
  const externalTarget = taskExternalTarget(task);
  const tierMark = taskTierMark(task.tier);
  return (
    <div className={`task-row ${active ? "is-active" : ""} ${ended ? "is-complete" : ""} ${externalTarget ? "has-external" : ""}`}>
      <button
        className="task-check"
        onClick={() => onToggle(task)}
        disabled={busy || acceptanceRequired}
        aria-label={acceptanceRequired ? `${task.title} 需要先完成人工验收` : `${ended ? "重开任务" : "完成任务"} ${task.title}`}
        title={acceptanceRequired ? "打开任务，确认人工验收后完成" : ended ? "重新打开任务" : "标记任务已完成"}
      >
        {ended && <Check size={14} />}
      </button>
      <button className="task-main" onClick={() => onOpen(task.id)} disabled={busy} aria-label={`打开任务 ${task.title}`}>
        <span className="task-title">
          {tierMark && <span className="task-tier-mark" aria-hidden="true">{tierMark}</span>}
          {task.title}
        </span>
        <span className="task-meta">
          {task.tier === "frog" && <span className="tier-label tier-frog" title="今日青蛙：当日主线要务">🐸 青蛙</span>}
          {task.tier === "habit" && <span className="tier-label tier-habit" title="蝌蚪：需要养成的作息或习惯">•〰 蝌蚪</span>}
          <span className={`priority priority-${task.priority}`}>{priorityLabel(task.priority)}</span>
          {cancelled && <span className="ended-label">已取消</span>}
          {planned && <span className="planned-label">今日</span>}
          {task.classificationStatus === "unclassified" || task.classificationStatus === "classifying" ? <span className="classification-label">AI 归类中</span> : null}
          {task.classificationStatus === "needs_confirmation" || task.classificationStatus === "failed" ? <span className="classification-label needs-confirmation">待确认路径</span> : null}
          {task.workflowState === "defining" && <span className="workflow-label">定义中</span>}
          {task.workflowState === "ready" && <span className="workflow-label">待执行</span>}
          {task.workflowState === "executing" && <span className="workflow-label">AI 执行中</span>}
          {task.workflowState === "awaiting_acceptance" && <span className="workflow-label awaiting">待验收</span>}
          {task.workflowState === "changes_requested" && <span className="workflow-label changes">待返工</span>}
          {task.workflowState === "accepted" && <span className="workflow-label accepted">已验收</span>}
          {active && <span className={`focus-state-label ${paused ? "is-paused" : ""}`}>{paused ? "专注暂停中" : "当前专注"}</span>}
          {dueLabel(task.dueAt) && <span>{dueLabel(task.dueAt)}</span>}
          {estimatedMinutes && <span className="task-estimate"><Clock3 size={11} />{estimatedMinutes} 分钟</span>}
        </span>
      </button>
      {externalTarget && (
        <button
          className="task-external"
          onClick={() => onOpenExternal?.(task)}
          disabled={busy}
          aria-label={`在飞书中打开 ${task.title}`}
          title={task.externalUrl ? "在飞书中打开" : "飞书未提供直达链接，将打开飞书任务"}
        >
          <ExternalLink size={15} />
          <span>飞书</span>
        </button>
      )}
      {!ended ? (
        <button
          className={`task-focus ${active ? "is-active" : ""}`}
          onClick={() => onFocus(task)}
          disabled={busy}
          aria-label={active ? (paused ? `继续专注 ${task.title}` : `暂停专注 ${task.title}`) : `开始专注 ${task.title}`}
          title={active ? (paused ? "继续专注" : "暂停专注") : "开始专注"}
        >
          {active && !paused ? <Pause size={16} fill="currentColor" /> : <Play size={17} fill="currentColor" />}
        </button>
      ) : <span className="task-focus-placeholder" aria-hidden="true" />}
    </div>
  );
}

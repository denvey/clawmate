import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { CornerDownLeft, Inbox, ListPlus, Sparkles } from "lucide-react";
import { captureInboxItem, createTask, improveTaskDraft } from "../lib/backend";
import type { ActionRunner } from "../lib/actions";
import type { TaskDraftImprovement } from "../types";

export type QuickCaptureHandle = {
  focus: () => void;
};

export const QuickCapture = forwardRef<QuickCaptureHandle, {
  busy: boolean;
  run: ActionRunner;
  onCreateTask: () => void;
  focusRequest?: number;
  autoFocus?: boolean;
  onCompleted?: () => void;
}>(function QuickCapture({ busy, run, onCreateTask, focusRequest, autoFocus = false, onCompleted }, ref) {
  const [title, setTitle] = useState("");
  const [improvement, setImprovement] = useState<TaskDraftImprovement>();
  const [improving, setImproving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const focus = () => inputRef.current?.focus();
  useImperativeHandle(ref, () => ({ focus }), []);

  useEffect(() => {
    if (autoFocus || focusRequest) focus();
  }, [autoFocus, focusRequest]);

  const reset = () => {
    setTitle("");
    setImprovement(undefined);
    onCompleted?.();
  };

  const addTask = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) return;
    const completed = await run(
      "create-task",
      () => createTask(normalizedTitle, { addToToday: true }),
      "任务已加入今天，目标路径将在后台归类",
    );
    if (completed) reset();
  };

  const captureInbox = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) return;
    const completed = await run(
      "capture-inbox-item",
      () => captureInboxItem(normalizedTitle),
      "已记入收件箱，不会计入待办和逾期",
    );
    if (completed) reset();
  };

  const improve = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle || improving) return;
    let nextImprovement: TaskDraftImprovement | undefined;
    setImproving(true);
    const completed = await run(
      "improve-task-draft",
      async () => { nextImprovement = await improveTaskDraft({ title: normalizedTitle }); },
      "任务草稿已由 AI 完善",
    );
    setImproving(false);
    if (!completed || !nextImprovement) return;
    setTitle(nextImprovement.title);
    setImprovement(nextImprovement);
    focus();
  };

  const adoptBreakdown = async () => {
    const steps = improvement?.suggestedSteps ?? [];
    if (steps.length < 2) return;
    const completed = await run(
      "create-task-breakdown",
      async () => {
        for (const step of steps) await createTask(step, { addToToday: true });
      },
      `已拆成 ${steps.length} 项今日任务，目标路径将在后台归类`,
    );
    if (completed) reset();
  };

  return (
    <div className="quick-capture">
      <form className="quick-add quick-capture__form" onSubmit={(event) => { event.preventDefault(); void addTask(); }}>
        <input
          ref={inputRef}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setImprovement(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (event.altKey) void captureInbox();
            else void addTask();
          }}
          placeholder="输入任务，可先让 AI 写清楚"
          aria-label="任务标题"
        />
        {title.trim() && (
          <button
            type="button"
            className={`quick-add-ai ${improving ? "is-loading" : ""}`}
            onClick={() => void improve()}
            disabled={busy || improving}
            aria-label={improving ? "AI 正在完善任务" : "AI 完善任务"}
            title="AI 完善任务"
          >
            <Sparkles size={14} aria-hidden="true" />
          </button>
        )}
        <span className="quick-add__action-cluster">
          <span className="quick-add__hover-actions">
            <button
              type="button"
              className="quick-add-inbox"
              onClick={() => void captureInbox()}
              disabled={busy || !title.trim()}
              aria-label="存入收件箱"
              title="存入收件箱（⌥↵）"
            >
              <Inbox size={14} aria-hidden="true" />
            </button>
            <button type="button" className="quick-add-detail" onClick={onCreateTask} disabled={busy} aria-label="填写完整任务" title="填写完整任务">
              <ListPlus size={15} aria-hidden="true" />
            </button>
          </span>
          <button className="quick-add-submit" type="submit" disabled={busy || !title.trim()} aria-label="添加今日任务" title="添加今日任务（↵）">
            <CornerDownLeft size={15} aria-hidden="true" />
          </button>
        </span>
      </form>

      {improvement && improvement.suggestedSteps.length > 1 && (
        <div className="quick-add-assist" aria-live="polite">
          <div className="quick-add-assist__intro">
            <Sparkles size={14} aria-hidden="true" />
            <span>
              <strong>这项任务值得拆开</strong>
              <small>{improvement.reason ?? "拆成独立动作后，更容易开始和验收。"}</small>
            </span>
          </div>
          <ol>
            {improvement.suggestedSteps.map((step) => <li key={step}>{step}</li>)}
          </ol>
          <div className="quick-add-assist__actions">
            <button type="button" onClick={() => setImprovement(undefined)} disabled={busy}>保留单项</button>
            <button type="button" className="is-primary" onClick={() => void adoptBreakdown()} disabled={busy}>
              拆成 {improvement.suggestedSteps.length} 项
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

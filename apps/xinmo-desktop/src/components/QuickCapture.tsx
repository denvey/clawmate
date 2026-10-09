import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Code2, CornerDownLeft, Inbox, ListPlus, Sparkles, X } from "lucide-react";
import { captureInboxItem, createQuickCodexTask, createTask, improveTaskDraft, saveTaskImageAttachment } from "../lib/backend";
import type { ActionRunner } from "../lib/actions";
import type { CodexProject, TaskDraftImprovement, TaskImageAttachmentInput } from "../types";
import { SelectControl } from "./FormControls";

type PendingImage = {
  id: string;
  file: File;
  previewUrl: string;
};

const MAX_IMAGES = 4;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const QUICK_CODEX_PROJECT_KEY = "xinmo.quick-codex-project";

export type QuickCaptureHandle = {
  focus: () => void;
};

export const QuickCapture = forwardRef<QuickCaptureHandle, {
  busy: boolean;
  run: ActionRunner;
  onCreateTask: () => void;
  codexProjects?: CodexProject[];
  focusRequest?: number;
  autoFocus?: boolean;
  onCompleted?: () => void;
}>(function QuickCapture({ busy, run, onCreateTask, codexProjects = [], focusRequest, autoFocus = false, onCompleted }, ref) {
  const [title, setTitle] = useState("");
  const [improvement, setImprovement] = useState<TaskDraftImprovement>();
  const [improving, setImproving] = useState(false);
  const [images, setImages] = useState<PendingImage[]>([]);
  const [attachmentError, setAttachmentError] = useState<string>();
  const [codexProjectId, setCodexProjectId] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<PendingImage[]>([]);

  const focus = () => inputRef.current?.focus();
  useImperativeHandle(ref, () => ({ focus }), []);

  useEffect(() => {
    if (autoFocus || focusRequest) focus();
  }, [autoFocus, focusRequest]);

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  useEffect(() => () => {
    for (const image of imagesRef.current) URL.revokeObjectURL(image.previewUrl);
  }, []);

  useEffect(() => {
    const remembered = typeof window !== "undefined" ? window.localStorage.getItem(QUICK_CODEX_PROJECT_KEY) : null;
    const next = codexProjects.some((project) => project.id === codexProjectId)
      ? codexProjectId
      : codexProjects.find((project) => project.id === remembered)?.id ?? codexProjects[0]?.id ?? "";
    if (next !== codexProjectId) setCodexProjectId(next);
  }, [codexProjectId, codexProjects]);

  const reset = () => {
    for (const image of imagesRef.current) URL.revokeObjectURL(image.previewUrl);
    imagesRef.current = [];
    setImages([]);
    setTitle("");
    setImprovement(undefined);
    setAttachmentError(undefined);
    onCompleted?.();
  };

  const attachmentInputs = async (): Promise<TaskImageAttachmentInput[]> => Promise.all(images.map(async (image) => ({
    fileName: image.file.name || undefined,
    mimeType: image.file.type,
    bytes: Array.from(new Uint8Array(await image.file.arrayBuffer())),
    source: "clipboard" as const,
  })));

  const persistImages = async (taskId: string) => {
    const inputs = await attachmentInputs();
    for (const input of inputs) await saveTaskImageAttachment(taskId, input);
  };

  const addTask = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) return;
    const completed = await run(
      "create-task",
      async () => {
        const task = await createTask(normalizedTitle, { addToToday: true });
        await persistImages(task.id);
      },
      "任务已加入今天，目标路径将在后台归类",
    );
    if (completed) reset();
  };

  const captureInbox = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) return;
    const completed = await run(
      "capture-inbox-item",
      async () => {
        const task = await captureInboxItem(normalizedTitle);
        await persistImages(task.id);
      },
      "已记入收件箱，不会计入待办和逾期",
    );
    if (completed) reset();
  };

  const executeWithCodex = async () => {
    const normalizedTitle = title.trim();
    if (!normalizedTitle || images.length === 0) return;
    if (!codexProjectId) {
      setAttachmentError("请先在完整任务中添加一个 Codex 工作目录");
      return;
    }
    const completed = await run(
      "create-quick-codex-task",
      async () => {
        const inputs = await attachmentInputs();
        await createQuickCodexTask(normalizedTitle, codexProjectId, inputs);
        window.localStorage.setItem(QUICK_CODEX_PROJECT_KEY, codexProjectId);
      },
      "已创建今日任务，并把截图交给 Codex 执行",
    );
    if (completed) reset();
  };

  const addPastedImages = (files: File[]) => {
    setAttachmentError(undefined);
    const supported = files.filter((file) => ["image/png", "image/jpeg"].includes(file.type));
    if (supported.length !== files.length) {
      setAttachmentError("暂时只支持 PNG 和 JPEG 图片");
    }
    const available = Math.max(0, MAX_IMAGES - imagesRef.current.length);
    if (supported.length > available) setAttachmentError(`单个任务最多添加 ${MAX_IMAGES} 张截图`);
    const accepted = supported.slice(0, available).filter((file) => {
      if (file.size <= MAX_IMAGE_BYTES) return true;
      setAttachmentError("单张图片不能超过 15 MB");
      return false;
    });
    if (accepted.length === 0) return;
    const next = accepted.map((file) => ({ id: crypto.randomUUID(), file, previewUrl: URL.createObjectURL(file) }));
    setImages((current) => [...current, ...next]);
  };

  const removeImage = (id: string) => {
    setImages((current) => {
      const removed = current.find((image) => image.id === id);
      if (removed) URL.revokeObjectURL(removed.previewUrl);
      return current.filter((image) => image.id !== id);
    });
    setAttachmentError(undefined);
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
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.items)
              .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
              .map((item) => item.getAsFile())
              .filter((file): file is File => Boolean(file));
            if (files.length === 0) return;
            event.preventDefault();
            addPastedImages(files);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if ((event.metaKey || event.ctrlKey) && images.length > 0) void executeWithCodex();
            else if (event.altKey) void captureInbox();
            else void addTask();
          }}
          placeholder={images.length > 0 ? "说明截图里需要处理的问题" : "输入任务，也可以直接粘贴截图"}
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

      {images.length > 0 && (
        <section className="quick-attachments" aria-label="待添加的图片附件">
          <div className="quick-attachments__previews">
            {images.map((image, index) => (
              <figure key={image.id}>
                <img src={image.previewUrl} alt={`待添加截图 ${index + 1}`} />
                <button type="button" onClick={() => removeImage(image.id)} aria-label={`移除截图 ${index + 1}`} title="移除截图">
                  <X size={12} />
                </button>
              </figure>
            ))}
          </div>
          <div className="quick-attachments__execution">
            <Code2 size={14} aria-hidden="true" />
            {codexProjects.length > 0 ? (
              <>
                <span>交给</span>
                <SelectControl
                  value={codexProjectId}
                  groups={[{ options: codexProjects.map((project) => ({ value: project.id, label: project.name })) }]}
                  onValueChange={(value) => {
                    setCodexProjectId(value);
                    setAttachmentError(undefined);
                  }}
                  className="quick-codex-project-select"
                  ariaLabel="快速执行的 Codex 工作目录"
                />
              </>
            ) : <span>先在完整任务中添加 Codex 工作目录</span>}
          </div>
          <footer className="quick-attachments__footer">
            <small>文字和截图会保存到同一条心魔任务，并在后台持续跟踪。</small>
            <kbd aria-label="Command 加回车直接执行" title="Command + Enter 直接执行">⌘↵</kbd>
          </footer>
          {attachmentError && <p role="alert">{attachmentError}</p>}
        </section>
      )}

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

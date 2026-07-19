import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Flame, Heart, Sparkles } from "lucide-react";
import { getDashboardState, isTauri } from "../lib/backend";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { DashboardState, DesktopCompanion, DesktopCompanionMessage, FocusSessionState } from "../types";
import { PetNotificationSprite, useReducedMotion, type PetNotificationAction } from "./PetNotificationSprite";
import { petAnimationDurationMs, PetSprite, pointerToLookDirection, type PetAnimation } from "./PetSprite";

export const DEFAULT_PET_SPRITE_SHEET = "/pets/yunji-campus-realistic/spritesheet.webp";

export type { PetNotificationAction } from "./PetNotificationSprite";

export const DEFAULT_PET_NOTIFICATION_CLOSEUPS: Record<PetNotificationAction, string> = {
  attention: "/pets/yunji-campus-realistic/closeup-sheets/attention.webp",
  remind: "/pets/yunji-campus-realistic/closeup-sheets/remind.webp",
  encourage: "/pets/yunji-campus-realistic/closeup-sheets/encourage.webp",
  wave: "/pets/yunji-campus-realistic/closeup-sheets/wave.webp",
};

export interface PetNotificationMotionAsset {
  src: string;
  posterSrc: string;
  entryDurationMs?: number;
  idleSrc?: string;
  exitSrc?: string;
  exitDurationMs?: number;
}

export const PET_NOTIFICATION_EXIT_DURATION_MS = 4_050;

export const DEFAULT_PET_NOTIFICATION_MOTION: Partial<Record<PetNotificationAction, PetNotificationMotionAsset>> = {
  attention: {
    src: "/pets/yunji-campus-realistic/motion/attention-live-24fps.webp",
    posterSrc: "/pets/yunji-campus-realistic/motion/attention-live-poster.webp",
    entryDurationMs: 4_050,
    idleSrc: "/pets/yunji-campus-realistic/motion/idle-live-24fps.webp",
    exitSrc: "/pets/yunji-campus-realistic/motion/exit-live-24fps.webp",
    exitDurationMs: PET_NOTIFICATION_EXIT_DURATION_MS,
  },
  remind: {
    src: "/pets/yunji-campus-realistic/motion/remind-live-24fps.webp",
    posterSrc: "/pets/yunji-campus-realistic/motion/remind-live-poster.webp",
    entryDurationMs: 5_050,
    idleSrc: "/pets/yunji-campus-realistic/motion/idle-live-24fps.webp",
    exitSrc: "/pets/yunji-campus-realistic/motion/exit-live-24fps.webp",
    exitDurationMs: PET_NOTIFICATION_EXIT_DURATION_MS,
  },
  encourage: {
    src: "/pets/yunji-campus-realistic/motion/encourage-live-24fps.webp",
    posterSrc: "/pets/yunji-campus-realistic/motion/encourage-live-poster.webp",
    entryDurationMs: 5_050,
    idleSrc: "/pets/yunji-campus-realistic/motion/idle-live-24fps.webp",
    exitSrc: "/pets/yunji-campus-realistic/motion/exit-live-24fps.webp",
    exitDurationMs: PET_NOTIFICATION_EXIT_DURATION_MS,
  },
  wave: {
    src: "/pets/yunji-campus-realistic/motion/break-live-24fps.webp",
    posterSrc: "/pets/yunji-campus-realistic/motion/break-live-poster.webp",
    entryDurationMs: 5_050,
    idleSrc: "/pets/yunji-campus-realistic/motion/idle-live-24fps.webp",
    exitSrc: "/pets/yunji-campus-realistic/motion/exit-live-24fps.webp",
    exitDurationMs: PET_NOTIFICATION_EXIT_DURATION_MS,
  },
};

type DragAnimation = Extract<PetAnimation, "running-right" | "running-left">;

export type PetDialogSource = "status" | "pomodoro" | "supervision" | "random" | "break";

export interface PetDialogMessage {
  id: string;
  source: PetDialogSource;
  label: string;
  text: string;
  dismissible: boolean;
  persistentId?: string;
  createdAt?: string;
}

const DRAG_ANIMATION_SETTLE_MS = 180;
export const DRAG_MOVE_EVENT_GRACE_MS = 250;
const DRAG_GESTURE_IDLE_TIMEOUT_MS = 1_200;
export type PetWindowViewportMode = "compact" | "dialog" | "notification";

const PET_WINDOW_SIZES: Record<PetWindowViewportMode, { width: number; height: number }> = {
  compact: { width: 176, height: 220 },
  dialog: { width: 176, height: 300 },
  notification: { width: 220, height: 400 },
};
const MAX_EVENT_MESSAGES = 8;
const DISMISSED_MESSAGE_STORAGE_KEY = "xinmo.pet.dismissed-message-ids";

const MODE_LABEL: Record<DesktopCompanion["mode"], string> = {
  push: "盯着你",
  care: "陪着你",
  neutral: "在这儿",
};

function companionImageSrc(path: string): string {
  if (!isTauri || /^(?:https?:|data:|blob:|asset:)/i.test(path)) return path;
  if (path.startsWith("file://")) {
    return convertFileSrc(decodeURIComponent(new URL(path).pathname));
  }
  return convertFileSrc(path);
}

export function appendPetDialogMessage(
  current: PetDialogMessage[],
  message: PetDialogMessage,
): PetDialogMessage[] {
  if (current.some((candidate) => candidate.id === message.id)) return current;
  if (current[0]?.source === message.source && current[0]?.text === message.text) return current;
  return [message, ...current].slice(0, MAX_EVENT_MESSAGES);
}

export function notificationActionForMessage(
  message?: Pick<PetDialogMessage, "source" | "dismissible">,
): PetNotificationAction | undefined {
  if (!message?.dismissible) return undefined;
  if (message.source === "supervision") return "remind";
  if (message.source === "pomodoro") return "encourage";
  if (message.source === "break") return "wave";
  return "attention";
}

export interface PomodoroCompletionCue {
  source: Extract<PetDialogSource, "pomodoro" | "break">;
  label: string;
  text: string;
  animation: Extract<PetAnimation, "jumping" | "waving">;
}

export function pomodoroCompletionCue(
  finishedPhase: FocusSessionState["phase"],
): PomodoroCompletionCue {
  if (finishedPhase === "focus") {
    return {
      source: "pomodoro",
      label: "专注完成",
      text: "做得很好，这一轮专注稳稳完成了。先放松一下吧。",
      animation: "jumping",
    };
  }
  return {
    source: "break",
    label: "休息完成",
    text: "休息好了，状态收回来。开始下一轮专注吧。",
    animation: "waving",
  };
}

function dismissedRemoteMessageIds(): Set<string> {
  if (typeof localStorage === "undefined") return new Set();
  try {
    const value = JSON.parse(localStorage.getItem(DISMISSED_MESSAGE_STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function rememberDismissedRemoteMessage(id: string): void {
  if (typeof localStorage === "undefined") return;
  const ids = [...dismissedRemoteMessageIds(), id].slice(-50);
  localStorage.setItem(DISMISSED_MESSAGE_STORAGE_KEY, JSON.stringify(ids));
}

export function companionAnimation(
  _companion: DesktopCompanion,
  focusSession?: FocusSessionState,
): PetAnimation {
  if (focusSession?.status === "running" && focusSession.phase === "focus") return "running";
  if (focusSession?.status === "paused") return "waiting";
  if (focusSession?.status === "running") return "idle";
  return "idle";
}

export function dragAnimationForHorizontalDelta(
  deltaX: number,
  previous: DragAnimation = "running-right",
): DragAnimation {
  if (deltaX > 1) return "running-right";
  if (deltaX < -1) return "running-left";
  return previous;
}

export function dragAnimationForWindowMove(
  dragging: boolean,
  deltaX: number,
  previous?: DragAnimation,
): DragAnimation | undefined {
  if (!dragging) return undefined;
  return dragAnimationForHorizontalDelta(deltaX, previous);
}

export function dragMoveEventBelongsToGesture(
  dragging: boolean,
  graceUntil: number,
  now: number,
): boolean {
  return dragging || now <= graceUntil;
}

export function bottomAnchoredWindowY(
  currentY: number,
  currentHeight: number,
  targetHeight: number,
): number {
  return currentY + currentHeight - targetHeight;
}

export function rightAnchoredWindowX(
  currentX: number,
  currentWidth: number,
  targetWidth: number,
): number {
  return currentX + currentWidth - targetWidth;
}

export function petWindowSizeForMode(mode: PetWindowViewportMode): { width: number; height: number } {
  return { ...PET_WINDOW_SIZES[mode] };
}

async function resizePetWindowForMode(mode: PetWindowViewportMode): Promise<void> {
  if (!isTauri) return;
  const petWindow = getCurrentWindow();
  const [position, size, scaleFactor] = await Promise.all([
    petWindow.outerPosition(),
    petWindow.outerSize(),
    petWindow.scaleFactor(),
  ]);
  const targetLogicalSize = petWindowSizeForMode(mode);
  const targetPhysicalWidth = Math.round(targetLogicalSize.width * scaleFactor);
  const targetPhysicalHeight = Math.round(targetLogicalSize.height * scaleFactor);
  if (size.width === targetPhysicalWidth && size.height === targetPhysicalHeight) return;

  const targetPosition = new PhysicalPosition(
    rightAnchoredWindowX(position.x, size.width, targetPhysicalWidth),
    bottomAnchoredWindowY(position.y, size.height, targetPhysicalHeight),
  );
  const targetSize = new LogicalSize(targetLogicalSize.width, targetLogicalSize.height);
  const expanding = targetPhysicalWidth > size.width || targetPhysicalHeight > size.height;
  if (expanding) {
    await petWindow.setPosition(targetPosition);
    await petWindow.setSize(targetSize);
  } else {
    await petWindow.setSize(targetSize);
    await petWindow.setPosition(targetPosition);
  }
}

/**
 * 桌宠本体：优先播放 Codex v2 精灵图，加载失败时回退到透明人物图或状态 icon。
 * 消息默认折叠成计数圆点，点击后在角色头顶展开为窄气泡。
 */
export function CompanionPet({
  companion,
  focusSession,
  dialogMessages,
  animationOverride,
  spriteSheetSrc = DEFAULT_PET_SPRITE_SHEET,
  notificationCloseups = DEFAULT_PET_NOTIFICATION_CLOSEUPS,
  notificationMotion = DEFAULT_PET_NOTIFICATION_MOTION,
  onDialogExpandedChange,
  onViewportModeChange,
  onDismissDialogMessage,
}: {
  companion: DesktopCompanion;
  focusSession?: FocusSessionState;
  dialogMessages?: PetDialogMessage[];
  animationOverride?: PetAnimation;
  spriteSheetSrc?: string;
  notificationCloseups?: Record<PetNotificationAction, string>;
  notificationMotion?: Partial<Record<PetNotificationAction, PetNotificationMotionAsset>>;
  onDialogExpandedChange?: (expanded: boolean) => void;
  onViewportModeChange?: (mode: PetWindowViewportMode) => void;
  onDismissDialogMessage?: (message: PetDialogMessage) => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const [spriteFailed, setSpriteFailed] = useState(false);
  const [notificationCloseupFailed, setNotificationCloseupFailed] = useState(false);
  const [lookDirection, setLookDirection] = useState<number>();
  const [dialogExpanded, setDialogExpanded] = useState(false);
  const [exitingMessageId, setExitingMessageId] = useState<string>();
  const exitTimer = useRef<number | undefined>(undefined);
  const previousActiveMessageId = useRef<string | undefined>(undefined);
  const reducedMotion = useReducedMotion();
  const messages = useMemo<PetDialogMessage[]>(() => {
    if (dialogMessages) return dialogMessages;
    const text = companion.message.trim();
    return text ? [{
      id: `status:${text}`,
      source: "status",
      label: companion.willpowerLevel,
      text,
      dismissible: false,
    }] : [];
  }, [companion.message, companion.willpowerLevel, dialogMessages]);
  const activeMessage = messages[0];
  const hasMessage = Boolean(activeMessage);
  const notificationMessageId = activeMessage?.dismissible ? activeMessage.id : undefined;
  const notificationAction = notificationActionForMessage(activeMessage);
  const notificationCloseupSrc = notificationAction ? notificationCloseups[notificationAction] : undefined;
  const notificationMotionAsset = notificationAction ? notificationMotion[notificationAction] : undefined;
  const notificationExiting = Boolean(notificationMessageId && exitingMessageId === notificationMessageId);
  const viewportMode: PetWindowViewportMode = notificationMessageId
    ? "notification"
    : dialogExpanded ? "dialog" : "compact";
  const imageSrc = useMemo(
    () => companion.selfiePath ? companionImageSrc(companion.selfiePath) : undefined,
    [companion.selfiePath],
  );
  const ModeIcon = companion.mode === "push" ? Flame : companion.mode === "care" ? Heart : Sparkles;
  const animation = animationOverride ?? companionAnimation(companion, focusSession);
  const canLookAround = !animationOverride && ["idle", "waiting", "waving"].includes(animation);
  const resetLookDirection = useCallback(() => setLookDirection(undefined), []);

  const changeDialogExpanded = useCallback((expanded: boolean) => {
    setDialogExpanded(expanded);
    onDialogExpandedChange?.(expanded);
  }, [onDialogExpandedChange]);

  useEffect(() => setImageFailed(false), [imageSrc]);
  useEffect(() => setSpriteFailed(false), [spriteSheetSrc]);
  useEffect(() => setNotificationCloseupFailed(false), [notificationCloseupSrc]);
  useEffect(() => onViewportModeChange?.(viewportMode), [onViewportModeChange, viewportMode]);
  useEffect(() => () => {
    if (exitTimer.current) window.clearTimeout(exitTimer.current);
  }, []);
  useEffect(() => {
    if (!exitingMessageId || exitingMessageId === notificationMessageId) return;
    if (exitTimer.current) window.clearTimeout(exitTimer.current);
    setExitingMessageId(undefined);
  }, [exitingMessageId, notificationMessageId]);
  useEffect(() => {
    if (!canLookAround) setLookDirection(undefined);
  }, [canLookAround]);
  useEffect(() => {
    const resetWhenPointerLeavesWindow = (event: MouseEvent) => {
      if (event.relatedTarget === null) resetLookDirection();
    };
    window.addEventListener("mouseout", resetWhenPointerLeavesWindow);
    window.addEventListener("blur", resetLookDirection);
    return () => {
      window.removeEventListener("mouseout", resetWhenPointerLeavesWindow);
      window.removeEventListener("blur", resetLookDirection);
    };
  }, [resetLookDirection]);
  useEffect(() => {
    if (!hasMessage && dialogExpanded) {
      changeDialogExpanded(false);
    }
  }, [changeDialogExpanded, dialogExpanded, hasMessage]);
  useEffect(() => {
    if (
      activeMessage?.dismissible
      && previousActiveMessageId.current !== activeMessage.id
    ) {
      changeDialogExpanded(true);
    }
    previousActiveMessageId.current = activeMessage?.id;
  }, [activeMessage?.dismissible, activeMessage?.id, changeDialogExpanded]);

  const updateLookDirection = (event: React.MouseEvent<HTMLElement>) => {
    if (!canLookAround) return;
    setLookDirection(pointerToLookDirection(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect()));
  };

  const hasSprite = Boolean(spriteSheetSrc && !spriteFailed);
  const hasPortrait = !hasSprite && Boolean(imageSrc && !imageFailed);
  const hasNotificationCloseup = Boolean(
    notificationMessageId && notificationAction && notificationCloseupSrc && !notificationCloseupFailed,
  );
  const dismissNotificationMessage = (message: PetDialogMessage) => {
    if (!onDismissDialogMessage) return;
    const exitDurationMs = notificationMotionAsset?.exitDurationMs ?? 0;
    if (reducedMotion || !notificationMotionAsset?.exitSrc || exitDurationMs <= 0) {
      onDismissDialogMessage(message);
      return;
    }
    if (exitTimer.current) window.clearTimeout(exitTimer.current);
    setExitingMessageId(message.id);
    changeDialogExpanded(false);
    const revealNextMessage = messages.length > 1;
    exitTimer.current = window.setTimeout(() => {
      setExitingMessageId(undefined);
      if (revealNextMessage) changeDialogExpanded(true);
      onDismissDialogMessage(message);
    }, exitDurationMs);
  };
  const displayedMotionSrc = notificationExiting
    ? notificationMotionAsset?.exitSrc
    : notificationMotionAsset?.src;
  return (
    <div
      className={`pet-presence mode-${companion.mode} ${hasSprite ? "has-sprite" : hasPortrait ? "has-portrait" : "has-icon"} ${lookDirection !== undefined ? "is-looking" : ""} ${dialogExpanded ? "has-expanded-dialog" : ""} ${notificationMessageId ? "has-notification" : ""} ${notificationExiting ? "is-exiting-notification" : ""}`}
      aria-label={`心魔 · ${MODE_LABEL[companion.mode]}${activeMessage ? ` · ${activeMessage.text}` : ""}`}
      onMouseEnter={updateLookDirection}
      onMouseMove={updateLookDirection}
      onMouseLeave={resetLookDirection}
      onPointerLeave={resetLookDirection}
    >
      {spriteSheetSrc && (
        <img
          className="pet-sprite-preload"
          src={spriteSheetSrc}
          alt=""
          aria-hidden="true"
          onError={() => setSpriteFailed(true)}
        />
      )}
      {hasMessage && !notificationExiting && (dialogExpanded ? (
        <button
          className="pet-bubble"
          type="button"
          aria-label={activeMessage.dismissible ? "查看下一条桌宠消息" : "收起桌宠对话"}
          aria-expanded="true"
          data-pet-interactive="true"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => {
            if (activeMessage.dismissible) dismissNotificationMessage(activeMessage);
            else changeDialogExpanded(false);
          }}
        >
          <strong>{activeMessage.label}</strong>
          <span>{activeMessage.text}</span>
          {activeMessage.dismissible && (
            <small>{messages.length > 1 ? `点击查看下一条 · ${messages.length} 条` : "点击关闭"}</small>
          )}
        </button>
      ) : (
        <button
          className="pet-dialog-count"
          type="button"
          aria-label={`展开桌宠对话，${messages.length} 条消息`}
          aria-expanded="false"
          data-pet-interactive="true"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => changeDialogExpanded(true)}
        >
          <span className="pet-dialog-count__label" aria-hidden="true">{messages.length}</span>
        </button>
      ))}
      <div className="pet-figure" aria-hidden="true">
        <div
          key={notificationMessageId ?? "resting"}
          className={`pet-figure-motion ${notificationMessageId ? "is-approaching" : ""} ${hasNotificationCloseup ? "has-closeup" : ""} ${hasNotificationCloseup && notificationMotionAsset ? "has-live-motion" : ""} ${notificationExiting ? "is-exiting" : ""}`}
          data-notification-message-id={notificationMessageId}
          data-closeup-action={hasNotificationCloseup ? notificationAction : undefined}
        >
          <div className="pet-sprite-layer">
            {hasSprite ? (
              <PetSprite
                sheetSrc={spriteSheetSrc}
                animation={animation}
                lookDirection={canLookAround ? lookDirection : undefined}
                label={`心魔动作：${animation}`}
              />
            ) : hasPortrait ? (
              <img
                className="pet-portrait"
                src={imageSrc}
                alt=""
                draggable={false}
                onError={() => setImageFailed(true)}
              />
            ) : (
              <span className="pet-glyph"><ModeIcon size={46} strokeWidth={1.7} /></span>
            )}
          </div>
          {hasNotificationCloseup && notificationAction && notificationCloseupSrc && (
            <PetNotificationSprite
              key={`${notificationMessageId}:${notificationExiting ? "exit" : "entry"}`}
              action={notificationAction}
              sheetSrc={notificationCloseupSrc}
              motionSrc={displayedMotionSrc}
              posterSrc={notificationMotionAsset?.posterSrc}
              idleSrc={notificationExiting ? undefined : notificationMotionAsset?.idleSrc}
              entryDurationMs={notificationExiting ? undefined : notificationMotionAsset?.entryDurationMs}
              onError={() => setNotificationCloseupFailed(true)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * 桌宠悬浮窗：透明置顶小窗，精灵动作随专注、监督与陪伴状态切换。
 * 复用主窗同一份 companion 快照数据，整窗可拖动。
 */
export function PetWindow() {
  const [dashboard, setDashboard] = useState<DashboardState>();
  const [previewCompanion] = useState<DesktopCompanion>(() => ({
    ...COMPANION_FIXTURES.neutral,
    message: "",
    messages: [],
  }));
  const [animationOverride, setAnimationOverride] = useState<PetAnimation>();
  const [dragAnimation, setDragAnimation] = useState<DragAnimation>();
  const [eventMessages, setEventMessages] = useState<PetDialogMessage[]>([]);
  const overrideTimer = useRef<number | undefined>(undefined);
  const dragAnimationTimer = useRef<number | undefined>(undefined);
  const dragGestureTimer = useRef<number | undefined>(undefined);
  const dragAnimationRef = useRef<DragAnimation | undefined>(undefined);
  const isDraggingWindow = useRef(false);
  const dragMoveGraceUntil = useRef(0);
  const previousWindowX = useRef<number | undefined>(undefined);
  const localMessageSequence = useRef(0);
  const resizeQueue = useRef<Promise<void>>(Promise.resolve());

  const showAnimation = useCallback((animation: PetAnimation) => {
    if (overrideTimer.current) window.clearTimeout(overrideTimer.current);
    setAnimationOverride(animation);
    overrideTimer.current = window.setTimeout(() => {
      setAnimationOverride(undefined);
      overrideTimer.current = undefined;
    }, petAnimationDurationMs(animation));
  }, []);

  const finishDragGesture = useCallback((allowLateMoveEvents: boolean) => {
    const wasDragging = isDraggingWindow.current;
    isDraggingWindow.current = false;
    dragMoveGraceUntil.current = allowLateMoveEvents && wasDragging
      ? Date.now() + DRAG_MOVE_EVENT_GRACE_MS
      : 0;
    if (dragGestureTimer.current) {
      window.clearTimeout(dragGestureTimer.current);
      dragGestureTimer.current = undefined;
    }
  }, []);

  const keepDragGestureAlive = useCallback(() => {
    if (dragGestureTimer.current) window.clearTimeout(dragGestureTimer.current);
    dragGestureTimer.current = window.setTimeout(
      () => finishDragGesture(true),
      DRAG_GESTURE_IDLE_TIMEOUT_MS,
    );
  }, [finishDragGesture]);

  const enqueueLocalMessage = useCallback((
    source: Exclude<PetDialogSource, "status">,
    label: string,
    text: string,
  ) => {
    localMessageSequence.current += 1;
    const message: PetDialogMessage = {
      id: `local:${Date.now()}:${localMessageSequence.current}`,
      source,
      label,
      text,
      dismissible: true,
      createdAt: new Date().toISOString(),
    };
    setEventMessages((current) => appendPetDialogMessage(current, message));
  }, []);

  const refresh = useCallback(async () => {
    try {
      setDashboard(await getDashboardState());
    } catch {
      // 读取失败时保留上一次状态，不打断桌宠显示。
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    const remoteMessages = dashboard?.companion?.messages ?? [];
    if (remoteMessages.length === 0) return;
    const dismissed = dismissedRemoteMessageIds();
    setEventMessages((current) => {
      let next = current;
      for (const message of remoteMessages) {
        if (dismissed.has(message.id)) continue;
        next = appendPetDialogMessage(next, {
          id: `remote:${message.id}`,
          persistentId: message.id,
          source: message.source,
          label: message.source === "break" ? "休息问候" : "心魔来信",
          text: message.text,
          dismissible: true,
          createdAt: message.createdAt,
        });
      }
      return next;
    });
  }, [dashboard?.companion?.messages]);

  useEffect(() => () => {
    if (overrideTimer.current) window.clearTimeout(overrideTimer.current);
    if (dragAnimationTimer.current) window.clearTimeout(dragAnimationTimer.current);
    if (dragGestureTimer.current) window.clearTimeout(dragGestureTimer.current);
  }, []);

  useEffect(() => {
    const finish = () => finishDragGesture(true);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    return () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }, [finishDragGesture]);

  useEffect(() => {
    if (!isTauri) return;
    const petWindow = getCurrentWindow();
    let disposed = false;

    void petWindow.outerPosition()
      .then((position) => {
        if (!disposed) previousWindowX.current = position.x;
      })
      .catch(() => undefined);

    const cleanup = petWindow.onMoved(({ payload: position }) => {
      if (disposed) return;
      const previousX = previousWindowX.current;
      previousWindowX.current = position.x;
      if (previousX === undefined) return;

      const nextAnimation = dragAnimationForWindowMove(
        dragMoveEventBelongsToGesture(
          isDraggingWindow.current,
          dragMoveGraceUntil.current,
          Date.now(),
        ),
        position.x - previousX,
        dragAnimationRef.current,
      );
      if (!nextAnimation) return;
      dragAnimationRef.current = nextAnimation;
      setDragAnimation(nextAnimation);
      if (isDraggingWindow.current) keepDragGestureAlive();

      if (dragAnimationTimer.current) window.clearTimeout(dragAnimationTimer.current);
      dragAnimationTimer.current = window.setTimeout(() => {
        dragAnimationRef.current = undefined;
        setDragAnimation(undefined);
      }, DRAG_ANIMATION_SETTLE_MS);
    });

    return () => {
      disposed = true;
      void cleanup.then((unlisten) => unlisten());
    };
  }, [keepDragGestureAlive]);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = Promise.all([
      listen<{ alignment: "aligned" | "misaligned" | "uncertain" }>("supervision://analysis", (event) => {
        showAnimation(event.payload.alignment === "misaligned" ? "failed" : "review");
        if (event.payload.alignment === "misaligned") {
          enqueueLocalMessage("supervision", "注意力偏离", "好像有点跑偏了，先回到当前任务吧。");
        }
      }),
      listen<string | null>("supervision://finished", (event) => {
        if (event.payload) {
          showAnimation("failed");
          enqueueLocalMessage("supervision", "监督异常", "这次监督检查没完成，请打开主窗口查看原因。");
        }
      }),
      listen<FocusSessionState["phase"]>("pomodoro://completed", (event) => {
        const cue = pomodoroCompletionCue(event.payload);
        showAnimation(cue.animation);
        enqueueLocalMessage(cue.source, cue.label, cue.text);
      }),
      listen<DesktopCompanionMessage>("companion://test-message", (event) => {
        const message = event.payload;
        setEventMessages((current) => appendPetDialogMessage(current, {
          id: `remote:${message.id}`,
          persistentId: message.id,
          source: message.source,
          label: message.source === "break" ? "休息问候" : "心魔来信",
          text: message.text,
          dismissible: true,
          createdAt: message.createdAt,
        }));
      }),
    ]);
    return () => { void cleanup.then((listeners) => listeners.forEach((unlisten) => unlisten())); };
  }, [enqueueLocalMessage, showAnimation]);

  const startDrag = (event: React.PointerEvent) => {
    if (event.button !== 0 || !isTauri) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-pet-interactive='true']") || !target.closest(".pet-figure")) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    isDraggingWindow.current = true;
    dragMoveGraceUntil.current = 0;
    keepDragGestureAlive();
    void getCurrentWindow().startDragging()
      .catch(() => {
        finishDragGesture(false);
      });
  };

  const handleViewportModeChange = useCallback((mode: PetWindowViewportMode) => {
    resizeQueue.current = resizeQueue.current
      .catch(() => undefined)
      .then(() => resizePetWindowForMode(mode))
      .catch(() => undefined);
  }, []);

  const companion = dashboard?.companion ?? previewCompanion;

  const statusText = companion.message.trim();
  const dialogMessages: PetDialogMessage[] = [
    ...eventMessages,
    ...(statusText ? [{
      id: `status:${statusText}`,
      source: "status" as const,
      label: companion.willpowerLevel,
      text: statusText,
      dismissible: false,
    }] : []),
  ];

  const dismissDialogMessage = (message: PetDialogMessage) => {
    if (message.persistentId) rememberDismissedRemoteMessage(message.persistentId);
    setEventMessages((current) => current.filter((candidate) => candidate.id !== message.id));
  };

  return (
    <main
      className={`pet-root ${dragAnimation ? "is-dragging" : ""}`}
      onPointerDown={startDrag}
      onDoubleClick={() => showAnimation("jumping")}
    >
      <CompanionPet
        companion={companion}
        focusSession={dashboard?.focusSession}
        dialogMessages={dialogMessages}
        animationOverride={dragAnimation ?? animationOverride}
        onViewportModeChange={handleViewportModeChange}
        onDismissDialogMessage={dismissDialogMessage}
      />
    </main>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Flame, Heart, Sparkles } from "lucide-react";
import { getDashboardState, isTauri } from "../lib/backend";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { DashboardState, DesktopCompanion, FocusSessionState } from "../types";
import { PetSprite, pointerToLookDirection, type PetAnimation } from "./PetSprite";

export const DEFAULT_PET_SPRITE_SHEET = "/pets/yunji-campus-realistic/spritesheet.webp";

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
const PET_WINDOW_WIDTH = 176;
const PET_WINDOW_COLLAPSED_HEIGHT = 220;
const PET_WINDOW_EXPANDED_HEIGHT = 300;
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
  companion: DesktopCompanion,
  focusSession?: FocusSessionState,
): PetAnimation {
  if (focusSession?.status === "running" && focusSession.phase === "focus") return "running";
  if (focusSession?.status === "paused") return "waiting";
  if (focusSession?.status === "running") return "idle";
  if (companion.mode === "push") return "waiting";
  if (companion.mode === "care") return "waving";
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

export function bottomAnchoredWindowY(
  currentY: number,
  currentHeight: number,
  targetHeight: number,
): number {
  return currentY + currentHeight - targetHeight;
}

async function resizePetWindowForDialog(expanded: boolean): Promise<void> {
  if (!isTauri) return;
  const petWindow = getCurrentWindow();
  const [position, size, scaleFactor] = await Promise.all([
    petWindow.outerPosition(),
    petWindow.outerSize(),
    petWindow.scaleFactor(),
  ]);
  const targetLogicalHeight = expanded ? PET_WINDOW_EXPANDED_HEIGHT : PET_WINDOW_COLLAPSED_HEIGHT;
  const targetPhysicalHeight = Math.round(targetLogicalHeight * scaleFactor);
  if (size.height === targetPhysicalHeight) return;

  const targetPosition = new PhysicalPosition(
    position.x,
    bottomAnchoredWindowY(position.y, size.height, targetPhysicalHeight),
  );
  const targetSize = new LogicalSize(PET_WINDOW_WIDTH, targetLogicalHeight);
  if (targetPhysicalHeight > size.height) {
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
  onDialogExpandedChange,
  onDismissDialogMessage,
}: {
  companion: DesktopCompanion;
  focusSession?: FocusSessionState;
  dialogMessages?: PetDialogMessage[];
  animationOverride?: PetAnimation;
  spriteSheetSrc?: string;
  onDialogExpandedChange?: (expanded: boolean) => void;
  onDismissDialogMessage?: (message: PetDialogMessage) => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const [spriteFailed, setSpriteFailed] = useState(false);
  const [lookDirection, setLookDirection] = useState<number>();
  const [dialogExpanded, setDialogExpanded] = useState(false);
  const previousActiveMessageId = useRef<string | undefined>(undefined);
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
  const imageSrc = useMemo(
    () => companion.selfiePath ? companionImageSrc(companion.selfiePath) : undefined,
    [companion.selfiePath],
  );
  const ModeIcon = companion.mode === "push" ? Flame : companion.mode === "care" ? Heart : Sparkles;
  const animation = animationOverride ?? companionAnimation(companion, focusSession);
  const canLookAround = !animationOverride && ["idle", "waiting", "waving"].includes(animation);

  const changeDialogExpanded = useCallback((expanded: boolean) => {
    setDialogExpanded(expanded);
    onDialogExpandedChange?.(expanded);
  }, [onDialogExpandedChange]);

  useEffect(() => setImageFailed(false), [imageSrc]);
  useEffect(() => setSpriteFailed(false), [spriteSheetSrc]);
  useEffect(() => {
    if (!canLookAround) setLookDirection(undefined);
  }, [canLookAround]);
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
  return (
    <div
      className={`pet-presence mode-${companion.mode} ${hasSprite ? "has-sprite" : hasPortrait ? "has-portrait" : "has-icon"} ${lookDirection !== undefined ? "is-looking" : ""} ${dialogExpanded ? "has-expanded-dialog" : ""}`}
      aria-label={`心魔 · ${MODE_LABEL[companion.mode]}${activeMessage ? ` · ${activeMessage.text}` : ""}`}
      onMouseEnter={updateLookDirection}
      onMouseMove={updateLookDirection}
      onMouseLeave={() => setLookDirection(undefined)}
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
      {hasMessage && (dialogExpanded ? (
        <button
          className="pet-bubble"
          type="button"
          aria-label={activeMessage.dismissible ? "查看下一条桌宠消息" : "收起桌宠对话"}
          aria-expanded="true"
          data-pet-interactive="true"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => {
            if (activeMessage.dismissible) onDismissDialogMessage?.(activeMessage);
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
    </div>
  );
}

/**
 * 桌宠悬浮窗：透明置顶小窗，精灵动作随专注、监督与陪伴状态切换。
 * 复用主窗同一份 companion 快照数据，整窗可拖动。
 */
export function PetWindow() {
  const [dashboard, setDashboard] = useState<DashboardState>();
  const [previewCompanion] = useState<DesktopCompanion>(COMPANION_FIXTURES.neutral);
  const [animationOverride, setAnimationOverride] = useState<PetAnimation>();
  const [dragAnimation, setDragAnimation] = useState<DragAnimation>();
  const [eventMessages, setEventMessages] = useState<PetDialogMessage[]>([]);
  const overrideTimer = useRef<number | undefined>(undefined);
  const dragAnimationTimer = useRef<number | undefined>(undefined);
  const dragAnimationRef = useRef<DragAnimation | undefined>(undefined);
  const isDraggingWindow = useRef(false);
  const previousWindowX = useRef<number | undefined>(undefined);
  const previousFocus = useRef<FocusSessionState | undefined>(undefined);
  const localMessageSequence = useRef(0);

  const showAnimation = useCallback((animation: PetAnimation, durationMs: number) => {
    if (overrideTimer.current) window.clearTimeout(overrideTimer.current);
    setAnimationOverride(animation);
    overrideTimer.current = window.setTimeout(() => setAnimationOverride(undefined), durationMs);
  }, []);

  const enqueueLocalMessage = useCallback((
    source: Extract<PetDialogSource, "pomodoro" | "supervision">,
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
  }, []);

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
        isDraggingWindow.current,
        position.x - previousX,
        dragAnimationRef.current,
      );
      if (!nextAnimation) return;
      dragAnimationRef.current = nextAnimation;
      setDragAnimation(nextAnimation);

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
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = Promise.all([
      listen<{ alignment: "aligned" | "misaligned" | "uncertain" }>("supervision://analysis", (event) => {
        showAnimation(event.payload.alignment === "misaligned" ? "failed" : "review", 3_200);
        if (event.payload.alignment === "misaligned") {
          enqueueLocalMessage("supervision", "注意力偏离", "好像有点跑偏了，先回到当前任务吧。");
        }
      }),
      listen<string | null>("supervision://finished", (event) => {
        if (event.payload) {
          showAnimation("failed", 3_600);
          enqueueLocalMessage("supervision", "监督异常", "这次监督检查没完成，请打开主窗口查看原因。");
        }
      }),
      listen<FocusSessionState>("pomodoro://tick", (event) => {
        const previous = previousFocus.current;
        const next = event.payload;
        if (previous?.phase === "focus" && next.phase !== "focus" && next.status === "running") {
          showAnimation("jumping", 1_800);
          enqueueLocalMessage("pomodoro", "专注完成", "本轮专注结束，起来活动一下。");
        } else if (previous && previous.phase !== "focus" && next.phase === "focus" && next.status === "running") {
          showAnimation("waving", 1_800);
          enqueueLocalMessage("pomodoro", "休息结束", "休息结束，准备开始下一轮专注。");
        }
        previousFocus.current = next;
      }),
    ]);
    return () => { void cleanup.then((listeners) => listeners.forEach((unlisten) => unlisten())); };
  }, [enqueueLocalMessage, showAnimation]);

  const startDrag = (event: React.PointerEvent) => {
    if (event.button !== 0 || !isTauri) return;
    const target = event.target as HTMLElement;
    if (target.closest("[data-pet-interactive='true']") || !target.closest(".pet-figure")) return;
    isDraggingWindow.current = true;
    void getCurrentWindow().startDragging().finally(() => {
      isDraggingWindow.current = false;
    });
  };

  const handleDialogExpandedChange = useCallback((expanded: boolean) => {
    void resizePetWindowForDialog(expanded).catch(() => undefined);
  }, []);

  const companion = dashboard?.companion ?? (!isTauri ? previewCompanion : undefined);
  if (!companion) return <div className="pet-root pet-empty" onPointerDown={startDrag} />;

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
      onDoubleClick={() => showAnimation("jumping", 1_800)}
    >
      <CompanionPet
        companion={companion}
        focusSession={dashboard?.focusSession}
        dialogMessages={dialogMessages}
        animationOverride={dragAnimation ?? animationOverride}
        onDialogExpandedChange={handleDialogExpandedChange}
        onDismissDialogMessage={dismissDialogMessage}
      />
    </main>
  );
}

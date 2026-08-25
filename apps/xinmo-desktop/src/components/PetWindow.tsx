import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { listen } from "@tauri-apps/api/event";
import { cursorPosition, getCurrentWindow } from "@tauri-apps/api/window";
import { ChevronDown, ChevronUp, Flame, Heart, Sparkles, X } from "lucide-react";
import { getDashboardState, isTauri } from "../lib/backend";
import { COMPANION_FIXTURES } from "../mock/companion-fixtures";
import type { DashboardState, DesktopCompanion, DesktopCompanionMessage, FocusSessionState } from "../types";
import { useReducedMotion } from "./PetNotificationSprite";
import { petAnimationDurationMs, PetSprite, type PetAnimation } from "./PetSprite";
import { PetVideo } from "./PetVideo";
import {
  H3_PET_LIFE_ACTIONS,
  petLifeActionForSequence,
  type PetRenderableVideoAction,
  type PetVideoActionCatalog,
} from "./PetLifeActions";
import {
  H3_PET_REWARD_ACTIONS,
  randomRewardAction,
  type PetRewardRenderableAction,
} from "./PetRewardActions";
import {
  PET_CHARACTER_CHANGED_EVENT,
  PET_CHARACTER_STORAGE_KEY,
  PET_CHARACTER_TAURI_EVENT,
  PET_VIDEO_ACTIONS,
  isPetCharacterId,
  isPetVideoAction,
  petVideoActionDurationMs,
  petVideoActionsForCharacter,
  storedPetCharacterId,
  type PetCharacterId,
  type PetVideoAction,
  type PetVideoActionAsset,
} from "./PetVideoActions";

export const DEFAULT_PET_SPRITE_SHEET = "/pets/yunji-campus-realistic/spritesheet.webp";
export const DEFAULT_PET_IDLE_VIDEO = "/pets/yunji-campus-realistic/video/idle.mp4";
export const DEFAULT_PET_IDLE_FALLBACK = "/pets/yunji-campus-realistic/motion/idle-live-24fps.webp";

export type { PetVideoAction, PetVideoActionAsset } from "./PetVideoActions";

export const PET_NOTIFICATION_EXIT_DURATION_MS = PET_VIDEO_ACTIONS["exit-left"].durationMs;
export const PET_DIALOG_MESSAGE_EXIT_DURATION_MS = 180;
export const PET_DIALOG_MESSAGE_ENTER_DURATION_MS = 220;
const PET_VIDEO_ACTION_END_WATCHDOG_GRACE_MS = 1_000;
const PET_VIDEO_ACTION_HANDOFF_MS = 120;
const PET_VIDEO_IDLE_RETURN_HANDOFF_MS = 220;
export const DEFAULT_PET_VIDEO_ACTIONS = PET_VIDEO_ACTIONS;

type DragAnimation = Extract<PetAnimation, "running-right" | "running-left">;

export type PetDialogSource = "status" | "pomodoro" | "supervision" | "random" | "break";

export interface PetDialogMessage {
  id: string;
  source: PetDialogSource;
  label: string;
  text: string;
  dismissible: boolean;
  action?: PetRenderableVideoAction;
  persistentId?: string;
  createdAt?: string;
}

const DRAG_ANIMATION_SETTLE_MS = 180;
export const DRAG_MOVE_EVENT_GRACE_MS = 250;
const DRAG_GESTURE_IDLE_TIMEOUT_MS = 1_200;
export type PetWindowViewportMode = "compact" | "dialog" | "notification";

const PET_WINDOW_SIZES: Record<PetWindowViewportMode, { width: number; height: number }> = {
  compact: { width: 260, height: 310 },
  dialog: { width: 260, height: 420 },
  notification: { width: 300, height: 520 },
};
const PET_WINDOW_VERTICAL_PADDING_PX = 20;
const MAX_EVENT_MESSAGES = 8;
const DISMISSED_MESSAGE_STORAGE_KEY = "xinmo.pet.dismissed-message-ids";
const PET_DIALOG_COLLAPSED_RESERVED_SPACE_PX = 138;
const PET_DIALOG_EXPANDED_MAX_RESERVED_SPACE_PX = 320;
const PET_DIALOG_MEASURED_SAFE_GAP_PX = 22;
export const PET_SCALE_STORAGE_KEY = "xinmo.pet.scale";
export const PET_SCALE_CHANGED_EVENT = "pet://scale-changed";
export const PET_SCALE_MIN = 0.75;
export const PET_SCALE_MAX = 1.6;
export const PET_SCALE_STEP = 0.05;
export const DEFAULT_PET_SCALE = 1;
const PET_HIT_TEST_POLL_MS = 40;
const PET_HIT_TEST_ACTIVE_POLL_MS = 8;
const PET_HIT_TEST_ACTIVE_MARGIN_PX = 180;
const PET_HIT_TEST_ENTER_SLOP_PX = 8;
const PET_HIT_TEST_RETAIN_SLOP_PX = 16;
const PET_NATIVE_ALPHA_HIT_SLOP_PX = 10;
const PET_NATIVE_ALPHA_MASK_HEADER_BYTES = 20;
const PET_NATIVE_ALPHA_MASK_MAGIC = "H3MASK1";
const PET_NATIVE_ALPHA_MASK_RETRY_MS = 5_000;
const PET_DRAG_CLICK_TOLERANCE_PX = 4;
const PET_NATIVE_ALPHA_FALLBACK_BOUNDS = {
  left: 17 / 48,
  right: 33 / 48,
  top: 1 / 64,
  bottom: 62 / 64,
} as const;

interface NativeAlphaHitMask {
  bytesPerFrame: number;
  data?: Uint8Array;
  failed: boolean;
  fps: number;
  frameCount: number;
  height: number;
  loading: boolean;
  retryAt: number;
  width: number;
}

const nativeAlphaHitMasks = new Map<string, NativeAlphaHitMask>();

export function petHitTestPollDelay(cursorNearWindow: boolean): number {
  return cursorNearWindow ? PET_HIT_TEST_ACTIVE_POLL_MS : PET_HIT_TEST_POLL_MS;
}

export function petDialogReservedSpace(messageCount: number, expanded: boolean): number {
  const count = Math.max(0, Math.floor(messageCount));
  if (count === 0) return 0;
  if (!expanded) return PET_DIALOG_COLLAPSED_RESERVED_SPACE_PX;

  const activeCardHeight = 58;
  const previewCardsHeight = Math.max(0, count - 1) * 58;
  const itemGaps = count * 8;
  const stackChrome = 12 + 34 + 14 + 8;
  return Math.min(
    PET_DIALOG_EXPANDED_MAX_RESERVED_SPACE_PX,
    activeCardHeight + previewCardsHeight + itemGaps + stackChrome,
  );
}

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
  message?: Pick<PetDialogMessage, "source" | "dismissible" | "action">,
): PetRenderableVideoAction | undefined {
  if (!message?.dismissible) return undefined;
  if (message.action) return message.action;
  if (message.source === "supervision") return "remind";
  if (message.source === "pomodoro") return "success";
  if (message.source === "break") return "stretch";
  if (message.source === "random") return "wave";
  return "attention";
}

export interface PomodoroCompletionCue {
  source: Extract<PetDialogSource, "pomodoro" | "break">;
  label: string;
  text: string;
  animation: Extract<PetAnimation, "jumping" | "waving">;
  action: PetRewardRenderableAction | Extract<PetVideoAction, "confirm">;
}

export function pomodoroCompletionCue(
  finishedPhase: FocusSessionState["phase"],
  focusRewardAction: PetRewardRenderableAction = "success",
): PomodoroCompletionCue {
  if (finishedPhase === "focus") {
    return {
      source: "pomodoro",
      label: "专注完成",
      text: "做得很好，这一轮专注稳稳完成了。先放松一下吧。",
      animation: "jumping",
      action: focusRewardAction,
    };
  }
  return {
    source: "break",
    label: "休息完成",
    text: "休息好了，状态收回来。开始下一轮专注吧。",
    animation: "waving",
    action: "confirm",
  };
}

function dismissedRemoteMessageIds(): Set<string> {
  if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") return new Set();
  try {
    const value = JSON.parse(localStorage.getItem(DISMISSED_MESSAGE_STORAGE_KEY) ?? "[]");
    return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function rememberDismissedRemoteMessage(id: string): void {
  if (typeof localStorage === "undefined" || typeof localStorage.setItem !== "function") return;
  const ids = [...dismissedRemoteMessageIds(), id].slice(-50);
  localStorage.setItem(DISMISSED_MESSAGE_STORAGE_KEY, JSON.stringify(ids));
}

export function clampPetScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_PET_SCALE;
  return Math.min(PET_SCALE_MAX, Math.max(PET_SCALE_MIN, Math.round(scale / PET_SCALE_STEP) * PET_SCALE_STEP));
}

export function storedPetScale(): number {
  if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") return DEFAULT_PET_SCALE;
  return clampPetScale(Number(localStorage.getItem(PET_SCALE_STORAGE_KEY) ?? DEFAULT_PET_SCALE));
}

export function rememberPetScale(scale: number): void {
  if (typeof localStorage === "undefined" || typeof localStorage.setItem !== "function") return;
  localStorage.setItem(PET_SCALE_STORAGE_KEY, String(clampPetScale(scale)));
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

export function notificationActionForAnimation(animation?: PetAnimation): PetVideoAction | undefined {
  if (animation === "jumping") return "success";
  if (animation === "waving") return "wave";
  if (animation === "review") return "attention";
  if (animation === "failed") return "remind";
  if (animation === "waiting") return "sleepy";
  return undefined;
}

export function directInteractionActionForCharacter(character: PetCharacterId): PetVideoAction {
  return character === "campus-h3" ? "flirt-close" : "encourage";
}

export function rewardActionForSequence(
  _sequence: number,
  character: PetCharacterId = "classic",
  randomValue = Math.random(),
): PetRewardRenderableAction {
  if (character !== "campus-h3") return "success";
  return randomRewardAction(randomValue);
}

export function singleInteractionActionForCharacter(character: PetCharacterId): PetVideoAction {
  return character === "campus-h3" ? "pat-shy" : "attention";
}

export function companionActionDurationMs(animation: PetAnimation): number {
  const videoAction = notificationActionForAnimation(animation);
  return videoAction ? petVideoActionDurationMs(videoAction) : petAnimationDurationMs(animation);
}

export function idleGestureDelayMs(randomValue: number): number {
  const bounded = Math.min(1, Math.max(0, randomValue));
  return Math.round(22_000 + bounded * 16_000);
}

export function idleGestureForSequence(
  sequence: number,
  character: PetCharacterId = "classic",
): Extract<PetVideoAction, "idle-look" | "idle-sway" | "stretch" | "sleepy" | "miss-you"> {
  if (character === "campus-h3" && (sequence === 1 || sequence % 7 === 0)) return "miss-you";
  if (sequence % 9 === 0) return "sleepy";
  if (sequence % 5 === 0) return "stretch";
  return sequence % 2 === 0 ? "idle-sway" : "idle-look";
}

export function idleActionForSequence(
  sequence: number,
  character: PetCharacterId = "classic",
  hour = new Date().getHours(),
): PetRenderableVideoAction {
  if (character === "campus-h3" && sequence > 0 && sequence % 5 === 0) {
    return petLifeActionForSequence(sequence / 5, hour);
  }
  return idleGestureForSequence(sequence, character);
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

interface PetPointerPoint {
  x: number;
  y: number;
}

export function petDragGestureMoved(
  start?: PetPointerPoint,
  end?: PetPointerPoint,
  windowMoved = false,
): boolean {
  if (windowMoved) return true;
  if (!start || !end) return false;
  return Math.hypot(end.x - start.x, end.y - start.y) >= PET_DRAG_CLICK_TOLERANCE_PX;
}

export function petDragTargetIsAllowed(target: HTMLElement): boolean {
  return !target.closest("[data-pet-interactive='true']")
    && Boolean(target.closest(".pet-figure, .pet-bubble-stack"));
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

export function petWindowSizeForMode(
  mode: PetWindowViewportMode,
  scale = DEFAULT_PET_SCALE,
  dialogReservedSpace = 0,
): { width: number; height: number } {
  const base = PET_WINDOW_SIZES[mode];
  const resolvedScale = clampPetScale(scale);
  const baseHeight = Math.round(base.height * resolvedScale);
  const compactHeight = Math.round(PET_WINDOW_SIZES.compact.height * resolvedScale);
  const requiredStableHeight = compactHeight + Math.max(0, Math.round(dialogReservedSpace));
  return {
    width: Math.round(base.width * resolvedScale),
    height: mode === "compact" ? compactHeight : Math.max(baseHeight, requiredStableHeight),
  };
}

export function petFigureStageHeight(scale = DEFAULT_PET_SCALE): number {
  return Math.max(
    1,
    Math.round(PET_WINDOW_SIZES.compact.height * clampPetScale(scale))
      - PET_WINDOW_VERTICAL_PADDING_PX,
  );
}

function pointIsInsideElement(
  element: Element,
  localX: number,
  localY: number,
  hitSlop = 0,
): boolean {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(element);
  if (
    style.display === "none"
    || style.visibility === "hidden"
    || (style.opacity !== "" && Number(style.opacity) <= 0)
  ) return false;
  return localX >= rect.left - hitSlop
    && localX <= rect.right + hitSlop
    && localY >= rect.top - hitSlop
    && localY <= rect.bottom + hitSlop;
}

function nativeAlphaVideoPointIsInteractive(
  video: HTMLVideoElement,
  localX: number,
  localY: number,
  hitSlop: number,
): boolean {
  const rect = video.getBoundingClientRect();
  if (
    rect.width <= 0
    || rect.height <= 0
    || localX < rect.left - hitSlop
    || localX > rect.right + hitSlop
    || localY < rect.top - hitSlop
    || localY > rect.bottom + hitSlop
  ) return false;
  const source = video.getAttribute("src") ?? "";
  const maskSource = source
    .replace("/motion/macos-alpha/", "/motion/macos-alpha-hit/")
    .replace(/\.mov(?:\?.*)?$/i, ".mask");
  const normalizedX = (localX - rect.left) / rect.width;
  const normalizedY = (localY - rect.top) / rect.height;
  const mirrored = Boolean(video.closest(".pet-video.is-mirrored"));
  const sourceX = mirrored ? 1 - normalizedX : normalizedX;
  const normalizedHitSlopX = hitSlop / rect.width;
  const normalizedHitSlopY = hitSlop / rect.height;
  const fallbackInteractive = sourceX >= PET_NATIVE_ALPHA_FALLBACK_BOUNDS.left - normalizedHitSlopX
    && sourceX <= PET_NATIVE_ALPHA_FALLBACK_BOUNDS.right + normalizedHitSlopX
    && normalizedY >= PET_NATIVE_ALPHA_FALLBACK_BOUNDS.top - normalizedHitSlopY
    && normalizedY <= PET_NATIVE_ALPHA_FALLBACK_BOUNDS.bottom + normalizedHitSlopY;
  if (!maskSource || maskSource === source) return fallbackInteractive;

  let mask = nativeAlphaHitMasks.get(maskSource);
  if (!mask || (mask.failed && Date.now() >= mask.retryAt)) {
    mask = {
      bytesPerFrame: 0,
      failed: false,
      fps: 0,
      frameCount: 0,
      height: 0,
      loading: true,
      retryAt: 0,
      width: 0,
    };
    nativeAlphaHitMasks.set(maskSource, mask);
    void fetch(maskSource)
      .then(async (response) => {
        if (!response.ok) throw new Error(`hit mask ${response.status}`);
        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const magic = String.fromCharCode(...bytes.subarray(0, 7));
        if (bytes.length < PET_NATIVE_ALPHA_MASK_HEADER_BYTES || magic !== PET_NATIVE_ALPHA_MASK_MAGIC) {
          throw new Error("invalid hit mask");
        }
        const view = new DataView(buffer);
        const width = view.getUint16(8, true);
        const height = view.getUint16(10, true);
        const fps = view.getUint16(12, true) / 100;
        const frameCount = view.getUint32(16, true);
        const bytesPerFrame = Math.ceil(width * height / 8);
        if (
          width <= 0
          || height <= 0
          || fps <= 0
          || frameCount <= 0
          || bytes.length !== PET_NATIVE_ALPHA_MASK_HEADER_BYTES + bytesPerFrame * frameCount
        ) throw new Error("invalid hit mask dimensions");
        mask!.width = width;
        mask!.height = height;
        mask!.fps = fps;
        mask!.frameCount = frameCount;
        mask!.bytesPerFrame = bytesPerFrame;
        mask!.data = bytes.subarray(PET_NATIVE_ALPHA_MASK_HEADER_BYTES);
      })
      .catch(() => {
        mask!.failed = true;
        mask!.retryAt = Date.now() + PET_NATIVE_ALPHA_MASK_RETRY_MS;
      })
      .finally(() => {
        mask!.loading = false;
      });
  }
  if (mask.loading || mask.failed || !mask.data) return fallbackInteractive;

  const sampleX = Math.max(0, Math.min(
    mask.width - 1,
    Math.floor(sourceX * mask.width),
  ));
  const sampleY = Math.max(0, Math.min(
    mask.height - 1,
    Math.floor(normalizedY * mask.height),
  ));
  const hitRadiusX = Math.max(
    1,
    Math.ceil((PET_NATIVE_ALPHA_HIT_SLOP_PX + hitSlop) * mask.width / rect.width),
  );
  const hitRadiusY = Math.max(
    1,
    Math.ceil((PET_NATIVE_ALPHA_HIT_SLOP_PX + hitSlop) * mask.height / rect.height),
  );
  const left = Math.max(0, sampleX - hitRadiusX);
  const top = Math.max(0, sampleY - hitRadiusY);
  const right = Math.min(mask.width - 1, sampleX + hitRadiusX);
  const bottom = Math.min(mask.height - 1, sampleY + hitRadiusY);
  const frameIndex = Math.max(0, Math.min(
    mask.frameCount - 1,
    Math.floor(video.currentTime * mask.fps),
  ));
  const frameOffset = frameIndex * mask.bytesPerFrame;

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const pixel = y * mask.width + x;
      if ((mask.data[frameOffset + (pixel >> 3)] & (1 << (pixel & 7))) !== 0) return true;
    }
  }
  return false;
}

export function petWindowPointIsInteractive(
  localX: number,
  localY: number,
  retainInteraction = false,
): boolean {
  const hitSlop = retainInteraction ? PET_HIT_TEST_RETAIN_SLOP_PX : PET_HIT_TEST_ENTER_SLOP_PX;
  if (
    localX < -hitSlop
    || localY < -hitSlop
    || localX > window.innerWidth + hitSlop
    || localY > window.innerHeight + hitSlop
  ) return false;

  const interactiveTargets = Array.from(document.querySelectorAll(
    ".pet-bubble-stack, .pet-bubble-stack-toggle, [data-pet-interactive='true']",
  ));
  const hitsInteractiveControl = document.elementsFromPoint(localX, localY).some((element) => {
    const htmlElement = element as HTMLElement;
    return Boolean(htmlElement.closest(
      ".pet-bubble-stack, .pet-bubble-stack-toggle, [data-pet-interactive='true']",
    ));
  });
  if (hitsInteractiveControl) return true;
  if (interactiveTargets.some((element) => pointIsInsideElement(element, localX, localY, hitSlop))) {
    return true;
  }

  const activeNativeAlpha = document.querySelector<HTMLVideoElement>(
    ".pet-video__native-alpha--active",
  );
  if (
    activeNativeAlpha
    && activeNativeAlpha.closest(".pet-figure-motion")?.getAttribute("data-video-action") === "idle"
    && nativeAlphaVideoPointIsInteractive(activeNativeAlpha, localX, localY, hitSlop)
  ) return true;

  return Array.from(document.querySelectorAll(
    ".pet-video__precut, .pet-video__canvas:not(.is-awaiting-frame), .pet-video__handoff.is-active, .pet-video__fallback, .pet-video__transition, .pet-sprite, .pet-portrait, .pet-glyph",
  )).some((element) => pointIsInsideElement(element, localX, localY, hitSlop));
}

async function resizePetWindowForMode(
  mode: PetWindowViewportMode,
  scale: number,
  dialogReservedSpace: number,
): Promise<void> {
  if (!isTauri) return;
  const petWindow = getCurrentWindow();
  const [position, size, scaleFactor] = await Promise.all([
    petWindow.outerPosition(),
    petWindow.outerSize(),
    petWindow.scaleFactor(),
  ]);
  const targetLogicalSize = petWindowSizeForMode(mode, scale, dialogReservedSpace);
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
 * 桌宠本体：常驻与通知动作统一由视频驱动，旧精灵只作为极端加载失败时的兜底。
 * 消息默认折叠成计数圆点，点击后在角色头顶展开为窄气泡。
 */
export function CompanionPet({
  companion,
  focusSession,
  dialogMessages,
  characterId = "classic",
  actionOverride,
  actionImmediate = false,
  animationOverride,
  spriteSheetSrc = DEFAULT_PET_SPRITE_SHEET,
  videoActions = DEFAULT_PET_VIDEO_ACTIONS,
  petScale = DEFAULT_PET_SCALE,
  onDialogExpandedChange,
  onViewportModeChange,
  onDialogReservedSpaceChange,
  onDismissDialogMessage,
  onActionEnded,
}: {
  companion: DesktopCompanion;
  focusSession?: FocusSessionState;
  dialogMessages?: PetDialogMessage[];
  characterId?: PetCharacterId;
  actionOverride?: PetRenderableVideoAction;
  actionImmediate?: boolean;
  animationOverride?: PetAnimation;
  spriteSheetSrc?: string;
  videoActions?: Partial<Record<PetRenderableVideoAction, PetVideoActionAsset>>;
  petScale?: number;
  onDialogExpandedChange?: (expanded: boolean) => void;
  onViewportModeChange?: (mode: PetWindowViewportMode) => void;
  onDialogReservedSpaceChange?: (space: number) => void;
  onDismissDialogMessage?: (message: PetDialogMessage) => void;
  onActionEnded?: () => void;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const [spriteFailed, setSpriteFailed] = useState(false);
  const [dialogExpanded, setDialogExpanded] = useState(false);
  const [hiddenMessageIds, setHiddenMessageIds] = useState<ReadonlySet<string>>(() => new Set());
  const [exitingMessageId, setExitingMessageId] = useState<string>();
  const [messageTransitionStage, setMessageTransitionStage] = useState<"idle" | "exiting" | "entering">("idle");
  const [videoStage, setVideoStage] = useState<"action" | "idle" | "queued">("idle");
  const exitTimer = useRef<number | undefined>(undefined);
  const messageTransitionTimer = useRef<number | undefined>(undefined);
  const figureMotionRef = useRef<HTMLDivElement>(null);
  const dialogStackRef = useRef<HTMLDivElement>(null);
  const [measuredDialogReservedSpace, setMeasuredDialogReservedSpace] = useState<number>();
  const reducedMotion = useReducedMotion();
  const sourceMessages = useMemo<PetDialogMessage[]>(() => {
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
  const messages = useMemo(
    () => sourceMessages.filter((message) => !hiddenMessageIds.has(message.id)),
    [hiddenMessageIds, sourceMessages],
  );
  const activeMessage = messages[0];
  const hasMessage = Boolean(activeMessage);
  const notificationMessageId = activeMessage?.dismissible ? activeMessage.id : undefined;
  const notificationAction = notificationActionForMessage(activeMessage);
  const notificationExiting = Boolean(notificationMessageId && exitingMessageId === notificationMessageId);
  const dialogShownExpanded = dialogExpanded || messages.length === 1;
  const fallbackDialogReservedSpace = petDialogReservedSpace(messages.length, dialogShownExpanded);
  const dialogReservedSpace = notificationExiting
    ? 0
    : measuredDialogReservedSpace ?? fallbackDialogReservedSpace;
  const viewportMode: PetWindowViewportMode = notificationMessageId
    ? "notification"
    : dialogShownExpanded ? "dialog" : "compact";
  const imageSrc = useMemo(
    () => companion.selfiePath ? companionImageSrc(companion.selfiePath) : undefined,
    [companion.selfiePath],
  );
  const ModeIcon = companion.mode === "push" ? Flame : companion.mode === "care" ? Heart : Sparkles;
  const animation = animationOverride ?? companionAnimation(companion, focusSession);
  const animationAction = notificationActionForAnimation(animationOverride);
  const requestedVideoAction: PetRenderableVideoAction = notificationAction ?? actionOverride ?? animationAction ?? "idle";
  const resolvedRequestedVideoAsset = videoActions[requestedVideoAction]
    ?? (isPetVideoAction(requestedVideoAction) ? PET_VIDEO_ACTIONS[requestedVideoAction] : undefined);
  const requestedVideoAsset = resolvedRequestedVideoAsset ?? PET_VIDEO_ACTIONS.idle;
  const playingAction = requestedVideoAction !== "idle"
    && Boolean(resolvedRequestedVideoAsset)
    && videoStage === "action"
    && !notificationExiting;
  const selectedVideoAction: PetRenderableVideoAction = notificationExiting
    ? "exit-left"
    : playingAction ? requestedVideoAction : "idle";
  const selectedVideoAsset = videoActions[selectedVideoAction]
    ?? (isPetVideoAction(selectedVideoAction) ? PET_VIDEO_ACTIONS[selectedVideoAction] : undefined)
    ?? PET_VIDEO_ACTIONS.idle;
  const videoSrc = selectedVideoAsset.installed ? selectedVideoAsset.videoPath : undefined;
  const movementClass = animationOverride === "running-left"
    ? "is-moving-left"
    : animationOverride === "running-right" ? "is-moving-right" : "";
  const reactingClass = playingAction ? "is-reacting" : "";
  const videoMirrored = selectedVideoAction === "walk-loop" && animationOverride === "running-right";
  const fallbackAnimation = selectedVideoAction === "idle"
    ? animation
    : selectedVideoAction === "walk-loop" && animationOverride
      ? animationOverride
      : selectedVideoAsset.spriteAnimation;

  const changeDialogExpanded = useCallback((expanded: boolean) => {
    setDialogExpanded(expanded);
    onDialogExpandedChange?.(expanded);
  }, [onDialogExpandedChange]);

  const finishPlayingAction = useCallback(() => {
    if (!playingAction || selectedVideoAsset.loop) return;
    setVideoStage("idle");
    onActionEnded?.();
  }, [onActionEnded, playingAction, selectedVideoAsset.loop]);

  useEffect(() => setImageFailed(false), [imageSrc]);
  useEffect(() => setSpriteFailed(false), [spriteSheetSrc]);
  useEffect(() => onViewportModeChange?.(viewportMode), [onViewportModeChange, viewportMode]);
  useEffect(() => {
    onDialogReservedSpaceChange?.(dialogReservedSpace);
  }, [dialogReservedSpace, onDialogReservedSpaceChange]);
  useEffect(() => {
    if (requestedVideoAction === "idle") {
      setVideoStage("idle");
      return;
    }
    setVideoStage(
      !actionImmediate && !reducedMotion && requestedVideoAsset.seamlessFromIdle === true
        ? "queued"
        : "action",
    );
  }, [actionImmediate, animationOverride, notificationMessageId, reducedMotion, requestedVideoAction, requestedVideoAsset.seamlessFromIdle]);
  useEffect(() => {
    if (!playingAction || selectedVideoAsset.loop) return;
    const waitsForMediaEnded = Boolean(
      (selectedVideoAsset.precutSrc || videoSrc) && !reducedMotion,
    );
    const timer = window.setTimeout(
      finishPlayingAction,
      selectedVideoAsset.durationMs
        + (waitsForMediaEnded ? PET_VIDEO_ACTION_END_WATCHDOG_GRACE_MS : 0),
    );
    return () => window.clearTimeout(timer);
  }, [
    finishPlayingAction,
    playingAction,
    reducedMotion,
    selectedVideoAsset.durationMs,
    selectedVideoAsset.loop,
    selectedVideoAsset.precutSrc,
    videoSrc,
  ]);
  useEffect(() => () => {
    if (exitTimer.current) window.clearTimeout(exitTimer.current);
    if (messageTransitionTimer.current) window.clearTimeout(messageTransitionTimer.current);
  }, []);
  useEffect(() => {
    if (!exitingMessageId || exitingMessageId === notificationMessageId) return;
    if (exitTimer.current) window.clearTimeout(exitTimer.current);
    setExitingMessageId(undefined);
  }, [exitingMessageId, notificationMessageId]);
  useEffect(() => {
    if (!hasMessage && dialogExpanded) {
      changeDialogExpanded(false);
    }
  }, [changeDialogExpanded, dialogExpanded, hasMessage]);
  useLayoutEffect(() => {
    const stack = dialogStackRef.current;
    if (!stack || notificationExiting) {
      setMeasuredDialogReservedSpace(undefined);
      return;
    }

    const updateReservedSpace = (reportedHeight?: number) => {
      const measuredHeight = reportedHeight && reportedHeight > 0
        ? reportedHeight
        : stack.getBoundingClientRect().height || stack.offsetHeight || stack.scrollHeight;
      if (!Number.isFinite(measuredHeight) || measuredHeight <= 0) {
        setMeasuredDialogReservedSpace(undefined);
        return;
      }
      setMeasuredDialogReservedSpace(Math.min(
        PET_DIALOG_EXPANDED_MAX_RESERVED_SPACE_PX,
        Math.ceil(measuredHeight + PET_DIALOG_MEASURED_SAFE_GAP_PX),
      ));
    };

    updateReservedSpace();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver((entries) => {
      updateReservedSpace(entries[0]?.contentRect.height);
    });
    observer.observe(stack);
    return () => observer.disconnect();
  }, [
    activeMessage?.id,
    activeMessage?.text,
    dialogShownExpanded,
    messageTransitionStage,
    messages.length,
    notificationExiting,
  ]);
  useEffect(() => {
    const motion = figureMotionRef.current;
    if (!motion || !notificationMessageId) return;
    motion.classList.remove("is-approaching");
    void motion.offsetWidth;
    motion.classList.add("is-approaching");
  }, [notificationMessageId]);

  const hasVideo = Boolean(selectedVideoAsset);
  const hasSprite = Boolean(spriteSheetSrc && !spriteFailed);
  const hasPortrait = Boolean(imageSrc && !imageFailed);
  const removeDialogMessage = (message: PetDialogMessage) => {
    if (message.dismissible && onDismissDialogMessage) {
      onDismissDialogMessage(message);
      return;
    }
    setHiddenMessageIds((current) => {
      if (current.has(message.id)) return current;
      const next = new Set(current);
      next.add(message.id);
      return next;
    });
  };
  const dismissNotificationMessage = (message: PetDialogMessage, expandNextMessage: boolean) => {
    if (!message.dismissible || !onDismissDialogMessage) {
      changeDialogExpanded(false);
      removeDialogMessage(message);
      return;
    }
    const exitAsset = videoActions["exit-left"] ?? PET_VIDEO_ACTIONS["exit-left"];
    const exitDurationMs = exitAsset.durationMs;
    if (
      reducedMotion
      || exitAsset.seamlessFromIdle === false
      || (!exitAsset.installed && !exitAsset.fallbackSrc)
      || exitDurationMs <= 0
    ) {
      removeDialogMessage(message);
      return;
    }
    if (exitTimer.current) window.clearTimeout(exitTimer.current);
    setExitingMessageId(message.id);
    changeDialogExpanded(false);
    const revealNextMessage = expandNextMessage && messages.length > 1;
    exitTimer.current = window.setTimeout(() => {
      setExitingMessageId(undefined);
      if (revealNextMessage) changeDialogExpanded(true);
      removeDialogMessage(message);
    }, exitDurationMs);
  };
  const transitionToNextDialogMessage = (message: PetDialogMessage, expandedAfter: boolean) => {
    if (messageTransitionStage !== "idle") return;
    if (messages.length <= 1) {
      dismissNotificationMessage(message, expandedAfter);
      return;
    }
    if (reducedMotion) {
      changeDialogExpanded(expandedAfter);
      removeDialogMessage(message);
      return;
    }
    if (messageTransitionTimer.current) window.clearTimeout(messageTransitionTimer.current);
    setMessageTransitionStage("exiting");
    messageTransitionTimer.current = window.setTimeout(() => {
      changeDialogExpanded(expandedAfter);
      removeDialogMessage(message);
      setMessageTransitionStage("entering");
      messageTransitionTimer.current = window.setTimeout(() => {
        setMessageTransitionStage("idle");
        messageTransitionTimer.current = undefined;
      }, PET_DIALOG_MESSAGE_ENTER_DURATION_MS);
    }, PET_DIALOG_MESSAGE_EXIT_DURATION_MS);
  };
  return (
    <div
      className={`pet-presence mode-${companion.mode} ${hasVideo ? "has-video" : hasSprite ? "has-sprite" : hasPortrait ? "has-portrait" : "has-icon"} ${movementClass} ${reactingClass} ${hasMessage ? "has-dialog" : ""} ${dialogExpanded ? "has-expanded-dialog" : ""} ${notificationMessageId ? "has-notification" : ""} ${notificationExiting ? "is-exiting-notification" : ""} ${messageTransitionStage === "exiting" ? "is-switching-message" : messageTransitionStage === "entering" ? "is-entering-message" : ""}`}
      style={{
        "--pet-dialog-reserved-space": `${dialogReservedSpace}px`,
        "--pet-figure-stage-height": `${petFigureStageHeight(petScale)}px`,
      } as CSSProperties}
      aria-label={`心魔 · ${MODE_LABEL[companion.mode]}${activeMessage ? ` · ${activeMessage.text}` : ""}`}
      data-pet-animation={selectedVideoAction}
      data-pet-character={characterId}
      data-video-stage={videoStage}
      data-message-transition={messageTransitionStage}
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
      {hasMessage && !notificationExiting && (messages.length === 1 ? (
        <div
          ref={dialogStackRef}
          className="pet-bubble-stack is-single"
          data-visible-message-count="1"
        >
          <div
            className="pet-bubble is-active"
            data-message-id={activeMessage.id}
            title={activeMessage.text}
          >
            <strong>{activeMessage.label}</strong>
            <span>{activeMessage.text}</span>
            <button
              className="pet-bubble__close"
              type="button"
              aria-label="关闭当前桌宠消息"
              disabled={messageTransitionStage !== "idle"}
              data-pet-interactive="true"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => transitionToNextDialogMessage(activeMessage, false)}
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          </div>
          <button
            className="pet-bubble-stack__collapse"
            type="button"
            aria-label="隐藏桌宠消息"
            data-pet-interactive="true"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => transitionToNextDialogMessage(activeMessage, false)}
          >
            <ChevronDown size={18} strokeWidth={2.2} />
          </button>
        </div>
      ) : dialogExpanded ? (
        <div
          ref={dialogStackRef}
          className={"pet-bubble-stack " + (messages.length > 1 ? "is-stacked" : "")}
          data-visible-message-count={messages.length}
        >
          {messages.map((message, index) => index === 0 ? (
            <div
              key={message.id}
              className="pet-bubble is-active"
              data-message-id={message.id}
              title={message.text}
            >
              <strong>{message.label}</strong>
              <span>{message.text}</span>
              <button
                className="pet-bubble__close"
                type="button"
                aria-label="关闭当前桌宠消息"
                disabled={messageTransitionStage !== "idle"}
                data-pet-interactive="true"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => transitionToNextDialogMessage(message, true)}
              >
                <X size={15} strokeWidth={2.2} />
              </button>
            </div>
          ) : (
            <div
              key={message.id}
              className="pet-bubble is-preview"
              data-message-id={message.id}
              aria-hidden="true"
              title={message.text}
            >
              <strong>{message.label}</strong>
              <span>{message.text}</span>
            </div>
          ))}
          <button
            className="pet-bubble-stack__collapse"
            type="button"
            aria-label="收起全部桌宠消息"
            data-pet-interactive="true"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => changeDialogExpanded(false)}
          >
            <ChevronUp size={18} strokeWidth={2.2} />
          </button>
        </div>
      ) : (
        <div
          ref={dialogStackRef}
          className={"pet-bubble-stack-toggle " + (messages.length > 1 ? "has-queued-messages" : "")}
        >
          {messages.length > 2 && <span className="pet-bubble-stack-toggle__sheet is-third" aria-hidden="true" />}
          {messages.length > 1 && <span className="pet-bubble-stack-toggle__sheet is-second" aria-hidden="true" />}
          <button
            className="pet-bubble-stack-toggle__expand"
            type="button"
            aria-label={`展开桌宠对话，${messages.length} 条消息`}
            aria-expanded="false"
            data-pet-interactive="true"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => changeDialogExpanded(true)}
          >
            <span className="pet-bubble is-collapsed">
              <strong>{activeMessage.label}</strong>
              <span>{activeMessage.text}</span>
            </span>
            <span className="pet-bubble-stack-toggle__chevron" aria-hidden="true">
              <ChevronDown size={18} strokeWidth={2.2} />
            </span>
          </button>
          <button
            className="pet-bubble-stack-toggle__next"
            type="button"
            aria-label="查看下一条桌宠消息"
            disabled={messageTransitionStage !== "idle"}
            data-pet-interactive="true"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => transitionToNextDialogMessage(activeMessage, false)}
          >
            下一条
          </button>
          <button
            className="pet-bubble-stack-toggle__dismiss"
            type="button"
            aria-label="关闭当前桌宠消息"
            disabled={messageTransitionStage !== "idle"}
            data-pet-interactive="true"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => transitionToNextDialogMessage(activeMessage, false)}
          >
            <X size={13} strokeWidth={2.2} />
          </button>
        </div>
      ))}
      <div
        className="pet-figure"
        role="button"
        tabIndex={0}
        aria-label="与桌宠互动"
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.currentTarget.click();
          }
        }}
      >
        <div
          ref={figureMotionRef}
          className={`pet-figure-motion ${notificationMessageId ? "is-approaching" : ""} ${hasVideo ? "has-video" : ""} ${notificationExiting ? "is-exiting" : ""}`}
          data-notification-message-id={notificationMessageId}
          data-video-action={selectedVideoAction}
        >
          <div className="pet-sprite-layer">
            {hasVideo ? (
              <PetVideo
                src={videoSrc}
                nativeAlphaSrc={selectedVideoAsset.nativeAlphaSrc}
                precutSrc={selectedVideoAsset.precutSrc}
                fallbackSrc={selectedVideoAsset.fallbackSrc}
                reducedMotionSrc={selectedVideoAsset.reducedMotionSrc}
                fallback={hasSprite ? (
                  <PetSprite
                    sheetSrc={spriteSheetSrc}
                    animation={fallbackAnimation}
                    label={`心魔兼容动作：${fallbackAnimation}`}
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
                loop={selectedVideoAsset.loop}
                durationMs={selectedVideoAsset.durationMs}
                presentation={selectedVideoAsset.presentation}
                mirrored={videoMirrored}
                handoffDurationMs={selectedVideoAction === "idle"
                  ? PET_VIDEO_IDLE_RETURN_HANDOFF_MS
                  : PET_VIDEO_ACTION_HANDOFF_MS}
                label={`心魔视频动作：${selectedVideoAction}`}
                onEnded={finishPlayingAction}
                onLoopBoundary={() => {
                  setVideoStage((current) => current === "queued" ? "action" : current);
                }}
              />
            ) : hasSprite ? (
              <PetSprite
                sheetSrc={spriteSheetSrc}
                animation={animation}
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
      </div>
    </div>
  );
}

/**
 * 桌宠悬浮窗：透明置顶小窗，视频动作随专注、监督与陪伴状态切换。
 * 复用主窗同一份 companion 快照数据，整窗可拖动。
 */
export function PetWindow() {
  const [dashboard, setDashboard] = useState<DashboardState>();
  const [previewCompanion] = useState<DesktopCompanion>(() => ({
    ...COMPANION_FIXTURES.neutral,
    message: "",
    messages: [],
  }));
  const [actionOverride, setActionOverride] = useState<PetRenderableVideoAction>();
  const [actionImmediate, setActionImmediate] = useState(false);
  const [animationOverride, setAnimationOverride] = useState<PetAnimation>();
  const [dragAnimation, setDragAnimation] = useState<DragAnimation>();
  const [eventMessages, setEventMessages] = useState<PetDialogMessage[]>([]);
  const [viewportMode, setViewportMode] = useState<PetWindowViewportMode>("compact");
  const [dialogReservedSpace, setDialogReservedSpace] = useState(0);
  const [petScale, setPetScale] = useState(storedPetScale);
  const [petCharacter, setPetCharacter] = useState(storedPetCharacterId);
  const reducedMotion = useReducedMotion();
  const overrideTimer = useRef<number | undefined>(undefined);
  const clickTimer = useRef<number | undefined>(undefined);
  const dragAnimationTimer = useRef<number | undefined>(undefined);
  const dragGestureTimer = useRef<number | undefined>(undefined);
  const dragAnimationRef = useRef<DragAnimation | undefined>(undefined);
  const isDraggingWindow = useRef(false);
  const dragGestureMoved = useRef(false);
  const dragStartPointer = useRef<PetPointerPoint | undefined>(undefined);
  const dragMoveGraceUntil = useRef(0);
  const previousWindowX = useRef<number | undefined>(undefined);
  const previousWindowY = useRef<number | undefined>(undefined);
  const localMessageSequence = useRef(0);
  const idleGestureSequence = useRef(0);
  const rewardSequence = useRef(0);
  const resizeQueue = useRef<Promise<void>>(Promise.resolve());
  const desiredCursorIgnore = useRef<boolean | undefined>(undefined);
  const appliedCursorIgnore = useRef<boolean | undefined>(undefined);
  const cursorIgnoreDrainRunning = useRef(false);
  const petVideoActions = useMemo<PetVideoActionCatalog>(
    () => ({
      ...petVideoActionsForCharacter(petCharacter),
      ...(petCharacter === "campus-h3" ? H3_PET_LIFE_ACTIONS : {}),
      ...(petCharacter === "campus-h3" ? H3_PET_REWARD_ACTIONS : {}),
    }),
    [petCharacter],
  );

  const clearActionOverride = useCallback(() => {
    if (overrideTimer.current) window.clearTimeout(overrideTimer.current);
    setActionOverride(undefined);
    setActionImmediate(false);
    setAnimationOverride(undefined);
    overrideTimer.current = undefined;
  }, []);

  const requestCursorIgnore = useCallback((shouldIgnore: boolean) => {
    if (!isTauri) return;
    desiredCursorIgnore.current = shouldIgnore;
    if (cursorIgnoreDrainRunning.current) return;
    cursorIgnoreDrainRunning.current = true;

    void (async () => {
      try {
        while (
          desiredCursorIgnore.current !== undefined
          && desiredCursorIgnore.current !== appliedCursorIgnore.current
        ) {
          const target = desiredCursorIgnore.current;
          try {
            await getCurrentWindow().setIgnoreCursorEvents(target);
          } catch {
            appliedCursorIgnore.current = undefined;
            break;
          }
          appliedCursorIgnore.current = target;
        }
      } finally {
        cursorIgnoreDrainRunning.current = false;
      }
    })();
  }, []);

  const showAction = useCallback((
    action: PetRenderableVideoAction,
    animation?: PetAnimation,
    immediate = false,
  ) => {
    const asset = petVideoActions[action] ?? PET_VIDEO_ACTIONS.idle;
    if (overrideTimer.current) window.clearTimeout(overrideTimer.current);
    setActionOverride(action);
    setActionImmediate(immediate);
    setAnimationOverride(animation ?? asset.spriteAnimation);
    const installedVideoGraceMs = asset.installed
      ? PET_VIDEO_ACTION_END_WATCHDOG_GRACE_MS + 250
      : 500;
    overrideTimer.current = window.setTimeout(
      clearActionOverride,
      asset.durationMs
        + (asset.seamlessFromIdle === true ? petVideoActions.idle.durationMs : 0)
        + installedVideoGraceMs,
    );
  }, [clearActionOverride, petVideoActions]);

  const handlePetClick = useCallback((event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (
      reducedMotion
      || target.closest("[data-pet-interactive='true']")
      || !target.closest(".pet-figure")
      || Date.now() <= dragMoveGraceUntil.current
    ) return;
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    clickTimer.current = window.setTimeout(() => {
      showAction(singleInteractionActionForCharacter(petCharacter), undefined, true);
      clickTimer.current = undefined;
    }, 220);
  }, [petCharacter, reducedMotion, showAction]);

  const handlePetDoubleClick = useCallback((event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-pet-interactive='true']") || !target.closest(".pet-figure")) return;
    if (clickTimer.current) {
      window.clearTimeout(clickTimer.current);
      clickTimer.current = undefined;
    }
    if (!reducedMotion) showAction(directInteractionActionForCharacter(petCharacter), undefined, true);
  }, [petCharacter, reducedMotion, showAction]);

  const finishDragGesture = useCallback((
    allowLateMoveEvents: boolean,
    endPointer?: PetPointerPoint,
  ) => {
    const wasDragging = isDraggingWindow.current;
    const moved = petDragGestureMoved(
      dragStartPointer.current,
      endPointer,
      dragGestureMoved.current,
    );
    isDraggingWindow.current = false;
    dragGestureMoved.current = false;
    dragStartPointer.current = undefined;
    dragMoveGraceUntil.current = allowLateMoveEvents && wasDragging && moved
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
    action?: PetRenderableVideoAction,
  ) => {
    localMessageSequence.current += 1;
    const message: PetDialogMessage = {
      id: `local:${Date.now()}:${localMessageSequence.current}`,
      source,
      label,
      text,
      dismissible: true,
      action,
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
    rememberPetScale(petScale);
  }, [petScale]);

  useEffect(() => {
    const applyCharacter = (value: unknown) => {
      if (isPetCharacterId(value)) setPetCharacter(value);
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === PET_CHARACTER_STORAGE_KEY) applyCharacter(event.newValue);
    };
    const handleLocalChange = (event: Event) => {
      applyCharacter((event as CustomEvent<PetCharacterId>).detail);
    };
    window.addEventListener("storage", handleStorage);
    window.addEventListener(PET_CHARACTER_CHANGED_EVENT, handleLocalChange);
    return () => {
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(PET_CHARACTER_CHANGED_EVENT, handleLocalChange);
    };
  }, []);

  useEffect(() => {
    resizeQueue.current = resizeQueue.current
      .catch(() => undefined)
      .then(() => resizePetWindowForMode(viewportMode, petScale, dialogReservedSpace))
      .catch(() => undefined);
  }, [dialogReservedSpace, petScale, viewportMode]);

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
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    if (dragAnimationTimer.current) window.clearTimeout(dragAnimationTimer.current);
    if (dragGestureTimer.current) window.clearTimeout(dragGestureTimer.current);
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    const petWindow = getCurrentWindow();
    let disposed = false;
    let updateInFlight = false;
    let timer: number | undefined;

    const updateCursorHitTesting = async () => {
      if (disposed || updateInFlight) return;
      updateInFlight = true;
      let cursorNearWindow = false;
      try {
        const [position, size, scaleFactor, cursor] = await Promise.all([
          petWindow.outerPosition(),
          petWindow.outerSize(),
          petWindow.scaleFactor(),
          cursorPosition(),
        ]);
        if (disposed) return;
        const activeMargin = PET_HIT_TEST_ACTIVE_MARGIN_PX * scaleFactor;
        cursorNearWindow = cursor.x >= position.x - activeMargin
          && cursor.x <= position.x + size.width + activeMargin
          && cursor.y >= position.y - activeMargin
          && cursor.y <= position.y + size.height + activeMargin;
        const localX = (cursor.x - position.x) / scaleFactor;
        const localY = (cursor.y - position.y) / scaleFactor;
        const retainInteraction = isDraggingWindow.current
          || desiredCursorIgnore.current === false
          || appliedCursorIgnore.current === false;
        const shouldIgnore = !isDraggingWindow.current
          && !petWindowPointIsInteractive(localX, localY, retainInteraction);
        requestCursorIgnore(shouldIgnore);
      } catch {
        // Older or restricted runtimes can reject native hit testing. Keep the
        // normal webview behavior in that case instead of breaking the pet.
        appliedCursorIgnore.current = undefined;
      } finally {
        updateInFlight = false;
        if (!disposed) {
          timer = window.setTimeout(
            () => void updateCursorHitTesting(),
            petHitTestPollDelay(cursorNearWindow),
          );
        }
      }
    };

    void updateCursorHitTesting();
    return () => {
      disposed = true;
      if (timer !== undefined) window.clearTimeout(timer);
      desiredCursorIgnore.current = false;
      appliedCursorIgnore.current = false;
      void petWindow.setIgnoreCursorEvents(false).catch(() => undefined);
    };
  }, [eventMessages.length, petScale, requestCursorIgnore, viewportMode]);

  const canPlayIdleGesture = !reducedMotion
    && !actionOverride
    && !animationOverride
    && !dragAnimation
    && eventMessages.length === 0
    && dashboard?.focusSession?.status !== "running";

  useEffect(() => {
    if (!canPlayIdleGesture) return;
    const timer = window.setTimeout(() => {
      idleGestureSequence.current += 1;
      showAction(idleActionForSequence(
        idleGestureSequence.current,
        petCharacter,
        new Date().getHours(),
      ));
    }, idleGestureDelayMs(Math.random()));
    return () => window.clearTimeout(timer);
  }, [canPlayIdleGesture, petCharacter, showAction]);

  useEffect(() => {
    const finish = (event: PointerEvent) => finishDragGesture(true, {
      x: event.screenX,
      y: event.screenY,
    });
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
        if (!disposed) {
          previousWindowX.current = position.x;
          previousWindowY.current = position.y;
        }
      })
      .catch(() => undefined);

    const cleanup = petWindow.onMoved(({ payload: position }) => {
      if (disposed) return;
      const previousX = previousWindowX.current;
      const previousY = previousWindowY.current;
      previousWindowX.current = position.x;
      previousWindowY.current = position.y;
      if (previousX === undefined || previousY === undefined) return;
      if (
        isDraggingWindow.current
        && (position.x !== previousX || position.y !== previousY)
      ) dragGestureMoved.current = true;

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
        const action: PetVideoAction = event.payload.alignment === "misaligned"
          ? "remind"
          : event.payload.alignment === "aligned" ? "confirm" : "attention";
        showAction(action);
        if (event.payload.alignment === "misaligned") {
          enqueueLocalMessage("supervision", "注意力偏离", "好像有点跑偏了，先回到当前任务吧。", "remind");
        }
      }),
      listen<string | null>("supervision://finished", (event) => {
        if (event.payload) {
          showAction("remind", "failed");
          enqueueLocalMessage("supervision", "监督异常", "这次监督检查没完成，请打开主窗口查看原因。", "remind");
        }
      }),
      listen<FocusSessionState["phase"]>("pomodoro://completed", (event) => {
        if (event.payload === "focus") rewardSequence.current += 1;
        const rewardAction = rewardActionForSequence(rewardSequence.current, petCharacter);
        const cue = pomodoroCompletionCue(event.payload, rewardAction);
        showAction(cue.action, cue.animation);
        enqueueLocalMessage(cue.source, cue.label, cue.text, cue.action);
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
      listen<PetCharacterId>(PET_CHARACTER_TAURI_EVENT, (event) => {
        if (isPetCharacterId(event.payload)) setPetCharacter(event.payload);
      }),
      listen<number>(PET_SCALE_CHANGED_EVENT, (event) => {
        setPetScale(clampPetScale(event.payload));
      }),
    ]);
    return () => { void cleanup.then((listeners) => listeners.forEach((unlisten) => unlisten())); };
  }, [enqueueLocalMessage, petCharacter, showAction]);

  const startDrag = (event: React.PointerEvent) => {
    if (event.button !== 0 || !isTauri) return;
    const target = event.target as HTMLElement;
    if (!petDragTargetIsAllowed(target)) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    isDraggingWindow.current = true;
    dragGestureMoved.current = false;
    dragStartPointer.current = { x: event.screenX, y: event.screenY };
    dragMoveGraceUntil.current = 0;
    requestCursorIgnore(false);
    keepDragGestureAlive();
    void getCurrentWindow().startDragging()
      .catch(() => {
        finishDragGesture(false);
      });
  };

  const handleViewportModeChange = useCallback((mode: PetWindowViewportMode) => {
    setViewportMode(mode);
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
      onPointerMove={(event) => {
        requestCursorIgnore(
          !isDraggingWindow.current
          && !petWindowPointIsInteractive(event.clientX, event.clientY, true),
        );
      }}
      onPointerDown={startDrag}
      onClick={handlePetClick}
      onDoubleClick={handlePetDoubleClick}
    >
      <CompanionPet
        companion={companion}
        focusSession={dashboard?.focusSession}
        dialogMessages={dialogMessages}
        characterId={petCharacter}
        actionOverride={actionOverride}
        actionImmediate={actionImmediate}
        animationOverride={dragAnimation ?? animationOverride}
        videoActions={petVideoActions}
        petScale={petScale}
        onActionEnded={clearActionOverride}
        onViewportModeChange={handleViewportModeChange}
        onDialogReservedSpaceChange={setDialogReservedSpace}
        onDismissDialogMessage={dismissDialogMessage}
      />
    </main>
  );
}

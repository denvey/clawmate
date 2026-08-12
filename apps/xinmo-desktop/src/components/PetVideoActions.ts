import type { PetAnimation } from "./PetSprite";

export const PET_VIDEO_ACTION_NAMES = [
  "idle",
  "idle-look",
  "idle-sway",
  "attention",
  "wave",
  "confirm",
  "success",
  "dunhuang-reward",
  "encourage",
  "stretch",
  "remind",
  "sleepy",
  "flirt-close",
  "pat-shy",
  "miss-you",
  "walk-loop",
  "exit-left",
] as const;

export type PetVideoAction = typeof PET_VIDEO_ACTION_NAMES[number];
export type PetVideoPresentation = "portrait" | "fullbody";

export const PET_CHARACTER_IDS = ["classic", "campus-h3"] as const;
export type PetCharacterId = typeof PET_CHARACTER_IDS[number];

export const DEFAULT_PET_CHARACTER_ID: PetCharacterId = "campus-h3";
export const PET_CHARACTER_STORAGE_KEY = "xinmo.pet.character";
export const PET_CHARACTER_CHANGED_EVENT = "xinmo:pet-character-changed";
export const PET_CHARACTER_TAURI_EVENT = "pet://character-changed";

export const PET_CHARACTER_OPTIONS: ReadonlyArray<{
  id: PetCharacterId;
  label: string;
  description: string;
}> = [
  { id: "classic", label: "红发箍学姐", description: "原有干净视频人物" },
  { id: "campus-h3", label: "校园制服 H3", description: "17 个交互动作、33 个生活场景、20 个随机奖励，当前素材带生成水印" },
];

export interface PetVideoActionAsset {
  videoPath: string;
  installed: boolean;
  nativeAlphaSrc?: string;
  precutSrc?: string;
  fallbackSrc?: string;
  reducedMotionSrc?: string;
  presentation: PetVideoPresentation;
  loop: boolean;
  durationMs: number;
  spriteAnimation: PetAnimation;
  seamlessFromIdle?: boolean;
}

const CLASSIC_PET_ROOT = "/pets/yunji-campus-realistic";
const classicVideo = (name: PetVideoAction) => `${CLASSIC_PET_ROOT}/video/${name}.mp4`;
const classicMotion = (name: string) => `${CLASSIC_PET_ROOT}/motion/${name}`;
const classicPrecutMotion = (name: string) => classicMotion(`${name}-24fps.webp`);

/**
 * The catalog deliberately distinguishes a stable target filename from an
 * installed, reviewed asset. Missing or rejected clips fall back without a
 * browser 404; replacing them later only requires marking the reviewed asset
 * as installed.
 */
export const PET_VIDEO_ACTIONS: Record<PetVideoAction, PetVideoActionAsset> = {
  idle: {
    videoPath: classicVideo("idle"),
    installed: true,
    precutSrc: classicPrecutMotion("idle-live"),
    fallbackSrc: classicMotion("idle-live-24fps.webp"),
    reducedMotionSrc: classicMotion("idle-live-poster.webp"),
    presentation: "portrait",
    loop: true,
    durationMs: 2_875,
    spriteAnimation: "idle",
  },
  "idle-look": {
    videoPath: classicVideo("idle-look"),
    installed: false,
    precutSrc: classicPrecutMotion("idle-live"),
    fallbackSrc: classicMotion("idle-live-24fps.webp"),
    reducedMotionSrc: classicMotion("idle-live-poster.webp"),
    presentation: "portrait",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "review",
  },
  "idle-sway": {
    videoPath: classicVideo("idle-sway"),
    installed: false,
    precutSrc: classicPrecutMotion("idle-live"),
    fallbackSrc: classicMotion("idle-live-24fps.webp"),
    reducedMotionSrc: classicMotion("idle-live-poster.webp"),
    presentation: "portrait",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "idle",
  },
  attention: {
    videoPath: classicVideo("attention"),
    installed: true,
    precutSrc: classicPrecutMotion("attention-live"),
    fallbackSrc: classicMotion("attention-live-24fps.webp"),
    reducedMotionSrc: classicMotion("attention-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 4_050,
    spriteAnimation: "review",
  },
  wave: {
    videoPath: classicVideo("wave"),
    installed: true,
    precutSrc: classicPrecutMotion("break-live"),
    fallbackSrc: classicMotion("break-live-24fps.webp"),
    reducedMotionSrc: classicMotion("break-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 5_050,
    spriteAnimation: "waving",
  },
  confirm: {
    videoPath: classicVideo("confirm"),
    installed: false,
    precutSrc: classicPrecutMotion("attention-live"),
    fallbackSrc: classicMotion("attention-live-24fps.webp"),
    reducedMotionSrc: classicMotion("attention-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "review",
  },
  success: {
    videoPath: classicVideo("success"),
    installed: false,
    precutSrc: classicPrecutMotion("encourage-live"),
    fallbackSrc: classicMotion("encourage-live-24fps.webp"),
    reducedMotionSrc: classicMotion("encourage-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "jumping",
  },
  "dunhuang-reward": {
    videoPath: classicVideo("dunhuang-reward"),
    installed: false,
    precutSrc: classicPrecutMotion("encourage-live"),
    fallbackSrc: classicMotion("encourage-live-24fps.webp"),
    reducedMotionSrc: classicMotion("encourage-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "jumping",
  },
  encourage: {
    videoPath: classicVideo("encourage"),
    installed: true,
    precutSrc: classicPrecutMotion("encourage-live"),
    fallbackSrc: classicMotion("encourage-live-24fps.webp"),
    reducedMotionSrc: classicMotion("encourage-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 5_050,
    spriteAnimation: "jumping",
  },
  stretch: {
    videoPath: classicVideo("stretch"),
    installed: false,
    precutSrc: classicPrecutMotion("break-live"),
    fallbackSrc: classicMotion("break-live-24fps.webp"),
    reducedMotionSrc: classicMotion("break-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "waiting",
  },
  remind: {
    videoPath: classicVideo("remind"),
    installed: true,
    precutSrc: classicPrecutMotion("remind-live"),
    fallbackSrc: classicMotion("remind-live-24fps.webp"),
    reducedMotionSrc: classicMotion("remind-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 5_050,
    spriteAnimation: "failed",
  },
  sleepy: {
    videoPath: classicVideo("sleepy"),
    installed: false,
    precutSrc: classicPrecutMotion("idle-live"),
    fallbackSrc: classicMotion("idle-live-24fps.webp"),
    reducedMotionSrc: classicMotion("idle-live-poster.webp"),
    presentation: "portrait",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "waiting",
  },
  "flirt-close": {
    videoPath: classicVideo("flirt-close"),
    installed: false,
    precutSrc: classicPrecutMotion("attention-live"),
    fallbackSrc: classicMotion("attention-live-24fps.webp"),
    reducedMotionSrc: classicMotion("attention-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 3_700,
    spriteAnimation: "review",
  },
  "pat-shy": {
    videoPath: classicVideo("pat-shy"),
    installed: false,
    precutSrc: classicPrecutMotion("idle-live"),
    fallbackSrc: classicMotion("idle-live-24fps.webp"),
    reducedMotionSrc: classicMotion("idle-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 3_500,
    spriteAnimation: "waiting",
  },
  "miss-you": {
    videoPath: classicVideo("miss-you"),
    installed: false,
    precutSrc: classicPrecutMotion("break-live"),
    fallbackSrc: classicMotion("break-live-24fps.webp"),
    reducedMotionSrc: classicMotion("break-live-poster.webp"),
    presentation: "fullbody",
    loop: false,
    durationMs: 4_099,
    spriteAnimation: "waving",
  },
  "walk-loop": {
    videoPath: classicVideo("walk-loop"),
    installed: false,
    reducedMotionSrc: classicMotion("idle-live-poster.webp"),
    presentation: "fullbody",
    loop: true,
    durationMs: 4_500,
    spriteAnimation: "running-left",
  },
  "exit-left": {
    videoPath: classicVideo("exit-left"),
    installed: false,
    precutSrc: classicPrecutMotion("exit-live"),
    fallbackSrc: classicMotion("exit-live-24fps.webp"),
    presentation: "portrait",
    loop: false,
    durationMs: 4_500,
    spriteAnimation: "running-left",
  },
};

const H3_PET_ROOT = "/pets/yunji-campus-h3";
const H3_VIDEO_DURATION_MS = 4_458;
export function h3MacOSAlphaVideo(videoPath: string): string {
  const relativeVideoPath = videoPath.startsWith(`${H3_PET_ROOT}/video/`)
    ? videoPath.slice(`${H3_PET_ROOT}/video/`.length)
    : videoPath.split("/").at(-1) ?? videoPath;
  return `${H3_PET_ROOT}/motion/macos-alpha/${relativeVideoPath.replace(/\.mp4$/i, ".mov")}`;
}
type H3PetActionOverride = {
  durationMs: number;
  fallbackAction: PetVideoAction;
  seamlessFromIdle: boolean;
  videoFile?: string;
};

const H3_PET_ACTION_OVERRIDES: Partial<Record<PetVideoAction, H3PetActionOverride>> = {
  attention: {
    durationMs: 5_167,
    fallbackAction: "attention",
    seamlessFromIdle: true,
  },
  confirm: {
    durationMs: 5_167,
    fallbackAction: "confirm",
    seamlessFromIdle: true,
  },
  success: {
    durationMs: 15_084,
    fallbackAction: "success",
    seamlessFromIdle: false,
    videoFile: "latin-reward",
  },
  "dunhuang-reward": {
    durationMs: 15_084,
    fallbackAction: "dunhuang-reward",
    seamlessFromIdle: false,
  },
  "flirt-close": {
    durationMs: 15_084,
    fallbackAction: "confirm",
    seamlessFromIdle: false,
    videoFile: "playful-show",
  },
  "pat-shy": {
    durationMs: 3_500,
    fallbackAction: "sleepy",
    seamlessFromIdle: false,
  },
  "miss-you": {
    durationMs: 5_167,
    fallbackAction: "miss-you",
    seamlessFromIdle: true,
  },
};

export const H3_PET_VIDEO_ACTIONS = Object.fromEntries(
  PET_VIDEO_ACTION_NAMES.map((action) => {
    const override = H3_PET_ACTION_OVERRIDES[action as keyof typeof H3_PET_ACTION_OVERRIDES];
    const fallbackAction = override?.fallbackAction ?? action;
    const poster = `${H3_PET_ROOT}/motion/${fallbackAction}-poster.webp`;
    const videoPath = `${H3_PET_ROOT}/video/${override?.videoFile ?? action}.mp4`;
    return [action, {
      ...PET_VIDEO_ACTIONS[action],
      videoPath,
      installed: true,
      nativeAlphaSrc: h3MacOSAlphaVideo(videoPath),
      precutSrc: undefined,
      fallbackSrc: poster,
      reducedMotionSrc: poster,
      presentation: "portrait" as const,
      durationMs: override?.durationMs ?? H3_VIDEO_DURATION_MS,
      seamlessFromIdle: override?.seamlessFromIdle
        ?? (action !== "walk-loop" && action !== "exit-left"),
    }];
  }),
) as Record<PetVideoAction, PetVideoActionAsset>;

export const PET_VIDEO_ACTIONS_BY_CHARACTER: Record<
  PetCharacterId,
  Record<PetVideoAction, PetVideoActionAsset>
> = {
  classic: PET_VIDEO_ACTIONS,
  "campus-h3": H3_PET_VIDEO_ACTIONS,
};

export function isPetCharacterId(value: unknown): value is PetCharacterId {
  return typeof value === "string" && PET_CHARACTER_IDS.includes(value as PetCharacterId);
}

export function isPetVideoAction(value: unknown): value is PetVideoAction {
  return typeof value === "string" && PET_VIDEO_ACTION_NAMES.includes(value as PetVideoAction);
}

export function storedPetCharacterId(): PetCharacterId {
  if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
    return DEFAULT_PET_CHARACTER_ID;
  }
  try {
    const stored = localStorage.getItem(PET_CHARACTER_STORAGE_KEY);
    return isPetCharacterId(stored) ? stored : DEFAULT_PET_CHARACTER_ID;
  } catch {
    return DEFAULT_PET_CHARACTER_ID;
  }
}

export function rememberPetCharacterId(character: PetCharacterId): void {
  if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
    try {
      localStorage.setItem(PET_CHARACTER_STORAGE_KEY, character);
    } catch {
      // The current window still receives the selection when storage is unavailable.
    }
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent<PetCharacterId>(PET_CHARACTER_CHANGED_EVENT, { detail: character }));
  }
}

export function petVideoActionsForCharacter(
  character: PetCharacterId,
): Record<PetVideoAction, PetVideoActionAsset> {
  return PET_VIDEO_ACTIONS_BY_CHARACTER[character];
}

export function petVideoActionDurationMs(
  action: PetVideoAction,
  character: PetCharacterId = "classic",
): number {
  return PET_VIDEO_ACTIONS_BY_CHARACTER[character][action].durationMs;
}

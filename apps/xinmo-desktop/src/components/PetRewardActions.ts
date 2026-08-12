import { h3MacOSAlphaVideo, type PetVideoAction, type PetVideoActionAsset } from "./PetVideoActions";

export const H3_PET_REWARD_ACTION_NAMES = [
  "reward-extra-01",
  "reward-extra-02",
  "reward-extra-03",
  "reward-extra-04",
  "reward-extra-05",
  "reward-extra-06",
  "reward-extra-07",
  "reward-extra-08",
  "reward-extra-09",
  "reward-extra-10",
  "reward-extra-11",
  "reward-extra-12",
  "reward-extra-13",
  "reward-extra-14",
  "reward-extra-15",
  "reward-extra-16",
  "reward-extra-17",
  "reward-extra-18",
] as const;

export type PetRewardAction = typeof H3_PET_REWARD_ACTION_NAMES[number];
export type PetRewardRenderableAction = Extract<PetVideoAction, "success" | "dunhuang-reward">
  | PetRewardAction;

const H3_REWARD_ROOT = "/pets/yunji-campus-h3/video/reward";
const H3_REWARD_FALLBACK = "/pets/yunji-campus-h3/motion/success-poster.webp";
const H3_REWARD_DURATIONS_MS: Record<PetRewardAction, number> = {
  "reward-extra-01": 13_667,
  "reward-extra-02": 13_667,
  "reward-extra-03": 13_667,
  "reward-extra-04": 13_667,
  "reward-extra-05": 15_084,
  "reward-extra-06": 13_667,
  "reward-extra-07": 13_667,
  "reward-extra-08": 13_667,
  "reward-extra-09": 13_667,
  "reward-extra-10": 13_667,
  "reward-extra-11": 13_667,
  "reward-extra-12": 13_667,
  "reward-extra-13": 13_667,
  "reward-extra-14": 13_667,
  "reward-extra-15": 13_667,
  "reward-extra-16": 13_667,
  "reward-extra-17": 13_667,
  "reward-extra-18": 13_667,
};

export const H3_PET_REWARD_ACTIONS = Object.fromEntries(
  H3_PET_REWARD_ACTION_NAMES.map((action) => {
    const videoPath = `${H3_REWARD_ROOT}/${action}.mp4`;
    return [action, {
    videoPath,
    installed: true,
    nativeAlphaSrc: h3MacOSAlphaVideo(videoPath),
    fallbackSrc: H3_REWARD_FALLBACK,
    reducedMotionSrc: H3_REWARD_FALLBACK,
    presentation: "portrait" as const,
    loop: false,
    durationMs: H3_REWARD_DURATIONS_MS[action],
    spriteAnimation: "jumping" as const,
    seamlessFromIdle: false,
  }];
  }),
) as Record<PetRewardAction, PetVideoActionAsset>;

export const H3_PET_REWARD_POOL: readonly PetRewardRenderableAction[] = [
  "success",
  "dunhuang-reward",
  ...H3_PET_REWARD_ACTION_NAMES,
];

export function randomRewardAction(randomValue: number): PetRewardRenderableAction {
  const bounded = Number.isFinite(randomValue)
    ? Math.min(0.999_999_999, Math.max(0, randomValue))
    : 0;
  return H3_PET_REWARD_POOL[Math.floor(bounded * H3_PET_REWARD_POOL.length)];
}

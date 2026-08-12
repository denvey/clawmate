import { h3MacOSAlphaVideo, type PetVideoAction, type PetVideoActionAsset } from "./PetVideoActions";
import type { PetRewardAction } from "./PetRewardActions";

export const H3_PET_LIFE_ACTION_NAMES = [
  "life-playful-kiss",
  "life-apple-show",
  "life-humming-sway",
  "life-afternoon-stretch",
  "life-dance-mistake",
  "life-morning-wake",
  "life-caught-daydreaming",
  "life-caught-watching",
  "life-review-day",
  "life-bedtime-reminder",
  "life-doze-startle",
  "life-reading",
  "life-dance-retry",
  "life-grooming",
  "life-observe-working",
  "life-happy-thought",
  "life-milk-tea",
  "life-headphones",
  "life-message-surprise",
  "life-wrap-up",
  "life-bored-fidget",
  "life-evening-music",
  "life-evening-care",
  "life-morning-greeting",
  "life-self-comfort",
  "life-calm-down",
  "life-admire-outfit",
  "life-morning-water",
  "life-distant-daydream",
  "life-phone-smile",
  "life-check-time",
  "life-evening-relax",
  "life-planning",
] as const;

export type PetLifeAction = typeof H3_PET_LIFE_ACTION_NAMES[number];
export type PetRenderableVideoAction = PetVideoAction | PetLifeAction | PetRewardAction;
export type PetVideoActionCatalog = Record<PetVideoAction, PetVideoActionAsset>
  & Partial<Record<PetLifeAction | PetRewardAction, PetVideoActionAsset>>;
export type PetLifePeriod = "morning" | "day" | "evening" | "late";

interface PetLifeActionDefinition {
  action: PetLifeAction;
  label: string;
  periods: readonly PetLifePeriod[];
  rare?: boolean;
}

const ALL_PERIODS: readonly PetLifePeriod[] = ["morning", "day", "evening", "late"];

export const H3_PET_LIFE_ACTION_DEFINITIONS: readonly PetLifeActionDefinition[] = [
  { action: "life-playful-kiss", label: "调皮飞吻", periods: ALL_PERIODS, rare: true },
  { action: "life-apple-show", label: "展示苹果", periods: ["morning", "day", "evening"], rare: true },
  { action: "life-humming-sway", label: "一个人哼歌摇摆", periods: ["day", "evening", "late"] },
  { action: "life-afternoon-stretch", label: "下午伸腰活动肩颈", periods: ["day"] },
  { action: "life-dance-mistake", label: "偷偷练舞失败", periods: ["day", "evening"] },
  { action: "life-morning-wake", label: "刚睡醒伸懒腰", periods: ["morning"] },
  { action: "life-caught-daydreaming", label: "发呆被发现", periods: ALL_PERIODS },
  { action: "life-caught-watching", label: "发现用户在看她", periods: ALL_PERIODS },
  { action: "life-review-day", label: "回顾今天完成的事情", periods: ["evening", "late"] },
  { action: "life-bedtime-reminder", label: "困倦提醒用户休息", periods: ["late"] },
  { action: "life-doze-startle", label: "困得点头又惊醒", periods: ["day", "evening", "late"] },
  { action: "life-reading", label: "安静看书", periods: ["morning", "day", "evening"] },
  { action: "life-dance-retry", label: "对舞步不满意重新练习", periods: ["day", "evening"] },
  { action: "life-grooming", label: "对镜整理仪容", periods: ["morning", "evening"] },
  { action: "life-observe-working", label: "悄悄观察用户工作", periods: ["morning", "day", "evening"] },
  { action: "life-happy-thought", label: "想到开心的事偷偷笑", periods: ALL_PERIODS },
  { action: "life-milk-tea", label: "想喝奶茶", periods: ["day", "evening"] },
  { action: "life-headphones", label: "戴耳机听音乐", periods: ["morning", "day", "evening"] },
  { action: "life-message-surprise", label: "收到消息后的惊喜", periods: ["morning", "day", "evening"] },
  { action: "life-wrap-up", label: "整理东西准备收工", periods: ["evening", "late"] },
  { action: "life-bored-fidget", label: "无聊地踢脚数手指", periods: ALL_PERIODS },
  { action: "life-evening-music", label: "晚间安静听歌", periods: ["evening", "late"] },
  { action: "life-evening-care", label: "晚间整理头发和脸颊", periods: ["evening", "late"] },
  { action: "life-morning-greeting", label: "晨间拉伸并问候", periods: ["morning"] },
  { action: "life-self-comfort", label: "有点委屈后自己恢复", periods: ["day", "evening", "late"] },
  { action: "life-calm-down", label: "有点烦躁后自我恢复", periods: ["day", "evening"] },
  { action: "life-admire-outfit", label: "欣赏自己的造型", periods: ["morning", "day", "evening"] },
  { action: "life-morning-water", label: "清晨喝水", periods: ["morning"] },
  { action: "life-distant-daydream", label: "看向远处发呆", periods: ["evening", "late"] },
  { action: "life-phone-smile", label: "看手机后偷偷笑", periods: ["morning", "day", "evening"] },
  { action: "life-check-time", label: "看时间后重新振作", periods: ["morning", "day"] },
  { action: "life-evening-relax", label: "结束一天后放松", periods: ["evening", "late"] },
  { action: "life-planning", label: "记录自己的计划", periods: ["morning", "day", "evening"] },
];

const H3_LIFE_ROOT = "/pets/yunji-campus-h3/video/life";
const H3_LIFE_DURATION_MS = 13_667;
const H3_IDLE_POSTER = "/pets/yunji-campus-h3/motion/idle-poster.webp";

export const H3_PET_LIFE_ACTIONS = Object.fromEntries(
  H3_PET_LIFE_ACTION_NAMES.map((action) => {
    const videoPath = `${H3_LIFE_ROOT}/${action}.mp4`;
    return [action, {
    videoPath,
    installed: true,
    nativeAlphaSrc: h3MacOSAlphaVideo(videoPath),
    fallbackSrc: H3_IDLE_POSTER,
    reducedMotionSrc: H3_IDLE_POSTER,
    presentation: "portrait" as const,
    loop: false,
    durationMs: H3_LIFE_DURATION_MS,
    spriteAnimation: "idle" as const,
    seamlessFromIdle: true,
  }];
  }),
) as Record<PetLifeAction, PetVideoActionAsset>;

export function petLifePeriodForHour(hour: number): PetLifePeriod {
  const normalized = ((Math.trunc(hour) % 24) + 24) % 24;
  if (normalized >= 5 && normalized < 11) return "morning";
  if (normalized >= 11 && normalized < 17) return "day";
  if (normalized >= 17 && normalized < 22) return "evening";
  return "late";
}

export function petLifeActionForSequence(sequence: number, hour: number): PetLifeAction {
  const period = petLifePeriodForHour(hour);
  const normalizedSequence = Math.max(1, Math.abs(Math.trunc(sequence)));
  const rareDefinitions = H3_PET_LIFE_ACTION_DEFINITIONS.filter(
    (definition) => definition.rare && definition.periods.includes(period),
  );
  if (normalizedSequence % 9 === 0 && rareDefinitions.length > 0) {
    return rareDefinitions[(normalizedSequence / 9 - 1) % rareDefinitions.length].action;
  }
  const regularDefinitions = H3_PET_LIFE_ACTION_DEFINITIONS.filter(
    (definition) => !definition.rare && definition.periods.includes(period),
  );
  return regularDefinitions[(normalizedSequence - 1) % regularDefinitions.length].action;
}

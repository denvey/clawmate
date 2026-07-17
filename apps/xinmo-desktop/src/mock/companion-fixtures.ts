import type { DesktopCompanion } from "../types";

/**
 * 阶段0 静态草稿用的角色状态样例（写死，不接真实数据）。
 * 覆盖 push / care / neutral 三种双面态，供视觉基调与露面档对比选型。
 */
export const COMPANION_FIXTURES: Record<"push" | "care" | "neutral", DesktopCompanion> = {
  push: {
    stage: "知己",
    willpowerLevel: "战友",
    mode: "push",
    moodLine: "今天有点想催你了。",
    message: "那只「写发布流程」的青蛙，你已经躲它三天了。别再点开又关掉——现在，25 分钟，就它。",
    overdueFrogs: 2,
  },
  care: {
    stage: "知己",
    willpowerLevel: "知己",
    mode: "care",
    moodLine: "被太阳晒暖的明朗。",
    message: "「修好同步冲突」这只青蛙被你吃掉了，意志涨了一截。这一步不小，先歇会儿再说下一件。",
    overdueFrogs: 0,
  },
  neutral: {
    stage: "亲近",
    willpowerLevel: "伙伴",
    mode: "neutral",
    moodLine: "平静从容。",
    message: "今天三只青蛙，吃掉一只了。节奏不错，下一只什么时候开始？",
    overdueFrogs: 0,
  },
};

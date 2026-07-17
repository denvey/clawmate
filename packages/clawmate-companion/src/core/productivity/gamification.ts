import { JsonCollectionStore } from "./store";
import type { DailyCompletionSummary } from "./types";

export interface GamificationServiceOptions {
  rootDir?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  now?: () => Date;
}

interface GamificationDayCredit {
  date: string;
  affinityEarned: number;
  focusSeconds: number;
  completedPlanned: number;
  streakCredited: boolean;
}

interface UnlockedAchievement {
  id: string;
  unlockedAt: string;
}

interface GamificationRecord {
  id: "gamification";
  revision: number;
  createdAt: string;
  updatedAt: string;
  affinity: number;
  currentStreak: number;
  longestStreak: number;
  lastStreakDate: string | null;
  totalCompletedTasks: number;
  totalFocusSeconds: number;
  achievements: UnlockedAchievement[];
  dayCredits: GamificationDayCredit[];
}

export interface AchievementInfo {
  id: string;
  title: string;
  description: string;
  unlockedAt: string;
}

export interface GamificationSnapshot {
  affinity: number;
  level: string;
  currentStreak: number;
  longestStreak: number;
  totalCompletedTasks: number;
  totalFocusSeconds: number;
  achievements: AchievementInfo[];
}

export interface DailyOutcomeResult {
  creditedDate: string;
  affinityDelta: number;
  /** 当日正向奖励意志（含青蛙加成），供角色叙事「盼头」。 */
  affinityReward: number;
  /** 当日逾期惩罚意志（分层，青蛙重罚），供角色 push 态施压叙事。 */
  affinityPenalty: number;
  streakCredited: boolean;
  newlyUnlocked: AchievementInfo[];
  snapshot: GamificationSnapshot;
}

interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  satisfied: (context: AchievementContext) => boolean;
}

interface AchievementContext {
  record: GamificationRecord;
  summary: DailyCompletionSummary;
  comeback: boolean;
}

// 阈值与上限都是确定性规则：模型只叙述结果，不参与计算。
const STREAK_COMPLETION_THRESHOLD = 0.6;
const DAILY_AFFINITY_CAP = 40;
// 逾期惩罚的每日下限：一天最多回落这么多意志，克制而非摧毁性（心魔文档也警告过双倍惩罚会让人摆烂）。
const DAILY_PENALTY_CAP = 24;
// 分层奖励加成：完成青蛙额外多得，支线不额外加。
const FROG_REWARD_BONUS = 3;
// 分层逾期惩罚：青蛙逾期重罚、习惯次之、支线不罚。
const OVERDUE_PENALTY_BY_TIER = { frog: 6, habit: 2, side: 0 } as const;
const AFFINITY_MAX = 1000;
const DAY_CREDIT_HISTORY_LIMIT = 60;
const FOCUS_CREDIT_SECONDS = 1500;
const COMEBACK_GAP_DAYS = 3;

const AFFINITY_LEVELS: Array<{ threshold: number; name: string }> = [
  { threshold: 900, name: "同频" },
  { threshold: 700, name: "知己" },
  { threshold: 450, name: "战友" },
  { threshold: 250, name: "伙伴" },
  { threshold: 100, name: "熟悉" },
  { threshold: 0, name: "初识" },
];

const ACHIEVEMENTS: AchievementDefinition[] = [
  {
    id: "first_step",
    title: "第一步",
    description: "第一次完成今日计划中的任务",
    satisfied: ({ record }) => record.totalCompletedTasks >= 1,
  },
  {
    id: "streak_3",
    title: "三日之约",
    description: "连续 3 天达成今日计划",
    satisfied: ({ record }) => record.currentStreak >= 3,
  },
  {
    id: "streak_7",
    title: "七日同行",
    description: "连续 7 天达成今日计划",
    satisfied: ({ record }) => record.currentStreak >= 7,
  },
  {
    id: "streak_21",
    title: "习惯成型",
    description: "连续 21 天达成今日计划",
    satisfied: ({ record }) => record.currentStreak >= 21,
  },
  {
    id: "perfect_day",
    title: "满分一天",
    description: "单日计划（至少 3 项）全部完成",
    satisfied: ({ summary }) => summary.planned >= 3 && summary.completionRate >= 1,
  },
  {
    id: "focus_10h",
    title: "专注十小时",
    description: "累计记录 10 小时专注时间",
    satisfied: ({ record }) => record.totalFocusSeconds >= 10 * 3600,
  },
  {
    id: "focus_50h",
    title: "专注五十小时",
    description: "累计记录 50 小时专注时间",
    satisfied: ({ record }) => record.totalFocusSeconds >= 50 * 3600,
  },
  {
    id: "tasks_50",
    title: "五十件小事",
    description: "累计完成 50 项计划任务",
    satisfied: ({ record }) => record.totalCompletedTasks >= 50,
  },
  {
    id: "tasks_200",
    title: "两百级台阶",
    description: "累计完成 200 项计划任务",
    satisfied: ({ record }) => record.totalCompletedTasks >= 200,
  },
  {
    id: "comeback",
    title: "重新出发",
    description: "中断 3 天以上后重新达成今日计划",
    satisfied: ({ comeback }) => comeback,
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function affinityLevel(affinity: number): string {
  return AFFINITY_LEVELS.find((level) => affinity >= level.threshold)?.name ?? "初识";
}

function diffDays(fromDate: string, toDate: string): number {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return Number.NaN;
  return Math.round((to - from) / 86_400_000);
}

function emptyRecord(timestamp: string): GamificationRecord {
  return {
    id: "gamification",
    revision: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    affinity: 0,
    currentStreak: 0,
    longestStreak: 0,
    lastStreakDate: null,
    totalCompletedTasks: 0,
    totalFocusSeconds: 0,
    achievements: [],
    dayCredits: [],
  };
}

function toAchievementInfo(unlocked: UnlockedAchievement): AchievementInfo {
  const definition = ACHIEVEMENTS.find((item) => item.id === unlocked.id);
  return {
    id: unlocked.id,
    title: definition?.title ?? unlocked.id,
    description: definition?.description ?? "",
    unlockedAt: unlocked.unlockedAt,
  };
}

function toSnapshot(record: GamificationRecord): GamificationSnapshot {
  return {
    affinity: record.affinity,
    level: affinityLevel(record.affinity),
    currentStreak: record.currentStreak,
    longestStreak: record.longestStreak,
    totalCompletedTasks: record.totalCompletedTasks,
    totalFocusSeconds: record.totalFocusSeconds,
    achievements: record.achievements.map(toAchievementInfo),
  };
}

export class GamificationService {
  private readonly store: JsonCollectionStore<GamificationRecord>;
  private readonly now: () => Date;

  constructor(options: GamificationServiceOptions = {}) {
    this.store = new JsonCollectionStore<GamificationRecord>({
      rootDir: options.rootDir,
      workspaceId: options.workspaceId,
      legacyAgentId: options.legacyAgentId,
      fileName: "gamification.json",
    });
    this.now = options.now ?? (() => new Date());
  }

  async getSnapshot(): Promise<GamificationSnapshot> {
    const items = await this.store.list();
    const timestamp = this.now().toISOString();
    return toSnapshot(items[0] ?? emptyRecord(timestamp));
  }

  async recordDailyOutcome(summary: DailyCompletionSummary): Promise<DailyOutcomeResult> {
    const timestamp = this.now().toISOString();
    return this.store.transaction((items) => {
      const record = items[0] ? { ...items[0] } : emptyRecord(timestamp);
      const previous = record.dayCredits.find((credit) => credit.date === summary.date);
      const focusSeconds = Math.max(0, Math.floor(summary.trackedSeconds));
      const streakEligible = summary.planned > 0 && summary.completionRate >= STREAK_COMPLETION_THRESHOLD;
      // 已按连续天数记入的日期不会因重算被降级，避免补报数据破坏历史链。
      const streakCredited = (previous?.streakCredited ?? false) || streakEligible;

      let comeback = false;
      if (streakEligible && !previous?.streakCredited) {
        if (!record.lastStreakDate) {
          record.currentStreak = 1;
          record.lastStreakDate = summary.date;
        } else {
          const gap = diffDays(record.lastStreakDate, summary.date);
          if (gap === 1) {
            record.currentStreak += 1;
            record.lastStreakDate = summary.date;
          } else if (gap > 1) {
            comeback = gap > COMEBACK_GAP_DAYS;
            record.currentStreak = 1;
            record.lastStreakDate = summary.date;
          }
          // gap <= 0：补报过去日期只记积分，不回改连续链。
        }
        record.longestStreak = Math.max(record.longestStreak, record.currentStreak);
      }

      const streakBonus = streakCredited ? Math.min(record.currentStreak, 10) : 0;
      // 正向奖励：完成度 + 连续 + 专注 + 连续加成，青蛙完成额外加成（分层奖励梯度）。
      const frogReward = (summary.completedByTier?.frog ?? 0) * FROG_REWARD_BONUS;
      const affinityReward = Math.min(
        Math.min(summary.completed * 5, 15)
          + (streakCredited ? 10 : 0)
          + (focusSeconds >= FOCUS_CREDIT_SECONDS ? 5 : 0)
          + streakBonus
          + frogReward,
        DAILY_AFFINITY_CAP,
      );
      // 惩罚獠牙：逾期任务按分层扣意志（青蛙重罚、习惯次之、支线不罚），有每日下限，克制不摧毁。
      const overdueByTier = summary.overdueByTier ?? { frog: 0, habit: 0, side: 0 };
      const affinityPenalty = Math.min(
        overdueByTier.frog * OVERDUE_PENALTY_BY_TIER.frog
          + overdueByTier.habit * OVERDUE_PENALTY_BY_TIER.habit
          + overdueByTier.side * OVERDUE_PENALTY_BY_TIER.side,
        DAILY_PENALTY_CAP,
      );
      // 当日净意志变化：奖励减惩罚，可为负。存入 dayCredits 以保持重算幂等。
      const affinityEarned = affinityReward - affinityPenalty;

      record.totalCompletedTasks = Math.max(
        0,
        record.totalCompletedTasks - (previous?.completedPlanned ?? 0) + summary.completed,
      );
      record.totalFocusSeconds = Math.max(
        0,
        record.totalFocusSeconds - (previous?.focusSeconds ?? 0) + focusSeconds,
      );
      const previousAffinity = record.affinity;
      record.affinity = clamp(
        record.affinity - (previous?.affinityEarned ?? 0) + affinityEarned,
        0,
        AFFINITY_MAX,
      );

      const credit: GamificationDayCredit = {
        date: summary.date,
        affinityEarned,
        focusSeconds,
        completedPlanned: summary.completed,
        streakCredited,
      };
      record.dayCredits = [
        ...record.dayCredits.filter((item) => item.date !== summary.date),
        credit,
      ]
        .sort((a, b) => a.date.localeCompare(b.date))
        .slice(-DAY_CREDIT_HISTORY_LIMIT);

      const context: AchievementContext = { record, summary, comeback };
      const newlyUnlocked: AchievementInfo[] = [];
      for (const definition of ACHIEVEMENTS) {
        if (record.achievements.some((item) => item.id === definition.id)) continue;
        if (!definition.satisfied(context)) continue;
        const unlocked = { id: definition.id, unlockedAt: timestamp };
        record.achievements = [...record.achievements, unlocked];
        newlyUnlocked.push(toAchievementInfo(unlocked));
      }

      record.revision += 1;
      record.updatedAt = timestamp;

      return {
        items: [record],
        result: {
          creditedDate: summary.date,
          affinityDelta: record.affinity - previousAffinity,
          affinityReward,
          affinityPenalty,
          streakCredited,
          newlyUnlocked,
          snapshot: toSnapshot(record),
        },
      };
    });
  }
}

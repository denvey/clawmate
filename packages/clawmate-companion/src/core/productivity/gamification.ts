import {
  affinityLevel,
  evaluateMotivationRules,
  MOTIVATION_AFFINITY_MAX,
  MOTIVATION_AFFINITY_MIN,
  type MotivationRules,
} from "./motivation-rules";
import {
  MotivationRulesetService,
  XINMO_DEFAULT_RULESET_REF,
  type MotivationRulesetRef,
  type MotivationRulesetVersion,
} from "./motivation-ruleset-service";
import { JsonCollectionStore } from "./store";
import type { DailyCompletionSummary } from "./types";

export interface GamificationServiceOptions {
  rootDir?: string;
  workspaceId?: string;
  legacyAgentId?: string;
  now?: () => Date;
  rulesets?: MotivationRulesetService;
}

interface GamificationDayCredit {
  date: string;
  affinityEarned: number;
  focusSeconds: number;
  completedPlanned: number;
  streakCredited: boolean;
  rulesetId?: string;
  rulesetVersion?: number;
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
  ruleset: { rulesetId: string; version: number; name: string };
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

const DAY_CREDIT_HISTORY_LIMIT = 60;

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

function normalizeRecord(record: GamificationRecord | undefined, timestamp: string): GamificationRecord {
  if (!record) return emptyRecord(timestamp);
  return {
    ...record,
    achievements: Array.isArray(record.achievements) ? [...record.achievements] : [],
    dayCredits: Array.isArray(record.dayCredits) ? [...record.dayCredits] : [],
  };
}

function toAchievementInfo(unlocked: UnlockedAchievement, rules: MotivationRules): AchievementInfo {
  const definition = ACHIEVEMENTS.find((item) => item.id === unlocked.id);
  return {
    id: unlocked.id,
    title: definition?.title ?? unlocked.id,
    description: unlocked.id === "comeback"
      ? `中断 ${rules.streak.comebackGapDays} 天以上后重新达成今日计划`
      : definition?.description ?? "",
    unlockedAt: unlocked.unlockedAt,
  };
}

function toSnapshot(record: GamificationRecord, rules: MotivationRules): GamificationSnapshot {
  return {
    affinity: record.affinity,
    level: affinityLevel(rules, record.affinity),
    currentStreak: record.currentStreak,
    longestStreak: record.longestStreak,
    totalCompletedTasks: record.totalCompletedTasks,
    totalFocusSeconds: record.totalFocusSeconds,
    achievements: record.achievements.map((item) => toAchievementInfo(item, rules)),
  };
}

function creditRulesetRef(credit: GamificationDayCredit | undefined): MotivationRulesetRef | undefined {
  return credit?.rulesetId && Number.isInteger(credit.rulesetVersion) && (credit.rulesetVersion ?? 0) > 0
    ? { rulesetId: credit.rulesetId, version: credit.rulesetVersion! }
    : undefined;
}

function resultRuleset(version: MotivationRulesetVersion) {
  return { rulesetId: version.rulesetId, version: version.version, name: version.name };
}

export class GamificationService {
  private readonly store: JsonCollectionStore<GamificationRecord>;
  private readonly now: () => Date;
  private readonly rulesets: MotivationRulesetService;

  constructor(options: GamificationServiceOptions = {}) {
    this.store = new JsonCollectionStore<GamificationRecord>({
      rootDir: options.rootDir,
      workspaceId: options.workspaceId,
      legacyAgentId: options.legacyAgentId,
      fileName: "gamification.json",
    });
    this.now = options.now ?? (() => new Date());
    this.rulesets = options.rulesets ?? new MotivationRulesetService(options);
  }

  async getSnapshot(): Promise<GamificationSnapshot> {
    const [items, active] = await Promise.all([this.store.list(), this.rulesets.getActive()]);
    const timestamp = this.now().toISOString();
    return toSnapshot(normalizeRecord(items[0], timestamp), active.rules);
  }

  async recordDailyOutcome(summary: DailyCompletionSummary): Promise<DailyOutcomeResult> {
    const timestamp = this.now().toISOString();
    return this.store.transaction(async (items) => {
      const record = normalizeRecord(items[0], timestamp);
      const previous = record.dayCredits.find((credit) => credit.date === summary.date);
      const selectedRuleset = previous
        ? await this.rulesets.resolveVersion(creditRulesetRef(previous) ?? XINMO_DEFAULT_RULESET_REF)
        : await this.rulesets.getActive();
      const rules = selectedRuleset.rules;
      const streakEligible = summary.planned > 0 && summary.completionRate >= rules.streak.completionThreshold;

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
            comeback = gap > rules.streak.comebackGapDays;
            record.currentStreak = 1;
            record.lastStreakDate = summary.date;
          }
          // gap <= 0：补报过去日期只记积分，不回改连续链。
        }
        record.longestStreak = Math.max(record.longestStreak, record.currentStreak);
      }

      const evaluation = evaluateMotivationRules({
        rules,
        summary,
        currentStreak: record.currentStreak,
        previousStreakCredited: previous?.streakCredited,
      });

      record.totalCompletedTasks = Math.max(
        0,
        record.totalCompletedTasks - (previous?.completedPlanned ?? 0) + summary.completed,
      );
      record.totalFocusSeconds = Math.max(
        0,
        record.totalFocusSeconds - (previous?.focusSeconds ?? 0) + evaluation.focusSeconds,
      );
      const previousAffinity = record.affinity;
      record.affinity = clamp(
        record.affinity - (previous?.affinityEarned ?? 0) + evaluation.affinityEarned,
        MOTIVATION_AFFINITY_MIN,
        MOTIVATION_AFFINITY_MAX,
      );

      const credit: GamificationDayCredit = {
        date: summary.date,
        affinityEarned: evaluation.affinityEarned,
        focusSeconds: evaluation.focusSeconds,
        completedPlanned: summary.completed,
        streakCredited: evaluation.streakCredited,
        rulesetId: selectedRuleset.rulesetId,
        rulesetVersion: selectedRuleset.version,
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
        newlyUnlocked.push(toAchievementInfo(unlocked, rules));
      }

      record.revision += 1;
      record.updatedAt = timestamp;

      return {
        items: [record],
        result: {
          creditedDate: summary.date,
          affinityDelta: record.affinity - previousAffinity,
          affinityReward: evaluation.affinityReward,
          affinityPenalty: evaluation.affinityPenalty,
          streakCredited: evaluation.streakCredited,
          newlyUnlocked,
          snapshot: toSnapshot(record, rules),
          ruleset: resultRuleset(selectedRuleset),
        },
      };
    });
  }
}

import type { DailyCompletionSummary, TaskTier } from "./types";

export interface MotivationLevel {
  threshold: number;
  name: string;
}

export interface MotivationRules {
  completion: {
    pointsPerTask: number;
    pointsCap: number;
  };
  streak: {
    completionThreshold: number;
    reward: number;
    bonusCap: number;
    comebackGapDays: number;
  };
  focus: {
    thresholdSeconds: number;
    reward: number;
  };
  tiers: {
    frogCompletionBonus: number;
    overduePenalty: Record<TaskTier, number>;
  };
  daily: {
    rewardCap: number;
    penaltyCap: number;
  };
  levels: MotivationLevel[];
}

export interface MotivationRulesSummary {
  completion: { pointsPerTask: number; pointsCap: number };
  streak: { completionPercent: number; reward: number; bonusCap: number; comebackGapDays: number };
  focus: { thresholdMinutes: number; reward: number };
  tiers: { frogCompletionBonus: number; overduePenalty: Record<TaskTier, number> };
  daily: { rewardCap: number; penaltyCap: number };
  levels: MotivationLevel[];
}

export interface MotivationEvaluation {
  focusSeconds: number;
  streakEligible: boolean;
  streakCredited: boolean;
  affinityReward: number;
  affinityPenalty: number;
  affinityEarned: number;
}

export const MOTIVATION_AFFINITY_MIN = 0;
export const MOTIVATION_AFFINITY_MAX = 1000;

export const XINMO_DEFAULT_RULES: MotivationRules = {
  completion: {
    pointsPerTask: 5,
    pointsCap: 15,
  },
  streak: {
    completionThreshold: 0.6,
    reward: 10,
    bonusCap: 10,
    comebackGapDays: 3,
  },
  focus: {
    thresholdSeconds: 1500,
    reward: 5,
  },
  tiers: {
    frogCompletionBonus: 3,
    overduePenalty: { frog: 6, habit: 2, side: 0 },
  },
  daily: {
    rewardCap: 40,
    penaltyCap: 24,
  },
  levels: [
    { threshold: 900, name: "同频" },
    { threshold: 700, name: "知己" },
    { threshold: 450, name: "战友" },
    { threshold: 250, name: "伙伴" },
    { threshold: 100, name: "熟悉" },
    { threshold: 0, name: "初识" },
  ],
};

const LEVEL_LIMIT = 20;
const RULE_NUMBER_LIMIT = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function strictRecord(value: unknown, path: string, allowedKeys: readonly string[]): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${path} 必须是对象`);
  const unknown = Object.keys(value).filter((key) => !allowedKeys.includes(key));
  if (unknown.length > 0) throw new Error(`${path} 包含不支持字段: ${unknown.join(", ")}`);
  return value;
}

function finiteNumber(
  record: Record<string, unknown>,
  key: string,
  path: string,
  options: { min: number; max: number; integer?: boolean },
): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${path}.${key} 必须是有限数字`);
  if (options.integer && !Number.isInteger(value)) throw new Error(`${path}.${key} 必须是整数`);
  if (value < options.min || value > options.max) {
    throw new Error(`${path}.${key} 必须在 ${options.min} 到 ${options.max} 之间`);
  }
  return value;
}

function levelName(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${path}.name 不能为空`);
  const normalized = value.trim();
  if (normalized.length > 32) throw new Error(`${path}.name 不能超过 32 个字符`);
  return normalized;
}

export function parseMotivationRulesDraft(value: unknown): MotivationRules {
  const root = strictRecord(value, "rules", ["completion", "streak", "focus", "tiers", "daily", "levels"]);
  const completion = strictRecord(root.completion, "rules.completion", ["pointsPerTask", "pointsCap"]);
  const streak = strictRecord(root.streak, "rules.streak", ["completionThreshold", "reward", "bonusCap", "comebackGapDays"]);
  const focus = strictRecord(root.focus, "rules.focus", ["thresholdSeconds", "reward"]);
  const tiers = strictRecord(root.tiers, "rules.tiers", ["frogCompletionBonus", "overduePenalty"]);
  const overduePenalty = strictRecord(tiers.overduePenalty, "rules.tiers.overduePenalty", ["frog", "habit", "side"]);
  const daily = strictRecord(root.daily, "rules.daily", ["rewardCap", "penaltyCap"]);

  if (!Array.isArray(root.levels) || root.levels.length === 0 || root.levels.length > LEVEL_LIMIT) {
    throw new Error(`rules.levels 必须包含 1 到 ${LEVEL_LIMIT} 个等级`);
  }
  const levels = root.levels.map((item, index) => {
    const path = `rules.levels[${index}]`;
    const record = strictRecord(item, path, ["threshold", "name"]);
    return {
      threshold: finiteNumber(record, "threshold", path, {
        min: MOTIVATION_AFFINITY_MIN,
        max: MOTIVATION_AFFINITY_MAX,
        integer: true,
      }),
      name: levelName(record.name, path),
    };
  });
  for (let index = 1; index < levels.length; index += 1) {
    if (levels[index - 1].threshold <= levels[index].threshold) {
      throw new Error("rules.levels 必须按 threshold 严格从高到低排列");
    }
  }
  if (levels.at(-1)?.threshold !== 0) throw new Error("rules.levels 必须以 threshold=0 的等级收尾");
  if (new Set(levels.map((item) => item.name)).size !== levels.length) throw new Error("rules.levels 的名称不能重复");

  return {
    completion: {
      pointsPerTask: finiteNumber(completion, "pointsPerTask", "rules.completion", { min: 0, max: RULE_NUMBER_LIMIT }),
      pointsCap: finiteNumber(completion, "pointsCap", "rules.completion", { min: 0, max: RULE_NUMBER_LIMIT }),
    },
    streak: {
      completionThreshold: finiteNumber(streak, "completionThreshold", "rules.streak", { min: 0, max: 1 }),
      reward: finiteNumber(streak, "reward", "rules.streak", { min: 0, max: RULE_NUMBER_LIMIT }),
      bonusCap: finiteNumber(streak, "bonusCap", "rules.streak", { min: 0, max: 365, integer: true }),
      comebackGapDays: finiteNumber(streak, "comebackGapDays", "rules.streak", { min: 1, max: 365, integer: true }),
    },
    focus: {
      thresholdSeconds: finiteNumber(focus, "thresholdSeconds", "rules.focus", { min: 0, max: 86_400, integer: true }),
      reward: finiteNumber(focus, "reward", "rules.focus", { min: 0, max: RULE_NUMBER_LIMIT }),
    },
    tiers: {
      frogCompletionBonus: finiteNumber(tiers, "frogCompletionBonus", "rules.tiers", { min: 0, max: RULE_NUMBER_LIMIT }),
      overduePenalty: {
        frog: finiteNumber(overduePenalty, "frog", "rules.tiers.overduePenalty", { min: 0, max: RULE_NUMBER_LIMIT }),
        habit: finiteNumber(overduePenalty, "habit", "rules.tiers.overduePenalty", { min: 0, max: RULE_NUMBER_LIMIT }),
        side: finiteNumber(overduePenalty, "side", "rules.tiers.overduePenalty", { min: 0, max: RULE_NUMBER_LIMIT }),
      },
    },
    daily: {
      rewardCap: finiteNumber(daily, "rewardCap", "rules.daily", { min: 0, max: RULE_NUMBER_LIMIT }),
      penaltyCap: finiteNumber(daily, "penaltyCap", "rules.daily", { min: 0, max: RULE_NUMBER_LIMIT }),
    },
    levels,
  };
}

export function summarizeMotivationRules(rules: MotivationRules): MotivationRulesSummary {
  return {
    completion: { ...rules.completion },
    streak: {
      completionPercent: Math.round(rules.streak.completionThreshold * 1000) / 10,
      reward: rules.streak.reward,
      bonusCap: rules.streak.bonusCap,
      comebackGapDays: rules.streak.comebackGapDays,
    },
    focus: {
      thresholdMinutes: Math.round((rules.focus.thresholdSeconds / 60) * 10) / 10,
      reward: rules.focus.reward,
    },
    tiers: {
      frogCompletionBonus: rules.tiers.frogCompletionBonus,
      overduePenalty: { ...rules.tiers.overduePenalty },
    },
    daily: { ...rules.daily },
    levels: rules.levels.map((level) => ({ ...level })),
  };
}

export function affinityLevel(rules: MotivationRules, affinity: number): string {
  return rules.levels.find((level) => affinity >= level.threshold)?.name ?? rules.levels.at(-1)?.name ?? "初识";
}

export function evaluateMotivationRules(input: {
  rules: MotivationRules;
  summary: DailyCompletionSummary;
  currentStreak: number;
  previousStreakCredited?: boolean;
}): MotivationEvaluation {
  const { rules, summary } = input;
  const focusSeconds = Math.max(0, Math.floor(summary.trackedSeconds));
  const streakEligible = summary.planned > 0 && summary.completionRate >= rules.streak.completionThreshold;
  const streakCredited = (input.previousStreakCredited ?? false) || streakEligible;
  const streakBonus = streakCredited ? Math.min(input.currentStreak, rules.streak.bonusCap) : 0;
  const frogReward = (summary.completedByTier?.frog ?? 0) * rules.tiers.frogCompletionBonus;
  const affinityReward = Math.min(
    Math.min(summary.completed * rules.completion.pointsPerTask, rules.completion.pointsCap)
      + (streakCredited ? rules.streak.reward : 0)
      + (focusSeconds >= rules.focus.thresholdSeconds ? rules.focus.reward : 0)
      + streakBonus
      + frogReward,
    rules.daily.rewardCap,
  );
  const overdue = summary.overdueByTier ?? { frog: 0, habit: 0, side: 0 };
  const affinityPenalty = Math.min(
    overdue.frog * rules.tiers.overduePenalty.frog
      + overdue.habit * rules.tiers.overduePenalty.habit
      + overdue.side * rules.tiers.overduePenalty.side,
    rules.daily.penaltyCap,
  );
  return {
    focusSeconds,
    streakEligible,
    streakCredited,
    affinityReward,
    affinityPenalty,
    affinityEarned: affinityReward - affinityPenalty,
  };
}

export const MOTIVATION_RULES_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["completion", "streak", "focus", "tiers", "daily", "levels"],
  properties: {
    completion: {
      type: "object",
      additionalProperties: false,
      required: ["pointsPerTask", "pointsCap"],
      properties: {
        pointsPerTask: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
        pointsCap: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
      },
    },
    streak: {
      type: "object",
      additionalProperties: false,
      required: ["completionThreshold", "reward", "bonusCap", "comebackGapDays"],
      properties: {
        completionThreshold: { type: "number", minimum: 0, maximum: 1 },
        reward: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
        bonusCap: { type: "integer", minimum: 0, maximum: 365 },
        comebackGapDays: { type: "integer", minimum: 1, maximum: 365 },
      },
    },
    focus: {
      type: "object",
      additionalProperties: false,
      required: ["thresholdSeconds", "reward"],
      properties: {
        thresholdSeconds: { type: "integer", minimum: 0, maximum: 86_400 },
        reward: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
      },
    },
    tiers: {
      type: "object",
      additionalProperties: false,
      required: ["frogCompletionBonus", "overduePenalty"],
      properties: {
        frogCompletionBonus: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
        overduePenalty: {
          type: "object",
          additionalProperties: false,
          required: ["frog", "habit", "side"],
          properties: {
            frog: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
            habit: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
            side: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
          },
        },
      },
    },
    daily: {
      type: "object",
      additionalProperties: false,
      required: ["rewardCap", "penaltyCap"],
      properties: {
        rewardCap: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
        penaltyCap: { type: "number", minimum: 0, maximum: RULE_NUMBER_LIMIT },
      },
    },
    levels: {
      type: "array",
      minItems: 1,
      maxItems: LEVEL_LIMIT,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["threshold", "name"],
        properties: {
          threshold: { type: "integer", minimum: MOTIVATION_AFFINITY_MIN, maximum: MOTIVATION_AFFINITY_MAX },
          name: { type: "string", minLength: 1, maxLength: 32 },
        },
      },
    },
  },
} as const;

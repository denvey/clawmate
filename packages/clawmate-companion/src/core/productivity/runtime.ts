import path from "node:path";
import { ClawMateError } from "../errors";
import { LocalDailyPlanService } from "./daily-plan";
import { dataSourceModeFromProvider, ProductivityDataSourcePolicyService } from "./data-source-policy";
import { FeishuOkrProvider } from "./feishu-okr-provider";
import { FeishuTaskProvider } from "./feishu-task-provider";
import { GamificationService } from "./gamification";
import { LocalOkrProvider, LocalTaskProvider, LocalTimeProvider } from "./local-providers";
import { LocalMemoryService } from "./memory";
import { MotivationRulesetService } from "./motivation-ruleset-service";
import { PolicyOkrProvider, PolicyTaskProvider } from "./policy-providers";
import { LocalClassificationQueue, LocalDailyCandidateService, LocalProjectService } from "./execution-services";
import type { OkrProvider, TaskProvider, TimeProvider } from "./ports";
import { SupervisionScheduleService } from "./supervision-schedule";
import { JsonTaskLinkRepository } from "./task-links";
import { TogglTimeProvider } from "./toggl-time-provider";

export interface ProductivityRuntime {
  okr: OkrProvider;
  tasks: TaskProvider;
  localOkr: LocalOkrProvider;
  localTasks: LocalTaskProvider;
  dataSources: ProductivityDataSourcePolicyService;
  time: TimeProvider;
  memory: LocalMemoryService;
  dailyPlans: LocalDailyPlanService;
  projects: LocalProjectService;
  dailyCandidates: LocalDailyCandidateService;
  classificationQueue: LocalClassificationQueue;
  supervisionSchedules: SupervisionScheduleService;
  gamification: GamificationService;
  motivationRules: MotivationRulesetService;
  workspaceId: string;
  planningAgentId: string;
}

export interface CreateProductivityRuntimeOptions {
  agentId?: string;
  workspaceId?: string;
  planningAgentId?: string;
  rootDir?: string;
  okrProvider?: string;
  taskProvider?: string;
  timeProvider?: string;
  providerConfigs?: Record<string, Record<string, unknown>>;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function unavailableProvider(domain: string, providerName: string): never {
  throw new ClawMateError(`心魔尚未配置可用的 ${domain} Provider: ${providerName}`, {
    code: "XINMO_PROVIDER_UNAVAILABLE",
    details: { domain, providerName },
  });
}

export function createProductivityRuntime(options: CreateProductivityRuntimeOptions = {}): ProductivityRuntime {
  const agentId = options.agentId?.trim() || "default";
  const workspaceId = options.workspaceId?.trim() || (agentId === "main" ? "personal" : agentId);
  const planningAgentId = options.planningAgentId?.trim() || (workspaceId === "personal" ? "main" : agentId);
  const workspaceRoot = options.rootDir ? path.join(options.rootDir, "workspaces") : undefined;
  const agentRoot = options.rootDir ? path.join(options.rootDir, "agents") : undefined;
  const localOptions = { workspaceId, legacyAgentId: agentId, rootDir: workspaceRoot };
  const privateOptions = { agentId, rootDir: agentRoot };
  const feishu = options.providerConfigs?.feishu ?? {};
  const toggl = options.providerConfigs?.toggl ?? {};
  const openclaw = options.providerConfigs?.openclaw ?? {};
  const okrProvider = options.okrProvider ?? "local";
  const taskProvider = options.taskProvider ?? "local";
  const timeProvider = options.timeProvider ?? "local";
  if (!['local', 'feishu', 'merge'].includes(okrProvider)) unavailableProvider("OKR", okrProvider);
  if (!['local', 'feishu', 'merge'].includes(taskProvider)) unavailableProvider("任务", taskProvider);
  const localOkr = new LocalOkrProvider(localOptions);
  const localTasks = new LocalTaskProvider(localOptions);
  const motivationRules = new MotivationRulesetService(localOptions);
  const dataSources = new ProductivityDataSourcePolicyService({
    ...localOptions,
    defaultOkrMode: dataSourceModeFromProvider(okrProvider),
    defaultTaskMode: dataSourceModeFromProvider(taskProvider),
    defaultTaskScope: feishu.taskScope === "assigned" ? "assigned" : "related",
  });
  const remoteOkr = new FeishuOkrProvider({
    command: text(feishu.command),
    identity: feishu.identity === "bot" ? "bot" : "user",
    timeoutMs: number(feishu.timeoutMs),
    userId: text(feishu.userId),
    cycleId: text(feishu.cycleId),
    okrWebBaseUrl: text(feishu.okrWebBaseUrl),
    okrWebUserId: text(feishu.okrWebUserId),
    includeProgress: feishu.includeProgress !== false,
  });
  const remoteTaskOptions = {
    command: text(feishu.command),
    identity: feishu.identity === "bot" ? "bot" as const : "user" as const,
    timeoutMs: number(feishu.timeoutMs),
    maxPages: number(feishu.maxPages),
  };
  return {
    workspaceId,
    planningAgentId,
    okr: new PolicyOkrProvider(dataSources, localOkr, remoteOkr),
    tasks: new PolicyTaskProvider(
      dataSources,
      localTasks,
      new FeishuTaskProvider({ ...remoteTaskOptions, scope: "assigned" }),
      new FeishuTaskProvider({ ...remoteTaskOptions, scope: "related" }),
      new JsonTaskLinkRepository(localOptions),
    ),
    localOkr,
    localTasks,
    dataSources,
    time: timeProvider === "local"
      ? new LocalTimeProvider(localOptions)
      : timeProvider === "toggl"
        ? new TogglTimeProvider({
            command: text(toggl.command),
            timeoutMs: number(toggl.timeoutMs),
            maxEntries: number(toggl.maxEntries),
          })
        : unavailableProvider("时间", timeProvider),
    memory: new LocalMemoryService(privateOptions),
    dailyPlans: new LocalDailyPlanService(localOptions),
    projects: new LocalProjectService(localOptions),
    dailyCandidates: new LocalDailyCandidateService(localOptions),
    classificationQueue: new LocalClassificationQueue(localOptions),
    gamification: new GamificationService({ ...localOptions, rulesets: motivationRules }),
    motivationRules,
    supervisionSchedules: new SupervisionScheduleService({
      ...privateOptions,
      command: text(openclaw.command),
      timeoutMs: number(openclaw.timeoutMs),
    }),
  };
}

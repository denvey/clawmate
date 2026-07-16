import path from "node:path";
import { ClawMateError } from "../errors";
import { LocalDailyPlanService } from "./daily-plan";
import { FeishuOkrProvider } from "./feishu-okr-provider";
import { FeishuTaskProvider } from "./feishu-task-provider";
import { GamificationService } from "./gamification";
import { LocalOkrProvider, LocalTaskProvider, LocalTimeProvider } from "./local-providers";
import { LocalMemoryService } from "./memory";
import { LocalClassificationQueue, LocalDailyCandidateService, LocalProjectService } from "./execution-services";
import type { OkrProvider, TaskProvider, TimeProvider } from "./ports";
import { SupervisionScheduleService } from "./supervision-schedule";
import { TogglTimeProvider } from "./toggl-time-provider";

export interface ProductivityRuntime {
  okr: OkrProvider;
  tasks: TaskProvider;
  time: TimeProvider;
  memory: LocalMemoryService;
  dailyPlans: LocalDailyPlanService;
  projects: LocalProjectService;
  dailyCandidates: LocalDailyCandidateService;
  classificationQueue: LocalClassificationQueue;
  supervisionSchedules: SupervisionScheduleService;
  gamification: GamificationService;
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
  return {
    workspaceId,
    planningAgentId,
    okr: okrProvider === "local"
      ? new LocalOkrProvider(localOptions)
      : okrProvider === "feishu"
        ? new FeishuOkrProvider({
            command: text(feishu.command),
            identity: feishu.identity === "bot" ? "bot" : "user",
            timeoutMs: number(feishu.timeoutMs),
            userId: text(feishu.userId),
            cycleId: text(feishu.cycleId),
            includeProgress: feishu.includeProgress !== false,
          })
        : unavailableProvider("OKR", okrProvider),
    tasks: taskProvider === "local"
      ? new LocalTaskProvider(localOptions)
      : taskProvider === "feishu"
        ? new FeishuTaskProvider({
            command: text(feishu.command),
            identity: feishu.identity === "bot" ? "bot" : "user",
            timeoutMs: number(feishu.timeoutMs),
            maxPages: number(feishu.maxPages),
          })
        : unavailableProvider("任务", taskProvider),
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
    gamification: new GamificationService(localOptions),
    supervisionSchedules: new SupervisionScheduleService({
      ...privateOptions,
      command: text(openclaw.command),
      timeoutMs: number(openclaw.timeoutMs),
    }),
  };
}

import type { ObserverAction } from "./protocol";
import type { ProductivityRuntime } from "./runtime";
import type { TimeEntry } from "./types";

export async function applyObserverRuntimeAction(
  runtime: ProductivityRuntime,
  action: ObserverAction,
): Promise<{ timeEntry?: TimeEntry | null } | undefined> {
  switch (action.type) {
    case "time.start": {
      const current = await runtime.time.getCurrent();
      if (
        current &&
        current.taskId === action.taskId &&
        current.description === action.description.trim() &&
        current.project === action.project
      ) {
        return { timeEntry: current };
      }
      return {
        timeEntry: await runtime.time.start({
          taskId: action.taskId,
          description: action.description,
          project: action.project,
          startedAt: action.startedAt,
        }),
      };
    }
    case "time.stop":
      return { timeEntry: await runtime.time.stop(action.stoppedAt) };
    case "supervision_schedule.apply":
      await runtime.supervisionSchedules.apply({
        timezone: action.timezone,
        agentId: action.agentId,
        channel: action.channel,
        to: action.to,
        account: action.account,
        slots: action.slots,
        expectedRevision: action.expectedRevision,
        confirmed: action.confirmed,
      });
      return {};
    case "supervision_schedule.refresh":
      await runtime.supervisionSchedules.refresh();
      return {};
    case "supervision_schedule.run":
      await runtime.supervisionSchedules.run(action.slot, action.confirmed);
      return {};
    default:
      return undefined;
  }
}

import { describe, expect, it } from "vitest";
import { buildTimelineScale, shiftPlannedWindow, splitScheduledTasks, taskPlanBounds, timelineBarPlacement } from "./execution-timeline";
import type { DesktopTask } from "../types";

function task(overrides: Partial<DesktopTask> = {}): DesktopTask {
  return {
    id: "task-1",
    title: "实现基础甘特图",
    status: "todo",
    priority: 2,
    tier: "frog",
    completedPomodoros: 0,
    classificationStatus: "classified",
    classificationLocked: true,
    originType: "desktop",
    provider: "local",
    revision: 1,
    syncState: "synced",
    ...overrides,
  };
}

describe("execution timeline projection", () => {
  it("keeps unscheduled tasks separate and derives a deterministic day scale", () => {
    const scheduled = task({
      plannedStartAt: "2026-08-24T00:00:00.000Z",
      plannedEndAt: "2026-08-26T23:59:59.000Z",
    });
    const tasks = [scheduled, task({ id: "unscheduled", plannedStartAt: undefined, plannedEndAt: undefined })];
    const split = splitScheduledTasks(tasks);
    expect(split.scheduled.map((item) => item.id)).toEqual(["task-1"]);
    expect(split.unscheduled.map((item) => item.id)).toEqual(["unscheduled"]);

    const scale = buildTimelineScale(split.scheduled, "day", new Date("2026-08-23T08:00:00.000Z"));
    expect(scale.cells.length).toBeGreaterThanOrEqual(14);
    const placement = timelineBarPlacement(taskPlanBounds(scheduled)!, scale);
    expect(placement.left).toBeGreaterThanOrEqual(0);
    expect(placement.width).toBeGreaterThan(1);
    expect(placement.left + placement.width).toBeLessThanOrEqual(100);
  });

  it("accepts a single planned endpoint as a one-point schedule", () => {
    const bounds = taskPlanBounds(task({ plannedEndAt: "2026-09-01T23:59:59.000Z" }));
    expect(bounds?.start.toISOString()).toBe("2026-09-01T23:59:59.000Z");
    expect(bounds?.end.toISOString()).toBe("2026-09-01T23:59:59.000Z");
  });

  it("shifts the persisted plan window by day, week, and calendar-month units", () => {
    const planned = task({
      plannedStartAt: "2026-01-31T00:00:00.000Z",
      plannedEndAt: "2026-02-02T00:00:00.000Z",
    });
    expect(shiftPlannedWindow(planned, "day", 2)).toEqual({
      plannedStartAt: "2026-02-02T00:00:00.000Z",
      plannedEndAt: "2026-02-04T00:00:00.000Z",
    });
    expect(shiftPlannedWindow(planned, "week", -1)).toEqual({
      plannedStartAt: "2026-01-24T00:00:00.000Z",
      plannedEndAt: "2026-01-26T00:00:00.000Z",
    });
    expect(shiftPlannedWindow(planned, "month", 1).plannedStartAt).toBe("2026-02-28T00:00:00.000Z");
  });
});

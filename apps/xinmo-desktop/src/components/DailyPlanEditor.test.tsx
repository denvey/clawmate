// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyPlanEditor } from "./TaskEditor";
import * as backend from "../lib/backend";
import { getDashboardState } from "../lib/backend";
import type { DashboardState } from "../types";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function withPlan(dashboard: DashboardState, taskIds: string[]): DashboardState {
  return {
    ...dashboard,
    dailyPlan: { ...dashboard.dailyPlan!, taskIds },
    dailySummary: { ...dashboard.dailySummary, plannedTaskIds: taskIds },
  };
}

describe("DailyPlanEditor", () => {
  it("keeps tasks that entered today while the drawer was open", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(backend, "updateDailyPlan").mockResolvedValue({} as never);
    const dashboard = await getDashboardState();
    const planned = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
    // Any active task that is not in today's plan stands in for a suggestion
    // the user accepts while this drawer is open.
    const arriving = dashboard.tasks.find(
      (task) => !planned.includes(task.id) && task.status !== "completed" && task.status !== "cancelled",
    );
    expect(arriving).toBeTruthy();

    const props = {
      onClose: vi.fn(),
      onSaved: vi.fn().mockResolvedValue(undefined),
      onDeleted: vi.fn().mockResolvedValue(undefined),
      onStatusChanged: vi.fn().mockResolvedValue(undefined),
    };
    const { rerender } = render(<DailyPlanEditor dashboard={withPlan(dashboard, planned)} {...props} />);

    // Accepting a suggestion refreshes the dashboard with a larger plan.
    rerender(<DailyPlanEditor dashboard={withPlan(dashboard, [...planned, arriving!.id])} {...props} />);
    await user.click(screen.getByRole("button", { name: /保存更改/ }));

    expect(save).toHaveBeenCalledTimes(1);
    const savedIds = save.mock.calls[0][0];
    expect(savedIds).toContain(arriving!.id);
    for (const id of planned) expect(savedIds).toContain(id);
  });

  it("does not let an external plan change re-add what the user just unchecked", async () => {
    const user = userEvent.setup();
    const save = vi.spyOn(backend, "updateDailyPlan").mockResolvedValue({} as never);
    const dashboard = await getDashboardState();
    const planned = dashboard.dailyPlan?.taskIds ?? dashboard.dailySummary.plannedTaskIds;
    const removable = dashboard.tasks.find(
      (task) => planned.includes(task.id) && task.status !== "completed" && task.status !== "cancelled",
    );
    expect(removable).toBeTruthy();

    render(
      <DailyPlanEditor
        dashboard={withPlan(dashboard, planned)}
        onClose={vi.fn()}
        onSaved={vi.fn().mockResolvedValue(undefined)}
        onDeleted={vi.fn().mockResolvedValue(undefined)}
        onStatusChanged={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    await user.click(screen.getByRole("checkbox", { name: `从今日移除 ${removable!.title}` }));
    await user.click(screen.getByRole("button", { name: /保存更改/ }));

    expect(save.mock.calls[0][0]).not.toContain(removable!.id);
  });
});

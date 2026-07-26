// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CompanionCard } from "./CompanionCard";
import type { DesktopCompanion } from "../types";

afterEach(cleanup);

function companion(overrides: Partial<DesktopCompanion> = {}): DesktopCompanion {
  return {
    stage: "知己",
    willpowerLevel: "战友",
    mode: "push",
    moodLine: "有点想催你了",
    message: "「重构同步层」这只青蛙被你躲了太久，今天先解决它。",
    messages: [],
    overdueFrogs: 1,
    ...overrides,
  } as DesktopCompanion;
}

describe("CompanionCard", () => {
  it("stays a plain card when nothing is anchored", () => {
    render(<CompanionCard companion={companion()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("becomes an entry point to the task it names", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<CompanionCard companion={companion()} anchor={{ title: "重构同步层", onOpen }} />);
    await user.click(screen.getByRole("button", { name: "打开 重构同步层" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("keeps the two-faced tone independent of anchoring", () => {
    const { container } = render(
      <CompanionCard companion={companion({ mode: "care" })} anchor={{ title: "下午那只", onOpen: vi.fn() }} />,
    );
    const card = container.querySelector(".companion-card");
    expect(card?.className).toContain("mode-care");
    expect(card?.className).toContain("has-anchor");
  });
});

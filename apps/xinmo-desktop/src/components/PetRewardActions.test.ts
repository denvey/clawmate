import { describe, expect, it } from "vitest";
import {
  H3_PET_REWARD_ACTION_NAMES,
  H3_PET_REWARD_ACTIONS,
  H3_PET_REWARD_POOL,
  randomRewardAction,
} from "./PetRewardActions";

describe("H3 reward actions", () => {
  it("installs eighteen additional one-shot reward videos", () => {
    expect(H3_PET_REWARD_ACTION_NAMES).toHaveLength(18);
    expect(H3_PET_REWARD_POOL).toHaveLength(20);
    for (const action of H3_PET_REWARD_ACTION_NAMES) {
      expect(H3_PET_REWARD_ACTIONS[action]).toMatchObject({
        installed: true,
        loop: false,
        presentation: "portrait",
        seamlessFromIdle: false,
        videoPath: expect.stringContaining(`/video/reward/${action}.mp4`),
        nativeAlphaSrc: expect.stringContaining(`/motion/macos-alpha/reward/${action}.mov`),
      });
    }
    expect(H3_PET_REWARD_ACTIONS["reward-extra-05"].durationMs).toBe(15_084);
    expect(H3_PET_REWARD_ACTIONS["reward-extra-18"].durationMs).toBe(13_667);
  });

  it("maps the full random range across legacy and additional rewards", () => {
    expect(randomRewardAction(0)).toBe("success");
    expect(randomRewardAction(0.05)).toBe("dunhuang-reward");
    expect(randomRewardAction(0.1)).toBe("reward-extra-01");
    expect(randomRewardAction(0.999_999)).toBe("reward-extra-18");
    expect(randomRewardAction(Number.NaN)).toBe("success");
  });
});

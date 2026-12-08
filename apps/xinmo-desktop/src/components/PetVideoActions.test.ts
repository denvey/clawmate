// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PET_CHARACTER_ID,
  H3_PET_VIDEO_ACTIONS,
  PET_CHARACTER_CHANGED_EVENT,
  PET_CHARACTER_OPTIONS,
  PET_VIDEO_ACTIONS,
  PET_VIDEO_ACTION_NAMES,
  rememberPetCharacterId,
  storedPetCharacterId,
} from "./PetVideoActions";

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem: (key: string, value: string) => values.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pet video characters", () => {
  it("ships two selectable character sets and defaults new users to H3", () => {
    expect(PET_CHARACTER_OPTIONS.map((option) => option.id)).toEqual(["classic", "campus-h3"]);
    expect(DEFAULT_PET_CHARACTER_ID).toBe("campus-h3");
    expect(storedPetCharacterId()).toBe("campus-h3");
  });

  it("installs all seventeen semantic H3 videos with stable portrait presentation", () => {
    expect(PET_VIDEO_ACTION_NAMES).toHaveLength(17);
    for (const action of PET_VIDEO_ACTION_NAMES) {
      const expectedVideoFile = action === "flirt-close"
        ? "playful-show"
        : action === "success" ? "latin-reward" : action;
      expect(H3_PET_VIDEO_ACTIONS[action].installed).toBe(true);
      expect(H3_PET_VIDEO_ACTIONS[action].videoPath).toContain(
        `/pets/yunji-campus-h3/video/${expectedVideoFile}.mp4`,
      );
      expect(H3_PET_VIDEO_ACTIONS[action].presentation).toBe("portrait");
      const expectedPrecut = action === "idle"
        ? "/pets/yunji-campus-h3/motion/idle-live-24fps.webp"
        : action === "flirt-close"
          ? "/pets/yunji-campus-h3/motion/playful-show-live-24fps.webp"
          : undefined;
      expect(H3_PET_VIDEO_ACTIONS[action].precutSrc).toBe(expectedPrecut);
    }
    expect(H3_PET_VIDEO_ACTIONS.idle.seamlessFromIdle).toBe(true);
    expect(H3_PET_VIDEO_ACTIONS.idle.videoPath).toContain("/video/idle.mp4");
    expect(H3_PET_VIDEO_ACTIONS.idle.precutSrc).toContain("/motion/idle-live-24fps.webp");
    expect(H3_PET_VIDEO_ACTIONS.success).toMatchObject({
      durationMs: 15_084,
      seamlessFromIdle: false,
      videoPath: expect.stringContaining("/video/latin-reward.mp4"),
      fallbackSrc: expect.stringContaining("/motion/success-poster.webp"),
    });
    expect(H3_PET_VIDEO_ACTIONS["dunhuang-reward"]).toMatchObject({
      durationMs: 15_084,
      seamlessFromIdle: false,
      videoPath: expect.stringContaining("/video/dunhuang-reward.mp4"),
      fallbackSrc: expect.stringContaining("/motion/dunhuang-reward-poster.webp"),
    });
    expect(H3_PET_VIDEO_ACTIONS.attention.durationMs).toBe(5_167);
    expect(H3_PET_VIDEO_ACTIONS.confirm.durationMs).toBe(5_167);
    expect(H3_PET_VIDEO_ACTIONS["flirt-close"]).toMatchObject({
      durationMs: 15_084,
      seamlessFromIdle: false,
      videoPath: expect.stringContaining("/video/playful-show.mp4"),
      precutSrc: expect.stringContaining("/motion/playful-show-live-24fps.webp"),
      fallbackSrc: expect.stringContaining("/motion/confirm-poster.webp"),
    });
    expect(H3_PET_VIDEO_ACTIONS["pat-shy"]).toMatchObject({
      durationMs: 3_500,
      seamlessFromIdle: false,
      fallbackSrc: expect.stringContaining("/motion/sleepy-poster.webp"),
    });
    expect(H3_PET_VIDEO_ACTIONS["miss-you"]).toMatchObject({
      durationMs: 5_167,
      seamlessFromIdle: true,
      fallbackSrc: expect.stringContaining("/motion/miss-you-poster.webp"),
    });
    expect(H3_PET_VIDEO_ACTIONS["walk-loop"].seamlessFromIdle).toBe(false);
    expect(H3_PET_VIDEO_ACTIONS["exit-left"].seamlessFromIdle).toBe(false);
  });

  it("uses pre-cut transparent motion for the classic character", () => {
    expect(PET_VIDEO_ACTIONS.idle.precutSrc).toContain("/motion/idle-live-24fps.webp");
    expect(PET_VIDEO_ACTIONS.attention.precutSrc)
      .toContain("/motion/attention-live-24fps.webp");
    expect(PET_VIDEO_ACTIONS.encourage.precutSrc)
      .toContain("/motion/encourage-live-24fps.webp");
  });

  it("persists a choice and announces it to the current window", () => {
    let announced: string | undefined;
    window.addEventListener(PET_CHARACTER_CHANGED_EVENT, (event) => {
      announced = (event as CustomEvent<string>).detail;
    }, { once: true });

    rememberPetCharacterId("classic");

    expect(storedPetCharacterId()).toBe("classic");
    expect(announced).toBe("classic");
  });
});

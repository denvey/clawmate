import { describe, expect, it } from "vitest";
import {
  H3_PET_LIFE_ACTION_DEFINITIONS,
  H3_PET_LIFE_ACTION_NAMES,
  H3_PET_LIFE_ACTIONS,
  petLifeActionForSequence,
  petLifePeriodForHour,
} from "./PetLifeActions";

describe("H3 life actions", () => {
  it("ships all thirty-three approved life clips with a stable video contract", () => {
    expect(H3_PET_LIFE_ACTION_NAMES).toHaveLength(33);
    expect(new Set(H3_PET_LIFE_ACTION_NAMES).size).toBe(33);
    expect(H3_PET_LIFE_ACTION_DEFINITIONS).toHaveLength(33);

    for (const action of H3_PET_LIFE_ACTION_NAMES) {
      expect(H3_PET_LIFE_ACTIONS[action]).toMatchObject({
        installed: true,
        loop: false,
        durationMs: 13_667,
        presentation: "portrait",
        seamlessFromIdle: true,
        videoPath: `/pets/yunji-campus-h3/video/life/${action}.mp4`,
        nativeAlphaSrc: `/pets/yunji-campus-h3/motion/macos-alpha/life/${action}.mov`,
      });
    }
  });

  it("divides local time into morning, day, evening, and late periods", () => {
    expect(petLifePeriodForHour(4)).toBe("late");
    expect(petLifePeriodForHour(5)).toBe("morning");
    expect(petLifePeriodForHour(10)).toBe("morning");
    expect(petLifePeriodForHour(11)).toBe("day");
    expect(petLifePeriodForHour(16)).toBe("day");
    expect(petLifePeriodForHour(17)).toBe("evening");
    expect(petLifePeriodForHour(21)).toBe("evening");
    expect(petLifePeriodForHour(22)).toBe("late");
    expect(petLifePeriodForHour(24)).toBe("late");
  });

  it("selects period-appropriate actions and reserves every ninth scene for a rare surprise", () => {
    expect(petLifeActionForSequence(1, 8)).toBe("life-morning-wake");
    expect(petLifeActionForSequence(1, 14)).toBe("life-humming-sway");
    expect(petLifeActionForSequence(1, 19)).toBe("life-humming-sway");
    expect(petLifeActionForSequence(1, 23)).toBe("life-humming-sway");
    expect(petLifeActionForSequence(9, 8)).toBe("life-playful-kiss");
    expect(petLifeActionForSequence(18, 8)).toBe("life-apple-show");
  });
});

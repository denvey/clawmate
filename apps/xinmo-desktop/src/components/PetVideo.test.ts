// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PetVideo, removeVideoMatte, supportsMacOSAlphaVideo } from "./PetVideo";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("removeVideoMatte", () => {
  it("removes the edge-connected matte without erasing pale pixels enclosed by the subject", () => {
    const width = 9;
    const height = 9;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      const offset = pixel * 4;
      data[offset] = 246;
      data[offset + 1] = 244;
      data[offset + 2] = 240;
      data[offset + 3] = 255;
    }

    const darkRing = [30, 31, 32, 39, 41, 48, 49, 50];
    for (const pixel of darkRing) {
      const offset = pixel * 4;
      data[offset] = 34;
      data[offset + 1] = 28;
      data[offset + 2] = 30;
    }

    removeVideoMatte({ data, width, height, colorSpace: "srgb" } as ImageData);

    expect(data[3]).toBe(0);
    expect(data[30 * 4 + 3]).toBe(255);
    expect(data[40 * 4 + 3]).toBe(255);
  });

  it("removes a darker gray studio gradient when it remains connected to the frame edge", () => {
    const width = 9;
    const height = 9;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const gray = 150 + y * 5;
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        data[offset] = gray;
        data[offset + 1] = gray + 2;
        data[offset + 2] = gray + 6;
        data[offset + 3] = 255;
      }
    }

    const darkRing = [30, 31, 32, 39, 41, 48, 49, 50];
    for (const pixel of darkRing) {
      const offset = pixel * 4;
      data[offset] = 32;
      data[offset + 1] = 26;
      data[offset + 2] = 29;
    }

    removeVideoMatte({ data, width, height, colorSpace: "srgb" } as ImageData);

    expect(data[3]).toBe(0);
    expect(data[(width * height - 1) * 4 + 3]).toBe(0);
    expect(data[30 * 4 + 3]).toBe(255);
    expect(data[40 * 4 + 3]).toBe(255);
  });

  it("tracks row-local studio lighting instead of leaving a translucent floor panel", () => {
    const width = 15;
    const height = 15;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const gray = y < 6 ? 232 : y < 10 ? 186 : 154;
      for (let x = 0; x < width; x += 1) {
        const horizontalLight = Math.round((x / (width - 1)) * 8);
        const offset = (y * width + x) * 4;
        data[offset] = gray + horizontalLight;
        data[offset + 1] = gray + horizontalLight + 2;
        data[offset + 2] = gray + horizontalLight + 4;
        data[offset + 3] = 255;
      }
    }

    const darkRing = [96, 97, 98, 111, 113, 126, 127, 128];
    for (const pixel of darkRing) {
      const offset = pixel * 4;
      data[offset] = 30;
      data[offset + 1] = 24;
      data[offset + 2] = 28;
    }

    removeVideoMatte({ data, width, height, colorSpace: "srgb" } as ImageData);

    expect(data[(7 * width + 1) * 4 + 3]).toBe(0);
    expect(data[(12 * width + 13) * 4 + 3]).toBe(0);
    expect(data[96 * 4 + 3]).toBe(255);
    expect(data[112 * 4 + 3]).toBe(255);
  });

  it("removes and despills a normalized green-screen matte", () => {
    const width = 7;
    const height = 7;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      const offset = pixel * 4;
      data[offset] = 0;
      data[offset + 1] = 252;
      data[offset + 2] = 0;
      data[offset + 3] = 255;
    }

    const subjectOffset = 24 * 4;
    data[subjectOffset] = 92;
    data[subjectOffset + 1] = 128;
    data[subjectOffset + 2] = 214;
    const featheredEdgeOffset = 23 * 4;
    data[featheredEdgeOffset] = 20;
    data[featheredEdgeOffset + 1] = 180;
    data[featheredEdgeOffset + 2] = 90;

    removeVideoMatte({ data, width, height, colorSpace: "srgb" } as ImageData);

    expect(data[3]).toBe(0);
    expect(data[subjectOffset + 3]).toBe(255);
    expect(data[featheredEdgeOffset + 3]).toBeGreaterThan(0);
    expect(data[featheredEdgeOffset + 3]).toBeLessThan(255);
    expect(data[featheredEdgeOffset + 1]).toBeLessThanOrEqual(
      Math.max(data[featheredEdgeOffset], data[featheredEdgeOffset + 2]) + 3,
    );
  });
});

describe("PetVideo", () => {
  it("recognizes the macOS WebKit user agent required for HEVC alpha playback", () => {
    expect(supportsMacOSAlphaVideo(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    )).toBe(true);
    expect(supportsMacOSAlphaVideo(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    )).toBe(false);
  });

  it("plays HEVC alpha directly on macOS without mounting the Canvas pipeline", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const { container } = render(createElement(PetVideo, {
      src: "/idle.mp4",
      nativeAlphaSrc: "/idle-alpha.mov",
      fallbackSrc: "/idle-poster.webp",
      loop: true,
      durationMs: 4_458,
      presentation: "portrait",
      label: "idle",
    }));

    const incoming = container.querySelector(".pet-video__native-alpha--incoming") as HTMLVideoElement;
    expect(incoming.getAttribute("src")).toBe("/idle-alpha.mov");
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer"))
      .toBe("native-alpha-video");

    fireEvent.canPlay(incoming);
    expect(container.querySelectorAll(".pet-video__native-alpha")).toHaveLength(1);
    expect(container.querySelector(".pet-video__native-alpha--active")?.getAttribute("src"))
      .toBe("/idle-alpha.mov");
    expect(container.querySelector(".pet-video")?.getAttribute("data-frame-ready")).toBe("true");
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
  });

  it("pre-rolls native alpha frames and hides the retained clip during compositor retirement", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15",
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const props = {
      src: "/idle.mp4",
      nativeAlphaSrc: "/idle-alpha.mov",
      fallbackSrc: "/idle-poster.webp",
      loop: true,
      durationMs: 4_458,
      presentation: "portrait" as const,
      label: "idle",
    };
    const { container, rerender } = render(createElement(PetVideo, props));
    fireEvent.canPlay(container.querySelector(".pet-video__native-alpha--incoming") as HTMLVideoElement);
    const originalActive = container.querySelector(".pet-video__native-alpha--active");

    rerender(createElement(PetVideo, {
      ...props,
      src: "/action.mp4",
      nativeAlphaSrc: "/action-alpha.mov",
      loop: false,
      label: "action",
    }));
    const incoming = container.querySelector(".pet-video__native-alpha--incoming") as HTMLVideoElement & {
      requestVideoFrameCallback?: (callback: () => void) => number;
    };
    const callbacks: Array<() => void> = [];
    const compositeCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      compositeCallbacks.push(callback);
      return compositeCallbacks.length;
    });
    incoming.requestVideoFrameCallback = vi.fn((callback) => {
      callbacks.push(callback);
      return callbacks.length;
    });

    fireEvent.canPlay(incoming);
    expect(container.querySelector(".pet-video__native-alpha--active")?.getAttribute("src"))
      .toBe("/idle-alpha.mov");
    act(() => callbacks.shift()?.());
    act(() => callbacks.shift()?.());
    expect(container.querySelector(".pet-video__native-alpha--active")?.getAttribute("src"))
      .toBe("/idle-alpha.mov");

    act(() => callbacks.shift()?.());
    expect(container.querySelector(".pet-video__native-alpha--active")?.getAttribute("src"))
      .toBe("/action-alpha.mov");
    expect(container.querySelector(".pet-video__native-alpha--retiring")?.getAttribute("src"))
      .toBe("/idle-alpha.mov");
    expect((container.querySelector(".pet-video__native-alpha--retiring") as HTMLElement).style.opacity)
      .toBe("0");
    expect((container.querySelector(".pet-video__native-alpha--retiring") as HTMLElement).style.visibility)
      .toBe("hidden");
    expect(container.querySelector(".pet-video__native-alpha--retiring")).toBe(originalActive);
    expect(container.querySelector(".pet-video__native-alpha--active")).toBe(incoming);
    expect(container.querySelectorAll(".pet-video__native-alpha:not(.pet-video__native-alpha--incoming)"))
      .toHaveLength(2);

    act(() => compositeCallbacks.shift()?.(0));
    expect(container.querySelector(".pet-video__native-alpha--retiring")?.getAttribute("src"))
      .toBe("/idle-alpha.mov");
    act(() => compositeCallbacks.shift()?.(16));
    expect(container.querySelector(".pet-video__native-alpha--retiring")).toBeNull();
    expect(container.querySelectorAll(".pet-video__native-alpha:not(.pet-video__native-alpha--incoming)"))
      .toHaveLength(1);
  });

  it("falls back to the existing video and Canvas renderer outside macOS", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { container } = render(createElement(PetVideo, {
      src: "/idle.mp4",
      nativeAlphaSrc: "/idle-alpha.mov",
      loop: true,
      durationMs: 4_458,
      presentation: "portrait",
      label: "idle",
    }));

    expect(container.querySelector(".pet-video__native-alpha")).toBeNull();
    expect(container.querySelector(".pet-video__source")?.getAttribute("src")).toBe("/idle.mp4");
    expect(container.querySelector(".pet-video__canvas")).toBeTruthy();
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer")).toBe("video");
  });

  it("renders a pre-cut animation without mounting the video or Canvas pipeline", () => {
    vi.useFakeTimers();
    const onLoopBoundary = vi.fn();
    const { container } = render(createElement(PetVideo, {
      src: "/idle.mp4",
      precutSrc: "/idle-transparent.webp",
      fallbackSrc: "/idle-fallback.webp",
      loop: true,
      durationMs: 2_875,
      presentation: "portrait",
      label: "idle",
      onLoopBoundary,
    }));

    const precut = container.querySelector(".pet-video__precut") as HTMLImageElement;
    expect(precut.getAttribute("src")).toBe("/idle-transparent.webp");
    expect(container.querySelector("video")).toBeNull();
    expect(container.querySelector("canvas")).toBeNull();
    expect(container.querySelector(".pet-video")?.getAttribute("data-renderer"))
      .toBe("precut-animation");

    fireEvent.load(precut);
    act(() => vi.advanceTimersByTime(2_875));
    expect(onLoopBoundary).toHaveBeenCalledTimes(1);
  });

  it("finishes a one-shot pre-cut animation from its catalog duration", () => {
    vi.useFakeTimers();
    const onEnded = vi.fn();
    const { container } = render(createElement(PetVideo, {
      precutSrc: "/attention-transparent.webp",
      loop: false,
      durationMs: 4_050,
      presentation: "fullbody",
      label: "attention",
      onEnded,
    }));

    fireEvent.load(container.querySelector(".pet-video__precut") as HTMLImageElement);
    act(() => vi.advanceTimersByTime(4_049));
    expect(onEnded).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it("does not show a mid-action poster when a one-shot video is the first source", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

    const { container } = render(createElement(PetVideo, {
      src: "/attention.mp4",
      fallbackSrc: "/attention-middle-frame.webp",
      loop: false,
      presentation: "portrait",
      label: "attention",
    }));

    expect(container.querySelector(".pet-video__transition")).toBeNull();
    expect(container.querySelector("canvas")?.classList.contains("is-awaiting-frame")).toBe(false);
  });

  it("uses a poster only for the first presented frame and crossfades the previous canvas across source changes", () => {
    const frame = {
      data: new Uint8ClampedArray(10 * 10 * 4),
      width: 10,
      height: 10,
      colorSpace: "srgb",
    } as ImageData;
    for (let pixel = 0; pixel < 100; pixel += 1) {
      frame.data[pixel * 4 + 1] = 252;
      frame.data[pixel * 4 + 3] = 255;
    }
    for (let y = 3; y <= 6; y += 1) {
      for (let x = 3; x <= 6; x += 1) {
        const offset = (y * 10 + x) * 4;
        frame.data[offset] = 92;
        frame.data[offset + 1] = 128;
        frame.data[offset + 2] = 214;
      }
    }
    const context = {
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn(() => frame),
      putImageData: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", vi.fn((callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    const { container, rerender } = render(createElement(PetVideo, {
      src: "/idle.mp4",
      fallbackSrc: "/idle.webp",
      loop: true,
      presentation: "portrait",
      label: "idle",
    }));
    const video = container.querySelector("video") as HTMLVideoElement;
    const canvas = container.querySelector(".pet-video__canvas");
    let videoFrameCallback: (() => void) | undefined;
    let readyState: number = HTMLMediaElement.HAVE_NOTHING;
    Object.defineProperties(video, {
      readyState: { configurable: true, get: () => readyState },
      videoWidth: { configurable: true, value: 10 },
      videoHeight: { configurable: true, value: 10 },
      requestVideoFrameCallback: {
        configurable: true,
        value: vi.fn((callback: () => void) => {
          videoFrameCallback = callback;
          return 1;
        }),
      },
      cancelVideoFrameCallback: { configurable: true, value: vi.fn() },
    });

    expect(container.querySelector(".pet-video__transition")?.getAttribute("src")).toBe("/idle.webp");
    expect(canvas?.classList.contains("is-awaiting-frame")).toBe(true);
    readyState = HTMLMediaElement.HAVE_CURRENT_DATA;
    fireEvent.loadedData(video);
    expect(container.querySelector(".pet-video")?.getAttribute("data-frame-ready")).toBe("false");
    act(() => videoFrameCallback?.());
    expect(container.querySelector(".pet-video")?.getAttribute("data-frame-ready")).toBe("true");
    expect(container.querySelector(".pet-video__transition")).toBeNull();
    expect(canvas?.classList.contains("is-awaiting-frame")).toBe(false);

    readyState = HTMLMediaElement.HAVE_NOTHING;
    rerender(createElement(PetVideo, {
      src: "/walk-loop.mp4",
      fallbackSrc: "/walk-loop.webp",
      loop: true,
      presentation: "portrait",
      label: "walk",
    }));

    expect(container.querySelector("canvas")).toBe(canvas);
    expect(container.querySelector(".pet-video")?.getAttribute("data-frame-ready")).toBe("false");
    expect(container.querySelector(".pet-video__transition")).toBeNull();
    expect(canvas?.classList.contains("is-awaiting-frame")).toBe(false);

    readyState = HTMLMediaElement.HAVE_CURRENT_DATA;
    fireEvent.loadedData(video);
    act(() => videoFrameCallback?.());
    expect(container.querySelector(".pet-video")?.getAttribute("data-frame-ready")).toBe("true");
    expect(container.querySelector(".pet-video__handoff")?.classList.contains("is-active")).toBe(true);
    act(() => animationFrames.shift()?.(0));
    act(() => animationFrames.shift()?.(16));
    expect(container.querySelector(".pet-video__handoff")?.classList.contains("is-active")).toBe(false);
  });

  it("reports a looping video's natural wrap point without mounting another video layer", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const onLoopBoundary = vi.fn();
    const { container } = render(createElement(PetVideo, {
      src: "/idle.mp4",
      fallbackSrc: "/idle.webp",
      loop: true,
      presentation: "portrait",
      label: "idle",
      onLoopBoundary,
    }));
    const video = container.querySelector("video") as HTMLVideoElement;

    video.currentTime = 4.3;
    fireEvent.timeUpdate(video);
    video.currentTime = 0.05;
    fireEvent.timeUpdate(video);

    expect(onLoopBoundary).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll("video")).toHaveLength(1);
    expect(container.querySelectorAll("canvas")).toHaveLength(2);
  });
});

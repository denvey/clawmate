import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useReducedMotion } from "./PetNotificationSprite";

type VideoFrameElement = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

interface BackgroundMaskBuffers {
  height: number;
  rowBackground: Float32Array;
  size: number;
  visited: Uint8Array;
  width: number;
  queue: Int32Array;
}

const PET_VIDEO_RENDER_WIDTH = 360;
const MATTE_MAX_BACKGROUND_DISTANCE = 58;
const MATTE_FULLY_TRANSPARENT_DISTANCE = 18;
const MATTE_FEATHER_DISTANCE = MATTE_MAX_BACKGROUND_DISTANCE;
const GREEN_SCREEN_MIN_DOMINANCE = 20;
const GREEN_SCREEN_MAX_DOMINANCE = 195;
const VIDEO_FRAME_VISIBILITY_SAMPLE_COUNT = 2_048;
const VIDEO_FRAME_MIN_VISIBLE_RATIO = 0.005;
const NATIVE_ALPHA_RETIRE_COMPOSITE_FRAMES = 2;

function sampleBackground(data: Uint8ClampedArray, width: number, height: number) {
  const sampleSize = Math.max(3, Math.min(10, Math.floor(Math.min(width, height) * 0.02)));
  const corners = [
    [0, 0],
    [width - sampleSize, 0],
    [0, height - sampleSize],
    [width - sampleSize, height - sampleSize],
  ] as const;
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  const top = { red: 0, green: 0, blue: 0, count: 0 };
  const bottom = { red: 0, green: 0, blue: 0, count: 0 };

  for (const [startX, startY] of corners) {
    const band = startY === 0 ? top : bottom;
    for (let y = startY; y < startY + sampleSize; y += 1) {
      for (let x = startX; x < startX + sampleSize; x += 1) {
        const offset = (y * width + x) * 4;
        red += data[offset];
        green += data[offset + 1];
        blue += data[offset + 2];
        count += 1;
        band.red += data[offset];
        band.green += data[offset + 1];
        band.blue += data[offset + 2];
        band.count += 1;
      }
    }
  }

  return {
    red: red / count,
    green: green / count,
    blue: blue / count,
    top: { red: top.red / top.count, green: top.green / top.count, blue: top.blue / top.count },
    bottom: {
      red: bottom.red / bottom.count,
      green: bottom.green / bottom.count,
      blue: bottom.blue / bottom.count,
    },
  };
}

function sampleRowBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  rows: Float32Array,
) {
  const sampleWidth = Math.max(3, Math.min(12, Math.floor(width * 0.03)));
  const verticalRadius = 2;

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * 6;
    for (let side = 0; side < 2; side += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let count = 0;
      let fallbackRed = 0;
      let fallbackGreen = 0;
      let fallbackBlue = 0;
      let fallbackCount = 0;
      const startX = side === 0 ? 0 : width - sampleWidth;

      for (let sampleY = Math.max(0, y - verticalRadius); sampleY <= Math.min(height - 1, y + verticalRadius); sampleY += 1) {
        for (let x = startX; x < startX + sampleWidth; x += 1) {
          const offset = (sampleY * width + x) * 4;
          const pixelRed = data[offset];
          const pixelGreen = data[offset + 1];
          const pixelBlue = data[offset + 2];
          fallbackRed += pixelRed;
          fallbackGreen += pixelGreen;
          fallbackBlue += pixelBlue;
          fallbackCount += 1;

          const brightness = (pixelRed + pixelGreen + pixelBlue) / 3;
          const channelSpread = Math.max(pixelRed, pixelGreen, pixelBlue)
            - Math.min(pixelRed, pixelGreen, pixelBlue);
          if (brightness < 64 || channelSpread > 48) continue;
          red += pixelRed;
          green += pixelGreen;
          blue += pixelBlue;
          count += 1;
        }
      }

      const divisor = count || fallbackCount;
      const outputOffset = rowOffset + side * 3;
      rows[outputOffset] = (count ? red : fallbackRed) / divisor;
      rows[outputOffset + 1] = (count ? green : fallbackGreen) / divisor;
      rows[outputOffset + 2] = (count ? blue : fallbackBlue) / divisor;
    }
  }
}

/**
 * Reviewed clips are either generated against a neutral studio matte or are
 * normalized offline to a green screen after person segmentation. Neutral
 * mattes are removed only when connected to an edge; chroma-key clips can be
 * unmixed pixel-by-pixel so the browser receives clean straight-alpha colors.
 */
export function removeVideoMatte(
  image: ImageData,
  buffers?: BackgroundMaskBuffers,
): BackgroundMaskBuffers {
  const { data, width, height } = image;
  const size = width * height;
  const nextBuffers = buffers?.size === size && buffers.width === width && buffers.height === height
    ? buffers
    : {
      height,
      rowBackground: new Float32Array(height * 6),
      size,
      visited: new Uint8Array(size),
      width,
      queue: new Int32Array(size),
    };
  const { rowBackground, visited, queue } = nextBuffers;
  visited.fill(0);
  const background = sampleBackground(data, width, height);
  const greenScreenDominance = background.green - Math.max(background.red, background.blue);

  if (greenScreenDominance > 80) {
    for (let pixel = 0; pixel < size; pixel += 1) {
      const offset = pixel * 4;
      const red = data[offset];
      const green = data[offset + 1];
      const blue = data[offset + 2];
      const dominance = green - Math.max(red, blue);
      const matteAlpha = dominance < GREEN_SCREEN_MIN_DOMINANCE
        ? 1
        : Math.max(0, Math.min(
          1,
          (GREEN_SCREEN_MAX_DOMINANCE - dominance)
            / (GREEN_SCREEN_MAX_DOMINANCE - GREEN_SCREEN_MIN_DOMINANCE),
        ));
      const sourceAlpha = data[offset + 3] / 255;
      const alpha = matteAlpha * sourceAlpha;

      if (matteAlpha <= 0.025) {
        data[offset] = 0;
        data[offset + 1] = 0;
        data[offset + 2] = 0;
        data[offset + 3] = 0;
        continue;
      }

      if (matteAlpha < 1) {
        data[offset] = Math.max(0, Math.min(255, (red - (1 - matteAlpha) * background.red) / matteAlpha));
        data[offset + 1] = Math.max(0, Math.min(255, (green - (1 - matteAlpha) * background.green) / matteAlpha));
        data[offset + 2] = Math.max(0, Math.min(255, (blue - (1 - matteAlpha) * background.blue) / matteAlpha));
      }
      if (dominance > 0) {
        data[offset + 1] = Math.min(data[offset + 1], Math.max(data[offset], data[offset + 2]) + 3);
      }
      data[offset + 3] = Math.round(alpha * 255);
    }
    return nextBuffers;
  }

  sampleRowBackground(data, width, height, rowBackground);

  const distanceFromBackground = (pixel: number) => {
    const offset = pixel * 4;
    const red = data[offset];
    const green = data[offset + 1];
    const blue = data[offset + 2];
    const y = Math.floor(pixel / width);
    const x = pixel - y * width;
    const horizontalProgress = width <= 1 ? 0 : x / (width - 1);
    const rowOffset = y * 6;
    const expectedRed = rowBackground[rowOffset]
      + (rowBackground[rowOffset + 3] - rowBackground[rowOffset]) * horizontalProgress;
    const expectedGreen = rowBackground[rowOffset + 1]
      + (rowBackground[rowOffset + 4] - rowBackground[rowOffset + 1]) * horizontalProgress;
    const expectedBlue = rowBackground[rowOffset + 2]
      + (rowBackground[rowOffset + 5] - rowBackground[rowOffset + 2]) * horizontalProgress;
    const redDelta = red - expectedRed;
    const greenDelta = green - expectedGreen;
    const blueDelta = blue - expectedBlue;
    return Math.sqrt(redDelta * redDelta + greenDelta * greenDelta + blueDelta * blueDelta);
  };
  const isMatte = (pixel: number) => {
    return distanceFromBackground(pixel) < MATTE_MAX_BACKGROUND_DISTANCE;
  };

  let head = 0;
  let tail = 0;
  const enqueue = (pixel: number) => {
    if (visited[pixel] || !isMatte(pixel)) return;
    visited[pixel] = 1;
    queue[tail] = pixel;
    tail += 1;
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueue(y * width);
    enqueue(y * width + width - 1);
  }

  while (head < tail) {
    const pixel = queue[head];
    head += 1;
    const x = pixel % width;
    if (x > 0) enqueue(pixel - 1);
    if (x < width - 1) enqueue(pixel + 1);
    if (pixel >= width) enqueue(pixel - width);
    if (pixel < size - width) enqueue(pixel + width);
  }

  for (let pixel = 0; pixel < size; pixel += 1) {
    if (!visited[pixel]) continue;
    const distance = distanceFromBackground(pixel);
    const feather = Math.max(0, Math.min(
      1,
      (distance - MATTE_FULLY_TRANSPARENT_DISTANCE)
        / (MATTE_FEATHER_DISTANCE - MATTE_FULLY_TRANSPARENT_DISTANCE),
    ));
    data[pixel * 4 + 3] = Math.round(data[pixel * 4 + 3] * feather);
  }

  return nextBuffers;
}

function hasVisibleVideoSubject(image: ImageData): boolean {
  const pixelCount = image.width * image.height;
  if (pixelCount <= 0) return false;
  const stride = Math.max(1, Math.floor(pixelCount / VIDEO_FRAME_VISIBILITY_SAMPLE_COUNT));
  let sampled = 0;
  let visible = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += stride) {
    sampled += 1;
    if (image.data[pixel * 4 + 3] > 24) visible += 1;
  }
  return visible / sampled >= VIDEO_FRAME_MIN_VISIBLE_RATIO;
}

export function PetVideo({
  src,
  nativeAlphaSrc,
  precutSrc,
  fallbackSrc,
  reducedMotionSrc,
  fallback,
  loop,
  durationMs,
  presentation,
  mirrored = false,
  handoffDurationMs = 120,
  label,
  onEnded,
  onLoopBoundary,
}: {
  src?: string;
  nativeAlphaSrc?: string;
  precutSrc?: string;
  fallbackSrc?: string;
  reducedMotionSrc?: string;
  fallback?: ReactNode;
  loop: boolean;
  durationMs?: number;
  presentation: "portrait" | "fullbody";
  mirrored?: boolean;
  handoffDurationMs?: number;
  label: string;
  onEnded?: () => void;
  onLoopBoundary?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const videoRef = useRef<VideoFrameElement>(null);
  const activeNativeAlphaRef = useRef<HTMLVideoElement>(null);
  const nativeAlphaSourceRef = useRef(nativeAlphaSrc);
  const nativeAlphaPromotionTokenRef = useRef(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handoffCanvasRef = useRef<HTMLCanvasElement>(null);
  const maskBuffers = useRef<BackgroundMaskBuffers | undefined>(undefined);
  const onLoopBoundaryRef = useRef(onLoopBoundary);
  const previousPlaybackTimeRef = useRef<number | undefined>(undefined);
  const paintedSrcRef = useRef<string | undefined>(undefined);
  const [videoFailed, setVideoFailed] = useState(false);
  const [nativeAlphaFailed, setNativeAlphaFailed] = useState(false);
  const [nativeAlphaReady, setNativeAlphaReady] = useState(false);
  const [activeNativeAlphaSrc, setActiveNativeAlphaSrc] = useState<string>();
  const [retiringNativeAlphaSrc, setRetiringNativeAlphaSrc] = useState<string>();
  const [precutFailed, setPrecutFailed] = useState(false);
  const [precutReady, setPrecutReady] = useState(false);
  const [fallbackFailed, setFallbackFailed] = useState(false);
  const [paintedSrc, setPaintedSrc] = useState<string>();
  const [handoffActive, setHandoffActive] = useState(false);

  useEffect(() => setVideoFailed(false), [src]);
  useEffect(() => {
    nativeAlphaSourceRef.current = nativeAlphaSrc;
    nativeAlphaPromotionTokenRef.current += 1;
    setNativeAlphaFailed(false);
    setNativeAlphaReady(Boolean(
      nativeAlphaSrc && activeNativeAlphaSrc === nativeAlphaSrc
    ));
    if (!nativeAlphaSrc) {
      setActiveNativeAlphaSrc(undefined);
      setRetiringNativeAlphaSrc(undefined);
    }
  }, [activeNativeAlphaSrc, nativeAlphaSrc]);
  useEffect(() => () => {
    nativeAlphaPromotionTokenRef.current += 1;
  }, []);
  useEffect(() => {
    setPrecutFailed(false);
    setPrecutReady(false);
  }, [precutSrc]);
  useEffect(() => {
    previousPlaybackTimeRef.current = undefined;
    setHandoffActive(false);
  }, [src]);
  useEffect(() => setFallbackFailed(false), [fallbackSrc, reducedMotionSrc]);
  useEffect(() => {
    onLoopBoundaryRef.current = onLoopBoundary;
  }, [onLoopBoundary]);
  useEffect(() => {
    const video = activeNativeAlphaRef.current;
    if (!video || !activeNativeAlphaSrc || !nativeAlphaReady) return;
    const playback = video.play();
    playback?.catch(() => undefined);
  }, [activeNativeAlphaSrc, nativeAlphaReady]);
  useEffect(() => {
    if (!retiringNativeAlphaSrc) return;
    const animationFrames: number[] = [];
    const waitForCompositeFrame = (remaining: number) => {
      animationFrames.push(window.requestAnimationFrame(() => {
        if (remaining > 1) {
          waitForCompositeFrame(remaining - 1);
          return;
        }
        setRetiringNativeAlphaSrc((current) => (
          current === retiringNativeAlphaSrc ? undefined : current
        ));
      }));
    };
    waitForCompositeFrame(NATIVE_ALPHA_RETIRE_COMPOSITE_FRAMES);
    return () => {
      for (const animationFrame of animationFrames) {
        window.cancelAnimationFrame(animationFrame);
      }
    };
  }, [retiringNativeAlphaSrc]);

  const handleNativeAlphaCanPlay = useCallback((
    video: HTMLVideoElement,
    loadedSrc: string,
  ) => {
    if (loadedSrc !== nativeAlphaSourceRef.current) return;
    const playback = video.play();
    playback?.catch(() => undefined);
    const promotionToken = ++nativeAlphaPromotionTokenRef.current;
    let decodedFrames = 0;

    const promote = () => {
      if (
        promotionToken !== nativeAlphaPromotionTokenRef.current
        || loadedSrc !== nativeAlphaSourceRef.current
      ) return;
      setNativeAlphaReady(true);
      const currentActiveSource = activeNativeAlphaRef.current?.getAttribute("src") ?? undefined;
      if (currentActiveSource && currentActiveSource !== loadedSrc) {
        setRetiringNativeAlphaSrc(currentActiveSource);
      }
      setActiveNativeAlphaSrc(loadedSrc);
    };

    const waitForDecodedFrame = () => {
      if (
        promotionToken !== nativeAlphaPromotionTokenRef.current
        || loadedSrc !== nativeAlphaSourceRef.current
      ) return;
      decodedFrames += 1;
      if (decodedFrames >= 3) {
        promote();
        return;
      }
      video.requestVideoFrameCallback?.(waitForDecodedFrame);
    };

    if (video.requestVideoFrameCallback) {
      video.requestVideoFrameCallback(waitForDecodedFrame);
    } else {
      promote();
    }
  }, []);

  const observePlaybackPosition = useCallback((video: HTMLVideoElement) => {
    const playbackTime = video.currentTime;
    const previousPlaybackTime = previousPlaybackTimeRef.current;
    if (
      loop
      && previousPlaybackTime !== undefined
      && playbackTime + 0.25 < previousPlaybackTime
    ) {
      onLoopBoundaryRef.current?.();
    }
    previousPlaybackTimeRef.current = playbackTime;
  }, [loop]);

  useEffect(() => {
    const video = videoRef.current;
    if (
      !src
      || !video
      || !loop
      || videoFailed
      || reducedMotion
      || Boolean(precutSrc && !precutFailed)
    ) return;
    const observe = () => observePlaybackPosition(video);
    video.addEventListener("timeupdate", observe);
    return () => video.removeEventListener("timeupdate", observe);
  }, [loop, observePlaybackPosition, precutFailed, precutSrc, reducedMotion, src, videoFailed]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (
      !src
      || !video
      || !canvas
      || videoFailed
      || reducedMotion
      || Boolean(precutSrc && !precutFailed)
    ) return;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    const workingCanvas = document.createElement("canvas");
    const workingContext = workingCanvas.getContext("2d", { willReadFrequently: true });
    if (!workingContext) return;
    let animationFrame: number | undefined;
    let videoFrame: number | undefined;
    let handoffStartFrame: number | undefined;
    let handoffEndFrame: number | undefined;
    let disposed = false;
    let started = false;

    const paint = () => {
      if (disposed || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
      if (!video.videoWidth || !video.videoHeight) return;
      const renderScale = Math.min(1, PET_VIDEO_RENDER_WIDTH / video.videoWidth);
      const width = Math.round(video.videoWidth * renderScale);
      const height = Math.round(video.videoHeight * renderScale);
      if (workingCanvas.width !== width || workingCanvas.height !== height) {
        workingCanvas.width = width;
        workingCanvas.height = height;
        maskBuffers.current = undefined;
      }
      try {
        workingContext.clearRect(0, 0, width, height);
        workingContext.drawImage(video, 0, 0, width, height);
        const frame = workingContext.getImageData(0, 0, width, height);
        maskBuffers.current = removeVideoMatte(frame, maskBuffers.current);
        const sourceChanged = Boolean(paintedSrcRef.current && paintedSrcRef.current !== src);
        if (sourceChanged && !hasVisibleVideoSubject(frame)) return;
        if (sourceChanged && !reducedMotion) {
          const handoffCanvas = handoffCanvasRef.current;
          const handoffContext = handoffCanvas?.getContext("2d");
          if (handoffCanvas && handoffContext && canvas.width && canvas.height) {
            handoffCanvas.width = canvas.width;
            handoffCanvas.height = canvas.height;
            handoffContext.clearRect(0, 0, canvas.width, canvas.height);
            handoffContext.drawImage(canvas, 0, 0);
            setHandoffActive(true);
          }
        }
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        context.putImageData(frame, 0, 0);
        paintedSrcRef.current = src;
        setPaintedSrc((current) => current === src ? current : src);
        if (sourceChanged && !reducedMotion) {
          handoffStartFrame = window.requestAnimationFrame(() => {
            handoffEndFrame = window.requestAnimationFrame(() => setHandoffActive(false));
          });
        }
        observePlaybackPosition(video);
      } catch {
        setVideoFailed(true);
      }
    };

    const schedulePaint = () => {
      if (disposed) return;
      if (video.requestVideoFrameCallback) {
        videoFrame = video.requestVideoFrameCallback(() => {
          paint();
          schedulePaint();
        });
      } else {
        animationFrame = window.requestAnimationFrame(() => {
          paint();
          schedulePaint();
        });
      }
    };

    const start = () => {
      if (started) return;
      started = true;
      const playback = video.play();
      playback?.catch(() => undefined);
      schedulePaint();
    };

    video.addEventListener("loadeddata", start);
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) start();

    return () => {
      disposed = true;
      video.removeEventListener("loadeddata", start);
      if (animationFrame !== undefined) window.cancelAnimationFrame(animationFrame);
      if (videoFrame !== undefined) video.cancelVideoFrameCallback?.(videoFrame);
      if (handoffStartFrame !== undefined) window.cancelAnimationFrame(handoffStartFrame);
      if (handoffEndFrame !== undefined) window.cancelAnimationFrame(handoffEndFrame);
    };
  }, [observePlaybackPosition, precutFailed, precutSrc, reducedMotion, src, videoFailed]);

  useEffect(() => {
    if (
      !precutSrc
      || precutFailed
      || reducedMotion
      || !precutReady
      || !durationMs
      || durationMs <= 0
    ) return;
    if (loop) {
      const timer = window.setInterval(
        () => onLoopBoundaryRef.current?.(),
        durationMs,
      );
      return () => window.clearInterval(timer);
    }
    const timer = window.setTimeout(() => onEnded?.(), durationMs);
    return () => window.clearTimeout(timer);
  }, [durationMs, loop, onEnded, precutFailed, precutReady, precutSrc, reducedMotion]);

  const showsNativeAlpha = Boolean(
    nativeAlphaSrc
    && supportsMacOSAlphaVideo()
    && !reducedMotion
    && !nativeAlphaFailed
  );
  const showsPrecut = Boolean(
    !showsNativeAlpha && precutSrc && !reducedMotion && !precutFailed
  );
  const showsVideo = Boolean(
    !showsNativeAlpha && !showsPrecut && src && !reducedMotion && !videoFailed
  );
  const activeFallbackSrc = reducedMotion ? reducedMotionSrc : fallbackSrc;
  const transitionSrc = fallbackSrc ?? reducedMotionSrc;
  const currentFrameReady = showsNativeAlpha
    ? nativeAlphaReady
    : showsPrecut ? precutReady : Boolean(src && paintedSrc === src);
  const showsInitialPoster = showsVideo
    && !paintedSrc
    && loop
    && Boolean(transitionSrc && !fallbackFailed);
  const showsFallbackImage = !showsNativeAlpha
    && !showsPrecut
    && !showsVideo
    && Boolean(activeFallbackSrc && !fallbackFailed);
  const renderer = showsNativeAlpha
    ? "native-alpha-video"
    : showsPrecut ? "precut-animation"
    : showsVideo ? "video" : showsFallbackImage ? "fallback-image" : "sprite-fallback";
  const incomingNativeAlphaSrc = showsNativeAlpha
    && nativeAlphaSrc !== activeNativeAlphaSrc
    ? nativeAlphaSrc
    : undefined;

  return (
    <div
      className={`pet-video pet-video--${presentation} ${mirrored ? "is-mirrored" : ""}`}
      style={{ "--pet-video-handoff-duration": `${handoffDurationMs}ms` } as CSSProperties}
      data-renderer={renderer}
      data-presentation={presentation}
      data-loop={loop ? "true" : "false"}
      data-frame-ready={currentFrameReady ? "true" : "false"}
      data-handoff-duration-ms={handoffDurationMs}
    >
      {showsNativeAlpha && retiringNativeAlphaSrc && (
        <video
          key={retiringNativeAlphaSrc}
          className="pet-video__native-alpha pet-video__native-alpha--retiring"
          style={{ opacity: 0, visibility: "hidden" }}
          src={retiringNativeAlphaSrc}
          muted
          playsInline
          preload="auto"
          autoPlay
          aria-hidden="true"
        />
      )}
      {showsNativeAlpha && activeNativeAlphaSrc && (
        <video
          key={activeNativeAlphaSrc}
          ref={activeNativeAlphaRef}
          className="pet-video__native-alpha pet-video__native-alpha--active"
          src={activeNativeAlphaSrc}
          muted
          playsInline
          preload="auto"
          autoPlay
          loop={activeNativeAlphaSrc === nativeAlphaSrc && loop}
          aria-label={label}
          onEnded={activeNativeAlphaSrc === nativeAlphaSrc ? onEnded : undefined}
          onTimeUpdate={(event) => observePlaybackPosition(event.currentTarget)}
          onError={() => setNativeAlphaFailed(true)}
        />
      )}
      {incomingNativeAlphaSrc && (
        <video
          key={incomingNativeAlphaSrc}
          className="pet-video__native-alpha pet-video__native-alpha--incoming"
          src={incomingNativeAlphaSrc}
          muted
          playsInline
          preload="auto"
          autoPlay
          loop={loop}
          aria-hidden="true"
          onCanPlay={(event) => handleNativeAlphaCanPlay(event.currentTarget, incomingNativeAlphaSrc)}
          onError={() => setNativeAlphaFailed(true)}
        />
      )}
      {showsNativeAlpha && !activeNativeAlphaSrc && transitionSrc && (
        <img
          className="pet-video__transition"
          src={transitionSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          onError={() => setFallbackFailed(true)}
        />
      )}
      {showsPrecut && precutSrc && (
        <img
          key={precutSrc}
          className="pet-video__precut"
          src={precutSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          onLoad={() => setPrecutReady(true)}
          onError={() => setPrecutFailed(true)}
        />
      )}
      {showsVideo && (
        <>
          <video
            ref={videoRef}
            className="pet-video__source"
            src={src}
            muted
            playsInline
            preload="auto"
            loop={loop}
            aria-hidden="true"
            onEnded={onEnded}
            onError={() => setVideoFailed(true)}
          />
          <canvas
            ref={canvasRef}
            className={`pet-video__canvas ${showsInitialPoster ? "is-awaiting-frame" : ""}`}
            role="img"
            aria-label={label}
          />
          <canvas
            ref={handoffCanvasRef}
            className={`pet-video__handoff ${handoffActive ? "is-active" : ""}`}
            aria-hidden="true"
          />
          {showsInitialPoster && transitionSrc && (
            <img
              className="pet-video__transition"
              src={transitionSrc}
              alt=""
              aria-hidden="true"
              draggable={false}
              onError={() => setFallbackFailed(true)}
            />
          )}
        </>
      )}
      {showsFallbackImage && activeFallbackSrc && (
        <img
          className="pet-video__fallback"
          src={activeFallbackSrc}
          alt={label}
          draggable={false}
          onError={() => setFallbackFailed(true)}
        />
      )}
      {!showsNativeAlpha && !showsPrecut && !showsVideo && !showsFallbackImage && fallback}
    </div>
  );
}

export function supportsMacOSAlphaVideo(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): boolean {
  return /Macintosh|Mac OS X/.test(userAgent);
}

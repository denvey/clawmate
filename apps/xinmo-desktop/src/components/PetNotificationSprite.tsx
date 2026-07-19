import { useEffect, useRef, useState, type CSSProperties } from "react";

export type PetNotificationAction = "attention" | "remind" | "encourage" | "wave";

export const PET_NOTIFICATION_CELL = { width: 424, height: 543, columns: 2, rows: 2 } as const;
export const PET_NOTIFICATION_START_DELAY_MS = 760;

interface PetNotificationAnimationDefinition {
  frames: readonly number[];
  frameDurationMs: number;
  loop: boolean;
  reducedMotionFrame: number;
}

export const PET_NOTIFICATION_ANIMATIONS: Record<PetNotificationAction, PetNotificationAnimationDefinition> = {
  attention: {
    frames: [0, 0, 0, 1, 2, 1, 3, 0, 0],
    frameDurationMs: 220,
    loop: false,
    reducedMotionFrame: 0,
  },
  remind: {
    frames: [0, 0, 0, 1, 2, 3, 3, 3, 3, 2, 1, 0, 0, 0, 0, 0],
    frameDurationMs: 180,
    loop: false,
    reducedMotionFrame: 3,
  },
  encourage: {
    frames: [0, 0, 1, 2, 3, 3, 3, 2, 1, 0, 0, 0],
    frameDurationMs: 170,
    loop: false,
    reducedMotionFrame: 3,
  },
  wave: {
    frames: [0, 1, 2, 3, 2, 1, 0, 0, 0, 0, 0, 0],
    frameDurationMs: 150,
    loop: false,
    reducedMotionFrame: 0,
  },
};

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  return reduced;
}

export function notificationFrameToCell(frame: number): { column: number; row: number } {
  return {
    column: frame % PET_NOTIFICATION_CELL.columns,
    row: Math.floor(frame / PET_NOTIFICATION_CELL.columns),
  };
}

export function PetNotificationSprite({
  action,
  sheetSrc,
  motionSrc,
  posterSrc,
  idleSrc,
  entryDurationMs,
  onError,
}: {
  action: PetNotificationAction;
  sheetSrc: string;
  motionSrc?: string;
  posterSrc?: string;
  idleSrc?: string;
  entryDurationMs?: number;
  onError?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const definition = PET_NOTIFICATION_ANIMATIONS[action];
  const [sequenceIndex, setSequenceIndex] = useState(0);
  const [motionFailed, setMotionFailed] = useState(false);
  const [motionStage, setMotionStage] = useState<"entry" | "idle">("entry");
  const [previousMotionSrc, setPreviousMotionSrc] = useState<string>();
  const crossfadeTimer = useRef<number | undefined>(undefined);
  const activeMotionSrc = reducedMotion
    ? posterSrc
    : motionStage === "idle" && idleSrc ? idleSrc : motionSrc;
  const showsMotion = Boolean(activeMotionSrc && !motionFailed);

  useEffect(() => setSequenceIndex(0), [action, sheetSrc]);
  useEffect(() => {
    setMotionStage("entry");
    setPreviousMotionSrc(undefined);
    setMotionFailed(false);
  }, [motionSrc, posterSrc, idleSrc]);

  useEffect(() => {
    if (reducedMotion || !motionSrc || !idleSrc || !entryDurationMs) return;
    const timer = window.setTimeout(() => {
      setPreviousMotionSrc(motionSrc);
      setMotionStage("idle");
      if (crossfadeTimer.current) window.clearTimeout(crossfadeTimer.current);
      crossfadeTimer.current = window.setTimeout(() => setPreviousMotionSrc(undefined), 240);
    }, entryDurationMs);
    return () => window.clearTimeout(timer);
  }, [entryDurationMs, idleSrc, motionSrc, reducedMotion]);

  useEffect(() => () => {
    if (crossfadeTimer.current) window.clearTimeout(crossfadeTimer.current);
  }, []);

  useEffect(() => {
    if (reducedMotion || showsMotion || definition.frames.length <= 1) return;
    let interval: number | undefined;
    const startTimer = window.setTimeout(() => {
      interval = window.setInterval(() => {
        setSequenceIndex((current) => {
          if (current < definition.frames.length - 1) {
            const next = current + 1;
            if (!definition.loop && next === definition.frames.length - 1 && interval) {
              window.clearInterval(interval);
            }
            return next;
          }
          if (definition.loop) return 0;
          if (interval) window.clearInterval(interval);
          return current;
        });
      }, definition.frameDurationMs);
    }, PET_NOTIFICATION_START_DELAY_MS);

    return () => {
      window.clearTimeout(startTimer);
      if (interval) window.clearInterval(interval);
    };
  }, [definition, reducedMotion, showsMotion]);

  const frame = reducedMotion
    ? definition.reducedMotionFrame
    : definition.frames[sequenceIndex] ?? definition.frames[0];
  const cell = notificationFrameToCell(frame);
  const frameStyle = {
    backgroundImage: `url(${JSON.stringify(sheetSrc)})`,
    backgroundPosition: `${cell.column * 100}% ${cell.row * 100}%`,
  } satisfies CSSProperties;

  return (
    <div
      className={`pet-notification-closeup action-${action} ${showsMotion ? "has-motion" : "has-sheet"}`}
      data-animation={action}
      data-frame={showsMotion ? undefined : `${cell.row}:${cell.column}`}
      data-frame-rate={showsMotion && !reducedMotion ? "24" : undefined}
      data-renderer={showsMotion ? "motion" : "sheet"}
      data-motion-stage={showsMotion && !reducedMotion ? motionStage : undefined}
    >
      {showsMotion ? (
        <>
          {previousMotionSrc && (
            <img
              className="pet-notification-motion is-leaving"
              src={previousMotionSrc}
              alt=""
              aria-hidden="true"
              draggable={false}
            />
          )}
          <img
            key={activeMotionSrc}
            className={`pet-notification-motion ${previousMotionSrc ? "is-entering" : ""}`}
            src={activeMotionSrc}
            alt=""
            aria-hidden="true"
            draggable={false}
            onError={() => setMotionFailed(true)}
          />
          {!reducedMotion && idleSrc && idleSrc !== activeMotionSrc && (
            <img
              className="pet-notification-motion-preload"
              src={idleSrc}
              alt=""
              aria-hidden="true"
            />
          )}
        </>
      ) : (
        <span
          className="pet-notification-frame"
          style={frameStyle}
          aria-hidden="true"
        />
      )}
      <img
        className="pet-notification-sheet"
        src={sheetSrc}
        alt=""
        aria-hidden="true"
        draggable={false}
        onError={onError}
      />
    </div>
  );
}

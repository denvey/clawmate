import { useEffect, useMemo, useState, type CSSProperties } from "react";

export type PetAnimation =
  | "neutral"
  | "idle"
  | "running-right"
  | "running-left"
  | "waving"
  | "jumping"
  | "failed"
  | "waiting"
  | "running"
  | "review";

interface PetAnimationDefinition {
  row: number;
  frames: readonly number[];
  frameDurationMs: number;
  loop: boolean;
}

export const CODEX_PET_CELL = { width: 192, height: 208, columns: 8, rows: 11 } as const;

export const CODEX_PET_ANIMATIONS: Record<PetAnimation, PetAnimationDefinition> = {
  neutral: { row: 0, frames: [6], frameDurationMs: 1_000, loop: false },
  idle: { row: 0, frames: [6, 6, 6, 0, 1, 2, 3, 4, 5, 6, 6, 6], frameDurationMs: 720, loop: true },
  "running-right": { row: 1, frames: [0, 1, 2, 3, 4, 3, 2, 1], frameDurationMs: 110, loop: true },
  // The generated left-facing row contains detached shoe fragments. Mirroring
  // the clean right-facing cycle keeps both directions visually consistent.
  "running-left": { row: 1, frames: [0, 1, 2, 3, 4, 3, 2, 1], frameDurationMs: 110, loop: true },
  waving: { row: 3, frames: [0, 1, 2, 3], frameDurationMs: 190, loop: false },
  jumping: { row: 4, frames: [0, 1, 2, 3, 4], frameDurationMs: 120, loop: false },
  failed: { row: 5, frames: [0, 1, 2, 3, 4, 5, 6, 7], frameDurationMs: 240, loop: false },
  waiting: { row: 6, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 260, loop: false },
  running: { row: 7, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 165, loop: false },
  review: { row: 8, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 210, loop: false },
};

export function petAnimationDurationMs(animation: PetAnimation): number {
  const definition = CODEX_PET_ANIMATIONS[animation];
  return definition.frames.length * definition.frameDurationMs;
}

export interface PetSpriteFrame {
  row: number;
  column: number;
}

export function directionToSpriteFrame(direction: number): PetSpriteFrame {
  const normalized = ((direction % 360) + 360) % 360;
  const step = Math.round(normalized / 22.5) % 16;
  return step < 8
    ? { row: 9, column: step }
    : { row: 10, column: step - 8 };
}

export function pointerToLookDirection(
  clientX: number,
  clientY: number,
  bounds: Pick<DOMRect, "left" | "top" | "width" | "height">,
): number | undefined {
  const x = clientX - (bounds.left + bounds.width / 2);
  const y = clientY - (bounds.top + bounds.height / 2);
  if (Math.hypot(x, y) < Math.min(bounds.width, bounds.height) * 0.12) return undefined;
  return (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
}

function useReducedMotion(): boolean {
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

export function PetSprite({
  sheetSrc,
  animation,
  lookDirection,
  label,
}: {
  sheetSrc: string;
  animation: PetAnimation;
  lookDirection?: number;
  label: string;
}) {
  const reducedMotion = useReducedMotion();
  const definition = CODEX_PET_ANIMATIONS[animation];
  const [frameIndex, setFrameIndex] = useState(0);
  const mirrored = lookDirection === undefined && animation === "running-left";

  useEffect(() => setFrameIndex(0), [animation]);

  useEffect(() => {
    if (lookDirection !== undefined || reducedMotion || definition.frames.length <= 1) return;
    const timer = window.setInterval(
      () => setFrameIndex((current) => {
        const next = current + 1;
        if (next < definition.frames.length) {
          if (!definition.loop && next === definition.frames.length - 1) {
            window.clearInterval(timer);
          }
          return next;
        }
        if (definition.loop) return 0;
        window.clearInterval(timer);
        return current;
      }),
      definition.frameDurationMs,
    );
    return () => window.clearInterval(timer);
  }, [definition, lookDirection, reducedMotion]);

  const frame = useMemo<PetSpriteFrame>(() => {
    if (lookDirection !== undefined) return directionToSpriteFrame(lookDirection);
    return {
      row: definition.row,
      column: definition.frames[reducedMotion ? 0 : frameIndex] ?? definition.frames[0],
    };
  }, [definition, frameIndex, lookDirection, reducedMotion]);

  const style = {
    backgroundImage: `url(${JSON.stringify(sheetSrc)})`,
    backgroundPosition: `${frame.column / (CODEX_PET_CELL.columns - 1) * 100}% ${frame.row / (CODEX_PET_CELL.rows - 1) * 100}%`,
  } satisfies CSSProperties;

  return (
    <div
      className={`pet-sprite ${mirrored ? "is-mirrored" : ""}`}
      style={style}
      role="img"
      aria-label={label}
      data-animation={lookDirection === undefined ? animation : "look"}
      data-frame={`${frame.row}:${frame.column}`}
    />
  );
}

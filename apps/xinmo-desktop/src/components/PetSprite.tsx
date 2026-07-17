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
}

export const CODEX_PET_CELL = { width: 192, height: 208, columns: 8, rows: 11 } as const;

export const CODEX_PET_ANIMATIONS: Record<PetAnimation, PetAnimationDefinition> = {
  neutral: { row: 0, frames: [6], frameDurationMs: 1_000 },
  idle: { row: 0, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 320 },
  "running-right": { row: 1, frames: [0, 1, 2, 3, 4, 5, 6, 7], frameDurationMs: 105 },
  "running-left": { row: 2, frames: [0, 1, 2, 3, 4, 5, 6, 7], frameDurationMs: 105 },
  waving: { row: 3, frames: [0, 1, 2, 3], frameDurationMs: 190 },
  jumping: { row: 4, frames: [0, 1, 2, 3, 4], frameDurationMs: 120 },
  failed: { row: 5, frames: [0, 1, 2, 3, 4, 5, 6, 7], frameDurationMs: 240 },
  waiting: { row: 6, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 260 },
  running: { row: 7, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 165 },
  review: { row: 8, frames: [0, 1, 2, 3, 4, 5], frameDurationMs: 210 },
};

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

  useEffect(() => setFrameIndex(0), [animation, lookDirection]);

  useEffect(() => {
    if (lookDirection !== undefined || reducedMotion || definition.frames.length <= 1) return;
    const timer = window.setInterval(
      () => setFrameIndex((current) => (current + 1) % definition.frames.length),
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
      className="pet-sprite"
      style={style}
      role="img"
      aria-label={label}
      data-animation={lookDirection === undefined ? animation : "look"}
      data-frame={`${frame.row}:${frame.column}`}
    />
  );
}

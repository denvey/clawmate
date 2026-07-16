import type { CSSProperties, ReactNode } from "react";

export function ProgressRing({ progress, size = 64, thickness = 4, children, className }: {
  progress: number;
  size?: number;
  thickness?: number;
  children?: ReactNode;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, progress));
  return (
    <div
      className={`progress-ring ${className ?? ""}`}
      style={{
        "--ring-size": `${size}px`,
        "--ring-thickness": `${thickness}px`,
        "--ring-progress": `${clamped}%`,
      } as CSSProperties}
      aria-hidden={children ? undefined : true}
    >
      <div className="progress-ring__inner">{children}</div>
    </div>
  );
}

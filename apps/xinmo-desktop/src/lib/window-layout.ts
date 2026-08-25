export const EXECUTION_WINDOW_PREFERRED_SIZE = {
  width: 1280,
  height: 820,
} as const;

const WINDOW_EDGE_MARGIN = 24;

export function executionWindowSize(
  workAreaPhysicalWidth: number,
  workAreaPhysicalHeight: number,
  scaleFactor: number,
): { width: number; height: number } {
  const safeScaleFactor = scaleFactor > 0 ? scaleFactor : 1;
  const availableWidth = Math.max(360, Math.floor(workAreaPhysicalWidth / safeScaleFactor) - WINDOW_EDGE_MARGIN * 2);
  const availableHeight = Math.max(560, Math.floor(workAreaPhysicalHeight / safeScaleFactor) - WINDOW_EDGE_MARGIN * 2);
  return {
    width: Math.min(EXECUTION_WINDOW_PREFERRED_SIZE.width, availableWidth),
    height: Math.min(EXECUTION_WINDOW_PREFERRED_SIZE.height, availableHeight),
  };
}

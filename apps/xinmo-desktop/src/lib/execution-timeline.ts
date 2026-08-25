import type { DesktopTask } from "../types";

export type TimelineZoom = "day" | "week" | "month";

export interface TimelineCell {
  key: string;
  label: string;
  majorLabel?: string;
  start: Date;
  end: Date;
}

export interface TimelineScale {
  zoom: TimelineZoom;
  start: Date;
  end: Date;
  cells: TimelineCell[];
}

export interface TaskPlanBounds {
  start: Date;
  end: Date;
}

const DAY_MS = 86_400_000;

function startOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

function startOfWeek(value: Date): Date {
  const result = startOfDay(value);
  const mondayOffset = (result.getDay() + 6) % 7;
  result.setDate(result.getDate() - mondayOffset);
  return result;
}

function startOfMonth(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), 1);
}

function addUnit(value: Date, zoom: TimelineZoom, count = 1): Date {
  const result = new Date(value);
  if (zoom === "day") result.setDate(result.getDate() + count);
  else if (zoom === "week") result.setDate(result.getDate() + count * 7);
  else {
    const day = result.getDate();
    result.setDate(1);
    result.setMonth(result.getMonth() + count);
    const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
    result.setDate(Math.min(day, lastDay));
  }
  return result;
}

function floorUnit(value: Date, zoom: TimelineZoom): Date {
  if (zoom === "day") return startOfDay(value);
  if (zoom === "week") return startOfWeek(value);
  return startOfMonth(value);
}

function validDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function taskPlanBounds(task: DesktopTask): TaskPlanBounds | undefined {
  const plannedStart = validDate(task.plannedStartAt);
  const plannedEnd = validDate(task.plannedEndAt);
  if (!plannedStart && !plannedEnd) return undefined;
  const start = plannedStart ?? plannedEnd!;
  const end = plannedEnd ?? plannedStart!;
  return end < start ? { start: end, end: start } : { start, end };
}

export function splitScheduledTasks(tasks: DesktopTask[]): { scheduled: DesktopTask[]; unscheduled: DesktopTask[] } {
  const scheduled: DesktopTask[] = [];
  const unscheduled: DesktopTask[] = [];
  for (const task of tasks) (taskPlanBounds(task) ? scheduled : unscheduled).push(task);
  scheduled.sort((left, right) => taskPlanBounds(left)!.start.getTime() - taskPlanBounds(right)!.start.getTime());
  unscheduled.sort((left, right) => right.priority - left.priority || left.title.localeCompare(right.title, "zh-CN"));
  return { scheduled, unscheduled };
}

function cellLabels(start: Date, zoom: TimelineZoom): Pick<TimelineCell, "key" | "label" | "majorLabel"> {
  if (zoom === "day") {
    return {
      key: start.toISOString(),
      label: `${start.getMonth() + 1}/${start.getDate()}`,
      majorLabel: start.getDate() === 1 ? `${start.getFullYear()}年 ${start.getMonth() + 1}月` : undefined,
    };
  }
  if (zoom === "week") {
    return {
      key: start.toISOString(),
      label: `${start.getMonth() + 1}/${start.getDate()}`,
      majorLabel: start.getDate() <= 7 ? `${start.getFullYear()}年 ${start.getMonth() + 1}月` : undefined,
    };
  }
  return {
    key: start.toISOString(),
    label: `${start.getMonth() + 1}月`,
    majorLabel: start.getMonth() === 0 ? `${start.getFullYear()}年` : undefined,
  };
}

export function buildTimelineScale(tasks: DesktopTask[], zoom: TimelineZoom, now = new Date()): TimelineScale {
  const bounds = tasks.map(taskPlanBounds).filter((item): item is TaskPlanBounds => Boolean(item));
  const earliest = bounds.reduce((value, item) => item.start < value ? item.start : value, now);
  const latest = bounds.reduce((value, item) => item.end > value ? item.end : value, now);
  const start = floorUnit(earliest, zoom);
  const minimumCells = zoom === "day" ? 14 : zoom === "week" ? 8 : 6;
  const minimumEnd = addUnit(start, zoom, minimumCells);
  const contentEnd = addUnit(floorUnit(latest, zoom), zoom, 1);
  const end = contentEnd > minimumEnd ? contentEnd : minimumEnd;
  const cells: TimelineCell[] = [];
  for (let cursor = new Date(start); cursor < end; cursor = addUnit(cursor, zoom, 1)) {
    const next = addUnit(cursor, zoom, 1);
    cells.push({ ...cellLabels(cursor, zoom), start: new Date(cursor), end: next });
  }
  return { zoom, start, end, cells };
}

export function timelineBarPlacement(bounds: TaskPlanBounds, scale: TimelineScale): { left: number; width: number } {
  const duration = Math.max(DAY_MS, scale.end.getTime() - scale.start.getTime());
  const visibleStart = Math.max(bounds.start.getTime(), scale.start.getTime());
  const visibleEnd = Math.min(bounds.end.getTime() + 1, scale.end.getTime());
  const left = ((visibleStart - scale.start.getTime()) / duration) * 100;
  const naturalWidth = ((visibleEnd - visibleStart) / duration) * 100;
  return {
    left: Math.max(0, Math.min(100, left)),
    width: Math.max(1.4, Math.min(100 - left, naturalWidth)),
  };
}

export function plannedRangeLabel(task: DesktopTask): string {
  const bounds = taskPlanBounds(task);
  if (!bounds) return "未排期";
  const formatter = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" });
  const start = formatter.format(bounds.start);
  const end = formatter.format(bounds.end);
  return start === end ? start : `${start} – ${end}`;
}

export function shiftPlannedWindow(
  task: DesktopTask,
  zoom: TimelineZoom,
  units: number,
): Pick<DesktopTask, "plannedStartAt" | "plannedEndAt"> {
  const shift = (value: string | undefined) => {
    const date = validDate(value);
    return date ? addUnit(date, zoom, units).toISOString() : undefined;
  };
  return {
    plannedStartAt: shift(task.plannedStartAt),
    plannedEndAt: shift(task.plannedEndAt),
  };
}

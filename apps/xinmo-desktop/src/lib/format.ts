import type { SupervisionScheduleSlotId, TaskTier } from "../types";

export function headerDate(): string {
  return new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date()).replace("星期", " · 星期");
}

export function formatTimer(seconds: number): string {
  const safe = Math.max(0, seconds);
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export function formatElapsed(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  return hours > 0
    ? `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatTrackedTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分钟`;
}

// Compact duration for narrow stat tiles: a short numeric value plus a unit
// rendered small, so the tile never clips the number itself.
export function statDuration(seconds: number): { value: string; unit: string } {
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return { value: `${minutes}`, unit: "分钟" };
  const hours = minutes / 60;
  const value = Number.isInteger(hours) ? `${hours}` : hours.toFixed(1);
  return { value, unit: "小时" };
}

export function dueLabel(value?: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (date.toDateString() === today.toDateString()) return "今天";
  if (date.toDateString() === tomorrow.toDateString()) return "明天";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(date);
}

export function priorityLabel(priority: number): string {
  return priority >= 3 ? "高" : priority === 2 ? "中" : "普通";
}

export function taskTierMark(tier: TaskTier): string | undefined {
  return tier === "frog" ? "🐸" : tier === "habit" ? "•〰" : undefined;
}

export function cronTime(value: string): string {
  const [minute, hour, day, month, weekday] = value.trim().split(/\s+/);
  if (
    /^\d+$/.test(minute ?? "") && /^\d+$/.test(hour ?? "") &&
    day === "*" && month === "*" && weekday === "*"
  ) {
    return `${String(Number(hour)).padStart(2, "0")}:${String(Number(minute)).padStart(2, "0")}`;
  }
  return "";
}

export function cronForTime(value: string): string {
  const [hour, minute] = value.split(":").map(Number);
  return `${minute} ${hour} * * *`;
}

export function supervisionSlotLabel(id: SupervisionScheduleSlotId): string {
  return id === "morning" ? "早间计划" : id === "checkin" ? "进度检查" : id === "companion" ? "陪伴问候" : "晚间复盘";
}

export function scheduleStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    not_deployed: "未部署",
    disabled: "已停用",
    running: "运行中",
    ok: "正常",
    error: "失败",
    skipped: "已跳过",
    idle: "待执行",
    missing: "任务缺失",
    unknown: "状态未知",
  };
  return labels[status] ?? status;
}

export function scheduleRunLabel(value?: string): string {
  if (!value) return "尚无下次执行时间";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "执行时间无效";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function dateInputValue(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

export function dateInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  return new Date(`${value}T23:59:59`).toISOString();
}

export function dateInputToStartIso(value: string): string | undefined {
  if (!value) return undefined;
  return new Date(`${value}T00:00:00`).toISOString();
}

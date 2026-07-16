import type { DashboardState } from "../types";

export function supervisionCopy(dashboard: DashboardState): { title: string; detail: string } {
  const focus = dashboard.focusSession;
  if (focus.supervisionStatus === "disabled") return { title: "监督已关闭", detail: "可在设置中重新启用" };
  if (focus.supervisionStatus === "paused") return { title: "监督已随专注暂停", detail: "继续专注后恢复计时" };
  if (focus.supervisionStatus === "active") {
    if (dashboard.supervision.countdownSeconds !== undefined) {
      return dashboard.supervision.countdownSeconds > 0
        ? { title: "即将截屏", detail: `${dashboard.supervision.countdownSeconds} 秒后截屏，可按 Esc 取消` }
        : { title: "正在分析截屏", detail: "截屏已完成，正在生成监督结果" };
    }
    const minutes = focus.nextCaptureAt
      ? Math.max(0, Math.ceil((Date.parse(focus.nextCaptureAt) - Date.now()) / 60_000))
      : undefined;
    return { title: "监督进行中", detail: minutes === undefined ? "截屏前会提前 5 秒提示" : `${minutes} 分钟后检查` };
  }
  return { title: "监督等待开始", detail: "开始专注后自动进入监督状态" };
}

export function supervisionResultCopy(alignment: string): string {
  if (alignment === "aligned") return "与当前任务一致";
  if (alignment === "misaligned") return "可能已经偏离任务";
  return "暂时无法确定是否偏离";
}

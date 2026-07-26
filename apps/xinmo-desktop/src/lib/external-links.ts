import type { DesktopTask } from "../types";

export const FEISHU_TASK_HOME_URL = "https://applink.feishu.cn/client/todo";
export const FEISHU_OKR_HOME_URL = "https://www.feishu.cn/okr";

export function okrExternalTarget(url?: string): string {
  if (!url) return FEISHU_OKR_HOME_URL;
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "applink.feishu.cn" && parsed.pathname.startsWith("/client/okr")) {
      return FEISHU_OKR_HOME_URL;
    }
    return url;
  } catch {
    return FEISHU_OKR_HOME_URL;
  }
}

export function hasDirectOkrExternalTarget(url?: string): boolean {
  return Boolean(url && okrExternalTarget(url) !== FEISHU_OKR_HOME_URL);
}

export function taskExternalTarget(task: DesktopTask): string | undefined {
  if (task.externalUrl) return task.externalUrl;
  return task.provider === "feishu" ? FEISHU_TASK_HOME_URL : undefined;
}

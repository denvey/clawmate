import type { DesktopTask } from "../types";

export const FEISHU_TASK_HOME_URL = "https://applink.feishu.cn/client/todo";
export const FEISHU_OKR_HOME_URL = "https://applink.feishu.cn/client/okr";

export function taskExternalTarget(task: DesktopTask): string | undefined {
  return task.provider === "feishu" ? task.externalUrl ?? FEISHU_TASK_HOME_URL : undefined;
}

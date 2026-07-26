import type { DashboardState } from "../types";

export type SyncStatusKind = "connecting" | "conflict" | "error" | "pending" | "synced";

/** What pressing the header status chip should do. */
export type SyncStatusAction = "openSyncSettings" | "syncNow";

export interface SyncStatus {
  kind: SyncStatusKind;
  label: string;
  /** Spoken detail appended after the header date. */
  detail: string;
  title?: string;
  action: SyncStatusAction;
}

/**
 * Header sync chip state, in priority order: conflicts need a human decision,
 * a stalled queue needs to be visible, and a pending count is only interesting
 * while nothing has failed.
 *
 * Every state resolves to an action. The chip used to be disabled unless there
 * were conflicts, which removed the retry control in exactly the situation —
 * a queue held back by retry backoff — where the user needed it.
 */
export function syncStatus(sync: DashboardState["sync"] | undefined): SyncStatus {
  if (!sync) {
    return { kind: "connecting", label: "连接中", detail: "正在读取同步状态", action: "syncNow" };
  }
  if (sync.conflictEvents > 0) {
    return {
      kind: "conflict",
      label: `${sync.conflictEvents} 冲突 · 处理`,
      detail: `${sync.conflictEvents} 个同步冲突，打开同步设置处理`,
      title: "打开同步设置处理冲突",
      action: "openSyncSettings",
    };
  }
  if (sync.lastError) {
    return {
      kind: "error",
      label: "同步失败 · 重试",
      detail: sync.pendingEvents > 0
        ? `同步失败，${sync.pendingEvents} 项待同步，点击立即重试`
        : "同步失败，点击立即重试",
      title: sync.lastError,
      action: "syncNow",
    };
  }
  if (sync.pendingEvents > 0) {
    return {
      kind: "pending",
      label: `${sync.pendingEvents} 待同步`,
      detail: `${sync.pendingEvents} 项待同步，点击立即同步`,
      title: "立即同步",
      action: "syncNow",
    };
  }
  return { kind: "synced", label: "已同步", detail: "已同步，点击立即同步", title: "立即同步", action: "syncNow" };
}

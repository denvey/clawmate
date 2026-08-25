import { useEffect, useMemo, useState } from "react";
import { Archive, ArrowLeft, ArrowUpRight, CalendarPlus, ChevronDown, Inbox, Plus, RotateCcw, Search, Sparkles, X } from "lucide-react";
import { archiveInboxItem, captureInboxItem, improveTaskDraft, promoteInboxItem, restoreInboxItem } from "../lib/backend";
import type { ActionRunner } from "../lib/actions";
import type { DashboardState, DesktopTask, TaskDraftImprovement } from "../types";

function capturedTime(item: DesktopTask): string {
  const value = item.capturedAt;
  if (!value) return "刚刚记下";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "已记下";
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return `今天 ${date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`;
  }
  return date.toLocaleDateString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function InboxView({ dashboard, busy, run, onClose, onOpenTask, initialImproveItemId }: {
  dashboard: DashboardState;
  busy: boolean;
  run: ActionRunner;
  onClose: () => void;
  onOpenTask: (id: string) => void;
  initialImproveItemId?: string;
}) {
  const inboxItems = dashboard.inboxItems ?? [];
  const archivedItems = dashboard.archivedInboxItems ?? [];
  const [improvements, setImprovements] = useState<Record<string, TaskDraftImprovement>>({});
  const [improvingId, setImprovingId] = useState<string>();
  const [showArchived, setShowArchived] = useState(false);
  const [expandedId, setExpandedId] = useState<string>();
  const [captureText, setCaptureText] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "unorganized" | "organized">("all");
  const autoImproveItem = useMemo(
    () => inboxItems.find((item) => item.id === initialImproveItemId),
    [inboxItems, initialImproveItemId],
  );
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const visibleItems = useMemo(() => inboxItems.filter((item) => {
    const hasDraft = Boolean(improvements[item.id]);
    if (filter === "unorganized" && hasDraft) return false;
    if (filter === "organized" && !hasDraft) return false;
    if (!normalizedQuery) return true;
    return `${item.capturedText ?? item.title} ${improvements[item.id]?.title ?? ""}`
      .toLocaleLowerCase("zh-CN")
      .includes(normalizedQuery);
  }), [filter, improvements, inboxItems, normalizedQuery]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !busy) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onClose]);

  const improve = async (item: DesktopTask) => {
    if (improvingId) return;
    let result: TaskDraftImprovement | undefined;
    setImprovingId(item.id);
    const completed = await run(
      `improve-inbox-${item.id}`,
      async () => {
        result = await improveTaskDraft({ title: item.capturedText ?? item.title });
      },
      "AI 已整理任务草稿，请确认后再转为任务",
    );
    setImprovingId(undefined);
    if (completed && result) setImprovements((current) => ({ ...current, [item.id]: result! }));
  };

  useEffect(() => {
    if (!autoImproveItem || improvements[autoImproveItem.id] || improvingId) return;
    setExpandedId(autoImproveItem.id);
    void improve(autoImproveItem);
    // Run once for the captured item; subsequent dashboard refreshes retain the local preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoImproveItem?.id]);

  useEffect(() => {
    if (expandedId && !inboxItems.some((item) => item.id === expandedId)) setExpandedId(undefined);
  }, [expandedId, inboxItems]);

  const promote = async (
    item: DesktopTask,
    draft: TaskDraftImprovement | undefined,
    addToToday: boolean,
    openAfter: boolean,
  ) => {
    let promoted: DesktopTask | undefined;
    const completed = await run(
      `promote-inbox-${item.id}-${addToToday ? "today" : "task"}`,
      async () => {
        promoted = await promoteInboxItem(item.id, {
          expectedRevision: item.revision,
          title: draft?.title ?? item.capturedText ?? item.title,
          description: draft?.description,
          acceptanceCriteria: draft?.acceptanceCriteria,
          addToToday,
        });
      },
      addToToday ? "已从收件箱转为任务并加入今天" : "已从收件箱转为任务",
    );
    if (completed && promoted && openAfter) {
      onClose();
      onOpenTask(promoted.id);
    }
  };

  const capture = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = captureText.trim();
    if (!title) return;
    const completed = await run(
      "capture-inbox-item",
      () => captureInboxItem(title),
      "已记入收件箱，不会计入待办和逾期",
    );
    if (completed) setCaptureText("");
  };

  return (
      <section className="inbox-page" aria-labelledby="inbox-title">
        <header className="inbox-page__header">
          <button className="inbox-page__back" type="button" onClick={onClose} disabled={busy} aria-label="返回今天">
            <ArrowLeft size={16} aria-hidden="true" /><span>今天</span>
          </button>
          <div className="inbox-page__title">
            <span className="section-kicker">先捕获，后整理</span>
            <h2 id="inbox-title">收件箱</h2>
            <p>{inboxItems.length > 0 ? `${inboxItems.length} 条想法等你决定，不计入待办和逾期。` : "想到什么就先放进来，不需要马上想清楚。"}</p>
          </div>
        </header>

        <div className="inbox-page__body">
          <form className="quick-add inbox-capture" onSubmit={capture}>
            <Plus size={16} aria-hidden="true" />
            <input
              value={captureText}
              onChange={(event) => setCaptureText(event.target.value)}
              placeholder="想到什么先记下来，回车保存"
              aria-label="记录收件箱想法"
              autoFocus
            />
            <button type="submit" disabled={busy || !captureText.trim()}>记下</button>
          </form>
          {inboxItems.length === 0 && (
            <div className="empty-state inbox-empty">
              <Inbox size={24} aria-hidden="true" />
              <strong>收件箱已经清空</strong>
              <span>有新想法时，在上方输入并回车记下。</span>
            </div>
          )}
          {inboxItems.length > 0 && (
            <div className="inbox-tools">
              <label className="inbox-search">
                <Search size={15} aria-hidden="true" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索想法" aria-label="搜索收件箱" />
                {query && <button type="button" onClick={() => setQuery("")} aria-label="清除搜索"><X size={13} /></button>}
              </label>
              <div className="inbox-filters" role="group" aria-label="筛选收件箱">
                <button type="button" className={filter === "all" ? "is-active" : ""} aria-pressed={filter === "all"} onClick={() => setFilter("all")}>全部 {inboxItems.length}</button>
                <button type="button" className={filter === "unorganized" ? "is-active" : ""} aria-pressed={filter === "unorganized"} onClick={() => setFilter("unorganized")}>待整理 {inboxItems.filter((item) => !improvements[item.id]).length}</button>
                <button type="button" className={filter === "organized" ? "is-active" : ""} aria-pressed={filter === "organized"} onClick={() => setFilter("organized")}>已整理 {inboxItems.filter((item) => improvements[item.id]).length}</button>
              </div>
            </div>
          )}
          {inboxItems.length > 0 && visibleItems.length === 0 && (
            <div className="empty-state inbox-filter-empty">
              <strong>没有符合条件的想法</strong>
              <span>换一个筛选条件，或清除搜索内容。</span>
            </div>
          )}
          <div className="inbox-list">
            {visibleItems.map((item) => {
              const draft = improvements[item.id];
              const improving = improvingId === item.id;
              const expanded = expandedId === item.id;
              return (
                <article className={`inbox-item ${draft ? "has-draft" : ""} ${expanded ? "is-expanded" : ""}`} key={item.id}>
                  <button type="button" className="inbox-item__summary" aria-expanded={expanded} onClick={() => setExpandedId((current) => current === item.id ? undefined : item.id)}>
                    <span>
                      <span className="inbox-item__time">{capturedTime(item)}{draft ? " · 已整理" : " · 待整理"}</span>
                      <strong>{item.capturedText ?? item.title}</strong>
                    </span>
                    <ChevronDown size={15} aria-hidden="true" />
                  </button>
                  {expanded && draft && (
                    <div className="inbox-ai-draft" aria-live="polite">
                      <span className="inbox-ai-draft__label"><Sparkles size={13} />AI 整理稿</span>
                      <strong>{draft.title}</strong>
                      <p>{draft.description}</p>
                      <ul>{draft.acceptanceCriteria.map((criterion) => <li key={criterion}>{criterion}</li>)}</ul>
                      <small>原始想法会保留，确认后只改变任务展示内容。</small>
                    </div>
                  )}
                  {expanded && <div className="inbox-item__actions">
                    <button type="button" onClick={() => void improve(item)} disabled={busy || improving}>
                      <Sparkles size={14} />{improving ? "整理中" : draft ? "重新整理" : "AI 整理"}
                    </button>
                    <button type="button" onClick={() => void promote(item, draft, false, false)} disabled={busy}>转为任务</button>
                    <button type="button" className="is-primary" onClick={() => void promote(item, draft, true, false)} disabled={busy}>
                      <CalendarPlus size={14} />加入今天
                    </button>
                    <button type="button" className="inbox-item__link" onClick={() => void promote(item, draft, false, true)} disabled={busy}>
                      去 Codex 规划<ArrowUpRight size={13} />
                    </button>
                    <button
                      type="button"
                      className="inbox-item__archive"
                      onClick={() => void run(`archive-inbox-${item.id}`, () => archiveInboxItem(item.id, item.revision), "已归档，可在收件箱底部恢复")}
                      disabled={busy}
                      aria-label={`归档 ${item.title}`}
                      title="归档"
                    ><Archive size={14} />归档</button>
                  </div>}
                </article>
              );
            })}
          </div>

          {archivedItems.length > 0 && filter === "all" && !normalizedQuery && (
            <section className="inbox-archive">
              <button type="button" className="inbox-archive__toggle" onClick={() => setShowArchived((value) => !value)}>
                {showArchived ? "收起已归档" : `查看已归档 ${archivedItems.length}`}
              </button>
              {showArchived && archivedItems.map((item) => (
                <div className="inbox-archived-item" key={item.id}>
                  <span><strong>{item.capturedText ?? item.title}</strong><small>{capturedTime(item)}</small></span>
                  <button type="button" onClick={() => void run(`restore-inbox-${item.id}`, () => restoreInboxItem(item.id, item.revision), "已恢复到收件箱")} disabled={busy}>
                    <RotateCcw size={13} />恢复
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
      </section>
  );
}

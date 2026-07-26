import { useEffect, useState } from "react";
import { ChevronDown, Clock3, History, Monitor, Pause, Play, Square } from "lucide-react";
import { endLegacyTimeEntry, getTrendStats } from "../lib/backend";
import { formatElapsed, formatTrackedTime, statDuration } from "../lib/format";
import type { ActionRunner } from "../lib/actions";
import { isDuplicateLegacyTimer } from "../components/LegacyBanner";
import type { DashboardState, DesktopFocusSession, DesktopTrendPoint } from "../types";

type StatsRange = "today" | "week" | "month";

const RANGE_DAYS: Record<Exclude<StatsRange, "today">, number> = { week: 7, month: 30 };

function trendDateLabel(date: string): string {
  const parsed = new Date(`${date}T00:00:00`);
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(parsed);
}

// A large hero metric (primary focus number) rendered above the light
// secondary row, so the most important figure never competes with the rest.
function HeroDuration({ label, seconds }: { label: string; seconds: number }) {
  const { value, unit } = statDuration(seconds);
  return (
    <div className="stat-hero">
      <small>{label}</small>
      <strong>{value}<em> {unit}</em></strong>
    </div>
  );
}

// One compact "label value" pill; the secondary metrics live in a single
// wrapping row beneath the hero instead of a grid of equal-weight tiles.
function StatPill({ label, value, suffix }: { label: string; value: string | number; suffix?: string }) {
  return (
    <div className="stat-pill">
      <small>{label}</small>
      <strong>{value}{suffix && <em>{suffix}</em>}</strong>
    </div>
  );
}

const HOUR_BUCKETS = [
  { label: "早", start: 6, end: 9 },
  { label: "上午", start: 9, end: 12 },
  { label: "下午", start: 12, end: 18 },
  { label: "晚", start: 18, end: 24 },
] as const;

// Aggregate today's focus segments into coarse time-of-day buckets so a single
// horizontal heat strip can show *when* the day's focus happened. Segments span
// buckets by their start hour, which is accurate enough for a rhythm glance.
function todayHeat(sessions: DesktopFocusSession[]): number[] {
  const buckets = HOUR_BUCKETS.map(() => 0);
  const today = new Date().toDateString();
  for (const session of sessions) {
    for (const segment of session.segments) {
      const started = new Date(segment.startedAt);
      if (started.toDateString() !== today) continue;
      const hour = started.getHours();
      const index = HOUR_BUCKETS.findIndex((bucket) => hour >= bucket.start && hour < bucket.end);
      if (index >= 0) buckets[index] += segment.durationSeconds;
    }
  }
  return buckets;
}

function TodayHeatStrip({ sessions }: { sessions: DesktopFocusSession[] }) {
  const buckets = todayHeat(sessions);
  const max = Math.max(...buckets, 1);
  if (buckets.every((value) => value === 0)) return null;
  return (
    <div className="heat-strip" role="img" aria-label="今日各时段专注分布">
      {HOUR_BUCKETS.map((bucket, index) => {
        const seconds = buckets[index];
        const intensity = seconds > 0 ? 0.25 + (seconds / max) * 0.75 : 0;
        return (
          <div className="heat-cell" key={bucket.label} title={`${bucket.label} · ${formatTrackedTime(seconds)}`}>
            <i style={{ opacity: intensity || undefined }} className={seconds > 0 ? "" : "is-empty"} />
            <span>{bucket.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function TrendStats({ range }: { range: Exclude<StatsRange, "today"> }) {
  const days = RANGE_DAYS[range];
  const [trend, setTrend] = useState<DesktopTrendPoint[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let cancelled = false;
    setTrend(undefined);
    setError(undefined);
    getTrendStats(days)
      .then((points) => { if (!cancelled) setTrend(points); })
      .catch((reason) => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { cancelled = true; };
  }, [days]);

  if (error) return <p className="stat-note has-overdue">{error}</p>;
  if (!trend) return <p className="stat-note">正在读取趋势数据…</p>;

  const totalSeconds = trend.reduce((total, point) => total + point.focusSeconds, 0);
  const totalSessions = trend.reduce((total, point) => total + point.focusSessions, 0);
  const activeDays = trend.filter((point) => point.focusSeconds > 0).length;
  const completedTotal = trend.reduce((total, point) => total + (point.completed ?? 0), 0);
  const hasCompletion = trend.some((point) => point.completed !== null && point.completed !== undefined);
  const maxSeconds = Math.max(...trend.map((point) => point.focusSeconds), 1);

  return (
    <>
      <div className="stat-lead">
        <HeroDuration label="总专注" seconds={totalSeconds} />
      </div>
      <div className="trend-chart" role="img" aria-label={`近 ${days} 天每日专注时长`}>
        {trend.map((point) => (
          <div
            key={point.date}
            className={`trend-bar ${point.focusSeconds > 0 ? "" : "is-empty"}`}
            title={`${trendDateLabel(point.date)} · 专注 ${formatTrackedTime(point.focusSeconds)}${point.completed !== null && point.completed !== undefined ? ` · 完成 ${point.completed}/${point.planned ?? 0}` : ""}`}
          >
            <i style={{ height: `${Math.max(4, Math.round((point.focusSeconds / maxSeconds) * 100))}%` }} />
          </div>
        ))}
      </div>
      <div className="trend-axis">
        <span>{trendDateLabel(trend[0].date)}</span>
        <span>{trendDateLabel(trend[trend.length - 1].date)}</span>
      </div>
      <div className="stat-row">
        <StatPill label="日均" value={statDuration(Math.round(totalSeconds / days)).value} suffix={` ${statDuration(Math.round(totalSeconds / days)).unit}`} />
        <StatPill label="活跃天数" value={activeDays} suffix={`/${days}`} />
        <StatPill label="专注会话" value={totalSessions} />
        {hasCompletion && <StatPill label="完成任务" value={completedTotal} />}
      </div>
      {!hasCompletion && <p className="stat-note">连接 OpenClaw 同步后，这里还会补充每日计划完成情况。</p>}
    </>
  );
}

export function ActivityTimeline({ dashboard }: { dashboard: DashboardState }) {
  const activities = dashboard.activitySummaries.slice(0, 6);
  return (
    <section className="activity-timeline" aria-labelledby="activity-title">
      <div className="section-heading">
        <div>
          <span className="section-kicker">监督记录</span>
          <h2 id="activity-title">今日活动</h2>
        </div>
        <History size={17} />
      </div>
      {activities.length === 0 && <div className="empty-state">今天还没有活动摘要。</div>}
      <div className="activity-list">
        {activities.map((activity) => {
          const task = dashboard.tasks.find((item) => item.id === activity.taskId);
          return (
            <div className="activity-item" key={activity.id}>
              <div className={`activity-icon alignment-${activity.alignment}`}><Monitor size={15} /></div>
              <div>
                <div className="activity-item__heading">
                  <strong>{activity.applications.join("、") || activity.category}</strong>
                  <time>{new Date(activity.capturedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time>
                </div>
                <span>{activity.note ?? activity.category}</span>
                {task && <small>{task.title}</small>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function FocusSessionRow({ session }: { session: DesktopFocusSession }) {
  return (
    <details className="focus-history-item">
      <summary>
        <span className="history-status"><Clock3 size={16} /></span>
        <span><strong>{session.taskTitle}</strong><small>{new Date(session.startedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} · {formatTrackedTime(session.accumulatedSeconds)}</small></span>
        <span className="history-outcome">{session.status === "running" ? "进行中" : session.status === "paused" ? "已暂停" : session.outcome === "completed" || session.outcome === "pomodoro_completed" || session.outcome === "task_completed" ? "已完成" : "已结束"}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      <div className="focus-history-detail">
        <div className="segment-list">
          {session.segments.map((segment, index) => <span key={segment.id}>时间片 {index + 1}<strong>{formatTrackedTime(segment.durationSeconds)}</strong></span>)}
        </div>
        {session.activitySummaries.length > 0 ? session.activitySummaries.map((activity) => (
          <div className="history-activity" key={activity.id}><Monitor size={14} /><span>{activity.note ?? activity.applications.join("、")}</span><time>{new Date(activity.capturedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}</time></div>
        )) : <p>本轮没有监督摘要。</p>}
      </div>
    </details>
  );
}

export function RecordsView({ dashboard, busy, onGoToday, onPause, onResume, onEnd, run }: {
  dashboard: DashboardState;
  busy: boolean;
  onGoToday: () => void;
  onPause: () => void;
  onResume: () => void;
  onEnd: () => void;
  run: ActionRunner;
}) {
  const focus = dashboard.focusSession;
  const hasCurrent = focus.status !== "idle" || focus.phase !== "focus";
  const summary = dashboard.dailySummary;
  const gamification = dashboard.gamification;
  const [statsRange, setStatsRange] = useState<StatsRange>("today");
  return (
    <section className="records-view" aria-labelledby="records-title">
      <div className="records-heading"><span className="section-kicker">专注与监督</span><h1 id="records-title">记录</h1></div>
      <section className="card stats-card" aria-label="专注统计">
        <div className="section-heading">
          <div><span className="section-kicker">数据</span><h2>统计</h2></div>
          <div className="mode-segment stats-range" role="group" aria-label="统计范围">
            <button className={statsRange === "today" ? "is-active" : ""} onClick={() => setStatsRange("today")}>今日</button>
            <button className={statsRange === "week" ? "is-active" : ""} onClick={() => setStatsRange("week")}>近 7 天</button>
            <button className={statsRange === "month" ? "is-active" : ""} onClick={() => setStatsRange("month")}>近 30 天</button>
          </div>
        </div>
        {statsRange === "today" ? (
          <>
            <div className="stat-lead">
              <HeroDuration label="专注时长" seconds={summary.trackedSeconds} />
              <TodayHeatStrip sessions={dashboard.recentFocusSessions} />
            </div>
            <div className="stat-row">
              <StatPill label="番茄" value={focus.completedFocusSessions} />
              <StatPill label="专注会话" value={dashboard.recentFocusSessions.length} />
              <StatPill label="完成任务" value={summary.completed} suffix={`/${summary.planned}`} />
              {gamification && gamification.currentStreak > 0 && <StatPill label="连续天数" value={gamification.currentStreak} />}
              {gamification && gamification.achievements.length > 0 && <StatPill label="成就" value={gamification.achievements.length} />}
            </div>
            {summary.overdue > 0 && <p className="stat-note has-overdue">{summary.overdue} 项已逾期</p>}
          </>
        ) : (
          <TrendStats range={statsRange} />
        )}
      </section>
      <div className={`records-current ${hasCurrent ? "is-running" : ""}`}>
        <Clock3 size={19} />
        <div><span>{focus.status === "running" ? "正在进行" : focus.status === "paused" ? "已暂停" : "当前没有专注"}</span><strong>{focus.taskTitle ?? (focus.phase !== "focus" ? "休息时间" : "从今天页选择任务开始")}</strong><small>{hasCurrent ? formatElapsed(focus.elapsedSeconds) : `今日累计 ${formatTrackedTime(dashboard.dailySummary.trackedSeconds)}`}</small></div>
        {hasCurrent && <div className="records-actions"><button className="icon-button" onClick={focus.status === "running" ? onPause : onResume} disabled={busy} aria-label={focus.status === "running" ? "暂停" : "继续"}>{focus.status === "running" ? <Pause size={15} /> : <Play size={15} />}</button><button className="danger-icon" onClick={onEnd} disabled={busy} aria-label="结束本轮"><Square size={13} fill="currentColor" /></button></div>}
      </div>
      {dashboard.legacyTimeEntry && !isDuplicateLegacyTimer(dashboard.legacyTimeEntry, focus) && <div className="legacy-record"><div><strong>另一项任务仍在计时</strong><span>{dashboard.legacyTimeEntry.description} · {formatElapsed(dashboard.legacyTimeEntry.elapsedSeconds)}</span></div><button className="text-button" onClick={() => void run("end-legacy", endLegacyTimeEntry, "已保存并结束独立计时")}>结束旧计时</button></div>}
      <section className="focus-history" aria-labelledby="focus-history-title">
        <div className="section-heading"><div><span className="section-kicker">今日时间线</span><h2 id="focus-history-title">专注会话</h2></div><History size={17} /></div>
        {dashboard.recentFocusSessions.length > 0
          ? <div className="focus-history-list">{dashboard.recentFocusSessions.map((session) => <FocusSessionRow key={session.id} session={session} />)}</div>
          : <div className="empty-state records-empty"><Clock3 size={24} /><strong>还没有专注记录</strong><span>开始一个真实任务后，时间片和监督摘要会出现在这里。</span><button className="text-button" onClick={onGoToday}>返回今天开始专注</button></div>}
      </section>
    </section>
  );
}

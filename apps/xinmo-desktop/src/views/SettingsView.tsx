import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, BellRing, ChevronDown, Cloud, Database, Eye, EyeOff, RefreshCcw, ShieldCheck } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import desktopPackage from "../../package.json";
import {
  discardSyncConflicts,
  getScreenCapturePermission,
  getSyncConfig,
  getVisionConfig,
  getPetEnabled,
  isTauri,
  openScreenCaptureSettings,
  publishCompanionTestMessage,
  refreshSupervisionSchedule,
  requestScreenCapturePermission,
  saveDataSources,
  saveSyncConfig,
  saveVisionConfig,
  setPetEnabled,
  syncNow,
  testCompanionChat,
  testSupervisionCapture,
  updateSupervision,
  updateSupervisionSchedule,
} from "../lib/backend";
import { cronForTime, cronTime, scheduleRunLabel, scheduleStatusLabel, supervisionSlotLabel } from "../lib/format";
import { supervisionCopy } from "../lib/supervision-copy";
import { useConfirmation } from "../components/Confirmation";
import type { DashboardState, DesktopSupervisionSchedule, ProductivityDataSources, SyncConfig, VisionConfig } from "../types";

export type SettingsGroup = "focus" | "schedule" | "data" | "sync";

export function SettingsView({ dashboard, refresh, onBack, initialGroup = "focus" }: {
  dashboard: DashboardState;
  refresh: () => Promise<void>;
  onBack: () => void;
  initialGroup?: SettingsGroup;
}) {
  const confirm = useConfirmation();
  const [openGroup, setOpenGroup] = useState<SettingsGroup | undefined>(initialGroup);
  const [interval, setIntervalValue] = useState(dashboard.supervision.captureIntervalMinutes);
  const [syncConfig, setSyncConfig] = useState<SyncConfig>();
  const [dataSources, setDataSources] = useState<ProductivityDataSources>(dashboard.dataSources);
  const [dataSourcesDirty, setDataSourcesDirty] = useState(false);
  const [visionConfig, setVisionConfig] = useState<VisionConfig>();
  const [scheduleDraft, setScheduleDraft] = useState<DesktopSupervisionSchedule>(dashboard.supervisionSchedule);
  const [scheduleConfirmed, setScheduleConfirmed] = useState(false);
  const [scheduleDirty, setScheduleDirty] = useState(false);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string>();
  const [capturePermission, setCapturePermission] = useState<"checking" | "granted" | "missing">(isTauri ? "checking" : "granted");
  const [captureTestActive, setCaptureTestActive] = useState(false);
  const [petEnabled, setPetEnabledState] = useState(false);
  const [petTestActive, setPetTestActive] = useState(false);
  const [petTestMessage, setPetTestMessage] = useState<string>();
  const [appVersion, setAppVersion] = useState(desktopPackage.version);
  const supervision = supervisionCopy(dashboard);
  const companionSlot = scheduleDraft.slots.find((slot) => slot.id === "companion");
  const companionTestReady = Boolean(
    petEnabled
    && syncConfig?.enabled
    && companionSlot?.enabled
    && companionSlot.jobId
    && companionSlot.status !== "disabled",
  );
  const companionTestHint = !petEnabled
    ? "请先在“专注与监督”中开启桌宠常驻"
    : !syncConfig?.enabled
      ? "请先在“同步与数据”中连接 OpenClaw"
      : !companionSlot?.enabled || !companionSlot.jobId || companionSlot.status === "disabled"
        ? "请先启用随机问候并确认部署"
        : "直接调用 OpenClaw 测试，不处理其他待同步修改";

  const refreshCapturePermission = useCallback(async () => {
    try {
      setCapturePermission(await getScreenCapturePermission() ? "granted" : "missing");
    } catch {
      setCapturePermission("missing");
    }
  }, []);

  useEffect(() => setOpenGroup(initialGroup), [initialGroup]);
  useEffect(() => setIntervalValue(dashboard.supervision.captureIntervalMinutes), [dashboard.supervision.captureIntervalMinutes]);
  useEffect(() => {
    if (!dataSourcesDirty) setDataSources(dashboard.dataSources);
  }, [dashboard.dataSources, dataSourcesDirty]);
  useEffect(() => { void getPetEnabled().then(setPetEnabledState).catch(() => undefined); }, []);
  useEffect(() => {
    if (!isTauri) return;
    void getVersion().then(setAppVersion).catch(() => undefined);
  }, []);

  const togglePet = async () => {
    const next = !petEnabled;
    setPetEnabledState(next);
    try {
      await setPetEnabled(next);
    } catch {
      setPetEnabledState(!next);
    }
  };
  useEffect(() => {
    if (!isTauri) return;
    const cleanup = Promise.all([
      listen<string | null>("supervision://finished", (event) => {
        setCaptureTestActive(false);
        setSyncMessage(event.payload ? `截屏测试失败：${event.payload}` : "截屏测试成功，临时图片已删除");
        void refreshCapturePermission();
      }),
      listen("supervision://cancelled", () => {
        setCaptureTestActive(false);
        setSyncMessage("截屏测试已取消");
      }),
    ]);
    return () => { void cleanup.then((listeners) => listeners.forEach((unlisten) => unlisten())); };
  }, [refreshCapturePermission]);

  useEffect(() => {
    void refreshCapturePermission();
    const refreshOnFocus = () => void refreshCapturePermission();
    window.addEventListener("focus", refreshOnFocus);
    return () => window.removeEventListener("focus", refreshOnFocus);
  }, [refreshCapturePermission]);

  useEffect(() => {
    void Promise.all([getSyncConfig(), getVisionConfig()])
      .then(([sync, vision]) => { setSyncConfig(sync); setVisionConfig(vision); })
      .catch((reason) => setSyncMessage(reason instanceof Error ? reason.message : String(reason)));
  }, []);
  useEffect(() => {
    if (!scheduleDirty) {
      setScheduleDraft(dashboard.supervisionSchedule);
      setScheduleConfirmed(false);
    }
  }, [
    dashboard.supervisionSchedule.revision,
    dashboard.supervisionSchedule.syncState,
    dashboard.supervisionSchedule.lastRefreshedAt,
    scheduleDirty,
  ]);

  const openCaptureSettings = async () => {
    try {
      await openScreenCaptureSettings();
      setSyncMessage("如果列表里的心魔仍显示未授权，请先移除旧条目，再通过加号重新添加 /Applications/心魔.app，开启后完全退出并重新打开");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const runCaptureTest = async () => {
    if (captureTestActive) return;
    setCaptureTestActive(true);
    let started = false;
    try {
      let granted = await getScreenCapturePermission();
      if (!granted) {
        setSyncMessage("正在向 macOS 申请截屏权限…");
        granted = await requestScreenCapturePermission();
      }
      setCapturePermission(granted ? "granted" : "missing");
      if (!granted) {
        setSyncMessage("当前安装版仍未获得权限。请打开权限设置，移除旧的心魔条目，再重新添加 /Applications/心魔.app，开启后完全退出并重新打开。");
        return;
      }
      setSyncMessage("截屏测试已启动，可按 Esc 取消");
      await testSupervisionCapture();
      started = true;
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!started) setCaptureTestActive(false);
    }
  };
  const runPetNotificationTest = async () => {
    if (petTestActive || !companionTestReady) return;
    setPetTestActive(true);
    setPetTestMessage(undefined);
    try {
      const result = await testCompanionChat();
      if (result.message) {
        await publishCompanionTestMessage(result.message).catch(() => undefined);
      }
      await refresh();
      setPetTestMessage(result.generated && result.message
        ? `OpenClaw 已生成问候：“${result.message.text}”`
        : "OpenClaw 已完成测试，但没有返回可展示的陪伴消息");
    } catch (reason) {
      setPetTestMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setPetTestActive(false);
    }
  };
  const changeSchedule = (updater: (current: DesktopSupervisionSchedule) => DesktopSupervisionSchedule) => {
    setScheduleDraft(updater);
    setScheduleConfirmed(false);
    setScheduleDirty(true);
  };
  const toggleSupervision = async () => {
    setSyncBusy(true);
    try {
      await updateSupervision(!dashboard.supervision.enabled, interval);
      await refresh();
      setSyncMessage(dashboard.supervision.enabled ? "监督已关闭" : "监督已开启");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const saveInterval = async () => {
    if (interval === dashboard.supervision.captureIntervalMinutes || syncBusy) return;
    setSyncBusy(true);
    try {
      await updateSupervision(dashboard.supervision.enabled, interval);
      await refresh();
      setSyncMessage(`监督间隔已改为 ${interval} 分钟`);
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const saveGateway = async () => {
    if (!syncConfig) return;
    setSyncBusy(true);
    try {
      const token = tokenInputRef.current?.value.trim() ?? "";
      const saved = await saveSyncConfig({
        enabled: syncConfig.enabled,
        gatewayUrl: syncConfig.gatewayUrl,
        agentId: syncConfig.agentId,
        deviceName: syncConfig.deviceName,
        token: token || undefined,
      });
      setSyncConfig(saved);
      setVisionConfig(await getVisionConfig());
      if (tokenInputRef.current) tokenInputRef.current.value = "";
      setSyncMessage("连接设置已保存");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const runSync = async () => {
    setSyncBusy(true);
    try {
      await syncNow();
      const [config] = await Promise.all([getSyncConfig(), refresh()]);
      setSyncConfig(config);
      setVisionConfig(await getVisionConfig());
      setSyncMessage("同步完成");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const saveDataSourceSettings = async () => {
    setSyncBusy(true);
    try {
      const saved = await saveDataSources({
        revision: dataSources.revision,
        okrMode: dataSources.okrMode,
        taskMode: dataSources.taskMode,
        taskScope: dataSources.taskScope,
      });
      setDataSources(saved);
      setDataSourcesDirty(false);
      if (syncConfig?.enabled) await syncNow();
      await refresh();
      setSyncMessage(syncConfig?.enabled ? "数据源设置已保存并同步" : "数据源设置已保存，将在连接 OpenClaw 后生效");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const acceptServerState = () => {
    confirm({
      title: "采用服务端状态？",
      message: `将放弃 ${dashboard.sync.conflictEvents} 条尚未同步成功的本地修改。创建类版本冲突会由应用自动重试，只有确认不再需要本地修改时才继续。`,
      confirmLabel: "放弃本地修改",
      destructive: true,
      action: async () => {
        setSyncBusy(true);
        try {
          await discardSyncConflicts();
          await refresh();
          setSyncMessage("已采用服务端状态");
        } catch (reason) {
          setSyncMessage(reason instanceof Error ? reason.message : String(reason));
        } finally {
          setSyncBusy(false);
        }
      },
    });
  };
  const saveVision = async () => {
    if (!visionConfig) return;
    setSyncBusy(true);
    try {
      const saved = await saveVisionConfig({
        provider: visionConfig.provider,
        uploadScreenshots: visionConfig.uploadScreenshots,
      });
      setVisionConfig(saved);
      setSyncMessage("截图分析设置已保存");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const deploySchedule = async () => {
    if (!syncConfig?.enabled || !scheduleConfirmed) return;
    setSyncBusy(true);
    try {
      await updateSupervisionSchedule({
        timezone: scheduleDraft.timezone,
        agentId: scheduleDraft.agentId,
        channel: scheduleDraft.channel,
        to: scheduleDraft.to,
        account: scheduleDraft.account,
        slots: scheduleDraft.slots.map(({ id, enabled, cron }) => ({ id, enabled, cron })),
      }, true);
      await syncNow();
      const [config] = await Promise.all([getSyncConfig(), refresh()]);
      setSyncConfig(config);
      setSyncMessage("监督日程已部署到 OpenClaw Gateway");
      setScheduleConfirmed(false);
      setScheduleDirty(false);
    } catch (reason) {
      await refresh();
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  const refreshSchedule = async () => {
    if (!syncConfig?.enabled) return;
    setSyncBusy(true);
    try {
      await refreshSupervisionSchedule();
      await syncNow();
      await refresh();
      setSyncMessage("监督日程状态已刷新");
    } catch (reason) {
      setSyncMessage(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSyncBusy(false);
    }
  };
  return (
    <section className="settings-view">
      <header className="settings-header">
        <button className="icon-button" onClick={onBack} aria-label="返回"><ArrowLeft size={18} /></button>
        <div><span className="section-kicker">本地控制 · 版本 {appVersion}</span><h1>设置</h1></div>
      </header>

      <div className="settings-accordion">
        <section className={`settings-group ${openGroup === "focus" ? "is-open" : ""}`}>
          <button className="settings-group__trigger" onClick={() => setOpenGroup((current) => current === "focus" ? undefined : "focus")} aria-expanded={openGroup === "focus"}>
            <ShieldCheck size={19} /><span><strong>专注与监督</strong><small>{supervision.title} · {dashboard.supervision.captureIntervalMinutes} 分钟检查</small></span><ChevronDown size={17} />
          </button>
          {openGroup === "focus" && <div className="settings-group__content">
            <div className="setting-row">
              <div><strong>桌宠常驻</strong><span>Codex 同规格精灵动画，随专注、暂停和监督结果切换动作</span></div>
              <button className={`switch ${petEnabled ? "is-on" : ""}`} onClick={() => void togglePet()} aria-pressed={petEnabled}><span /></button>
            </div>
            <div className="setting-row">
              <div><strong>截屏监督</strong><span>只在专注运行时工作，暂停和休息不会截屏</span></div>
              <button className={`switch ${dashboard.supervision.enabled ? "is-on" : ""}`} onClick={toggleSupervision} disabled={syncBusy} aria-pressed={dashboard.supervision.enabled}><span /></button>
            </div>
            <div className="setting-row setting-stack">
              <div><strong>检查间隔</strong><span>{interval} 分钟</span></div>
              <input type="range" min="1" max="60" step="1" value={interval} onChange={(event) => setIntervalValue(Number(event.target.value))} onPointerUp={() => void saveInterval()} onKeyUp={() => void saveInterval()} onBlur={() => void saveInterval()} aria-label="截屏间隔" />
            </div>
            <div className="setting-row">
              <div><strong>测试截屏流程</strong><span>{capturePermission === "checking" ? "正在检查系统权限" : capturePermission === "granted" ? "权限已生效；5 秒提示后截屏，图片立即删除" : "权限尚未生效；点击测试会重新检查"}</span></div>
              <div className="capture-permission-actions">
                {capturePermission === "missing" && <button className="text-button" onClick={() => void openCaptureSettings()} disabled={syncBusy || captureTestActive}>权限设置</button>}
                <button
                  className="text-button"
                  onClick={() => void runCaptureTest()}
                  disabled={syncBusy || captureTestActive}
                >{captureTestActive ? "测试中" : "测试"}</button>
              </div>
            </div>
            <div className="privacy-summary">
              {dashboard.supervision.enabled ? <Eye size={18} /> : <EyeOff size={18} />}
              <div><strong>{dashboard.supervision.lastSummary ?? "还没有监督摘要"}</strong><span>原始截屏不会保存在本地数据库中</span></div>
            </div>
            {visionConfig && <div className="vision-settings">
              <div className="section-heading settings-subheading"><div><span className="section-kicker">隐私边界</span><h2>截图分析</h2></div><Eye size={19} /></div>
          <div className="mode-segment" role="group" aria-label="截图分析方式">
            <button className={visionConfig.provider === "app-only" ? "is-active" : ""} onClick={() => setVisionConfig({ ...visionConfig, provider: "app-only", uploadScreenshots: false })}>仅应用摘要</button>
            <button
              className={visionConfig.provider === "openclaw" ? "is-active" : ""}
              onClick={() => setVisionConfig({ ...visionConfig, provider: "openclaw", uploadScreenshots: true })}
              disabled={!visionConfig.openclawConnected}
            >OpenClaw AI 分析</button>
          </div>
          {!visionConfig.openclawConnected && (
            <div className="setting-row">
              <div><strong>需要先连接 OpenClaw</strong><span>截图分析会复用已有连接，不需要单独填写图片接口或密钥</span></div>
              <button className="text-button" onClick={() => setOpenGroup("sync")}>去连接</button>
            </div>
          )}
          {visionConfig.provider === "openclaw" && (
              <div className="setting-row consent-row">
                <div><strong>允许发送截屏给 OpenClaw</strong><span>仅在专注检查时发送；分析后桌面端和 Gateway 都会删除临时图片</span></div>
                <button className={`switch ${visionConfig.uploadScreenshots ? "is-on" : ""}`} onClick={() => setVisionConfig({ ...visionConfig, uploadScreenshots: !visionConfig.uploadScreenshots })} aria-pressed={visionConfig.uploadScreenshots}><span /></button>
              </div>
          )}
          <div className="gateway-actions"><button className="text-button" onClick={saveVision} disabled={syncBusy}>保存分析设置</button></div>
            </div>}
          </div>}
        </section>

        <section className={`settings-group ${openGroup === "schedule" ? "is-open" : ""}`}>
          <button className="settings-group__trigger" onClick={() => setOpenGroup((current) => current === "schedule" ? undefined : "schedule")} aria-expanded={openGroup === "schedule"}>
            <BellRing size={19} /><span><strong>每日联系</strong><small>{scheduleDraft.slots.filter((slot) => slot.enabled).length} 个提醒 · {scheduleDraft.scheduler.available ? "已连接" : "等待连接"}</small></span><ChevronDown size={17} />
          </button>
          {openGroup === "schedule" && <div className="settings-group__content schedule-settings">
        <div className="schedule-health">
          <div>
            <strong>
              {scheduleDraft.scheduler.available
                ? scheduleDraft.scheduler.enabled === false ? "主动联系服务已关闭" : "主动联系服务已连接"
                : "尚未读取主动联系状态"}
            </strong>
            <span>
              {scheduleDraft.syncState === "pending" ? "等待同步" : scheduleDraft.syncState === "conflict" ? "需要处理同步冲突" : "提醒状态已同步"}
            </span>
          </div>
          <button
            className="icon-button"
            onClick={() => void refreshSchedule()}
            disabled={syncBusy || !syncConfig?.enabled || scheduleDirty}
            aria-label="刷新监督日程状态"
            title="刷新状态"
          >
            <RefreshCcw size={16} />
          </button>
        </div>
        <div className="schedule-slots">
          {scheduleDraft.slots.map((slot) => (
            <div className="schedule-slot" key={slot.id}>
              <button
                className={`switch ${slot.enabled ? "is-on" : ""}`}
                onClick={() => changeSchedule((current) => ({
                  ...current,
                  slots: current.slots.map((candidate) => candidate.id === slot.id
                    ? { ...candidate, enabled: !candidate.enabled }
                    : candidate),
                }))}
                aria-pressed={slot.enabled}
                aria-label={`${supervisionSlotLabel(slot.id)}${slot.enabled ? "已启用" : "已停用"}`}
              ><span /></button>
              <div className="schedule-slot-copy">
                <strong>{supervisionSlotLabel(slot.id)}</strong>
                <span className={`schedule-status status-${slot.status}`}>{scheduleStatusLabel(slot.status)}</span>
                <small>{slot.id === "companion"
                  ? petTestMessage ?? `每日随机 · 休息时也会来问候 · ${scheduleRunLabel(slot.nextRunAt)}`
                  : scheduleRunLabel(slot.nextRunAt)}</small>
              </div>
              {slot.id === "companion" ? (
                <button
                  className="text-button schedule-slot-test"
                  onClick={() => void runPetNotificationTest()}
                  disabled={petTestActive || !companionTestReady}
                  aria-label="测试随机问候人物效果"
                  title={companionTestHint}
                >{petTestActive ? "测试中" : "测试"}</button>
              ) : (
                <input
                  type="time"
                  value={cronTime(slot.cron)}
                  disabled={!slot.enabled}
                  onChange={(event) => changeSchedule((current) => ({
                    ...current,
                    slots: current.slots.map((candidate) => candidate.id === slot.id
                      ? { ...candidate, cron: cronForTime(event.target.value) }
                      : candidate),
                  }))}
                  aria-label={`${supervisionSlotLabel(slot.id)}时间`}
                />
              )}
            </div>
          ))}
        </div>
        <div className="field-pair">
          <label className="field-row">
            <span>时区</span>
            <input value={scheduleDraft.timezone} onChange={(event) => changeSchedule((current) => ({ ...current, timezone: event.target.value }))} placeholder="Asia/Shanghai" />
          </label>
          <label className="field-row">
            <span>提醒身份</span>
            <input value={scheduleDraft.agentId} onChange={(event) => changeSchedule((current) => ({ ...current, agentId: event.target.value }))} />
          </label>
        </div>
        <div className="field-pair">
          <label className="field-row">
            <span>投递渠道</span>
            <input value={scheduleDraft.channel} onChange={(event) => changeSchedule((current) => ({ ...current, channel: event.target.value }))} placeholder="last" />
          </label>
          <label className="field-row">
            <span>投递目标</span>
            <input value={scheduleDraft.to ?? ""} onChange={(event) => changeSchedule((current) => ({ ...current, to: event.target.value || undefined }))} placeholder="可选" />
          </label>
        </div>
        <label className="field-row">
          <span>投递账户</span>
          <input value={scheduleDraft.account ?? ""} onChange={(event) => changeSchedule((current) => ({ ...current, account: event.target.value || undefined }))} placeholder="多账户场景可选" />
        </label>
        <label className="schedule-confirmation">
          <input type="checkbox" checked={scheduleConfirmed} onChange={(event) => setScheduleConfirmed(event.target.checked)} />
          <span>我确认以上联系时间和消息投递位置</span>
        </label>
        <div className="gateway-actions">
          <button
            className="text-button deploy-schedule"
            onClick={() => void deploySchedule()}
            disabled={syncBusy || !syncConfig?.enabled || !scheduleConfirmed}
          >确认并部署</button>
          {!syncConfig?.enabled && <span className="inline-hint">请先在“同步与数据”中启用连接</span>}
        </div>
        {scheduleDraft.lastError && <p className="sync-message is-error">{scheduleDraft.lastError}</p>}
          </div>}
        </section>

        <section className={`settings-group ${openGroup === "data" ? "is-open" : ""}`}>
          <button className="settings-group__trigger" onClick={() => setOpenGroup((current) => current === "data" ? undefined : "data")} aria-expanded={openGroup === "data"}>
            <Database size={19} /><span><strong>目标与任务数据</strong><small>OKR {dataSources.okrMode === "local" ? "仅本地" : dataSources.okrMode === "remote" ? "飞书覆盖" : "本地 + 飞书"} · 任务 {dataSources.taskMode === "local" ? "仅本地" : dataSources.taskMode === "remote" ? "飞书覆盖" : "合并"}</small></span><ChevronDown size={17} />
          </button>
          {openGroup === "data" && <div className="settings-group__content data-source-settings">
            <div className="data-source-block">
              <div><strong>目标与关键结果</strong><span>本地目标可新增和删除；飞书目标保持只读</span></div>
              <div className="mode-segment three" role="group" aria-label="OKR 数据来源">
                <button className={dataSources.okrMode === "local" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, okrMode: "local" }); setDataSourcesDirty(true); }}>仅本地</button>
                <button className={dataSources.okrMode === "remote" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, okrMode: "remote" }); setDataSourcesDirty(true); }}>飞书覆盖</button>
                <button className={dataSources.okrMode === "merge" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, okrMode: "merge" }); setDataSourcesDirty(true); }}>合并</button>
              </div>
              <small>{dataSources.okrMode === "local" ? "只显示本地目标，可离线维护。" : dataSources.okrMode === "remote" ? "只显示飞书目标；本地目标会保留但暂时隐藏。" : "同时显示本地与飞书目标；相同 ID 以飞书为准，新建内容写入本地。"}</small>
            </div>
            <div className="data-source-block">
              <div><strong>任务</strong><span>决定任务快照由本地、飞书或两者共同组成</span></div>
              <div className="mode-segment three" role="group" aria-label="任务数据来源">
                <button className={dataSources.taskMode === "local" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, taskMode: "local" }); setDataSourcesDirty(true); }}>仅本地</button>
                <button className={dataSources.taskMode === "remote" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, taskMode: "remote" }); setDataSourcesDirty(true); }}>飞书覆盖</button>
                <button className={dataSources.taskMode === "merge" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, taskMode: "merge" }); setDataSourcesDirty(true); }}>合并</button>
              </div>
              <small>{dataSources.taskMode === "merge" ? "合并模式下，新任务写入本地；已有飞书任务仍回写飞书。" : dataSources.taskMode === "remote" ? "飞书任务成为当前真相源，本地任务保留但暂时隐藏。" : "只使用本地任务，可离线执行。"}</small>
            </div>
            {dataSources.taskMode !== "local" && <div className="setting-row">
              <div><strong>飞书任务范围</strong><span>“与我相关”包含我创建、关注或参与的任务</span></div>
              <div className="compact-choice" role="group" aria-label="飞书任务范围">
                <button className={dataSources.taskScope === "assigned" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, taskScope: "assigned" }); setDataSourcesDirty(true); }}>分配给我</button>
                <button className={dataSources.taskScope === "related" ? "is-active" : ""} onClick={() => { setDataSources({ ...dataSources, taskScope: "related" }); setDataSourcesDirty(true); }}>与我相关</button>
              </div>
            </div>}
            <div className="data-source-note">切换不会删除另一侧数据。“飞书覆盖”只改变当前显示与写入目标，恢复为“合并”后本地内容会重新出现。</div>
            <div className="gateway-actions"><button className="text-button" onClick={() => void saveDataSourceSettings()} disabled={syncBusy || !dataSourcesDirty}>保存数据源设置</button></div>
          </div>}
        </section>

        <section className={`settings-group ${openGroup === "sync" ? "is-open" : ""}`}>
          <button className="settings-group__trigger" onClick={() => setOpenGroup((current) => current === "sync" ? undefined : "sync")} aria-expanded={openGroup === "sync"}>
            <Cloud size={19} /><span><strong>同步与数据</strong><small>{dashboard.sync.conflictEvents ? `${dashboard.sync.conflictEvents} 个冲突` : dashboard.sync.pendingEvents ? `${dashboard.sync.pendingEvents} 项待同步` : "数据已同步"}</small></span><ChevronDown size={17} />
          </button>
          {openGroup === "sync" && <div className="settings-group__content">
            {syncConfig && <div className="gateway-settings">
          <div className="setting-row">
            <div><strong>连接 OpenClaw</strong><span>高级连接信息和密钥只保存在本机</span></div>
            <button
              className={`switch ${syncConfig.enabled ? "is-on" : ""}`}
              onClick={() => setSyncConfig({ ...syncConfig, enabled: !syncConfig.enabled })}
              aria-pressed={syncConfig.enabled}
            ><span /></button>
          </div>
          <label className="field-row">
            <span>Gateway URL</span>
            <input value={syncConfig.gatewayUrl} onChange={(event) => setSyncConfig({ ...syncConfig, gatewayUrl: event.target.value })} />
          </label>
          <div className="field-pair">
            <label className="field-row">
            <span>执行身份（Agent ID）</span>
              <input value={syncConfig.agentId} onChange={(event) => setSyncConfig({ ...syncConfig, agentId: event.target.value })} />
            </label>
            <label className="field-row">
              <span>设备名称</span>
              <input value={syncConfig.deviceName} onChange={(event) => setSyncConfig({ ...syncConfig, deviceName: event.target.value })} />
            </label>
          </div>
          <label className="field-row">
            <span>Gateway Token {syncConfig.hasToken && "· 已保存"}</span>
            <input
              ref={tokenInputRef}
              type="password"
              placeholder={syncConfig.tokenPreview ?? (syncConfig.hasToken ? "已安全保存在 Keychain" : "Bearer token")}
              autoComplete="new-password"
              aria-describedby="gateway-token-hint"
            />
            <small id="gateway-token-hint">
              {syncConfig.hasToken ? "显示的是安全摘要；留空保存会保持现有 Token" : "完整 Token 只会写入系统 Keychain"}
            </small>
          </label>
          <div className="gateway-actions">
            <button className="text-button" onClick={saveGateway} disabled={syncBusy}>保存</button>
            <button className="text-button" onClick={runSync} disabled={syncBusy || !syncConfig.enabled}>立即同步</button>
          </div>
            </div>}
            <div className="setting-row"><div><strong>任务来源</strong><span>桌面端保存本地缓存，不替代原始数据</span></div><span className="provider-label">{dashboard.sync.provider}</span></div>
            <div className="setting-row"><div><strong>同步队列</strong><span>{dashboard.sync.lastSyncedAt ? `最近同步 ${new Date(dashboard.sync.lastSyncedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : "尚未同步"}</span></div>{dashboard.sync.conflictEvents ? <button className="text-button conflict-action" onClick={acceptServerState} disabled={syncBusy}>采用服务端</button> : <span className="count-label">{dashboard.sync.pendingEvents}</span>}</div>
          </div>}
        </section>
      </div>
      {(syncMessage || syncConfig?.lastError) && <p className="settings-feedback" role="status" aria-live="polite">{syncMessage ?? syncConfig?.lastError}</p>}
    </section>
  );
}

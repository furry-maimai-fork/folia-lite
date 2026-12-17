import { useEffect, useRef, useState } from 'react';
import { Check, RefreshCw } from 'lucide-react';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
import type { LiteModel } from '../app/useLiteModel';
import { lanPlatformLabel, resolveLanPermissions } from '../app/lanSync';
import { useOptimisticSetting, type OptimisticSetting } from '../app/useOptimisticSetting';
import {
    lanHostClearThemeOverride,
    lanHostPairWindow,
    lanHostRevokeAll,
    lanHostRevokeClient,
    lanHostRotate,
    normalizeLanPermissions,
    openPermission,
    requestIgnoreBatteryOptimization,
    setPref,
    type LanHostClient,
    type LanHostStatusData,
    type LanPermissions,
} from '../bridge';
import { lt, ltp } from '../i18n/liteT';
import { useLanHostStatus } from './useLanHostStatus';
import LiteConfirmDialog from './LiteConfirmDialog';

// src/panel/LanHostSection.tsx
// 设置页「多端同步」里选「被控端」时显示的那一块：运行状态/设备名、二维码与 6 位码、
// 配对窗口、已配对控制端、权限方形勾选、主题覆盖恢复、Android 权限提示；设置项先乐观回显、超时回滚。
// 这个组件只在配对区打开（SettingsSection 弹层展开）且角色=被控端时挂载：
// 挂载即 lanHostPairWindow(true)，卸载 / 切角色 / 页面隐藏时关闭；lanHostStatus 也只在挂载期间轮询。

const PERMISSION_ROWS: Array<{
    key: keyof LanPermissions;
    pref: string;
    labelKey: string;
    label: string;
}> = [
    { key: 'allowTransport', pref: 'lan_allow_transport', labelKey: 'link.permTransport', label: '播放控制' },
    { key: 'allowVolume', pref: 'lan_allow_volume', labelKey: 'link.permVolume', label: '音量' },
    { key: 'allowQueue', pref: 'lan_allow_queue', labelKey: 'link.permQueue', label: '队列' },
    { key: 'allowLyrics', pref: 'lan_allow_lyrics', labelKey: 'link.permLyrics', label: '歌词回写' },
    { key: 'allowTheme', pref: 'lan_allow_theme', labelKey: 'link.permTheme', label: '主题覆盖' },
    { key: 'allowStyle', pref: 'lan_allow_style', labelKey: 'link.permStyle', label: '样式修改' },
    { key: 'allowPair', pref: 'lan_allow_pair', labelKey: 'link.permPair', label: '允许新配对' },
];

export default function LanHostSection({ model }: { model: LiteModel }) {
    const lan = model.state.lan;
    const hostService = lan?.hostService ?? null;
    const { status, supported, refresh } = useLanHostStatus(true);

    const running = status?.running ?? hostService?.running ?? false;
    const port = status?.port ?? hostService?.port ?? 0;
    const currentName = status?.name || hostService?.name || lan?.name || '';
    const code = status?.code ?? '';
    const qrDataUrl = status?.qrDataUrl ?? '';
    const addresses = status?.addresses ?? [];
    const pairBlockedUntil = status?.pairBlockedUntil ?? 0;
    const clients: LanHostClient[] = status?.clients ?? [];
    const confirmedOverride = status?.themeOverride ?? hostService?.themeOverride ?? null;

    const refreshSoon = (delay = 160) => {
        window.setTimeout(() => {
            refresh();
            model.refresh();
        }, delay);
    };
    const notifyNotApplied = (text: string) => setStatusMessage({ type: 'error', text });

    /* ---------------------------------------------------------- 权限：7 个方形勾选，逐个乐观确认 */

    const confirmedPermissions = normalizeLanPermissions(
        status?.permissions ?? hostService?.permissions ?? resolveLanPermissions(lan),
        true,
    );
    const permTimeout = () => {
        notifyNotApplied(lt('link.notApplied', '设置没有生效，已恢复原值'));
        refreshSoon(0);
    };
    const permTransportOpt = useOptimisticSetting(confirmedPermissions.allowTransport, { timeoutMs: 3200, onTimeout: permTimeout });
    const permVolumeOpt = useOptimisticSetting(confirmedPermissions.allowVolume, { timeoutMs: 3200, onTimeout: permTimeout });
    const permQueueOpt = useOptimisticSetting(confirmedPermissions.allowQueue, { timeoutMs: 3200, onTimeout: permTimeout });
    const permLyricsOpt = useOptimisticSetting(confirmedPermissions.allowLyrics, { timeoutMs: 3200, onTimeout: permTimeout });
    const permThemeOpt = useOptimisticSetting(confirmedPermissions.allowTheme, { timeoutMs: 3200, onTimeout: permTimeout });
    const permStyleOpt = useOptimisticSetting(confirmedPermissions.allowStyle, { timeoutMs: 3200, onTimeout: permTimeout });
    const permPairOpt = useOptimisticSetting(confirmedPermissions.allowPair, { timeoutMs: 3200, onTimeout: permTimeout });
    const permissionOpts: Record<keyof LanPermissions, OptimisticSetting<boolean>> = {
        allowTransport: permTransportOpt,
        allowVolume: permVolumeOpt,
        allowQueue: permQueueOpt,
        allowLyrics: permLyricsOpt,
        allowTheme: permThemeOpt,
        allowStyle: permStyleOpt,
        allowPair: permPairOpt,
    };
    const permissions: LanPermissions = {
        allowTransport: permTransportOpt.value,
        allowVolume: permVolumeOpt.value,
        allowQueue: permQueueOpt.value,
        allowLyrics: permLyricsOpt.value,
        allowTheme: permThemeOpt.value,
        allowStyle: permStyleOpt.value,
        allowPair: permPairOpt.value,
    };
    const togglePermission = (key: keyof LanPermissions, pref: string) => {
        const opt = permissionOpts[key];
        const next = !opt.value;
        opt.set(next);
        setPref(pref, next);
        refreshSoon(160);
    };

    /* ---------------------------------------------------------- 设备名：乐观保存，原生清洗后回读 */

    const nameOpt = useOptimisticSetting(currentName, {
        timeoutMs: 3600,
        onTimeout: () => {
            notifyNotApplied(lt('link.nameNotApplied', '设备名没有保存成功，已恢复'));
            refreshSoon(0);
        },
    });
    const [nameDraft, setNameDraft] = useState(currentName);
    const [nameDirty, setNameDirty] = useState(false);
    useEffect(() => {
        if (!nameDirty) setNameDraft(nameOpt.value);
    }, [nameOpt.value, nameDirty]);
    const saveName = () => {
        // 与原生一致：去掉控制字符、去首尾空白、截 32 字符。
        const next = nameDraft.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
        if (!next) {
            setNameDirty(false);
            setNameDraft(nameOpt.value);
            setStatusMessage({ type: 'error', text: lt('link.nameEmpty', '设备名不能为空') });
            return;
        }
        setNameDirty(false);
        setNameDraft(next);
        nameOpt.set(next);
        setPref('lan_device_name', next);
        refreshSoon(150);
    };
    const namePending = nameOpt.pending;

    /* ---------------------------------------------------------- 配对窗口：乐观开/关，自动开关 */

    const confirmedPairOpen = status?.pairWindowOpen ?? hostService?.pairWindowOpen ?? false;
    const pairOpt = useOptimisticSetting(confirmedPairOpen, {
        timeoutMs: 3200,
        onTimeout: () => {
            notifyNotApplied(lt('link.pairWindowFailed', '配对窗口状态没有更新，已恢复'));
            refreshSoon(0);
        },
    });
    const pairWindowOpen = pairOpt.value;
    useEffect(() => {
        let alive = true;
        const open = () => {
            if (!alive) return;
            pairOpt.set(true);
            lanHostPairWindow(true);
            window.setTimeout(() => { if (alive) refresh(); }, 180);
        };
        const close = () => {
            // 离开 / 隐藏时只发关闭，不挂 pending；回到前台会重新打开。
            pairOpt.clear();
            lanHostPairWindow(false);
        };
        open();
        const onVisibility = () => {
            if (document.visibilityState === 'hidden') close();
            else open();
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            alive = false;
            document.removeEventListener('visibilitychange', onVisibility);
            // 切角色 / 关弹层 / 卸载：关掉配对窗口，已配对控制端不受影响。
            close();
        };
        // 只在挂载/卸载时开关；状态刷新由 useLanHostStatus 负责。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const togglePairWindow = () => {
        const next = !pairOpt.value;
        pairOpt.set(next);
        lanHostPairWindow(next);
        refreshSoon(180);
    };
    const rotateCode = () => {
        lanHostRotate();
        refreshSoon(160);
    };

    /* ---------------------------------------------------------- 客户端：移除/清空先隐藏，失败回滚 */

    const [removingClients, setRemovingClients] = useState<Record<string, true>>({});
    const [clearingPairs, setClearingPairs] = useState(false);
    // 移除/清空先弹应用内确认框（不再用 window.confirm 原生框）。
    const [confirmAction, setConfirmAction] = useState<null | { kind: 'remove'; client: LanHostClient } | { kind: 'clear' }>(null);
    const clientTimersRef = useRef<Record<string, number>>({});
    const clearAllTimerRef = useRef<number | null>(null);
    const visibleClients = clearingPairs ? [] : clients.filter(client => !removingClients[client.id]);
    const visibleOnline = visibleClients.filter(client => client.online).length;

    useEffect(() => {
        // 原生回读：已消失的客户端确认移除；清空后列表为空确认清空。
        const ids = new Set(clients.map(client => client.id));
        setRemovingClients(previous => {
            const keys = Object.keys(previous);
            if (!keys.length) return previous;
            let changed = false;
            const next = { ...previous };
            for (const id of keys) {
                if (!ids.has(id)) {
                    changed = true;
                    delete next[id];
                    if (clientTimersRef.current[id] !== undefined) {
                        window.clearTimeout(clientTimersRef.current[id]);
                        delete clientTimersRef.current[id];
                    }
                }
            }
            return changed ? next : previous;
        });
        if (clearingPairs && clients.length === 0) {
            if (clearAllTimerRef.current !== null) {
                window.clearTimeout(clearAllTimerRef.current);
                clearAllTimerRef.current = null;
            }
            setClearingPairs(false);
            setStatusMessage({ type: 'success', text: lt('link.clearPairDone', '已清空配对') });
        }
    }, [clients, clearingPairs]);

    const removeClient = (client: LanHostClient) => {
        setRemovingClients(previous => ({ ...previous, [client.id]: true }));
        lanHostRevokeClient(client.id);
        refreshSoon(160);
        if (clientTimersRef.current[client.id] !== undefined) window.clearTimeout(clientTimersRef.current[client.id]);
        clientTimersRef.current[client.id] = window.setTimeout(() => {
            delete clientTimersRef.current[client.id];
            setRemovingClients(previous => {
                if (!previous[client.id]) return previous;
                const next = { ...previous };
                delete next[client.id];
                return next;
            });
            notifyNotApplied(lt('link.removeFailed', '移除没有生效，已恢复'));
            refreshSoon(0);
        }, 3200);
    };
    const clearPairings = () => {
        setClearingPairs(true);
        setRemovingClients({});
        lanHostRevokeAll();
        refreshSoon(180);
        if (clearAllTimerRef.current !== null) window.clearTimeout(clearAllTimerRef.current);
        clearAllTimerRef.current = window.setTimeout(() => {
            clearAllTimerRef.current = null;
            setClearingPairs(false);
            notifyNotApplied(lt('link.clearFailed', '清空配对没有生效，已恢复'));
            refreshSoon(0);
        }, 3400);
    };

    /* ---------------------------------------------------------- 恢复本机主题：先隐藏覆盖提示，失败回滚 */

    const [restorePending, setRestorePending] = useState(false);
    const restoreTimerRef = useRef<number | null>(null);
    const confirmedOverrideRef = useRef(confirmedOverride);
    confirmedOverrideRef.current = confirmedOverride;
    useEffect(() => {
        if (!restorePending || confirmedOverride) return;
        // 原生已清掉覆盖：确认恢复。
        if (restoreTimerRef.current !== null) {
            window.clearTimeout(restoreTimerRef.current);
            restoreTimerRef.current = null;
        }
        setRestorePending(false);
        setStatusMessage({ type: 'success', text: lt('link.restoreThemeDone', '已恢复本机主题') });
    }, [confirmedOverride, restorePending]);
    const restoreTheme = () => {
        if (restorePending) return;
        setRestorePending(true);
        lanHostClearThemeOverride();
        refreshSoon(160);
        if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
        restoreTimerRef.current = window.setTimeout(() => {
            restoreTimerRef.current = null;
            if (!confirmedOverrideRef.current) return;
            setRestorePending(false);
            notifyNotApplied(lt('link.restoreThemeFailed', '恢复本机主题没有生效，已恢复'));
            refreshSoon(0);
        }, 3200);
    };
    const showOverride = Boolean(confirmedOverride) && !restorePending;

    useEffect(() => () => {
        // 卸载清理本地计时器（乐观 hook 自己的计时器由 hook 清理）。
        for (const timer of Object.values(clientTimersRef.current)) window.clearTimeout(timer);
        clientTimersRef.current = {};
        if (clearAllTimerRef.current !== null) window.clearTimeout(clearAllTimerRef.current);
        if (restoreTimerRef.current !== null) window.clearTimeout(restoreTimerRef.current);
    }, []);

    const pairBlockedSeconds = pairBlockedUntil > 0
        ? Math.max(0, Math.ceil((pairBlockedUntil - Date.now()) / 1000))
        : 0;
    const codeMinutes = status?.codeExpiresInMs ? Math.max(0, Math.ceil(status.codeExpiresInMs / 60000)) : 0;
    const notificationGranted = Boolean(model.state.notificationAccess);
    const batteryIgnored = Boolean(model.state.batteryOptimizationIgnored);


    return (
        <>
            <PanelRow
                label={lt('link.hostStatus', '被控端状态')}
                hint={running
                    ? ltp('link.hostRunningHint', '服务已开启 · 端口 {{port}}', { port: port || '—' })
                    : lt('link.hostStoppedHint', '被控端服务未运行；检查总开关和角色')}
            >
                <span className={`rounded-lg px-2 py-1 text-[10px] ${running ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]' : 'bg-[var(--st-fill)] text-[color:var(--st-t3)]'}`}>
                    {running ? lt('link.hostRunning', '运行中') : lt('link.hostStopped', '未运行')}
                </span>
            </PanelRow>

            {!supported && (
                <div className="mx-1 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                    {lt('link.hostNeedsUpdate', '当前原生版本不支持被控端设置，请更新 Lite')}
                    <br />
                    {lt('link.hostOldHint', '这里只显示运行状态；二维码、配对码与权限需要更新原生版本')}
                </div>
            )}

            {addresses.length > 0 && (
                <PanelRow label={lt('link.hostAddresses', '局域网地址')} hint={lt('link.hostAddressesHint', '控制端扫描或手动连接这些地址')}>
                    <span className="max-w-[220px] truncate rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] tracking-wide text-[color:var(--st-t2)]">
                        {addresses.join(' / ')}
                    </span>
                </PanelRow>
            )}

            {supported && (
                <>
                    <PanelRow
                        label={lt('link.deviceName', '设备名称')}
                        hint={namePending
                            ? lt('link.saving', '保存中…')
                            : lt('link.deviceNameHint', '控制端上显示的名称，最多 32 个字符')}
                    >
                        <input
                            value={nameDraft}
                            maxLength={32}
                            onChange={event => {
                                setNameDraft(event.target.value.slice(0, 32));
                                setNameDirty(true);
                            }}
                            onKeyDown={event => {
                                if (event.key === 'Enter') saveName();
                            }}
                            placeholder={lt('link.deviceNamePlaceholder', '例如：客厅手机')}
                            className="h-8 w-[150px] rounded-lg border border-[var(--st-line)] bg-transparent px-2 text-[12px] text-[color:var(--st-t1)] outline-none"
                        />
                        <button
                            type="button"
                            disabled={!nameDirty}
                            onClick={saveName}
                            className="ml-2 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] disabled:opacity-40"
                        >
                            {lt('link.save', '保存')}
                        </button>
                    </PanelRow>

                    <PanelRow
                        label={lt('link.qrTitle', '配对二维码')}
                        hint={lt('link.qrHint', '控制端扫描或从相册选这张二维码即可连接')}
                    >
                        <div className="flex items-center gap-2">
                            {qrDataUrl ? (
                                <img
                                    src={qrDataUrl}
                                    alt={lt('link.qrTitle', '配对二维码')}
                                    className="h-[132px] w-[132px] rounded-xl bg-white object-contain p-1"
                                />
                            ) : (
                                <div className="grid h-[132px] w-[132px] place-items-center rounded-xl bg-[var(--st-fill)] px-2 text-center text-[10px] leading-4 text-[color:var(--st-t3)]">
                                    {running
                                        ? lt('link.qrPending', '二维码生成中…')
                                        : lt('link.hostStopped', '未运行')}
                                </div>
                            )}
                            <button
                                type="button"
                                onClick={rotateCode}
                                aria-label={lt('link.rotate', '刷新')}
                                title={lt('link.rotate', '刷新')}
                                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--st-fill2)] text-[color:var(--st-t2)] hover:text-[color:var(--st-t1)]"
                            >
                                <RefreshCw size={14} />
                            </button>
                        </div>
                    </PanelRow>

                    <PanelRow
                        label={lt('link.pairCode', '配对码')}
                        hint={code
                            ? (codeMinutes > 0
                                ? ltp('link.codeHint', '6 位配对码，约 {{minutes}} 分钟内有效', { minutes: codeMinutes })
                                : lt('link.codeExpired', '配对码已过期，点「刷新」换一个'))
                            : lt('link.codeHintNoExpiry', '6 位配对码，输入后即可连接')}
                    >
                        <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-[var(--st-fill2)] px-3 py-1.5 font-mono text-[18px] tracking-[0.35em] text-[color:var(--st-t1)]">
                                {code || '------'}
                            </span>
                            <button
                                type="button"
                                onClick={rotateCode}
                                aria-label={lt('link.rotate', '刷新')}
                                className="rounded-lg p-1.5 text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                            >
                                <RefreshCw size={14} />
                            </button>
                        </div>
                    </PanelRow>

                    <PanelRow
                        label={lt('link.pairWindow', '允许新设备配对')}
                        hint={pairOpt.pending
                            ? lt('link.pairWindowPending', '正在更新配对窗口…')
                            : pairWindowOpen
                                ? lt('link.pairWindowHintOpen', '离开此页面或切到后台后自动关闭；已配对的控制端不受影响')
                                : lt('link.pairWindowHintClosed', '进入此页面时自动开启；也可手动开启')}
                    >
                        <div className="flex items-center gap-2">
                            <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                {pairWindowOpen
                                    ? lt('link.pairWindowOpen', '配对窗口已开启')
                                    : lt('link.pairWindowClosed', '配对窗口已关闭')}
                            </span>
                            <button
                                type="button"
                                onClick={togglePairWindow}
                                aria-busy={pairOpt.pending || undefined}
                                className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] hover:text-[color:var(--st-t1)]"
                            >
                                {pairWindowOpen ? lt('link.close', '关闭') : lt('link.open', '开启')}
                            </button>
                        </div>
                    </PanelRow>
                    {pairBlockedSeconds > 0 && (
                        <div className="mx-1 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-amber-500/90">
                            {ltp('link.pairBlocked', '尝试次数过多，请 {{seconds}} 秒后再试', { seconds: pairBlockedSeconds })}
                        </div>
                    )}

                    <PanelRow
                        label={lt('link.clients', '已配对的控制端')}
                        hint={clearingPairs
                            ? lt('link.clearPairPending', '正在清空配对…')
                            : visibleClients.length
                                ? ltp('link.clientsHint', '共 {{count}} 台，在线 {{online}} 台', { count: visibleClients.length, online: visibleOnline })
                                : lt('link.noClients', '还没有已配对的控制端')}
                    >
                        <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                            {visibleOnline}/{visibleClients.length}
                        </span>
                    </PanelRow>
                    {visibleClients.length > 0 && (
                        <div className="mx-1 mb-1 overflow-hidden rounded-xl bg-[var(--st-fill)]">
                            {visibleClients.map(client => (
                                <div key={client.id} className="flex items-center gap-2 border-b border-[var(--st-line)] px-3 py-2 last:border-b-0">
                                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${client.online ? 'bg-emerald-400' : 'bg-[var(--st-track)]'}`} />
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-[11px] text-[color:var(--st-t1)]">
                                            {client.name || client.id}
                                        </div>
                                        <div className="mt-0.5 flex items-center gap-1.5 text-[9px] text-[color:var(--st-t3)]">
                                            <span>{lanPlatformLabel(client.platform) || '—'}</span>
                                            <span>·</span>
                                            <span>{client.online ? lt('link.online', '在线') : lt('link.offline', '离线')}</span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setConfirmAction({ kind: 'remove', client })}
                                        className="shrink-0 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] hover:text-[color:var(--st-t1)]"
                                    >
                                        {lt('link.remove', '移除')}
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}
                    {visibleClients.length > 0 && (
                        <PanelRow
                            label={lt('link.clearPair', '清空配对')}
                            hint={lt('link.clearPairHint', '移除全部已配对的控制端，需要重新扫码配对')}
                        >
                            <button
                                type="button"
                                disabled={clearingPairs}
                                onClick={() => setConfirmAction({ kind: 'clear' })}
                                className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-rose-400/90 hover:bg-[var(--st-fill)] disabled:opacity-50"
                            >
                                {clearingPairs ? lt('link.clearPairPending', '正在清空配对…') : lt('link.clearPair', '清空配对')}
                            </button>
                        </PanelRow>
                    )}

                    <PanelRow
                        label={lt('link.themeOverride', '控制端主题覆盖')}
                        hint={showOverride && confirmedOverride
                            ? ltp('link.themeOverrideHint', '控制端「{{name}}」正在覆盖主题', {
                                name: confirmedOverride.name || lt('link.themeOverrideGeneric', '控制端主题'),
                            })
                            : restorePending
                                ? lt('link.restoreThemePending', '正在恢复本机主题…')
                                : lt('link.themeOverrideNone', '未被控制端覆盖')}
                    >
                        {showOverride ? (
                            <button
                                type="button"
                                onClick={restoreTheme}
                                className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill)]"
                            >
                                {lt('link.restoreTheme', '恢复本机主题')}
                            </button>
                        ) : (
                            <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t3)]">
                                {restorePending ? lt('link.restoreThemePending', '正在恢复本机主题…') : lt('link.localTheme', '本机主题')}
                            </span>
                        )}
                    </PanelRow>
                </>
            )}

            <PanelRow
                label={lt('link.permissionsTitle', '被控端权限')}
                hint={lt('link.permissionsHostHint', '只允许控制端修改已开启的项目；关闭后立即生效')}
            >
                <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                    {Object.values(permissions).filter(Boolean).length}/{PERMISSION_ROWS.length}
                </span>
            </PanelRow>
            {/* 和「强制横屏 → 用到」同款的紧凑勾选块：整颗可点，选中填主题色；点一下即回显，原生回读确认，超时回滚。 */}
            <div className="mx-1 mb-2 flex flex-wrap gap-1.5 px-2" data-lite-perm-group="editable">
                {PERMISSION_ROWS.map(row => {
                    const opt = permissionOpts[row.key];
                    const selected = permissions[row.key];
                    return (
                        <button
                            key={row.key}
                            type="button"
                            role="checkbox"
                            aria-checked={selected}
                            aria-busy={opt.pending || undefined}
                            data-lite-perm={row.key}
                            data-lite-check={'lan-perm-' + row.key}
                            onClick={() => togglePermission(row.key, row.pref)}
                            className={
                                'rounded-lg px-2.5 py-1.5 text-[11px] transition-colors '
                                + (selected
                                    ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                    : 'bg-[var(--st-fill)] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]')
                                + (opt.pending ? ' opacity-70' : '')
                            }
                        >
                            {lt(row.labelKey, row.label)}
                        </button>
                    );
                })}
            </div>

            <PanelRow
                label={lt('link.tips', '使用提示')}
                hint={lt('link.tipsHint', '被控端要在后台稳定工作，请检查这些系统权限')}
            >
                <span className="inline-flex items-center gap-1 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                    <Check size={11} /> {lt('link.tipsCount', '4 项')}
                </span>
            </PanelRow>

            <PanelRow
                label={lt('link.tipNotification', '通知使用权')}
                hint={lt('link.tipNotificationHint', '允许 Lite 读取系统媒体通知，被控端才能显示并控制播放')}
            >
                {notificationGranted ? (
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {lt('link.granted', '已授权')}
                    </span>
                ) : (
                    <button
                        type="button"
                        onClick={() => openPermission('notification')}
                        className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill)]"
                    >
                        {lt('link.grant', '去授权')}
                    </button>
                )}
            </PanelRow>

            <PanelRow
                label={lt('link.tipForeground', '前台服务通知')}
                hint={lt('link.tipForegroundHint', 'Android 13+ 请在系统设置中允许 Lite 发送通知，避免被控端服务通知被隐藏')}
            >
                <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                    {lt('link.tipForegroundBadge', '系统设置')}
                </span>
            </PanelRow>

            <PanelRow
                label={lt('link.tipBattery', '电池优化')}
                hint={lt('link.tipBatteryHint', '把 Lite 加入电池优化白名单，避免锁屏后后台被系统回收')}
            >
                {batteryIgnored ? (
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {lt('link.granted', '已授权')}
                    </span>
                ) : (
                    <button
                        type="button"
                        onClick={() => requestIgnoreBatteryOptimization()}
                        className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill)]"
                    >
                        {lt('link.grantBattery', '忽略电池优化')}
                    </button>
                )}
            </PanelRow>

            <PanelRow
                label={lt('link.tipWifi', '同一 Wi-Fi')}
                hint={lt('link.tipWifiHint', '控制端与被控端需在同一局域网；访客网络或 AP 隔离会阻止发现和连接')}
            >
                <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                    {lt('link.tipWifiBadge', '局域网')}
                </span>
            </PanelRow>
            {/* Android 17+ 本地网络权限：等系统正式要求后再在原生侧声明/请求，这里只给提示，不主动请求。 */}

            {confirmAction?.kind === 'remove' && (
                <LiteConfirmDialog
                    title={lt('link.removeTitle', '移除控制端')}
                    body={ltp('link.removeConfirm', '移除控制端「{{name}}」？移除后需要重新配对。', { name: confirmAction.client.name || confirmAction.client.id })}
                    confirmLabel={lt('link.removeConfirmBtn', '确认移除')}
                    cancelLabel={lt('link.cancel', '取消')}
                    confirmKind="remove"
                    onCancel={() => setConfirmAction(null)}
                    onConfirm={() => {
                        const target = confirmAction.client;
                        setConfirmAction(null);
                        removeClient(target);
                    }}
                />
            )}
            {confirmAction?.kind === 'clear' && (
                <LiteConfirmDialog
                    title={lt('link.clearPairTitle', '清空配对')}
                    body={lt('link.clearPairConfirm', '清空全部已配对的控制端？它们需要重新配对。')}
                    confirmLabel={lt('link.clearPairConfirmBtn', '确认清空')}
                    cancelLabel={lt('link.cancel', '取消')}
                    confirmKind="clear"
                    onCancel={() => setConfirmAction(null)}
                    onConfirm={() => {
                        setConfirmAction(null);
                        clearPairings();
                    }}
                />
            )}
        </>
    );
}

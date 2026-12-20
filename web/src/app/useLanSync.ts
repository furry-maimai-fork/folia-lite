import { useCallback, useEffect, useMemo, useRef } from 'react';
import i18n from 'i18next';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import {
    VISUALIZER_REGISTRY,
    getVisualizerModeLabel,
    hasVisualizerMode,
} from '@/components/visualizer/registry';
import {
    VISUALIZER_BACKGROUND_REGISTRY,
    getVisualizerBackgroundModeLabel,
    hasVisualizerBackgroundMode,
} from '@/components/visualizer/backgrounds/registry';
import { collectVisualizerTunings, getVisualizerTuning } from '@/components/visualizer/tuningRegistry';
import { resolveVisualizerBackgroundMode } from '@/stores/visualizerSettingsPersistence';
import { readStoredAnimationIntensity } from '@/services/themePreferences';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
import type { Theme, VisualizerBackgroundMode, VisualizerMode } from '@/types';
import { lt, ltp } from '../i18n/liteT';
import {
    hasLanHostProxy,
    hasStyleSync,
    lanApplyStyle,
    lanHostAck,
    lanHostCommands,
    lanHostPush,
    styleSyncHello,
    styleSyncReport,
    type LanHostCommand,
    type LanState,
    type LanStyleItem,
    type LanStylePatch,
    type LanStyles,
} from '../bridge';
import {
    flatThemeFromLocal,
    isLanHostActive,
    isLanStyleFollowActive,
    normalizeLanIntensity,
    resolveLanPermissions,
    resolveLanRole,
    type LanStyleIntensity,
} from './lanSync';

// src/app/useLanSync.ts
//
// 多端同步（v2）的样式/主题副作用：
//   · 控制端接受样式时：保存本机样式快照 → 应用被控端 styles → 本机改动防抖回传 applyStyle（有权限）或回弹；
//     关闭接受 / 断开 / 切角色时恢复快照。远程样式只在 styleRev/内容变化时应用，避免轮询把本机改动按回去。
//   · 被控端（仅主界面）：Web 宿主代理把本机样式目录/当前值/主题节流推给原生 lanHostPush，
//     轮询 lanHostCommands 并应用 setStyle/setBackground/setIntensity/setTuning/resetStyle/applyStyle，再 ack。
//     应用命令和本机 store 订阅之间靠「应用后重算基线」隔离，不会形成回环。
//
// 样式快照存档键：lite_lan_style_snapshot_v1（跨页面共享；仅控制端接受样式期间有意义）。

const STYLE_SNAPSHOT_KEY = 'lite_lan_style_snapshot_v1';
const HOST_PUSH_THROTTLE_MS = 300;
const HOST_POLL_MS = 300;
const LOCAL_DEBOUNCE_MS = 220;
const APPLY_ACK_TIMEOUT_MS = 2200;
const SUPPRESS_LOCAL_MS = 90;

// task-10 原生 StyleSync：应用原生样式后的静默窗口、用户改动上报防抖、应用后回传实际快照的延迟。
const STYLE_SYNC_APPLY_SUPPRESS_MS = 250;
const STYLE_SYNC_LOCAL_DEBOUNCE_MS = 150;
const STYLE_SYNC_APPLIED_REPORT_MS = 110;

type ChangeIntensity = (value: LanStyleIntensity) => void;

type StyleSnapshot = {
    mode: string;
    background: string;
    intensity: LanStyleIntensity;
    tuning: Record<string, unknown>;
};

type ApplyStyleInput = {
    mode?: string;
    background?: string;
    intensity?: string;
    tuningValues?: Record<string, unknown>;
    /** setTuning 用：只允许作用在这个模式上（模式不匹配就整条忽略）。 */
    requireMode?: string;
};

type ApplyStyleResult = {
    skippedMode: boolean;
    skippedBackground: boolean;
    skippedTuning: string[];
};

const cloneJson = <T,>(value: T): T => {
    try {
        return JSON.parse(JSON.stringify(value)) as T;
    } catch {
        return value;
    }
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> => (
    Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const asTuningRecord = (value: unknown): Record<string, unknown> => {
    if (!isPlainRecord(value)) return {};
    try {
        return cloneJson(value);
    } catch {
        return {};
    }
};

const snapshotKey = (snapshot: StyleSnapshot): string => JSON.stringify([
    snapshot.mode,
    snapshot.background,
    snapshot.intensity,
    snapshot.tuning,
]);

/** 当前 store + 已存强度 + 当前模式的完整参数；本机改动检测、快照、回传 diff 都以它为准。 */
const readStoreSnapshot = (intensity?: string): StyleSnapshot => {
    const store = useVisualizerSettingsStore.getState();
    const mode = store.visualizerMode;
    const adapter = getVisualizerTuning(mode);
    let tuning: Record<string, unknown> = {};
    if (adapter) {
        try {
            tuning = asTuningRecord(adapter.read(collectVisualizerTunings(store)));
        } catch {
            tuning = {};
        }
    }
    return {
        mode,
        background: resolveVisualizerBackgroundMode(store.visualizerBackgroundMode, mode),
        intensity: normalizeLanIntensity(intensity ?? readStoredAnimationIntensity()),
        tuning,
    };
};

const readStoredSnapshot = (): StyleSnapshot | null => {
    try {
        const raw = window.localStorage.getItem(STYLE_SNAPSHOT_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { v?: number; mode?: unknown; background?: unknown; intensity?: unknown; tuning?: unknown };
        if (!parsed || typeof parsed.mode !== 'string' || !parsed.mode) return null;
        return {
            mode: parsed.mode,
            background: typeof parsed.background === 'string' ? parsed.background : '',
            intensity: normalizeLanIntensity(parsed.intensity),
            tuning: asTuningRecord(parsed.tuning),
        };
    } catch {
        return null;
    }
};

const writeStoredSnapshot = (snapshot: StyleSnapshot) => {
    try {
        window.localStorage.setItem(STYLE_SNAPSHOT_KEY, JSON.stringify({ v: 1, ...snapshot }));
    } catch {
        // 存不下就只影响「关闭接受后恢复本机样式」，不阻断同步。
    }
};

/**
 * 把一份样式应用到本机 store。远端/快照/命令共用：
 *   · 模式/背景/强度只在本机认识时应用，未知项跳过并记录；
 *   · 参数只写进本机当前模式（且只写默认值里存在的键），避免把远端新参数或别的模式参数塞坏本机；
 *   · 远端模式本机没有时，不把它的参数套到本机样式上（整块跳过参数）。
 */
const applyStyleToStore = (input: ApplyStyleInput, changeIntensity: ChangeIntensity): ApplyStyleResult => {
    const result: ApplyStyleResult = { skippedMode: false, skippedBackground: false, skippedTuning: [] };
    const mode = typeof input.mode === 'string' ? input.mode : '';
    if (mode) {
        if (hasVisualizerMode(mode)) {
            const store = useVisualizerSettingsStore.getState();
            // 样式同步（含原生随机广播）改的是当前画面，不是用户手动选了样式；不能把每首随机关掉。
            if (store.visualizerMode !== mode) store.handleSetVisualizerMode(mode as VisualizerMode, { notify: false, preserveRandom: true });
        } else {
            result.skippedMode = true;
        }
    }
    const background = typeof input.background === 'string' ? input.background : '';
    if (background) {
        if (hasVisualizerBackgroundMode(background)) {
            const store = useVisualizerSettingsStore.getState();
            const current = resolveVisualizerBackgroundMode(store.visualizerBackgroundMode, store.visualizerMode);
            if (current !== background) store.handleSetVisualizerBackgroundMode(background as VisualizerBackgroundMode);
        } else {
            result.skippedBackground = true;
        }
    }
    if (typeof input.intensity === 'string' && input.intensity) {
        const next = normalizeLanIntensity(input.intensity);
        if (readStoredAnimationIntensity() !== next) changeIntensity(next);
    }
    const tuningValues = input.tuningValues;
    if (isPlainRecord(tuningValues) && Object.keys(tuningValues).length) {
        const store = useVisualizerSettingsStore.getState();
        const currentMode = store.visualizerMode;
        if (input.requireMode && input.requireMode !== currentMode) return result;
        // 远端模式本机没有，或命令指定的模式与当前模式对不上：不把参数套到本机样式上。
        const modeMatches = !mode || mode === currentMode;
        const targetMode = input.requireMode ?? currentMode;
        if (!result.skippedMode && modeMatches && targetMode === currentMode) {
            const adapter = getVisualizerTuning(targetMode);
            if (adapter) {
                const defaults = isPlainRecord(adapter.defaults) ? adapter.defaults as Record<string, unknown> : {};
                const patch: Record<string, unknown> = {};
                for (const [key, value] of Object.entries(tuningValues)) {
                    if (Object.prototype.hasOwnProperty.call(defaults, key)) patch[key] = value;
                    else result.skippedTuning.push(key);
                }
                if (Object.keys(patch).length) {
                    const setter = (useVisualizerSettingsStore.getState() as unknown as Record<string, unknown>)[adapter.settingsSetterKey];
                    if (typeof setter === 'function') (setter as (value: object) => void)(patch);
                }
            } else {
                result.skippedTuning.push(...Object.keys(tuningValues));
            }
        } else if (!result.skippedMode && !modeMatches) {
            result.skippedTuning.push(...Object.keys(tuningValues));
        }
    }
    return result;
};

/** 本机相对基线变了什么；只带真的变了的字段（模式变了就只带模式/背景/强度，不搬旧模式的参数）。 */
const computeStyleDiff = (base: StyleSnapshot | null, current: StyleSnapshot): LanStylePatch => {
    const diff: LanStylePatch = {};
    if (!base) {
        diff.mode = current.mode;
        diff.background = current.background;
        diff.intensity = current.intensity;
        return diff;
    }
    if (base.mode !== current.mode) {
        diff.mode = current.mode;
        if (base.background !== current.background) diff.background = current.background;
        if (base.intensity !== current.intensity) diff.intensity = current.intensity;
        return diff;
    }
    if (base.background !== current.background) diff.background = current.background;
    if (base.intensity !== current.intensity) diff.intensity = current.intensity;
    const tuning: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(current.tuning)) {
        if (JSON.stringify(base.tuning[key]) !== JSON.stringify(value)) tuning[key] = value;
    }
    if (Object.keys(tuning).length) diff.tuning = tuning;
    return diff;
};

/** 本机样式是否已经等于远端样式（忽略本机没有的远端模式/参数，避免永远对不上导致反复回弹）。 */
const localMatchesRemote = (remote: LanStyles | null | undefined, local: StyleSnapshot): boolean => {
    if (!remote) return false;
    const remoteMode = typeof remote.mode === 'string' ? remote.mode : '';
    if (remoteMode && hasVisualizerMode(remoteMode) && local.mode !== remoteMode) return false;
    const remoteBackground = typeof remote.background === 'string' ? remote.background : '';
    if (remoteBackground && hasVisualizerBackgroundMode(remoteBackground) && local.background !== remoteBackground) return false;
    if (remote.intensity === 'calm' || remote.intensity === 'normal' || remote.intensity === 'chaotic') {
        if (local.intensity !== remote.intensity) return false;
    }
    const remoteTuning = remote.tuningValues;
    if (isPlainRecord(remoteTuning) && Object.keys(remoteTuning).length) {
        const adapter = getVisualizerTuning(local.mode);
        if (adapter) {
            const defaults = isPlainRecord(adapter.defaults) ? adapter.defaults as Record<string, unknown> : {};
            for (const [key, value] of Object.entries(remoteTuning)) {
                if (Object.prototype.hasOwnProperty.call(defaults, key)
                    && JSON.stringify(local.tuning[key]) !== JSON.stringify(value)) return false;
            }
        }
    }
    return true;
};

/* ------------------------------------------------------------------ 被控端宿主代理 */

const translateKey = (key: string): string => {
    const value = i18n.t(key);
    return typeof value === 'string' ? value : key;
};

/** 被控端当前的样式目录 + 当前值；目录来自 VISUALIZER_REGISTRY / 背景注册表（含已挂载的模组/视频背景）。 */
const buildHostStyles = (): LanStyles => {
    const store = useVisualizerSettingsStore.getState();
    const bundle = collectVisualizerTunings(store);
    const mode = store.visualizerMode;
    const adapter = getVisualizerTuning(mode);
    let tuningValues: Record<string, unknown> = {};
    if (adapter) {
        try {
            tuningValues = asTuningRecord(adapter.read(bundle));
        } catch {
            tuningValues = {};
        }
    }
    const modes: LanStyleItem[] = VISUALIZER_REGISTRY.map(entry => {
        const kind: LanStyleItem['kind'] = String(entry.mode).startsWith('mod:') ? 'mod' : 'builtin';
        const item: LanStyleItem = {
            id: entry.mode,
            label: getVisualizerModeLabel(entry.mode, translateKey),
            kind,
        };
        if (kind === 'builtin') {
            const entryAdapter = getVisualizerTuning(entry.mode);
            let tuningCount = 0;
            if (entryAdapter) {
                try {
                    const value = entryAdapter.read(bundle);
                    tuningCount = isPlainRecord(value) ? Object.keys(value).length : 0;
                } catch {
                    tuningCount = 0;
                }
            }
            item.tunable = tuningCount > 0;
            item.tuningCount = tuningCount;
        }
        return item;
    });
    const backgrounds: LanStyleItem[] = VISUALIZER_BACKGROUND_REGISTRY.map(entry => ({
        id: entry.mode,
        label: getVisualizerBackgroundModeLabel(entry.mode, translateKey),
        kind: String(entry.mode).startsWith('mod:') ? 'mod' : 'builtin',
    }));
    return {
        mode,
        modes,
        background: resolveVisualizerBackgroundMode(store.visualizerBackgroundMode, mode),
        backgrounds,
        intensity: readStoredAnimationIntensity(),
        tuningValues,
    };
};

/** 应用一条被控端命令（PC 协议的 cmd/value 形状）；未知/不支持的字段忽略，不抛错。 */
const applyHostCommand = (command: LanHostCommand, changeIntensity: ChangeIntensity): void => {
    const value = command.value;
    switch (command.cmd) {
        case 'setStyle':
            if (typeof value === 'string') applyStyleToStore({ mode: value }, changeIntensity);
            break;
        case 'setBackground':
            if (typeof value === 'string') applyStyleToStore({ background: value }, changeIntensity);
            break;
        case 'setIntensity':
            if (typeof value === 'string') applyStyleToStore({ intensity: value }, changeIntensity);
            break;
        case 'setTuning': {
            const payload = isPlainRecord(value) ? value : null;
            const mode = payload && typeof payload.mode === 'string' ? payload.mode : '';
            const patch = payload ? asTuningRecord(payload.patch) : {};
            if (mode && Object.keys(patch).length) {
                applyStyleToStore({ tuningValues: patch, requireMode: mode }, changeIntensity);
            }
            break;
        }
        case 'resetStyle': {
            // 当前内置样式参数回默认 + 强度回「标准」；背景与随机池不动（与 PC 端 resetStyle 对齐）。
            const store = useVisualizerSettingsStore.getState() as unknown as Record<string, unknown>;
            const currentMode = useVisualizerSettingsStore.getState().visualizerMode;
            const adapter = getVisualizerTuning(currentMode);
            if (adapter) {
                const resetter = adapter.settingsResetterKey ? store[adapter.settingsResetterKey] : null;
                if (typeof resetter === 'function') {
                    (resetter as () => void)();
                } else {
                    const setter = store[adapter.settingsSetterKey];
                    if (typeof setter === 'function' && isPlainRecord(adapter.defaults)) {
                        (setter as (value: object) => void)(adapter.defaults);
                    }
                }
            }
            if (readStoredAnimationIntensity() !== 'normal') changeIntensity('normal');
            break;
        }
        case 'applyStyle': {
            const payload = isPlainRecord(value) ? value : null;
            if (!payload) break;
            applyStyleToStore({
                mode: typeof payload.mode === 'string' ? payload.mode : undefined,
                background: typeof payload.background === 'string' ? payload.background : undefined,
                intensity: typeof payload.intensity === 'string' ? payload.intensity : undefined,
                tuningValues: isPlainRecord(payload.tuning) ? payload.tuning : undefined,
            }, changeIntensity);
            break;
        }
        default:
            break;
    }
};

/**
 * 只有主界面跑宿主代理：悬浮窗/锁屏/妙控窗/歌词匹配各自是独立 WebView，不能一起抢命令队列。
 * Android 主界面地址是 index.html?page=wall 或 ?page=stage（起始页），所以只排除 page=remote，
 * wall/stage 都算主界面（与 spectrum.ts 的 isMainPage 判断一致）。
 */
const isMainLitePage = (): boolean => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.get('mode') !== 'overlay'
        && params.get('lock') !== '1'
        && params.get('page') !== 'remote'
        && !params.get('match');
};

export type LanSyncOptions = {
    lan: LanState | undefined | null;
    /** 当前生效的动画强度（来自主题控制器；变化会触发本机快照重算）。 */
    animationIntensity: string;
    changeAnimationIntensity: (value: string) => void;
    /** 不含远端覆盖/跟随的本机主题（被控端推送 / 控制端“覆盖被控端”用）。 */
    localTheme: Theme;
    /** 是否允许在该页面运行被控端宿主代理；默认 true，实际只在主界面生效。 */
    hostProxy?: boolean;
};

export function useLanSync({
    lan,
    animationIntensity,
    changeAnimationIntensity,
    localTheme,
    hostProxy = true,
}: LanSyncOptions): void {
    const role = resolveLanRole(lan);
    const permissions = resolveLanPermissions(lan);
    const controlActive = isLanStyleFollowActive(lan);
    const allowStyle = permissions?.allowStyle !== false;
    const remoteStyles = controlActive ? (lan?.styles ?? null) : null;
    const remoteStylesKey = remoteStyles ? JSON.stringify(remoteStyles) : '';
    const styleRev = Number(lan?.styleRev) || 0;
    const mainPage = useMemo(isMainLitePage, []);
    const hostActive = Boolean(hostProxy && mainPage && isLanHostActive(lan));
    const hostOverrideActive = role === 'host' && Boolean(lan?.hostService?.themeOverride);
    const hostRunning = Boolean(lan?.hostService?.running);
    const localThemeFlat = useMemo(() => flatThemeFromLocal(localTheme), [localTheme]);
    const localThemeKey = JSON.stringify(localThemeFlat);
    // task-10：新原生带 styleSyncHello → 样式/主题同步全部交给原生；旧原生（无该方法）继续走下面的旧逻辑。
    const nativeStyleSync = hasStyleSync();
    const legacyEnabled = !nativeStyleSync;

    // 本机样式的响应式快照（store 里与本机样式有关的部分；动画强度来自主题控制器）。
    const visualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);
    const backgroundMode = useVisualizerSettingsStore(state => state.visualizerBackgroundMode);
    const visualizerTunings = useVisualizerTunings();
    const resolvedBackground = resolveVisualizerBackgroundMode(backgroundMode, visualizerMode);
    const localSnapshot = useMemo<StyleSnapshot>(() => {
        let tuning: Record<string, unknown> = {};
        const adapter = getVisualizerTuning(visualizerMode);
        if (adapter) {
            try {
                tuning = asTuningRecord(adapter.read(visualizerTunings));
            } catch {
                tuning = {};
            }
        }
        return {
            mode: visualizerMode,
            background: resolvedBackground,
            intensity: normalizeLanIntensity(animationIntensity),
            tuning,
        };
    }, [visualizerMode, resolvedBackground, animationIntensity, visualizerTunings]);
    const localSnapshotKey = useMemo(() => snapshotKey(localSnapshot), [localSnapshot]);

    // 控制端不允许每首随机：以前这里会把随机抽到的 mode 反复 applyStyle 给被控端，
    // 两端版本不一致/样式回传时会来回改样式。随机入口在控制模式下已关闭，旧配置也会被清掉。

    // 回调/最新值放 ref，effect 和定时器只依赖稳定引用，避免每次轮询重装定时器。
    const changeIntensityRef = useRef<ChangeIntensity>((value) => changeAnimationIntensity(value));
    changeIntensityRef.current = (value) => changeAnimationIntensity(value);
    const remoteStylesRef = useRef<LanStyles | null>(remoteStyles);
    remoteStylesRef.current = remoteStyles;
    const remoteStylesKeyRef = useRef(remoteStylesKey);
    remoteStylesKeyRef.current = remoteStylesKey;
    const styleRevRef = useRef(styleRev);
    styleRevRef.current = styleRev;
    const controlActiveRef = useRef(controlActive);
    controlActiveRef.current = controlActive;
    const allowStyleRef = useRef(allowStyle);
    allowStyleRef.current = allowStyle;
    const hostActiveRef = useRef(hostActive);
    hostActiveRef.current = hostActive;
    const hostOverrideRef = useRef(hostOverrideActive);
    hostOverrideRef.current = hostOverrideActive;
    const localThemeRef = useRef(localTheme);
    localThemeRef.current = localTheme;

    /* ---------------------------------------------------------- 控制端：跟随 / 回传 / 回弹 / 快照 */

    const wasControlActiveRef = useRef(false);
    const controlMountedRef = useRef(false);
    const suppressLocalRef = useRef(false);
    const suppressTimerRef = useRef<number | null>(null);
    const lastLocalKeyRef = useRef('');
    const baselineRef = useRef<StyleSnapshot | null>(null);
    const lastRemoteSigRef = useRef('');
    const pendingRef = useRef<{ timer: number; sent: string } | null>(null);
    const sendTimerRef = useRef<number | null>(null);
    const lastRevertNoticeRef = useRef(0);
    const notifyKeyRef = useRef('');

    const suppressLocalEcho = useCallback(() => {
        suppressLocalRef.current = true;
        if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = window.setTimeout(() => {
            suppressLocalRef.current = false;
            suppressTimerRef.current = null;
        }, SUPPRESS_LOCAL_MS);
    }, []);

    const clearPending = useCallback(() => {
        if (sendTimerRef.current !== null) {
            window.clearTimeout(sendTimerRef.current);
            sendTimerRef.current = null;
        }
        if (pendingRef.current?.timer != null) {
            window.clearTimeout(pendingRef.current.timer);
            pendingRef.current = null;
        }
    }, []);

    /** 应用一份被控端样式，并把「基线」更新为应用后的本机实际状态（回传 diff 以它为起点）。 */
    const applyRemote = useCallback((styles: LanStyles, signature: string, reason: 'remote' | 'revert' | 'timeout' | 'revoked') => {
        clearPending();
        suppressLocalEcho();
        const result = applyStyleToStore({
            mode: typeof styles.mode === 'string' ? styles.mode : undefined,
            background: typeof styles.background === 'string' ? styles.background : undefined,
            intensity: typeof styles.intensity === 'string' ? styles.intensity : undefined,
            tuningValues: isPlainRecord(styles.tuningValues) ? styles.tuningValues : undefined,
        }, changeIntensityRef.current);
        const applied = readStoreSnapshot();
        baselineRef.current = applied;
        lastLocalKeyRef.current = snapshotKey(applied);
        lastRemoteSigRef.current = signature;
        if (reason === 'remote') {
            const parts: string[] = [];
            if (result.skippedMode) parts.push(lt('link.styleModeMissing', '被控端样式本机没有，已保留本机样式'));
            if (result.skippedBackground) parts.push(lt('link.styleBgMissing', '被控端背景本机没有，已保留本机背景'));
            if (result.skippedTuning.length) {
                parts.push(ltp('link.styleParamsSkipped', '已跳过 {{count}} 项本机没有的样式参数', { count: result.skippedTuning.length }));
            }
            const message = parts.join('；');
            const once = `skip:${signature}`;
            if (message && notifyKeyRef.current !== once) {
                notifyKeyRef.current = once;
                setStatusMessage({ type: 'info', text: message });
            }
        } else {
            const now = Date.now();
            if (now - lastRevertNoticeRef.current > 2500) {
                lastRevertNoticeRef.current = now;
                setStatusMessage({ type: 'info', text: lt('link.styleReverted', '已恢复为被控端样式') });
            }
        }
    }, [clearPending, suppressLocalEcho]);

    /** 恢复本机快照（关闭接受 / 断开 / 切角色时）；之后再接受样式会重新以当前本机样式为准。 */
    const restoreSnapshot = useCallback((snapshot: StyleSnapshot) => {
        clearPending();
        suppressLocalEcho();
        applyStyleToStore({
            mode: snapshot.mode,
            background: snapshot.background,
            intensity: snapshot.intensity,
            tuningValues: snapshot.tuning,
        }, changeIntensityRef.current);
        lastRemoteSigRef.current = '';
        const applied = readStoreSnapshot();
        baselineRef.current = applied;
        lastLocalKeyRef.current = snapshotKey(applied);
    }, [clearPending, suppressLocalEcho]);

    // 进入 / 离开「接受样式」：保存或恢复本机快照。
    useEffect(() => {
        if (!legacyEnabled) return;
        if (controlActive) {
            if (!wasControlActiveRef.current) {
                /*
                 * 运行时从「不接受」切到「接受」：当前 store 就是用户本机样式，覆盖快照。
                 * 首次挂载就已处于接受状态：保留上次保存的快照（刷新前存下的本机样式），没有才补一份。
                 */
                const existing = readStoredSnapshot();
                if (controlMountedRef.current || !existing) {
                    writeStoredSnapshot(readStoreSnapshot());
                }
                clearPending();
                lastRemoteSigRef.current = '';
                lastLocalKeyRef.current = snapshotKey(readStoreSnapshot());
                baselineRef.current = null;
                notifyKeyRef.current = '';
            }
            wasControlActiveRef.current = true;
        } else if (wasControlActiveRef.current) {
            clearPending();
            const snapshot = readStoredSnapshot();
            if (snapshot) restoreSnapshot(snapshot);
            wasControlActiveRef.current = false;
        }
        controlMountedRef.current = true;
    }, [legacyEnabled, controlActive, clearPending, restoreSnapshot]);

    // 远端样式变化（styleRev/内容）：应用一次；同一份内容不重复应用，避免把本机刚改的样式按回去。
    useEffect(() => {
        if (!legacyEnabled || !controlActive) return;
        const styles = remoteStylesRef.current;
        if (!styles) return;
        const signature = `${styleRevRef.current}|${remoteStylesKeyRef.current}`;
        if (signature === lastRemoteSigRef.current) return;
        applyRemote(styles, signature, 'remote');
    }, [legacyEnabled, controlActive, remoteStylesKey, styleRev, applyRemote]);

    // 本机样式变化：有权限 → 防抖回传；没权限 → 回弹为被控端样式。
    useEffect(() => {
        if (!legacyEnabled) return;
        if (suppressLocalRef.current) {
            // 本 effect 是应用远端/快照那次 render 留下的旧快照：以 store 实际值为准，不当成本机改动。
            lastLocalKeyRef.current = snapshotKey(readStoreSnapshot());
            return;
        }
        if (!controlActive) {
            lastLocalKeyRef.current = localSnapshotKey;
            return;
        }
        if (localSnapshotKey === lastLocalKeyRef.current) return;
        lastLocalKeyRef.current = localSnapshotKey;
        const remote = remoteStylesRef.current;
        if (!remote || !allowStyleRef.current) {
            // 没有修改权限（或远端样式还没到）：本机改动回弹；远端未到时等它应用后覆盖。
            if (remote) {
                const current = readStoreSnapshot();
                if (!localMatchesRemote(remote, current)) {
                    applyRemote(remote, `${styleRevRef.current}|${remoteStylesKeyRef.current}`, 'revoked');
                }
            }
            return;
        }
        if (sendTimerRef.current !== null) window.clearTimeout(sendTimerRef.current);
        sendTimerRef.current = window.setTimeout(() => {
            sendTimerRef.current = null;
            if (!controlActiveRef.current || !allowStyleRef.current) return;
            const current = readStoreSnapshot();
            const diff = computeStyleDiff(baselineRef.current, current);
            if (!Object.keys(diff).length) return;
            lanApplyStyle(diff);
            if (pendingRef.current?.timer != null) window.clearTimeout(pendingRef.current.timer);
            const timer = window.setTimeout(() => {
                pendingRef.current = null;
                if (!controlActiveRef.current) return;
                const remoteNow = remoteStylesRef.current;
                if (!remoteNow) return;
                const localNow = readStoreSnapshot();
                if (!localMatchesRemote(remoteNow, localNow)) {
                    applyRemote(remoteNow, `${styleRevRef.current}|${remoteStylesKeyRef.current}`, 'timeout');
                } else {
                    baselineRef.current = localNow;
                }
            }, APPLY_ACK_TIMEOUT_MS);
            pendingRef.current = { timer, sent: snapshotKey(current) };
        }, LOCAL_DEBOUNCE_MS);
    }, [legacyEnabled, controlActive, localSnapshotKey, applyRemote]);

    // 被控端把 allowStyle 关掉：立刻撤销未发送/未确认的改动，并回弹到被控端样式。
    useEffect(() => {
        if (!legacyEnabled || !controlActive || allowStyle) return;
        if (sendTimerRef.current !== null) {
            window.clearTimeout(sendTimerRef.current);
            sendTimerRef.current = null;
        }
        if (pendingRef.current?.timer != null) {
            window.clearTimeout(pendingRef.current.timer);
            pendingRef.current = null;
        }
        const remote = remoteStylesRef.current;
        if (!remote) return;
        const local = readStoreSnapshot();
        if (!localMatchesRemote(remote, local)) {
            applyRemote(remote, `${styleRevRef.current}|${remoteStylesKeyRef.current}`, 'revoked');
        }
    }, [legacyEnabled, controlActive, allowStyle, applyRemote]);

    /* ---------------------------------------------------------- 被控端：宿主代理推送 + 命令轮询 */

    const hostPushTimerRef = useRef<number | null>(null);
    const hostLastPushedRef = useRef('');
    const hostPollBusyRef = useRef(false);
    const prevHostRunningRef = useRef(false);

    const scheduleHostPush = useCallback((force = false) => {
        if (!hostActiveRef.current) return;
        const run = () => {
            hostPushTimerRef.current = null;
            if (!hostActiveRef.current) return;
            const styles = buildHostStyles();
            // 控制端主题覆盖生效时只推样式（theme=null 表示不改变覆盖层）；恢复本机主题后再推本机主题。
            const theme = hostOverrideRef.current ? null : flatThemeFromLocal(localThemeRef.current);
            const payload = { styles, theme };
            let signature = '';
            try {
                signature = JSON.stringify(payload);
            } catch {
                signature = '';
            }
            if (!force && signature && signature === hostLastPushedRef.current) return;
            hostLastPushedRef.current = signature;
            lanHostPush(payload);
        };
        if (force) {
            if (hostPushTimerRef.current !== null) window.clearTimeout(hostPushTimerRef.current);
            hostPushTimerRef.current = window.setTimeout(run, 0);
            return;
        }
        if (hostPushTimerRef.current !== null) return;
        hostPushTimerRef.current = window.setTimeout(run, HOST_PUSH_THROTTLE_MS);
    }, []);

    // 进入被控端宿主模式：强制推一次；离开（切角色/关总开关）停推送。
    useEffect(() => {
        if (!legacyEnabled) return undefined;
        if (!hostActive) {
            hostLastPushedRef.current = '';
            if (hostPushTimerRef.current !== null) {
                window.clearTimeout(hostPushTimerRef.current);
                hostPushTimerRef.current = null;
            }
            return undefined;
        }
        hostLastPushedRef.current = '';
        scheduleHostPush(true);
        return () => {
            if (hostPushTimerRef.current !== null) {
                window.clearTimeout(hostPushTimerRef.current);
                hostPushTimerRef.current = null;
            }
        };
    }, [legacyEnabled, hostActive, scheduleHostPush]);

    // 本机样式/主题/覆盖状态变化：节流推送（内容没变会跳过）。
    useEffect(() => {
        if (!legacyEnabled || !hostActive) return;
        scheduleHostPush(false);
    }, [legacyEnabled, hostActive, localSnapshotKey, localThemeKey, hostOverrideActive, scheduleHostPush]);

    // 被控端服务刚起来时前面那次推送可能落空：running 变 true 后再强制推一次。
    useEffect(() => {
        if (!legacyEnabled) {
            prevHostRunningRef.current = hostRunning;
            return;
        }
        if (hostActive && hostRunning && !prevHostRunningRef.current) {
            hostLastPushedRef.current = '';
            scheduleHostPush(true);
        }
        prevHostRunningRef.current = hostRunning;
    }, [legacyEnabled, hostActive, hostRunning, scheduleHostPush]);

    const pollHostCommands = useCallback(() => {
        if (!hostActiveRef.current || hostPollBusyRef.current || !hasLanHostProxy()) return;
        hostPollBusyRef.current = true;
        try {
            const commands = lanHostCommands(0);
            for (const command of commands) {
                try {
                    applyHostCommand(command, changeIntensityRef.current);
                } catch (error) {
                    console.warn('[lan-sync] apply host command failed', error);
                }
                lanHostAck(command.seq);
            }
        } catch (error) {
            console.warn('[lan-sync] poll host commands failed', error);
        } finally {
            hostPollBusyRef.current = false;
        }
    }, []);

    // 轮询被控端命令队列；角色切走/关总开关/卸载即停（cleanup 清 interval）。
    useEffect(() => {
        if (!legacyEnabled || !hostActive || !hasLanHostProxy()) return undefined;
        pollHostCommands();
        const timer = window.setInterval(pollHostCommands, HOST_POLL_MS);
        return () => window.clearInterval(timer);
    }, [legacyEnabled, hostActive, pollHostCommands]);

    // task-10：新原生 StyleSync 接管样式/主题同步；旧原生走上面的旧逻辑（legacyEnabled）。
    useNativeStyleSync({ enabled: nativeStyleSync, localSnapshotKey, changeIntensityRef });

    // 卸载清理定时器（快照保留在 localStorage，重进接受样式还能恢复）。
    useEffect(() => () => {
        if (sendTimerRef.current !== null) window.clearTimeout(sendTimerRef.current);
        if (pendingRef.current?.timer != null) window.clearTimeout(pendingRef.current.timer);
        if (suppressTimerRef.current !== null) window.clearTimeout(suppressTimerRef.current);
        if (hostPushTimerRef.current !== null) window.clearTimeout(hostPushTimerRef.current);
    }, []);
}


/* ============================================================================================
 * task-10：原生 StyleSync（Kotlin 自洽管理样式/主题）
 *
 * 新原生带 styleSyncHello/styleSyncReport 时：
 *   · 页面把本机样式快照（local）和应用原生样式后的实际快照（applied）上报给原生；
 *   · 原生通过 window.__foliaStyleSyncApply 广播样式（local/remote/snapshot/rollback/command/applied），
 *     页面应用后用 origin='applied' 回报实际 store 值（含 tuningDefaults + catalog）；
 *   · 原生 pull / 页面恢复 / 1s 轮询走 hello 兜底（含 Gecko 无 evaluateJavascript 广播）；
 *   · hello.ready=false 首次引导时只报一次 local，避免循环。
 * 旧原生（无 styleSyncHello）完全不进这里，上面的旧 useLanSync 逻辑照旧。
 * ========================================================================================== */

type StyleSyncReportOrigin = 'local' | 'applied';

type StyleSyncReportPayload = {
    origin: StyleSyncReportOrigin;
    mode: string;
    background: string;
    intensity: LanStyleIntensity;
    tuning: Record<string, unknown>;
    tuningDefaults: Record<string, unknown>;
    catalog: { modes: LanStyleItem[]; backgrounds: LanStyleItem[] };
};

type StyleSyncNativePayload = {
    rev?: unknown;
    role?: unknown;
    acceptStyle?: unknown;
    source?: unknown;
    styles?: unknown;
};

const styleSyncStylesTuning = (styles: Record<string, unknown>): Record<string, unknown> | undefined => {
    if (isPlainRecord(styles.tuningValues)) return styles.tuningValues;
    if (isPlainRecord(styles.tuning)) return styles.tuning;
    return undefined;
};

/** 原生样式内容指纹（不含 rev）；重复广播同一份内容时不重复 apply / 上报。 */
const styleSyncStylesSig = (styles: Record<string, unknown>): string => {
    try {
        return JSON.stringify([
            typeof styles.mode === 'string' ? styles.mode : '',
            typeof styles.background === 'string' ? styles.background : '',
            typeof styles.intensity === 'string' ? styles.intensity : '',
            styleSyncStylesTuning(styles) ?? {},
        ]);
    } catch {
        return '';
    }
};

function useNativeStyleSync({
    enabled,
    localSnapshotKey,
    changeIntensityRef,
}: {
    enabled: boolean;
    localSnapshotKey: string;
    changeIntensityRef: { current: ChangeIntensity };
}): void {
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    // 本页最近一次「已计入/已处理」的本地样式快照；应用原生样式后直接对齐到 store 实际值，避免误报 local。
    const lastLocalKeyRef = useRef(localSnapshotKey);
    const lastRevRef = useRef(-1);
    const lastSigRef = useRef('');
    // 应用原生样式后的静默窗口：期间 store 变化不算本页用户改动。
    const suppressUntilRef = useRef(0);
    const localTimerRef = useRef<number | null>(null);
    const appliedTimerRef = useRef<number | null>(null);
    // hello.ready=false 的首次引导：同一页面只上报一次 local，避免循环。
    const bootstrappedRef = useRef(false);

    const clearLocalTimer = useCallback(() => {
        if (localTimerRef.current !== null) {
            window.clearTimeout(localTimerRef.current);
            localTimerRef.current = null;
        }
    }, []);
    const clearAppliedTimer = useCallback(() => {
        if (appliedTimerRef.current !== null) {
            window.clearTimeout(appliedTimerRef.current);
            appliedTimerRef.current = null;
        }
    }, []);

    /** 按当前 store 与 registry 生成上报：当前模式/背景/强度/参数、该模式默认参数、样式目录。 */
    const reportNow = useCallback((origin: StyleSyncReportOrigin) => {
        if (!enabledRef.current) return;
        try {
            const snapshot = readStoreSnapshot();
            const adapter = getVisualizerTuning(snapshot.mode);
            const tuningDefaults = adapter && isPlainRecord(adapter.defaults) ? asTuningRecord(adapter.defaults) : {};
            const hostStyles = buildHostStyles();
            const payload: StyleSyncReportPayload = {
                origin,
                mode: snapshot.mode,
                background: snapshot.background,
                intensity: snapshot.intensity,
                tuning: snapshot.tuning,
                tuningDefaults,
                catalog: { modes: hostStyles.modes, backgrounds: hostStyles.backgrounds },
            };
            styleSyncReport(payload as unknown as Record<string, unknown>);
        } catch (error) {
            console.warn('[lan-sync] styleSyncReport failed', error);
        }
    }, []);

    /** 应用一份原生样式（apply 事件 / hello）：沿用 applyStyleToStore 的兼容规则，抑制误报 local，随后回报 applied。 */
    const applyFromNative = useCallback((payload: StyleSyncNativePayload) => {
        if (!enabledRef.current) return;
        const styles = isPlainRecord(payload.styles) ? payload.styles : null;
        if (!styles) return;
        const rev = Number.isFinite(Number(payload.rev)) ? Number(payload.rev) : 0;
        const sig = styleSyncStylesSig(styles);
        // 同一 rev 且同一份内容：重复广播/轮询，不重复应用与上报。
        if (rev === lastRevRef.current && sig === lastSigRef.current) return;
        clearLocalTimer();
        clearAppliedTimer();
        suppressUntilRef.current = Date.now() + STYLE_SYNC_APPLY_SUPPRESS_MS;
        applyStyleToStore({
            mode: typeof styles.mode === 'string' ? styles.mode : undefined,
            background: typeof styles.background === 'string' ? styles.background : undefined,
            intensity: typeof styles.intensity === 'string' ? styles.intensity : undefined,
            tuningValues: styleSyncStylesTuning(styles),
        }, changeIntensityRef.current);
        // 以应用后的实际 store 为准：这次 render 留下的旧快照不当成本页用户改动。
        const applied = readStoreSnapshot();
        lastLocalKeyRef.current = snapshotKey(applied);
        lastRevRef.current = rev;
        lastSigRef.current = sig;
        // 等 store / 主题控制器稳定后回报实际快照（原生据此用本页 registry 修正 tuning 默认值）。
        appliedTimerRef.current = window.setTimeout(() => {
            appliedTimerRef.current = null;
            if (!enabledRef.current) return;
            reportNow('applied');
        }, STYLE_SYNC_APPLIED_REPORT_MS);
    }, [clearAppliedTimer, clearLocalTimer, reportNow]);

    /** 拉一次 hello：rev/内容变化就应用；ready=false 首次引导报一次 local；ready 但样式未到不动作。 */
    const syncFromHello = useCallback(() => {
        if (!enabledRef.current) return;
        let hello = null as ReturnType<typeof styleSyncHello>;
        try {
            hello = styleSyncHello();
        } catch {
            hello = null;
        }
        if (!hello || hello.active === false) return;
        if (hello.ready && isPlainRecord(hello.styles)) {
            applyFromNative({ rev: hello.rev, styles: hello.styles });
            return;
        }
        if (!hello.ready && !bootstrappedRef.current) {
            bootstrappedRef.current = true;
            reportNow('local');
        }
        // ready && styles == null（控制端已接受样式、远端样式还没到）：不应用也不上报。
    }, [applyFromNative, reportNow]);

    // 本页用户改动：防抖 ~150ms 报 origin='local'；应用原生样式后的静默窗口内不报。
    useEffect(() => {
        if (!enabled) return;
        if (localSnapshotKey === lastLocalKeyRef.current) return;
        if (Date.now() < suppressUntilRef.current) {
            // 与旧逻辑同一招：应用原生样式期间以 store 实际值为准，不把旧 render 的快照当改动。
            lastLocalKeyRef.current = snapshotKey(readStoreSnapshot());
            return;
        }
        lastLocalKeyRef.current = localSnapshotKey;
        if (localTimerRef.current !== null) window.clearTimeout(localTimerRef.current);
        localTimerRef.current = window.setTimeout(() => {
            localTimerRef.current = null;
            if (!enabledRef.current) return;
            if (Date.now() < suppressUntilRef.current) return;
            reportNow('local');
        }, STYLE_SYNC_LOCAL_DEBOUNCE_MS);
    }, [enabled, localSnapshotKey, reportNow]);

    // 原生事件入口 + 挂载/pull/focus/可见性同步 + 1s 轮询兜底（Gecko / 被冻结后恢复 / 漏广播）。
    useEffect(() => {
        if (!enabled) return undefined;
        const w = window as unknown as {
            __foliaStyleSyncApply?: (payload: StyleSyncNativePayload) => void;
            __foliaStyleSyncPull?: () => void;
        };
        const previousApply = w.__foliaStyleSyncApply;
        const previousPull = w.__foliaStyleSyncPull;
        const onApply = (payload: unknown) => {
            if (!enabledRef.current || !isPlainRecord(payload)) return;
            applyFromNative(payload as StyleSyncNativePayload);
        };
        const onPull = () => {
            syncFromHello();
        };
        w.__foliaStyleSyncApply = onApply;
        w.__foliaStyleSyncPull = onPull;
        const onResume = () => {
            if (document.visibilityState !== 'hidden') syncFromHello();
        };
        window.addEventListener('focus', onResume);
        document.addEventListener('visibilitychange', onResume);
        syncFromHello();
        const timer = window.setInterval(syncFromHello, 1000);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', onResume);
            document.removeEventListener('visibilitychange', onResume);
            if (w.__foliaStyleSyncApply === onApply) w.__foliaStyleSyncApply = previousApply;
            if (w.__foliaStyleSyncPull === onPull) w.__foliaStyleSyncPull = previousPull;
        };
    }, [enabled, applyFromNative, syncFromHello]);

    useEffect(() => () => {
        clearLocalTimer();
        clearAppliedTimer();
    }, [clearLocalTimer, clearAppliedTimer]);
}

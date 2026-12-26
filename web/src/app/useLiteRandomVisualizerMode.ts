import { useEffect, useMemo, useRef } from 'react';
import type { SongResult, VisualizerMode } from '@/types';
import { hasVisualizerMode } from '@/components/visualizer/registry';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { pickRandomVisualizerMode } from '@/utils/randomVisualizerModes';
import { chooseRandomVisualizerMode } from '../bridge';
import { useLiteModRegistrations } from './LiteModHost';
import { areLiteModsLoaded } from './liteMods';

function hashToUnit(value: string): number {
    let hash = 2166136261;
    for (let index = 0; index < value.length; index += 1) {
        hash ^= value.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) / 4294967296;
}

/**
 * Per-song random lyric style. The choice is derived from the song key so the player and the
 * overlay (separate WebViews) pick the same style instead of rerolling independently.
 */
export function useLiteRandomVisualizerMode({
    currentSong,
    enabled,
    controlMode = false,
    visualizerMode,
    modes,
    setVisualizerMode,
    lockedMode,
}: {
    currentSong: SongResult | null;
    enabled: boolean;
    /** 控制端（控制另一台设备）不允许每首随机；即使旧配置里还开着也强制停掉。 */
    controlMode?: boolean;
    visualizerMode: VisualizerMode;
    modes: readonly VisualizerMode[];
    setVisualizerMode: (mode: VisualizerMode, options?: { notify?: boolean; preserveRandom?: boolean }) => void;
    /** 固定样式小部件：这一页锁死到该样式，不响应全局随机 / 手动换样式广播。 */
    lockedMode?: string | null;
}) {
    const lastSongRef = useRef<string | null>(null);
    const randomActive = enabled && !controlMode && !lockedMode;
    // 控制端模式下不能每首随机：清掉旧的开关（含刷新前保留下来的），避免一直抽样式。
    useEffect(() => {
        if (!controlMode || !enabled) return;
        const store = useVisualizerSettingsStore.getState();
        if (store.randomVisualizerModePerSong) {
            store.handleToggleRandomVisualizerModePerSong(false, { notify: false });
        }
    }, [controlMode, enabled]);
    // 模组还没加载完时不能判断 mod 是否已消失；订阅注册表也会在删除/禁用后自动刷新。
    const registrations = useLiteModRegistrations();
    const modsLoaded = areLiteModsLoaded();
    const availableModes = useMemo(() => {
        const active = new Set(
            registrations
                .filter(item => item.kind === 'visualizer')
                .map(item => item.mode),
        );
        return modes.filter(mode => !mode.startsWith('mod:') || active.has(mode));
    }, [modes, registrations]);

    // 已经删掉/禁用的模组不再留在随机池里；否则池子会一直带着一个再也抽不出来的死 id。
    useEffect(() => {
        if (!randomActive || !modsLoaded) return;
        if (availableModes.length === modes.length) return;
        useVisualizerSettingsStore.getState().handleSetRandomVisualizerModes(availableModes);
    }, [availableModes, randomActive, modes, modsLoaded]);

    // 原生在换歌 / 随机池变化时选好并广播同一个结果（主界面在后台被冻结也不影响）。
    useEffect(() => {
        const w = window as unknown as {
            __foliaRandomVisualizerMode?: (payload: unknown) => void;
        };
        const previous = w.__foliaRandomVisualizerMode;
        const onNative = (payload: unknown) => {
            // 控制端不允许每首随机，迟到的原生随机广播也不能把它重新打开。
            if (controlMode || lockedMode) return;
            let data: unknown = payload;
            if (typeof payload === 'string') {
                try { data = JSON.parse(payload); } catch { return; }
            }
            const record = data && typeof data === 'object' ? data as { mode?: unknown; enabled?: unknown; modes?: unknown } : null;
            const mode = record && typeof record.mode === 'string' ? record.mode : '';
            if (!mode) return;
            const store = useVisualizerSettingsStore.getState();
            if (record && typeof record.enabled === 'boolean' && store.randomVisualizerModePerSong !== record.enabled) {
                store.handleToggleRandomVisualizerModePerSong(record.enabled, { notify: false });
            }
            if (record && Array.isArray(record.modes)) {
                const nativeModes = record.modes.filter((item): item is VisualizerMode => typeof item === 'string');
                const currentModes = store.randomVisualizerModes as readonly VisualizerMode[];
                const samePool = nativeModes.length === currentModes.length
                    && nativeModes.every(item => currentModes.includes(item));
                if (nativeModes.length > 0 && !samePool) {
                    store.handleSetRandomVisualizerModes(nativeModes);
                }
            }
            const poolNow = useVisualizerSettingsStore.getState().randomVisualizerModes as readonly VisualizerMode[];
            if (!poolNow.includes(mode as VisualizerMode)) return;
            if (useVisualizerSettingsStore.getState().visualizerMode === mode) return;
            // 原生只是换了这首歌抽到的样式，不是用户手动改样式；不能把每首随机关掉。
            setVisualizerMode(mode as VisualizerMode, { notify: false, preserveRandom: true });
        };
        w.__foliaRandomVisualizerMode = onNative;
        return () => {
            if (w.__foliaRandomVisualizerMode === onNative) w.__foliaRandomVisualizerMode = previous;
        };
    }, [availableModes, controlMode, lockedMode, setVisualizerMode]);

    // 主界面手动换歌词样式时原生广播到这里：只改内存里的 store，不再写回 localStorage，
    // 避免多个 WebView 互相广播。
    useEffect(() => {
        const w = window as unknown as {
            __foliaVisualizerModeChanged?: (mode: unknown) => void;
        };
        const previous = w.__foliaVisualizerModeChanged;
        const onMode = (raw: unknown) => {
            if (lockedMode) return;
            const mode = typeof raw === 'string' ? raw : '';
            if (!mode || !hasVisualizerMode(mode)) return;
            if (useVisualizerSettingsStore.getState().visualizerMode === mode) return;
            useVisualizerSettingsStore.setState({ visualizerMode: mode });
        };
        w.__foliaVisualizerModeChanged = onMode;
        return () => {
            if (w.__foliaVisualizerModeChanged === onMode) w.__foliaVisualizerModeChanged = previous;
        };
    }, [lockedMode]);

    useEffect(() => {
        if (!randomActive || !currentSong) {
            if (!randomActive) lastSongRef.current = null;
            return;
        }
        // 先等模组加载完，避免把“还没加载出来”的模组错当成已删除；池子清空时等清理后的下一轮。
        if (!modsLoaded || availableModes.length === 0) return;
        const songKey = String(getPlaybackSongKey(currentSong));
        const signature = `${songKey}|${availableModes.join(',')}`;
        if (lastSongRef.current === signature) return;
        lastSongRef.current = signature;
        // 由 Kotlin 统一决定并缓存；播放页、悬浮窗、锁屏会拿到同一个结果。
        // 原生返回的样式如果不在当前可用池里（例如旧版本缓存了已删除的样式 id），
        // 就退回本地按歌名散列选择，避免样式“卡”在一个无效值上。
        const chosenByNative = chooseRandomVisualizerMode(songKey, availableModes, visualizerMode);
        const nextMode = chosenByNative && availableModes.includes(chosenByNative as VisualizerMode)
            ? chosenByNative
            : pickRandomVisualizerMode(availableModes, visualizerMode, () => hashToUnit(songKey));
        if (nextMode !== visualizerMode) {
            setVisualizerMode(nextMode, { notify: false, preserveRandom: true });
        }
    }, [availableModes, currentSong, randomActive, modsLoaded, setVisualizerMode, visualizerMode]);
}

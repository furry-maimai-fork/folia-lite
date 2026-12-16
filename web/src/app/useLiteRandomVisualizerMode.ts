import { useEffect, useMemo, useRef } from 'react';
import type { SongResult, VisualizerMode } from '@/types';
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
    visualizerMode,
    modes,
    setVisualizerMode,
}: {
    currentSong: SongResult | null;
    enabled: boolean;
    visualizerMode: VisualizerMode;
    modes: readonly VisualizerMode[];
    setVisualizerMode: (mode: VisualizerMode, options?: { notify?: boolean; preserveRandom?: boolean }) => void;
}) {
    const lastSongRef = useRef<string | null>(null);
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
        if (!enabled || !modsLoaded) return;
        if (availableModes.length === modes.length) return;
        useVisualizerSettingsStore.getState().handleSetRandomVisualizerModes(availableModes);
    }, [availableModes, enabled, modes, modsLoaded]);

    useEffect(() => {
        if (!enabled || !currentSong) {
            if (!enabled) lastSongRef.current = null;
            return;
        }
        // 先等模组加载完，避免把“还没加载出来”的模组错当成已删除；池子清空时等清理后的下一轮。
        if (!modsLoaded || availableModes.length === 0) return;
        const songKey = String(getPlaybackSongKey(currentSong));
        const signature = `${songKey}|${availableModes.join(',')}`;
        if (lastSongRef.current === signature) return;
        lastSongRef.current = signature;
        // 由 Kotlin 统一决定并缓存；播放页、悬浮窗、锁屏会拿到同一个结果。
        const nextMode = chooseRandomVisualizerMode(songKey, availableModes, visualizerMode)
            ?? pickRandomVisualizerMode(availableModes, visualizerMode, () => hashToUnit(songKey));
        if (nextMode !== visualizerMode) {
            setVisualizerMode(nextMode, { notify: false, preserveRandom: true });
        }
    }, [availableModes, currentSong, enabled, modsLoaded, setVisualizerMode, visualizerMode]);
}

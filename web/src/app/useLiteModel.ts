import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiteTheme } from './useLiteTheme';
import { useLiteSegmentation } from './useLiteSegmentation';
import { useMotionValue, type MotionValue } from 'framer-motion';
import { PlayerState, type Line, type LyricData, type SongResult, type Theme } from '@/types';
import { findLatestActiveLineIndex } from '@/utils/appPlaybackHelpers';
import { buildTimedWords } from '@/utils/lyrics/estimatedLineTiming';
import {
    beginStatusLoading,
    completeStatusLoading,
    failStatusLoading,
    setStatusMessage,
    type StatusMessage,
} from '@/stores/useStatusMessageStore';
import {
    readLyric,
    readState,
    type LineData,
    type LyricData as NativeLyricData,
    type StateData,
    type TrackData,
} from '../bridge';

// src/app/useLiteModel.ts
// 页面需要的全部数据：原生桥的轮询结果，翻译成 folia-major 的 SongResult / LyricData / 秒制时钟，
// 让原版组件（Lattice、FloatingPlayerControls、PanelShell 系）不需要知道数据来自 Android 通知。

export type LiteModel = {
    /** 最近一次轮询到的原生状态。 */
    state: StateData;
    /** 最近一次轮询到的原生歌词。 */
    nativeLyric: NativeLyricData;
    /** 当前歌曲，folia-major 的形状。 */
    song: SongResult | null;
    /** 墙上只有正在播放的这一首；上一首/下一首用控制条切。 */
    queue: SongResult[];
    lyrics: LyricData | null;
    lines: Line[];
    currentLineIndex: number;
    playerState: PlayerState;
    /** 媒体时间（秒），进度条与卡片时间用。 */
    currentTime: MotionValue<number>;
    /** 歌词时间（媒体时间 + 手动偏移），歌词与可视化用。 */
    lyricTime: MotionValue<number>;
    duration: number;
    theme: Theme;
    coverUrl: string | null;
    title: string;
    artist: string;
    /** 立刻重读一次原生状态（授权页回来时不用等下一次轮询）。 */
    refresh: () => void;
};

/** 原生的一首歌 → folia-major 的 SongResult。sourceRef 给它一个稳定身份（队列、歌词、卡片都靠它）。 */
export function toSong(track: TrackData | null | undefined): SongResult | null {
    if (!track || !track.key) return null;
    return {
        id: track.key,
        name: track.title || '未知歌曲',
        artists: [{ id: '0', name: track.artist || '未知艺术家' }],
        album: { id: '0', name: track.album || '', coverUrl: track.cover },
        durationMs: track.duration || 0,
        sourceRef: { kind: 'local', mediaId: track.key },
        queueId: track.key,
    } as unknown as SongResult;
}

/** 原生的行（毫秒、可选逐词）→ folia-major 的 LyricData（秒、每行必有 words）。
 *  原生只给整行时间时，按原版 `buildTimedWords` 把这一行摊成逐字/逐词时间，
 *  否则云阶、提示词这类按 words 排版的样式会把整行当成一个词。 */
export function toFoliaLyric(native: NativeLyricData | null, title: string, artist: string): LyricData | null {
    if (!native?.lines?.length) return null;
    return {
        title,
        artist,
        isWordByWord: native.lines.some(line => (line.w?.length ?? 0) > 1),
        lines: native.lines.map((line: LineData, index: number): Line => {
            const startTime = line.s / 1000;
            const endTime = line.e / 1000;
            const nativeWords = line.w?.length ? line.w : [];
            const nativeText = nativeWords.map(word => word.t).join('');
            const hasWordTiming = nativeWords.length > 1 && nativeText === line.t;
            const words = hasWordTiming
                ? nativeWords.map(word => ({ text: word.t, startTime: word.s / 1000, endTime: word.e / 1000 }))
                : buildTimedWords(line.t, startTime, endTime);
            return {
                id: String(index),
                startTime,
                endTime,
                fullText: line.t,
                translation: line.tr,
                romanization: line.ro,
                words,
            };
        }),
    };
}

/** 除了播放位置以外，会让界面重画的那几项。位置每 700ms 都在变，但它只喂时钟，不进 React。 */
const sameState = (a: StateData, b: StateData): boolean => {
    if (a === b) return true;
    const sameTrack = (x: TrackData | null, y: TrackData | null) => (
        (x?.key ?? '') === (y?.key ?? '')
        && (x?.title ?? '') === (y?.title ?? '')
        && (x?.artist ?? '') === (y?.artist ?? '')
        && (x?.album ?? '') === (y?.album ?? '')
        && (x?.duration ?? 0) === (y?.duration ?? 0)
        && (x?.cover ?? '') === (y?.cover ?? '')
    );
    const sameApps = (x: StateData['knownMusicApps'], y: StateData['knownMusicApps']) => {
        const left = x ?? [];
        const right = y ?? [];
        return left.length === right.length
            && left.every((app, index) => app.package === right[index]?.package && app.label === right[index]?.label);
    };
    /*
     * 队列不能直接 `JSON.stringify` 比较：条目里带着封面 base64，一条队列几百 KB，
     * 700ms 一次的轮询会为「比一下有没有变」额外分配两份长字符串——这正是之前
     * 手机发烫、遥控延迟高的来源之一。
     *
     * 队列真正会变的东西只有「有哪几首、当前在第几首、有没有封面」：条目身份用 key，
     * 封面只比「有没有」；封面本体（异步拉到、Folia 那边解码完）到达时 foliaRev 会 +1，
     * 那一次会走真比较，不会漏更新。
     */
    const sameQueue = (x: StateData['queue'], y: StateData['queue']) => {
        if (x === y) return true;
        if (!x || !y) return false;
        if (x.cursor !== y.cursor || (x.error ?? '') !== (y.error ?? '')) return false;
        const left = x.entries ?? [];
        const right = y.entries ?? [];
        if (left.length !== right.length) return false;
        for (let i = 0; i < left.length; i += 1) {
            if (left[i].key !== right[i].key) return false;
            if (Boolean(left[i].cover) !== Boolean(right[i].cover)) return false;
        }
        return true;
    };
    return sameTrack(a.track, b.track)
        && sameTrack(a.previous, b.previous)
        && a.playing === b.playing
        && a.buffering === b.buffering
        && a.speed === b.speed
        && a.smartBeatEnabled === b.smartBeatEnabled
        && a.beatStrength === b.beatStrength
        && a.downbeatStrength === b.downbeatStrength
        && a.beatReady === b.beatReady
        && a.beatLoading === b.beatLoading
        && a.beatReason === b.beatReason
        && a.notificationAccess === b.notificationAccess
        && a.offset === b.offset
        && a.keepScreenOn === b.keepScreenOn
        && a.startInPlayer === b.startInPlayer
        && a.systemBarsAlwaysVisible === b.systemBarsAlwaysVisible
        && a.lockScreenVisualizer === b.lockScreenVisualizer
        && a.gestureDoubleTapPause === b.gestureDoubleTapPause
        && a.gestureSwipeSwitch === b.gestureSwipeSwitch
        && a.uiScale === b.uiScale
        && sameQueue(a.queue, b.queue)
        && a.foliaRev === b.foliaRev
        && JSON.stringify(a.folia) === JSON.stringify(b.folia)
        && a.forceLandscape === b.forceLandscape
        && a.forceLandscapeMain === b.forceLandscapeMain
        && a.forceLandscapeOverlay === b.forceLandscapeOverlay
        && a.forceLandscapeLock === b.forceLandscapeLock
        && a.aiLyricMatchEnabled === b.aiLyricMatchEnabled
        && a.aiLyricPackages === b.aiLyricPackages
        && a.remoteWindowEnabled === b.remoteWindowEnabled
        && a.remoteWindowOpacity === b.remoteWindowOpacity
        && a.remoteWindowColor === b.remoteWindowColor
        && a.remoteWindowScale === b.remoteWindowScale
        && a.remoteWindowBackground === b.remoteWindowBackground
        && a.remoteExpandCover === b.remoteExpandCover
        && a.remoteTextShade === b.remoteTextShade
        && a.remoteLyricPairs === b.remoteLyricPairs
        && a.remoteWindowLocked === b.remoteWindowLocked
        && a.remoteLyricRows === b.remoteLyricRows
        && a.remoteNextLineMode === b.remoteNextLineMode
        && a.lastMusicPackage === b.lastMusicPackage
        && a.fixedWakeEnabled === b.fixedWakeEnabled
        && a.fixedWakePackage === b.fixedWakePackage
        && a.updateChecking === b.updateChecking
        && a.updateAvailable === b.updateAvailable
        && a.latestVersion === b.latestVersion
        && a.updateUrl === b.updateUrl
        && a.updateError === b.updateError
        && a.ignoredUpdateVersion === b.ignoredUpdateVersion
        && a.overlayEnabled === b.overlayEnabled
        && a.overlayAllApps === b.overlayAllApps
        && a.overlayOpacity === b.overlayOpacity
        && a.overlayRunning === b.overlayRunning
        && a.overlayPermission === b.overlayPermission
        && a.overlayUsageAccess === b.overlayUsageAccess
        && a.cacheSize === b.cacheSize
        && a.cacheCount === b.cacheCount
        && sameApps(a.knownMusicApps, b.knownMusicApps)
        && a.lyricRev === b.lyricRev
        && a.lyricStatus === b.lyricStatus
        && a.manual === b.manual;
};

/** 轮询桥、跑时钟、算当前行。一首歌换掉时把时钟归零。 */
export function useLiteModel(): LiteModel {
    const [state, setState] = useState<StateData>(readState);
    // 轮询里要读「上一次的状态」来决定队列能不能复用；用 ref 避免把 pollState 绑上 state 依赖。
    const stateRef = useRef(state);
    stateRef.current = state;
    const [nativeLyric, setNativeLyric] = useState<NativeLyricData>(readLyric);
    const [currentLineIndex, setCurrentLineIndex] = useState(-1);
    const currentTime = useMotionValue(0);
    const lyricTime = useMotionValue(0);
    // 原生只报「此刻的位置」，两次轮询之间用 performance.now() 补出来。
    const anchor = useRef({ positionMs: 0, at: performance.now(), playing: false, key: '', speed: 1 });
    const offsetRef = useRef(0);
    const linesRef = useRef<Line[]>([]);
    const lyricRef = useRef(nativeLyric);
    const lyricLoadingRef = useRef<StatusMessage | null>(null);

    const song = useMemo(() => toSong(state.track), [state.track?.key, state.track?.title, state.track?.artist, state.track?.album, state.track?.duration, state.track?.cover]);
    const queue = useMemo<SongResult[]>(() => (song ? [song] : []), [song]);
    const parsedLyrics = useMemo(
        () => toFoliaLyric(nativeLyric, song?.name ?? '', song?.artists?.[0]?.name ?? ''),
        [nativeLyric.rev, song?.name, song?.artists?.[0]?.name],
    );
    // 原版会在歌词 setter 里烘 icu-folia 的拆词；Lite 的歌词来自原生，这里补上同一份，
    // 并叠加这首歌保存过的用户分词。
    const lines = useLiteSegmentation(parsedLyrics, nativeLyric.rev, song);
    const lyrics = useMemo<LyricData | null>(
        () => (parsedLyrics && lines.length ? { ...parsedLyrics, lines } : null),
        [parsedLyrics, lines],
    );
    const playerState = state.track
        ? state.playing ? PlayerState.PLAYING : PlayerState.PAUSED
        : PlayerState.IDLE;
    const duration = song ? song.durationMs / 1000 : 0;

    linesRef.current = lines;
    offsetRef.current = state.offset;

    const pollState = useCallback(() => {
        // 平日只读轻量状态（不带队列）。队列变了才要完整版——条目里挂着封面 base64，
        // 每 700ms 把它序列化、解析一遍，就是之前发烫和操作慢半拍的来源。
        const previousState = stateRef.current;
        let next = readState(false);
        const exclusive = next.folia?.exclusive ?? false;
        const canReuseQueue = Boolean(
            previousState
            && exclusive
            && previousState.folia?.exclusive
            && previousState.queue
            && next.foliaRev === previousState.foliaRev,
        );
        if (exclusive && !canReuseQueue) {
            // 切歌、Folia 侧改了队列、封面异步解码完成：`foliaRev` 变了，取一次完整版。
            next = readState(true);
        } else if (canReuseQueue) {
            // 序号没变：直接复用上一份对象，连比较都省了。
            next.queue = previousState!.queue;
        }
        const now = performance.now();
        const key = next.track?.key ?? '';
        const positionSec = next.position / 1000;
        const speed = Math.min(4, Math.max(0.25, Number(next.speed) || 1));
        // 暂停、缓冲、切歌/关闭媒体时都不能外推，否则恢复播放会闪一下。
        const clockPlaying = next.playing && !next.buffering;
        const previous = anchor.current;
        if (key !== previous.key) {
            anchor.current = { positionMs: next.position, at: now, playing: clockPlaying, key, speed };
            setCurrentLineIndex(-1);
        } else if (!clockPlaying) {
            anchor.current = { positionMs: next.position, at: now, playing: false, key, speed };
        } else if (next.position === previous.positionMs) {
            // 原生这次报的位置和上次一样（有些播放器只在状态变化时更新 position）：
            // 这不是跳时间轴，别把锚点拉回去——否则时钟会在原地来回抖，歌词永远停在当前句。
            anchor.current = { ...previous, playing: true, speed };
        } else {
            // 外推必须用原生检测到的倍速，否则 1.5x/2x 播放时每次轮询都会判定为“跳时间轴”。
            const expected = previous.positionMs / 1000 + ((now - previous.at) / 1000) * previous.speed;
            // Position jitter should never yank the clock. Only a real seek
            // (large drift) resets the anchor; speed updates are applied to the
            // existing anchor so a noisy speed estimate cannot cause a jump.
            if (Math.abs(positionSec - expected) > 1.5) {
                anchor.current = { positionMs: next.position, at: now, playing: true, key, speed };
            } else {
                anchor.current = { ...previous, playing: true, speed };
            }
        }
        setState(previous => (sameState(previous, next) ? previous : next));
        // 歌词文档可能很大：只有原生说它有新版本时才重新取、重新解析。
        if (next.lyricRev !== lyricRef.current.rev) {
            const nextLyric = readLyric();
            lyricRef.current = nextLyric;
            setNativeLyric(nextLyric);
        }
    }, []);

    useEffect(() => {
        pollState();
        const timer = setInterval(pollState, 700);
        return () => clearInterval(timer);
    }, [pollState]);

    // 原版「正在匹配最佳歌词」的加载态：原生进入匹配中就开始转，出结果（或没找到）收尾。
    useEffect(() => {
        const loading = lyricLoadingRef.current;
        if (!state.track) {
            if (loading) {
                lyricLoadingRef.current = null;
                failStatusLoading(loading, '没有找到合适的最佳歌词');
            }
            return;
        }
        const aiPicking = state.lyricStatus.startsWith('AI ');
        if (state.lyricStatus === '匹配中…' || aiPicking) {
            if (!loading) {
                const nextLoading = beginStatusLoading(
                    aiPicking ? 'AI 正在为你挑选歌词' : '正在匹配最优歌词',
                );
                lyricLoadingRef.current = nextLoading;
                // beginStatusLoading 有 300ms 延迟且可能被别的 toast 顶掉；AI 匹配要马上可见。
                setStatusMessage(nextLoading);
            }
            return;
        }
        if (!loading) return;
        lyricLoadingRef.current = null;
        if (state.lyricStatus.includes('不是歌曲')) {
            failStatusLoading(loading, '这个不是歌曲，无法匹配');
        } else if (state.lyricStatus.includes('未找到') || state.lyricStatus.includes('失败')) {
            failStatusLoading(loading, '没有找到合适的最佳歌词');
        } else {
            completeStatusLoading(loading, '已匹配最佳歌词');
        }
    }, [state.track?.key, state.lyricStatus, state.lyricRev]);

    useEffect(() => {
        let frame = 0;
        const tick = () => {
            const current = anchor.current;
            const media = Math.max(0, current.positionMs / 1000 + (current.playing ? ((performance.now() - current.at) / 1000) * current.speed : 0));
            currentTime.set(media);
            const lyricSeconds = media + offsetRef.current / 1000;
            lyricTime.set(lyricSeconds);
            const currentLines = linesRef.current;
            if (currentLines.length) {
                const next = findLatestActiveLineIndex(currentLines, lyricSeconds);
                setCurrentLineIndex(previous => (previous === next ? previous : next));
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [currentTime, lyricTime]);

    const themeLyricsText = useMemo(
        () => lines.map(line => line.fullText).filter(Boolean).join('\n'),
        [lines],
    );
    const themeController = useLiteTheme(
        song,
        state.track?.cover ?? null,
        themeLyricsText,
        state.positionMs,
        song?.durationMs ?? 0,
    );

    return {
        state,
        nativeLyric,
        song,
        queue,
        lyrics,
        lines,
        currentLineIndex,
        playerState,
        currentTime,
        lyricTime,
        duration,
        theme: themeController.theme,
        themeController,
        coverUrl: state.track?.cover ?? null,
        title: state.track?.title ?? '',
        artist: state.track?.artist ?? '',
        refresh: pollState,
    };
}

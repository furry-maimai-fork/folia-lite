import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiteTheme, type LiteThemeController } from './useLiteTheme';
import { useLiteSegmentation } from './useLiteSegmentation';
import { useLiteLiveUpdate } from './useLiteLiveUpdate';
import { useLanSync } from './useLanSync';
import { flatLanThemeToDual, isLanControlLinked, resolveLanAccept, resolveLanRole } from './lanSync';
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
import { lt } from '../i18n/liteT';
import { compileLyricLineRules, applyLyricLineRules } from '@/utils/lyrics/lyricLineRules';
import { applyLyricStaffPolicy } from '@/utils/lyrics/staffCreditsPolicy';
import { useLyricSettingsStore } from '@/stores/useLyricSettingsStore';
import {
    readLyric,
    readLyricRaw,
    readState,
    retryLyric,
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
    /** 过滤规则跑之前的歌词：歌词过滤窗口的预览与「删除 N 行」要用它，否则被删的行再也看不见。 */
    sourceLyrics: LyricData | null;
    lines: Line[];
    currentLineIndex: number;
    playerState: PlayerState;
    /** 媒体时间（秒），进度条与卡片时间用。 */
    currentTime: MotionValue<number>;
    /** 歌词时间（媒体时间 + 手动偏移），歌词与可视化用。 */
    lyricTime: MotionValue<number>;
    duration: number;
    theme: Theme;
    /** 主题控制器（远端主题来源、本机主题快照、动画强度写入都靠它）。 */
    themeController: LiteThemeController;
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
            const nativeSegments = Array.isArray(line.autoWordSegments)
                && line.autoWordSegments.length > 0
                && line.autoWordSegments.every(segment => typeof segment === 'string')
                && line.autoWordSegments.join('') === line.t
                ? line.autoWordSegments
                : undefined;
            return {
                id: String(index),
                startTime,
                endTime,
                fullText: line.t,
                translation: line.tr,
                romanization: line.ro,
                words,
                autoWordSegments: nativeSegments,
            };
        }),
    };
}

/**
 * 多端同步状态：角色、连接、权限、接受开关、样式目录、被控端服务、已配对客户端……
 * 这一坨没有封面/队列那种大字段，整体比 JSON 就够；任何一项变了设置页和同步 hook 都要看到。
 */
const sameLan = (x: StateData['lan'], y: StateData['lan']): boolean => {
    if (x === y) return true;
    if (!x || !y) return false;
    try {
        return JSON.stringify(x) === JSON.stringify(y);
    } catch {
        return false;
    }
};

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
        && a.queueRev === b.queueRev
        && JSON.stringify(a.folia) === JSON.stringify(b.folia)
        && JSON.stringify(a.lanTheme ?? null) === JSON.stringify(b.lanTheme ?? null)
        && sameLan(a.lan, b.lan)
        && a.forceLandscape === b.forceLandscape
        && a.forceLandscapeMain === b.forceLandscapeMain
        && a.forceLandscapeOverlay === b.forceLandscapeOverlay
        && a.forceLandscapeLock === b.forceLandscapeLock
        && a.forceLandscapeRemote === b.forceLandscapeRemote
        && a.forceLandscapeWallpaper === b.forceLandscapeWallpaper
        && a.statusBarLyricsEnabled === b.statusBarLyricsEnabled
        && a.statusBarLyricsBackgroundOpacity === b.statusBarLyricsBackgroundOpacity
        && a.statusBarLyricsWidth === b.statusBarLyricsWidth
        && a.statusBarLyricsOffsetX === b.statusBarLyricsOffsetX
        && a.statusBarLyricsFill === b.statusBarLyricsFill
        && a.statusBarLyricsAvoidWidth === b.statusBarLyricsAvoidWidth
        && a.statusBarLyricsAvoidOffsetX === b.statusBarLyricsAvoidOffsetX
        && a.statusBarLyricsFontSize === b.statusBarLyricsFontSize
        && a.statusBarLyricsMode === b.statusBarLyricsMode
        && a.statusBarLyricsLocked === b.statusBarLyricsLocked
        && a.liveUpdateLyricsEnabled === b.liveUpdateLyricsEnabled
        && a.aiLyricMatchEnabled === b.aiLyricMatchEnabled
        && a.aiLyricPackages === b.aiLyricPackages
        && a.remoteWindowEnabled === b.remoteWindowEnabled
        && a.remoteWindowOpacity === b.remoteWindowOpacity
        && a.remoteWindowColor === b.remoteWindowColor
        && a.remoteWindowScale === b.remoteWindowScale
        && a.remoteWindowScalePortrait === b.remoteWindowScalePortrait
        && a.remoteWindowScaleLandscape === b.remoteWindowScaleLandscape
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
        && a.updateNotes === b.updateNotes
        && a.updateError === b.updateError
        && a.ignoredUpdateVersion === b.ignoredUpdateVersion
        && a.batteryOptimizationIgnored === b.batteryOptimizationIgnored
        && a.lyricApiEnabled === b.lyricApiEnabled
        && a.lyricApiMode === b.lyricApiMode
        && a.overlayEnabled === b.overlayEnabled
        && a.overlayAllApps === b.overlayAllApps
        && a.overlayOpacity === b.overlayOpacity
        && a.wallpaperDisplayEnabled === b.wallpaperDisplayEnabled
        && a.wallpaperActive === b.wallpaperActive
        && a.wallpaperRunning === b.wallpaperRunning
        && a.wallpaperTouchEnabled === b.wallpaperTouchEnabled
        && a.wallpaperBarHeight === b.wallpaperBarHeight
        && a.wallpaperBackgroundEnabled === b.wallpaperBackgroundEnabled
        && a.wallpaperBackgroundKind === b.wallpaperBackgroundKind
        && a.wallpaperBackgroundFile === b.wallpaperBackgroundFile
        && a.wallpaperOwnBackgroundOnWallpaper === b.wallpaperOwnBackgroundOnWallpaper
        && a.wallpaperOwnBackgroundOnWidget === b.wallpaperOwnBackgroundOnWidget
        && a.wallpaperBackgroundMode === b.wallpaperBackgroundMode
        && a.widgetBackgroundMode === b.widgetBackgroundMode
        && a.wallpaperHideSubtitle === b.wallpaperHideSubtitle
        && a.widgetHideSubtitle === b.widgetHideSubtitle
        && a.widgetSlot1Style === b.widgetSlot1Style
        && a.widgetSlot2Style === b.widgetSlot2Style
        && a.widgetSlot3Style === b.widgetSlot3Style
        && a.overlayRunning === b.overlayRunning
        && a.overlayPermission === b.overlayPermission
        && a.overlayUsageAccess === b.overlayUsageAccess
        && a.cacheSize === b.cacheSize
        && a.cacheCount === b.cacheCount
        && sameApps(a.knownMusicApps, b.knownMusicApps)
        && a.lyricRev === b.lyricRev
        && a.nativeSegRev === b.nativeSegRev
        && a.lyricStatus === b.lyricStatus
        && a.manual === b.manual;
};

/** 轮询桥、跑时钟、算当前行。一首歌换掉时把时钟归零。 */
export function useLiteModel(): LiteModel {
    const [state, setState] = useState<StateData>(() => readState(true));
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
    const nativeSegRevRef = useRef(state.nativeSegRev ?? 0);
    const lyricLoadingRef = useRef<StatusMessage | null>(null);

    const song = useMemo(() => toSong(state.track), [state.track?.key, state.track?.title, state.track?.artist, state.track?.album, state.track?.duration, state.track?.cover]);
    const queue = useMemo<SongResult[]>(() => (song ? [song] : []), [song]);
    // 过滤前的原始文档只给「歌词过滤」窗口的预览用（被删掉的行也就能看见）。
    const sourceLyrics = useMemo(
        () => toFoliaLyric(readLyricRaw(), song?.name ?? '', song?.artists?.[0]?.name ?? ''),
        [nativeLyric.rev, song?.name, song?.artists?.[0]?.name],
    );
    /*
     * 过滤同时在原生做（LyricRepo + LyricFilter，广播给悬浮窗/锁屏/联动），这里再用上游那份实现
     * 过一遍：两边对同一份规则是一致的，重复过滤是幂等的，保证屏幕和「歌词过滤」窗口算出来的
     * 删除结果完全一样。
     */
    const lyricLineRules = useLyricSettingsStore(state => state.lyricLineRules);
    const lyricStaffPolicy = useLyricSettingsStore(state => state.lyricStaffPolicy);
    const lyricStaffMinDwellSeconds = useLyricSettingsStore(state => state.lyricStaffMinDwellSeconds);
    const lyricStaffAbsorbMode = useLyricSettingsStore(state => state.lyricStaffAbsorbMode);
    const lyricStaffPattern = useLyricSettingsStore(state => state.lyricStaffPattern);
    const parsedLyrics = useMemo(() => {
        const base = toFoliaLyric(nativeLyric, song?.name ?? '', song?.artists?.[0]?.name ?? '');
        if (!base) return null;
        const filtered = applyLyricLineRules(base, compileLyricLineRules(lyricLineRules));
        return applyLyricStaffPolicy(filtered, {
            policy: lyricStaffPolicy,
            minDwellSeconds: lyricStaffMinDwellSeconds,
            absorbMode: lyricStaffAbsorbMode,
            pattern: lyricStaffPattern,
        });
    }, [nativeLyric.rev, song?.name, song?.artists?.[0]?.name, lyricLineRules, lyricStaffPolicy, lyricStaffMinDwellSeconds, lyricStaffAbsorbMode, lyricStaffPattern]);
    // 原版会在歌词 setter 里烘 icu-folia 的拆词；Lite 的歌词来自原生，这里补上同一份，
    // 并叠加这首歌保存过的用户分词。
    const lines = useLiteSegmentation(parsedLyrics, nativeLyric.rev, song);
    // 把分词后的逐词时间轴推给原生 Live Update 歌词通知；后台由原生按播放位置持续更新。
    // 等原生拆词广播先到（lines 上已有 autoWordSegments）再由网页推一次，
    // 这样带用户自定义分词的覆盖一定排在原生默认时间轴之后，不会被原生写回覆盖。
    const nativeAutoReady = lines.length === 0
        || lines.every(line => !line.fullText?.trim() || (line.autoWordSegments?.length ?? 0) > 0);
    useLiteLiveUpdate(
        state.track?.key,
        nativeLyric.rev,
        lines,
        Boolean(state.liveUpdateLyricsEnabled) && nativeAutoReady,
    );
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
        // 队列来源有两种：联动的 Folia / 被控端（版本号 foliaRev），或本机推断队列（queueRev）。
        // 版本号没变就复用上一份队列；变了才取一次完整状态。队列条目带封面 base64，
        // 轻量轮询里不带它，否则每次轮询都要序列化/解析几百 KB。
        const linked = Boolean(next.folia?.exclusive) || isLanControlLinked(next.lan);
        const previousLinked = previousState
            ? Boolean(previousState.folia?.exclusive) || isLanControlLinked(previousState.lan)
            : false;
        const nextQueueRev = linked ? next.foliaRev : next.queueRev;
        const previousQueueRev = previousState
            ? (previousLinked ? previousState.foliaRev : previousState.queueRev)
            : undefined;
        const canReuseQueue = Boolean(
            previousState
            && previousState.queue
            && linked === previousLinked
            && nextQueueRev !== undefined
            && nextQueueRev === previousQueueRev,
        );
        if (canReuseQueue) {
            // 序号没变：直接复用上一份对象，连比较都省了。
            next.queue = previousState!.queue;
        } else {
            // 切歌、队列侧改了内容、封面异步解码完成或联动状态切换：取一次完整版。
            next = readState(true);
            if (!next.queue && previousState?.queue) next.queue = previousState.queue;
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
        const nextNativeSegRev = next.nativeSegRev ?? 0;
        const nativeSegChanged = nextNativeSegRev !== nativeSegRevRef.current;
        if (next.lyricRev !== lyricRef.current.rev || nativeSegChanged) {
            const nextLyric = readLyric();
            // 切歌太快时拿到的是上一首的歌词（trackKey 对不上）：丢掉它，并让原生重新匹配
            // 当前这首，别把旧歌词套在新歌上。
            if (nextLyric.trackKey && key && nextLyric.trackKey !== key) {
                retryLyric();
                return;
            }
            lyricRef.current = nextLyric;
            nativeSegRevRef.current = nextNativeSegRev;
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
                failStatusLoading(loading, lt('toast.noTrack', '没找到合适的歌词'));
            }
            return;
        }
        const aiPicking = state.lyricStatus.startsWith('AI ');
        if (state.lyricStatus === '匹配中…' || aiPicking) {
            if (!loading) {
                const nextLoading = beginStatusLoading(
                    aiPicking ? lt('toast.aiPicking', 'AI 正在挑歌词…') : lt('toast.matching', '正在匹配歌词…'),
                    // 上游把「加载提示」改成按频道管理，第二参数必填；少传会 destructure undefined 直接崩。
                    { channel: 'best-lyric-match' },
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
            failStatusLoading(loading, lt('toast.notSong', '这不是歌曲，没法匹配'));
        } else if (state.lyricStatus.includes('未找到') || state.lyricStatus.includes('失败')) {
            failStatusLoading(loading, lt('toast.noTrack', '没找到合适的歌词'));
        } else {
            completeStatusLoading(loading, lt('toast.matched', '歌词匹配好了'));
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
    /*
     * 远端主题：
     *   · 控制端且「接受主题」：跟随被控端当前主题（state.lanTheme；被控端有控制端覆盖时它已是覆盖后的有效主题）；
     *   · 被控端且控制端推了主题覆盖：用覆盖主题（hostService.themeOverride）显示覆盖层，直到恢复本机主题；
     *   · 其它情况（KT / 正常模式 / 未接受）一律 null，走本机主题与 AI 逻辑。
     * 只要求至少有一个颜色，避免对方没给全时把界面刷白。
     */
    const lan = state.lan;
    const lanRole = resolveLanRole(lan);
    const lanAccept = resolveLanAccept(lan);
    const hostThemeOverride = lanRole === 'host' ? (lan?.hostService?.themeOverride ?? null) : null;
    const controlThemeTheme = lanRole === 'control' && lan?.connected && lanAccept.theme ? state.lanTheme : null;
    const remoteThemeSource = hostThemeOverride ?? controlThemeTheme ?? null;
    const remoteThemeSourceKey = JSON.stringify(remoteThemeSource ?? null);
    const remoteTheme = useMemo(() => {
        if (!remoteThemeSource) return null;
        return flatLanThemeToDual(remoteThemeSource, lt('link.remoteThemeName', '被控端主题'));
        // remoteThemeSourceKey 就是远端主题内容的稳定指纹，避免每次轮询都生成新的 DualTheme。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [remoteThemeSourceKey]);
    // 控制端已连上且接受主题、但被控端还没推主题：先等约 6 秒，别急着在本机抢先生成 AI 主题。
    const remoteThemePending = lanRole === 'control'
        && Boolean(lan?.connected)
        && lanAccept.theme
        && !remoteTheme;

    const themeController = useLiteTheme(
        song,
        state.track?.cover ?? null,
        themeLyricsText,
        state.positionMs,
        song?.durationMs ?? 0,
        remoteTheme,
        remoteThemePending,
    );

    /*
     * 多端同步副作用（在 useLiteModel 里接一次，所有显示歌词的 WebView 都能跟随/恢复样式）：
     *   · 控制端：接受样式时快照/应用/回传/回弹；
     *   · 被控端：Web 宿主代理推送样式+主题、轮询并应用控制端命令（只在主界面启用，避免多 WebView 抢队列）。
     */
    useLanSync({
        lan: state.lan,
        animationIntensity: themeController.animationIntensity,
        changeAnimationIntensity: themeController.changeAnimationIntensity,
        localTheme: themeController.localTheme,
    });

    return {
        state,
        nativeLyric,
        song,
        queue,
        lyrics,
        sourceLyrics,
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

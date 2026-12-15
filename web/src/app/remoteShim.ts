import { PlayerState } from '@/types';
import { control, closeRemoteWindow, readLyric, readState, retryLyric } from '../bridge';
import type { LyricData, StateData } from '../bridge';

/**
 * The upstream remote window expects an Electron bridge. This shim feeds it the same snapshot the
 * Android media bridge sees, so the original card keeps its own interaction and word-by-word UI.
 */
type Snapshot = Record<string, unknown> & {
    trackKey: string | null;
    title: string | null;
    artist: string | null;
    currentTime: number;
    duration: number;
    updatedAt: number;
};

const listeners = new Set<(snapshot: Snapshot) => void>();
let current: Snapshot | null = null;
let timer: number | undefined;

// 妙控窗的歌词只跟原生的 lyricRev 走；没有有效歌词时再向原生补拉，最多 10 次。
// 次数用完就停，等切歌、原生歌词版本变化或窗口重新显示再重置。
const LYRIC_POLL_LIMIT = 10;
let lyricCache: LyricData | null = null;
let lyricCacheRev = Number.NaN;
let lyricPollKey = '';
let lyricPollAttempts = 0;
let lyricRematchKey = '';

const lyricUsable = (lyric: LyricData, trackKey: string | null): boolean => {
    if ((lyric.lines?.length ?? 0) === 0) return false;
    return !lyric.trackKey || !trackKey || lyric.trackKey === trackKey;
};

const lyricFor = (state: StateData, trackKey: string | null): LyricData | null => {
    const rev = Number(state.lyricRev ?? 0);
    const pollKey = `${trackKey ?? ''}|${rev}`;
    if (pollKey !== lyricPollKey) {
        lyricPollKey = pollKey;
        lyricCacheRev = Number.NaN;
        lyricPollAttempts = 0;
        lyricRematchKey = '';
    }
    const revisionChanged = lyricCache == null || lyricCacheRev !== rev;
    const usable = lyricCache != null && lyricUsable(lyricCache, trackKey);
    const canPollMissing = trackKey != null && !usable && lyricPollAttempts < LYRIC_POLL_LIMIT;
    if (revisionChanged || canPollMissing) {
        if (trackKey != null && !usable) lyricPollAttempts += 1;
        const next = readLyric();
        lyricCache = next;
        lyricCacheRev = rev;
        if (lyricUsable(next, trackKey)) {
            lyricPollAttempts = 0;
        } else if (trackKey != null && next.trackKey && next.trackKey !== trackKey && lyricRematchKey !== pollKey) {
            // 原生还拿着上一首的文档：让它重新匹配当前曲目。
            lyricRematchKey = pollKey;
            retryLyric();
        }
    }
    return lyricCache;
};

const buildSnapshot = (): Snapshot => {
    const state = readState();
    const track = state.track;
    const trackKey = track?.key ?? null;
    const lyric = lyricFor(state, trackKey);
    const lyricLines = lyric && lyricUsable(lyric, trackKey) ? lyric.lines : [];
    const rows = (() => {
        try {
            const parsed = JSON.parse(state.remoteLyricRows ?? '[]');
            return Array.isArray(parsed) && parsed.length >= 4
                ? parsed
                : ['original', 'auto', 'original', 'none'];
        } catch {
            return ['original', 'auto', 'original', 'none'];
        }
    })();
    const remoteLyrics = {
        ...(lyric ?? {}),
        lines: lyricLines.map(line => ({
            startTime: line.s / 1000,
            endTime: line.e / 1000,
            fullText: line.t,
            translation: line.tr,
            romanization: line.ro,
            words: (line.w?.length ? line.w : [{ t: line.t, s: line.s, e: line.e }]).map(word => ({
                text: word.t,
                startTime: word.s / 1000,
                endTime: word.e / 1000,
            })),
        })),
    };
    return {
        hasTrack: Boolean(track),
        trackKey: track?.key ?? null,
        title: track?.title ?? null,
        artist: track?.artist ?? null,
        coverUrl: track?.cover ?? null,
        currentTime: state.position / 1000,
        duration: (track?.duration ?? 0) / 1000,
        playerState: track
            ? state.playing ? PlayerState.PLAYING : PlayerState.PAUSED
            : PlayerState.IDLE,
        loopMode: 'off',
        canGoPrevious: Boolean(state.previous),
        canGoNext: true,
        prevTrackKey: state.previous?.key ?? null,
        prevTrackTitle: state.previous?.title ?? null,
        prevTrackArtist: state.previous?.artist ?? null,
        prevTrackCoverUrl: state.previous?.cover ?? null,
        nextTrackKey: null,
        nextTrackTitle: null,
        nextTrackArtist: null,
        nextTrackCoverUrl: null,
        trackTransition: null,
        controlsDisabled: !state.notificationAccess,
        isStageActive: false,
        transparentModeEnabled: false,
        mainWindowClickThroughEnabled: false,
        mainWindowAlwaysOnTop: true,
        mainWindowBorderVisible: false,
        playerChromeHidden: false,
        playerChromeVisibilityMode: 'auto-hide',
        exportState: { status: 'idle', progress: 0, countdown: 0, error: null },
        isDaylight: false,
        lyrics: remoteLyrics,
        lyricOffsetMs: state.offset,
        subtitleContentMode: 'translation',
        remoteLyricLayout: {
            // 单行模式：下一行内容可配置；默认下一句，在正下方。
            pairs: 1,
            rows: [
                'original',
                state.remoteNextLineMode === 'translation'
                    ? 'translation'
                    : state.remoteNextLineMode === 'romanization'
                        ? 'romanization'
                        : state.remoteNextLineMode === 'none'
                            ? 'none'
                            : 'original',
                'original',
                'none',
            ],
        },
        isLiked: false,
        canLike: false,
        updatedAt: Date.now(),
        clockRevision: 0,
    };
};

const resetLyricPolling = () => {
    lyricCache = null;
    lyricCacheRev = Number.NaN;
    lyricPollKey = '';
    lyricPollAttempts = 0;
    lyricRematchKey = '';
};

const emit = () => {
    current = buildSnapshot();
    listeners.forEach(listener => listener(current as Snapshot));
};

const ensureTimer = () => {
    if (timer != null) return;
    current = buildSnapshot();
    timer = window.setInterval(emit, 700);
};
const stopTimer = () => {
    if (timer == null) return;
    window.clearInterval(timer);
    timer = undefined;
};

export const refreshRemoteSnapshot = () => {
    resetLyricPolling();
    if (timer == null && listeners.size > 0) timer = window.setInterval(emit, 700);
    emit();
};

const pointerListeners = new Set<(inside: boolean) => void>();
let pointerTimer: number | undefined;

export const installRemoteShim = () => {
    const target = window as unknown as { electron?: Record<string, unknown> };
    if (target.electron?.__foliaLiteRemote) return;
    const bridge = {
        __foliaLiteRemote: true,
        getRemoteControlSnapshot: async () => {
            ensureTimer();
            return current ?? (current = buildSnapshot());
        },
        onRemoteControlSnapshot: (callback: (snapshot: Snapshot) => void) => {
            ensureTimer();
            listeners.add(callback);
            return () => {
                listeners.delete(callback);
                if (listeners.size === 0) stopTimer();
            };
        },
        getRemoteControlWindowSettings: async () => {
            const state = readState();
            return {
                hideTitlebar: true,
                clickThrough: false,
                expandCover: state.remoteExpandCover !== false,
                textShade: Boolean(state.remoteTextShade),
                alwaysOnTopSupported: true,
            };
        },
        onRemoteControlWindowSettingsChanged: () => () => {},
        getRemoteControlAlwaysOnTop: async () => true,
        setRemoteControlAlwaysOnTop: async () => true,
        closeRemoteControl: async () => closeRemoteWindow(),
        sendRemoteControlCommand: (command: { type: string; time?: number }) => {
            switch (command.type) {
                case 'play-pause':
                    control('toggle');
                    break;
                case 'play':
                    control('play');
                    break;
                case 'pause':
                    control('pause');
                    break;
                case 'previous':
                    control('prev');
                    break;
                case 'next':
                    control('next');
                    break;
                case 'seek':
                    if (typeof command.time === 'number') control('seek', Math.round(command.time * 1000));
                    break;
                default:
                    break;
            }
        },
        setRemoteControlQueueExpansion: async () => undefined,
        onRemoteControlPointerInside: (callback: (inside: boolean) => void) => {
            pointerListeners.add(callback);
            const enter = () => {
                pointerListeners.forEach(listener => listener(true));
                if (pointerTimer) window.clearTimeout(pointerTimer);
                // 长时间不操作才进入 idle，让上游的封面展开逻辑有机会出现。
                pointerTimer = window.setTimeout(() => {
                    pointerListeners.forEach(listener => listener(false));
                }, 2500);
            };
            const leave = () => {
                // A real mouse leaving still restores idle immediately.
                if (pointerTimer) window.clearTimeout(pointerTimer);
                pointerListeners.forEach(listener => listener(false));
            };
            document.addEventListener('touchstart', enter, { passive: true });
            document.addEventListener('mousedown', enter);
            document.addEventListener('touchmove', enter, { passive: true });
            document.addEventListener('mousemove', enter);
            document.addEventListener('mouseleave', leave);
            return () => {
                pointerListeners.delete(callback);
                document.removeEventListener('touchstart', enter);
                document.removeEventListener('mousedown', enter);
                document.removeEventListener('touchmove', enter);
                document.removeEventListener('mousemove', enter);
                document.removeEventListener('mouseleave', leave);
            };
        },
        getRemoteControlPointerInside: async () => false,
    };
    target.electron = { ...(target.electron ?? {}), ...bridge };
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshRemoteSnapshot();
    });
};

import i18n from 'i18next';
import { listMods, type InstalledMod } from '../bridge';
import { getRecentCompletedLine, getUpcomingLine, getUpcomingLines } from '@/components/visualizer/runtime';
import { buildWordColorRanges, resolveWordColor } from '@/components/visualizer/wordColoring';
import { getLineRenderEndTime } from '@/utils/lyrics/renderHints';
import { segmentLyricWords } from '@/utils/lyrics/wordSegmentation';
import { isPureMusicLyricText } from '@/utils/lyrics/pureMusic';
import { resolveThemeFontStack, resolveThemeFontWeight, resolveThemeTranslationFontStack } from '@/utils/fontStacks';

/** The parts of a host Line the Folium lyrics helpers read; everything else passes through. */
type ModLine = {
    fullText?: string;
    wordSegments?: string[];
    autoWordSegments?: string[];
    startTime?: number;
    endTime?: number;
    renderHints?: { renderEndTime?: number };
};

export type LiteModRegistration = {
    kind: 'visualizer' | 'background';
    modId: string;
    id: string;
    mode: string;
    label: string;
    def: Record<string, unknown>;
};

const registrations = new Map<string, LiteModRegistration>();
const listeners = new Set<() => void>();
let snapshot: LiteModRegistration[] = [];
let loaded = false;
let loading: Promise<void> | null = null;

const notify = () => {
    snapshot = Array.from(registrations.values());
    listeners.forEach(listener => listener());
};

/**
 * 模组给的 FoliumLabel（{ 'zh-CN': …, en: …, 'zh-TW': … }）按当前界面语言取。
 *
 * 以前这里只挑 zh、设置项那边只认 zh-CN，所以切换语言后模组的设置名和选项都不动。
 * 现在按 当前语言 → 另一档中文 → 英文 → 第一个有译文的 顺序回落，且每次取值都重新算，
 * 语言一变（LiteApp 会整棵树重画）显示的文字就跟着换。
 */
const MOD_LANGUAGE_ORDER = ['zh-CN', 'zh-TW', 'en', 'in', 'vi'];

const currentModLanguage = (): string => {
    const language = String(i18n.language || document.documentElement.lang || 'zh-CN');
    const lower = language.toLowerCase();
    if (lower === 'miao') return 'zh-CN';
    const exact = MOD_LANGUAGE_ORDER.find(code => code.toLowerCase() === lower);
    if (exact) return exact;
    if (lower.startsWith('zh-hant') || lower === 'zh-tw' || lower === 'zh-hk') return 'zh-TW';
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower === 'in' || lower === 'id') return 'in';
    return 'en';
};

export const resolveModText = (label: unknown, fallback: string): string => {
    if (typeof label === 'string') return label.trim() ? label : fallback;
    if (label && typeof label === 'object') {
        const value = label as Record<string, unknown>;
        const language = currentModLanguage();
        const order = [language, language === 'zh-TW' ? 'zh-CN' : 'zh-TW', 'en', 'zh-CN', ...MOD_LANGUAGE_ORDER];
        for (const code of order) {
            const text = value[code];
            if (typeof text === 'string' && text.trim()) return text;
        }
        const first = Object.values(value).find(item => typeof item === 'string' && item.trim());
        return typeof first === 'string' ? first : fallback;
    }
    return fallback;
};

const labelOf = resolveModText;

const register = (kind: LiteModRegistration['kind'], modId: string) => (def: Record<string, unknown>) => {
    const id = String(def.id ?? '');
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`${kind}.register: invalid id`);
    if (typeof def.mount !== 'function') throw new Error(`${kind}.register: mount must be a function`);
    const mode = `mod:${modId}:${id}`;
    const fallbackLabel = `${modId}:${id}`;
    registrations.set(mode, {
        kind,
        modId,
        id,
        mode,
        // getter：每次读都按当前语言重新解析，切语言后样式名跟着变。
        get label() { return labelOf(def.label, fallbackLabel); },
        def,
    });
    notify();
    return { id: mode, unregister: () => { registrations.delete(mode); notify(); } };
};

// 沙箱只允许注册；其它成员返回 undefined，而不是在属性探测（typeof folium.lyrics?.segmentWords）
// 时直接抛错，否则模组会在 mount 前就被中断。
const deny = (_name: string) => () => undefined;

/**
 * 当前挂着的模组上下文（舞台或背景最近一次 mount 的那份）。
 *
 * 模组装进来后，很多是照着 folia-major 的契约写的：打开自己的「操作台」浮层时会调
 * `folium.playback.getState()` 拿当前歌曲/进度、调 `folium.lyrics.getLines()` 拿当前歌词。
 * lite 早期把 playback 整块封成「任何成员都返回 undefined」的空壳，歌词服务也只有纯函数助手，
 * 于是 `folium.playback.getState()` 返回 undefined，读 `.song` 直接 TypeError，浮层中断，
 * 表现就是「打开文字PV 操作台一片黑、读不到歌词」。这里接上宿主上下文里的 getter，
 * 每次读最新值，不会停在挂载那一刻。
 */
type LiteModLiveContext = {
    lines?: readonly unknown[];
    song?: { id?: string | null; title?: string; artist?: string; album?: string } | null;
    lyricTime?: { get?: () => number };
    getDuration?: () => number;
    isPaused?: () => boolean;
} | null;

let liveContext: LiteModLiveContext = null;

export const publishLiteModLive = (ctx: LiteModLiveContext): void => {
    liveContext = ctx;
};

export const clearLiteModLive = (ctx: LiteModLiveContext): void => {
    if (liveContext === ctx) liveContext = null;
};

/** 受限 Folium：只暴露 visualizers / backgrounds 两个注册表。 */
const makeFolium = (modId: string) => {
    const disposers: Array<() => void> = [];
    return {
        modId,
        host: { folium: { major: 2, minor: 1 }, folia: '1.1.0-lite' },
        env: { context: 'main' },
        log: { info: () => {}, warn: () => {}, error: () => {} },
        registries: {
            visualizers: { register: register('visualizer', modId) },
            backgrounds: { register: register('background', modId) },
            // 这些注册表不属于歌词/背景，模组探测或注册时给无操作实现，避免整包崩掉。
            tunings: { register: () => ({ dispose: () => {} }) },
            settingsSections: { register: () => ({ settings: { get: () => ({}), set: () => {}, reset: () => {}, onChange: () => () => {} } }) },
            commands: { register: () => ({}) },
            stageLayers: { register: () => ({}) },
            playerPanelTabs: { register: () => ({}) },
            homeTabs: { register: () => ({}) },
        },
        every: (ms: number, fn: () => void) => {
            const timer = window.setInterval(fn, ms);
            const dispose = () => window.clearInterval(timer);
            disposers.push(dispose);
            return dispose;
        },
        onDispose: (fn: () => void) => { disposers.push(fn); },
        theme: {
            resolveFontStack: (theme: { fontFamilyStack?: string[]; fontFamily?: string }) =>
                resolveThemeFontStack(theme as never),
            resolveTranslationFontStack: (theme: { fontFamilyStack?: string[]; fontFamily?: string }) =>
                resolveThemeTranslationFontStack(theme as never),
            resolveFontWeight: (theme: { fontWeight?: number }, fallback: number) =>
                resolveThemeFontWeight(theme as never, fallback),
        },
        // 只读的真实状态：lite 只是镜像系统通知里的播放器，控制类动作在 lite 上不生效，
        // 但必须存在且不抛错，否则模组的操作台一进来就崩。
        playback: {
            getState: () => {
                const song = liveContext?.song ?? null;
                const paused = liveContext?.isPaused?.();
                return {
                    song: song
                        ? {
                            id: song.id ?? null,
                            title: song.title ?? '',
                            artist: song.artist ?? '',
                            album: song.album ?? null,
                            source: null,
                            ref: null,
                        }
                        : null,
                    state: song ? (paused ? 'paused' : 'playing') : 'stopped',
                    position: liveContext?.lyricTime?.get?.() ?? 0,
                    duration: liveContext?.getDuration?.() ?? 0,
                    liked: false,
                    canLike: false,
                };
            },
            play: () => {},
            pause: () => {},
            toggle: () => {},
            seek: () => {},
            seekToLyricTime: () => {},
            next: () => {},
            previous: () => {},
            playSong: async () => false,
            enqueue: () => false,
            shuffleQueue: () => false,
            toggleLike: () => false,
            getVolume: () => ({ volume: 1, muted: false }),
            setVolume: () => {},
            getQueue: () => [],
            getLoopMode: () => 'off',
        },
        ui: new Proxy({}, { get: deny('folium.ui') }),
        net: new Proxy({}, { get: deny('folium.net') }),
        storage: new Proxy({}, { get: deny('folium.storage') }),
        secrets: new Proxy({}, { get: deny('folium.secrets') }),
        account: new Proxy({}, { get: deny('folium.account') }),
        omni: new Proxy({}, { get: deny('folium.omni') }),
        rpc: new Proxy({}, { get: deny('folium.rpc') }),
        events: new Proxy({}, { get: deny('folium.events') }),
        lyrics: {
            // 模组的操作台拿歌词就走这里；lite 之前没有这两个成员，调用直接 TypeError。
            getLines: () => (liveContext?.lines ?? []) as never,
            refresh: () => {},
            // Folium 的 `segmentWords` 返回 { segment, index, isWordLike }（不是宿主 Line.words 的
            // { text, startTime, endTime }）。跳一跳按 `.segment` 取词，形状不对就一句都排不出来。
            segmentWords: (line: ModLine | null | undefined) => segmentLyricWords({
                fullText: line?.fullText ?? '',
                wordSegments: line?.wordSegments,
                autoWordSegments: line?.autoWordSegments,
            } as never),
            getLineRenderEndTime: (line: ModLine | null | undefined) => (
                line ? getLineRenderEndTime(line as never) : Number.NEGATIVE_INFINITY
            ),
            getRecentCompletedLine: (lines: readonly ModLine[], lineIndex: number, time: number) =>
                getRecentCompletedLine({
                    lines: lines as never,
                    currentLineIndex: lineIndex,
                    currentTime: time,
                    getLineEndTime: line => getLineRenderEndTime(line),
                }) as never,
            getUpcomingLine: (lines: readonly ModLine[], lineIndex: number, time: number) =>
                getUpcomingLine(lines as never, lineIndex, time) as never,
            getUpcomingLines: (lines: readonly ModLine[], lineIndex: number, count?: number) =>
                getUpcomingLines(lines as never, lineIndex, count) as never,
            buildWordColorRanges: (fullText: string, wordColors: unknown) =>
                buildWordColorRanges(fullText, wordColors as never),
            resolveWordColor: (
                wordText: string,
                wordColors: unknown,
                fallbackColor: string,
                options?: { cjkMatchMode?: 'target-contains-token' | 'bidirectional-contains' | 'exact' },
            ) => resolveWordColor(wordText, wordColors as never, fallbackColor, {
                cjkMatchMode: options?.cjkMatchMode,
            }),
            isPureMusicText: (text: string) => isPureMusicLyricText(typeof text === 'string' ? text : null),
        },
        visualizer: new Proxy({}, { get: deny('folium.visualizer') }),
    };
};

export async function loadLiteMods(force = false): Promise<void> {
    if (loading) return loading;
    if (loaded && !force) return;
    loading = (async () => {
        const mods = listMods().filter((mod: InstalledMod) => !mod.hasMain && mod.client && mod.enabled !== false);
        // 注意：force 重载不要先把现有注册表清空。
        // 清空会让当前选中的模组动画在重新导入期间短暂变成默认样式，而且有些模组
        // 的 default 不能安全地重复执行；保持旧注册直到重载结束，活跃模组始终有样式，
        // 最后只删掉已禁用/已卸载模组的注册。
        for (const mod of mods) {
            try {
                const url = new URL(`/mods/${encodeURIComponent(mod.dir)}/${mod.client!.replace(/^\/+/, '')}`, window.location.origin).href;
                const module = await import(/* @vite-ignore */ url) as {
                    default?: (folium: unknown) => void | (() => void);
                };
                if (typeof module.default === 'function') {
                    module.default(makeFolium(mod.id));
                }
            } catch {
                // 加载失败的模组直接跳过：面板里不再显示原因，也不再写日志。
            }
        }
        if (force) {
            const activeIds = new Set(mods.map(mod => mod.id));
            let changed = false;
            for (const [mode, item] of Array.from(registrations.entries())) {
                if (!activeIds.has(item.modId)) {
                    registrations.delete(mode);
                    changed = true;
                }
            }
            if (changed) notify();
        }
        loaded = true;
        // 没有已启用模组时也要通知一次，播放页才知道“加载完了但确实没有这个模组”。
        notify();
    })();
    try {
        await loading;
    } finally {
        loading = null;
    }
}

export const getLiteModRegistrations = (): LiteModRegistration[] => snapshot;

/** 模组列表是否已经完成一轮加载；加载中不能显示“模组已禁用”提示。 */
export const areLiteModsLoaded = (): boolean => loaded;

export const subscribeLiteMods = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

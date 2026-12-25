import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_THEME } from '@/services/baseThemes';
import { saveToCache } from '@/services/db';
import {
    FALLBACK_AI_DUAL_THEME,
    sanitizeDualTheme,
} from '@/services/themeSanitizer';
import { parseAiThemeJsonInput, THEME_GENERATION_PROMPT_PREFIX, buildThemeSourcePrompt } from '@/utils/aiThemePrompts';
import {
    getCachedThemeStateForSong,
    getLastDualTheme,
} from '@/services/themeCache';
import {
    applyStoredAnimationIntensityToDualTheme,
    isThemeAnimationIntensity,
    readStoredAnimationIntensity,
    readStoredThemeAutoGenerateEnabled,
    readStoredThemeAutoSwitchEnabled,
    readStoredThemeGenerationSource,
    saveStoredAnimationIntensity,
    saveStoredLastAppliedThemePointer,
    saveStoredThemeAutoGenerateEnabled,
    saveStoredThemeAutoSwitchEnabled,
    saveStoredThemeGenerationSource,
    type ThemeGenerationSource,
} from '@/services/themePreferences';
import { useThemeQuickEditorStore } from '@/stores/useThemeQuickEditorStore';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
import { lt, ltp } from '../i18n/liteT';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import type { ThemeAnimationIntensity } from '@/services/themePreferences';
import type { DualTheme, SongResult, Theme, ThemeMode } from '@/types';
import {
    aiCloudLookupNative,
    aiCloudUploadNative,
    aiSettings,
    generateAiThemeNative,
    cachedAiTheme,
    pushThemeNative,
    readNativeThemeCache,
    saveAiThemeNative,
    writeNativeThemeCache,
} from '../bridge';

const ACTIVE_THEME_KEY = 'folia_lite_active_theme_v1';
const CUSTOM_DUAL_THEME_KEY = 'custom_dual_theme';

/*
 * 云端那份主题的键只认「歌名 + 歌手」—— 原版客户端就是这么算的（主题跟着歌走，
 * 翻唱/现场版歌词不同、配色还是那套）。Lite 的 SongResult 见过 name/title 两种
 * 形状，这里都把住，取不到就返回空串，调用方据此放弃查云。
 */
const cloudSongTitle = (song: unknown): string => {
    const value = song as { title?: unknown; name?: unknown } | null;
    return String(value?.title ?? value?.name ?? '').trim();
};

const cloudSongArtist = (song: unknown): string => {
    const artists = (song as { artists?: unknown } | null)?.artists;
    if (!Array.isArray(artists)) return '';
    return artists
        .map(artist => (typeof artist === 'string'
            ? artist
            : String((artist as { name?: unknown } | null)?.name ?? '')))
        .map(name => name.trim())
        .filter(Boolean)
        .join('、');
};

/** 云缓存开关（面板 AI 页那个「云缓存」）：默认开，关掉就完全不碰网络。 */
export const CLOUD_CACHE_TOGGLE_KEY = 'lite_cloud_cache_enabled';

export const isCloudCacheEnabled = (): boolean => {
    try {
        return window.localStorage.getItem(CLOUD_CACHE_TOGGLE_KEY) !== '0';
    } catch {
        return true;
    }
};

type ActiveTheme = { dual: DualTheme; mode: ThemeMode; songKey?: string | null };

const readActiveTheme = (): ActiveTheme | null => {
    const parse = (raw: string | null): ActiveTheme | null => {
        if (!raw) return null;
        try {
            const parsed = JSON.parse(raw) as Partial<ActiveTheme>;
            if (!parsed.dual) return null;
            const mode: ThemeMode = parsed.mode === 'custom' || parsed.mode === 'ai' ? parsed.mode : 'default';
            return { dual: sanitizeDualTheme(parsed.dual), mode, songKey: parsed.songKey ?? null };
        } catch {
            return null;
        }
    };
    let local: string | null = null;
    try {
        local = localStorage.getItem(ACTIVE_THEME_KEY);
    } catch {
        // ignore
    }
    // 原生主题缓存优先补位：悬浮窗/刷新后的页面即使 localStorage 暂时不可用也能拿到同一主题。
    return parse(local) ?? parse(readNativeThemeCache());
};

const readCustomTheme = (): DualTheme | null => {
    try {
        const raw = localStorage.getItem(CUSTOM_DUAL_THEME_KEY);
        return raw ? sanitizeDualTheme(JSON.parse(raw) as DualTheme) : null;
    } catch {
        return null;
    }
};

/** AI 主题的关键词高亮来自 wordColors；旧缓存可能只有配色，没有它就不算可用缓存。 */
const hasKeywordColors = (theme: DualTheme | null | undefined) => Boolean(
    theme?.dark?.wordColors?.length || theme?.light?.wordColors?.length,
);

export type LiteThemeController = ReturnType<typeof useLiteTheme>;

/**
 * Lite 的主题控制器：AI/custom 主题应用、按歌曲缓存、以及给悬浮窗用的同步缓存。
 * 没有主题时不引入半套颜色，而是继续使用最后一次缓存的主题/default，保证主界面和悬浮窗完全一致。
 */
export function useLiteTheme(
    song: SongResult | null,
    coverUrl: string | null,
    lyricsText = '',
    positionMs = 0,
    durationMs = 0,
    /**
     * 远端主题（控制端接受主题 / 被控端被覆盖）：传进来就强制用它，本机不再生成/挑主题。
     * 这样两边的强调色、关键词高亮色完全一致，也不会出现「生成到一半换了个色」。
     */
    remoteTheme: DualTheme | null = null,
    /**
     * 控制端已连接但还没收到主题：先等一会儿，别在本机抢先生成 AI 主题。
     * 过了等待时间仍没收到，再按原来的逻辑本机生成。
     */
    remoteThemePending = false,
) {
    const initial = useMemo(readActiveTheme, []);
    const [dualTheme, setDualTheme] = useState<DualTheme | null>(initial?.dual ?? null);
    const [mode, setMode] = useState<ThemeMode>(initial?.mode ?? 'default');
    const [customTheme, setCustomTheme] = useState<DualTheme | null>(readCustomTheme);
    const [cachedName, setCachedName] = useState(initial?.dual?.dark.name ?? '');
    const [autoSwitchEnabled, setAutoSwitchEnabled] = useState(readStoredThemeAutoSwitchEnabled);
    const [autoGenerateEnabled, setAutoGenerateEnabled] = useState(readStoredThemeAutoGenerateEnabled);
    const [generationSource, setGenerationSource] = useState<ThemeGenerationSource>(readStoredThemeGenerationSource);
    // 动画强度存在 themePreferences 的独立键里（不在 dualTheme 持久化内容中）；这里拿一份响应式副本。
    const [animationIntensity, setAnimationIntensity] = useState<ThemeAnimationIntensity>(readStoredAnimationIntensity);
    const [songHasCache, setSongHasCache] = useState(false);
    const [cacheCheckedKey, setCacheCheckedKey] = useState<string | null>(null);
    const [generating, setGenerating] = useState(false);
    const nativeThemeRef = useRef(readNativeThemeCache());
    const [aiError, setAiError] = useState('');
    const requestRef = useRef(0);
    const autoGeneratedRef = useRef(new Set<string>());

    const songKey = song ? getPlaybackSongKey(song) : null;
    const lyricsFontStyle = useTypographySettingsStore(state => state.lyricsFontStyle);
    const lyricsCustomFont = useTypographySettingsStore(state => state.lyricsCustomFont);
    const lyricsFontFallbackFamilies = useTypographySettingsStore(state => state.lyricsFontFallbackFamilies);

    const persist = useCallback((theme: DualTheme, nextMode: ThemeMode, key?: string | null) => {
        const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(theme));
        setDualTheme(normalized);
        setAnimationIntensity(normalized.dark.animationIntensity);
        setMode(nextMode);
        setCachedName(normalized.dark.name || '自定义主题');
        try {
            const serialized = JSON.stringify({
                dual: normalized,
                mode: nextMode,
                songKey: key ?? null,
            });
            localStorage.setItem(ACTIVE_THEME_KEY, serialized);
            nativeThemeRef.current = serialized;
            // 同时写进原生：悬浮窗不需要等主页面/IndexedDB 就能读到同一主题。
            writeNativeThemeCache(serialized);
            // 广播给播放页、悬浮窗、锁屏三个 WebView。
            pushThemeNative(serialized);
        } catch {
            // localStorage 被禁用时仍保留本次运行内的主题。
        }
        void saveToCache('last_dual_theme', normalized).catch(() => {});
        if (key) void saveToCache(`dual_theme_${key}`, normalized).catch(() => {});
        saveStoredLastAppliedThemePointer(nextMode);
        // 不在这里 reloadOverlay()：主题已经通过上面 pushThemeNative 的 ThemePush 广播 + 原生
        // activeThemeJson 缓存动态送进悬浮窗 / 锁屏 / 妙控窗 / 壁纸的 __foliaThemePushed（或在它们的
        // 900ms applyNative 兜底轮询里读到），各页就地 setDualTheme 做颜色过渡。以前这里调
        // reload 会把悬浮窗/壁纸 WebView 整个销毁重建，每次 AI 主题生效都闪一下。
    }, []);

    // 原生广播：无论哪个页面生成了主题，另外两个页面都立即应用同一份。
    useEffect(() => {
        (window as unknown as { __foliaThemePushed?: (raw: string) => void }).__foliaThemePushed = raw => {
            try {
                const parsed = JSON.parse(raw) as Partial<DualTheme> & {
                    dual?: DualTheme;
                    mode?: ThemeMode;
                    songKey?: string;
                };
                // persist() 广播的是 { dual, mode, songKey }，手动/历史消息可能是裸 DualTheme。
                const dual = parsed.dual ?? (parsed as DualTheme);
                if (!dual.light || !dual.dark) return;
                const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(dual));
                setDualTheme(normalized);
                setAnimationIntensity(normalized.dark.animationIntensity);
                setMode(parsed.mode === 'custom' ? 'custom' : 'ai');
                setCachedName(normalized.dark.name || 'AI 主题');
                setSongHasCache(true);
                const serialized = JSON.stringify({
                    dual: normalized,
                    mode: parsed.mode === 'custom' ? 'custom' : 'ai',
                    songKey: parsed.songKey ?? songKey,
                });
                localStorage.setItem(ACTIVE_THEME_KEY, serialized);
                // 已经收到这次 push 并就地应用了：把原生缓存指针对齐，别让 900ms 的 applyNative
                // 兜底轮询又把同一份主题 set 一次（会触发第二次过渡）。
                nativeThemeRef.current = raw;
            } catch {
                // 广播内容不合法就忽略，等下一次同步。
            }
        };
        return () => {
            delete (window as unknown as { __foliaThemePushed?: (raw: string) => void }).__foliaThemePushed;
        };
    }, [songKey]);

    // Gecko 没有 addJavascriptInterface 的广播注入；原生后台预取写进
    // Prefs.activeThemeJson 后，这里轮询一次把它应用到当前页面。
    // 同时兜底稳定版 WebView 被冻结导致 __foliaThemePushed 没执行的情况。
    useEffect(() => {
        const applyNative = () => {
            const raw = readNativeThemeCache();
            if (!raw || raw === nativeThemeRef.current) return;
            nativeThemeRef.current = raw;
            try {
                const parsed = JSON.parse(raw) as Partial<DualTheme> & {
                    dual?: DualTheme;
                    mode?: ThemeMode;
                };
                const dual = parsed.dual ?? (parsed as DualTheme);
                if (!dual?.light || !dual?.dark) return;
                const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(dual));
                if (!hasKeywordColors(normalized)) return;
                setDualTheme(normalized);
                setAnimationIntensity(normalized.dark.animationIntensity);
                setMode(parsed.mode === 'custom' ? 'custom' : 'ai');
                setCachedName(normalized.dark.name || 'AI 主题');
                setSongHasCache(true);
            } catch {
                // 原生缓存损坏就忽略，等下一次推送。
            }
        };
        const timer = window.setInterval(applyNative, 900);
        return () => window.clearInterval(timer);
    }, []);

    // 启动时没有活动主题就从上一次缓存恢复；主界面/悬浮窗共用同一份 IndexedDB。
    useEffect(() => {
        if (initial?.dual) return;
        let alive = true;
        void getLastDualTheme().then(theme => {
            if (!alive || !theme || readActiveTheme()?.dual) return;
            const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(theme));
            setDualTheme(normalized);
            setCachedName(normalized.dark.name || '上次使用的主题');
        }).catch(() => {});
        return () => {
            alive = false;
        };
    }, [initial?.dual]);

    // 切歌先清掉上一首的缓存判断；缓存检查本身不依赖自动切换开关，否则关掉自动切换后
    // 自动生成会把“没有缓存”误当成“有缓存”。
    useEffect(() => {
        setSongHasCache(false);
        setCacheCheckedKey(null);
        if (songKey) autoGeneratedRef.current.delete(String(songKey));
    }, [songKey]);

    /*
     * 本地缓存没有时先问云（api.folia-ce.cn 的公开接口，服务端一行没改）。
     *
     * 两条命中路径都由原生判完再回来：精确键命中（歌名+歌手），以及按歌名搜到的候选里
     * 「它标的高亮词在这段歌词里 100% 全在」的那一条 —— 同一首歌多个候选同时匹配时，
     * 原生一次把全部候选带回来，这里取第一条、其余留着（`entries`）。
     *
     * 命中就往本地落一份：切回来不用再问；没命中/连不上都当成「没有」，照常生成。
     */
    const applyCloudTheme = useCallback(async (token: number): Promise<boolean> => {
        if (!isCloudCacheEnabled()) return false;
        const key = songKey ? String(songKey) : '';
        const title = cloudSongTitle(song);
        if (!key || !title) return false;
        const result = await aiCloudLookupNative(title, cloudSongArtist(song), lyricsText);
        if (token !== requestRef.current) return false;
        if (result.status !== 'hit') return false;
        try {
            const theme = applyStoredAnimationIntensityToDualTheme(
                sanitizeDualTheme(JSON.parse(result.payload) as DualTheme),
            );
            // 高亮颜色没到之前不能换主题；否则画面会先出现一份无高亮的颜色，
            // 再被真正的 AI 高亮替换，看起来就是闪两次。
            if (!hasKeywordColors(theme)) return false;
            persist(theme, 'ai', key);
            saveAiThemeNative(key, JSON.stringify(theme));
            setSongHasCache(true);
            setCacheCheckedKey(key);
            setStatusMessage({
                type: 'success',
                text: ltp('toast.cloudTheme', '已用上云端主题：{{name}}', { name: theme.dark.name || theme.light.name || lt('auto.cf2ef064bd', 'AI 主题') }),
            });
            return true;
        } catch {
            return false;
        }
    }, [lyricsText, persist, song, songKey]);

    // 当前歌曲缓存：有 wordColors 的 AI 主题才算可用；旧的无高亮缓存视为没有。
    useEffect(() => {
        if (!songKey) {
            setSongHasCache(false);
            setCacheCheckedKey(null);
            return undefined;
        }
        const token = ++requestRef.current;
        const key = String(songKey);
        const apply = (theme: DualTheme) => {
            const valid = hasKeywordColors(theme);
            setSongHasCache(valid);
            setCacheCheckedKey(key);
            if (valid && autoSwitchEnabled) {
                persist(theme, 'ai', key);
            }
            return valid;
        };
        const cachedNative = cachedAiTheme(key);
        if (cachedNative) {
            try {
                const cachedTheme = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(JSON.parse(cachedNative) as DualTheme));
                apply(cachedTheme);
                return undefined;
            } catch {
                // 原生缓存坏了就继续走 IndexedDB。
            }
        }
        void getCachedThemeStateForSong(song).then(async cached => {
            if (token !== requestRef.current) return;
            if (cached.kind === 'dual') {
                apply(cached.theme);
                return;
            }
            if (cached.kind === 'legacy') {
                apply({ light: cached.theme, dark: cached.theme });
                return;
            }
            /* 本地两份都没有 → 先问云；云端也没有才轮到生成。 */
            const fromCloud = await applyCloudTheme(token);
            if (token !== requestRef.current) return;
            if (!fromCloud) {
                setSongHasCache(false);
                setCacheCheckedKey(key);
            }
        }).catch(() => {
            setSongHasCache(false);
            setCacheCheckedKey(key);
        });
        return () => {
            requestRef.current++;
        };
    }, [applyCloudTheme, autoSwitchEnabled, persist, song, songKey]);

    const generateTheme = useCallback(async (text?: string) => {
        const source = (text ?? lyricsText).trim().slice(0, 6000);
        if (!source) {
            setAiError(lt('toast.noLyricsTheme', '现在没有歌词，没法生成主题'));
            setStatusMessage({ type: 'error', text: lt('toast.noLyricsTheme', '现在没有歌词，没法生成主题') });
            return false;
        }
        // 先看原生缓存，三端共用，避免重复请求。
        try {
            const cached = cachedAiTheme(String(songKey));
            if (cached) {
                const theme = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(JSON.parse(cached) as DualTheme));
                if (hasKeywordColors(theme)) {
                    persist(theme, 'ai', String(songKey));
                    setSongHasCache(true);
                    setStatusMessage({ type: 'success', text: ltp('toast.cachedTheme', '已用上缓存主题：{{name}}', { name: theme.dark.name || lt('auto.cf2ef064bd', 'AI 主题') }) });
                    return true;
                }
                // 旧缓存没有 wordColors，不能当成可用主题；继续走生成。
            }
        } catch {
            // 缓存损坏就重新请求。
        }
        /*
         * 本地两份缓存都没有 → **先问云**：别人生成过就直接拿来用，不再烧一次模型。
         * 云端也没有（或连不上）才往下走生成。
         */
        if (await applyCloudTheme(requestRef.current)) {
            setAiError('');
            return true;
        }
        /*
         * 云端也没有：直接去生成。**不要**在这里用 `hasAiKey()` 提前拦——
         * 那个判断和真实的原生状态可能不同步（界面已经显示「已保存」，这里却以为没填，
         * 于是永远弹「请先填密钥」）。密钥到底有没有，交给原生 `AiClient.generate` 判断，
         * 它没填会回一条明确的错误。
         */
        setGenerating(true);
        setAiError('');
        setStatusMessage({ type: 'info', text: lt('toast.themeThinking', '正在想主题…') });
        try {
            const remainingMs = Math.max(0, durationMs - positionMs);
            if (durationMs > 0 && remainingMs <= 10_000) {
                throw new Error('只剩不到 10 秒，已停止生成');
            }
            // 允许等到歌曲只剩 10 秒；没有时长信息时给一个较长的固定上限。
            const timeoutMs = durationMs > 0
                ? Math.max(10_000, remainingMs - 10_000)
                : 600_000;
            const prompt = `${THEME_GENERATION_PROMPT_PREFIX}\n\n${buildThemeSourcePrompt(source, false, song?.title)}`;
            const raw = await generateAiThemeNative(prompt, timeoutMs);
            const parsed = parseAiThemeJsonInput(raw);
            if (!parsed.light || !parsed.dark) {
                throw new Error('AI 返回的不是双主题 JSON');
            }
            const applied = sanitizeDualTheme(parsed as DualTheme);
            persist(applied, 'ai', songKey ? String(songKey) : null);
            setSongHasCache(true);
            if (songKey) saveAiThemeNative(String(songKey), JSON.stringify(applied));
            /* 本地先落好，再异步推云：推送失败不影响这一首已经生效的主题。 */
            if (isCloudCacheEnabled()) {
                aiCloudUploadNative(cloudSongTitle(song), cloudSongArtist(song), JSON.stringify(applied));
            }
            setStatusMessage({
                type: 'success',
                text: ltp('toast.appliedTheme', '已用上主题：{{name}}', { name: applied.dark.name || applied.light.name || lt('auto.cf2ef064bd', 'AI 主题') }),
            });
            return true;
        } catch (error) {
            const message = error instanceof Error ? error.message : 'AI 请求失败';
            setAiError(message);
            setStatusMessage({ type: 'error', text: lt('toast.themeFailed', '主题没生成出来') });
            return false;
        } finally {
            setGenerating(false);
        }
    }, [applyCloudTheme, durationMs, lyricsText, persist, positionMs, song, song?.title, songKey]);

    const [remoteThemeWaitDone, setRemoteThemeWaitDone] = useState(!remoteThemePending);
    useEffect(() => {
        if (!remoteThemePending || remoteTheme) {
            setRemoteThemeWaitDone(true);
            return undefined;
        }
        setRemoteThemeWaitDone(false);
        const timer = window.setTimeout(() => setRemoteThemeWaitDone(true), 6000);
        return () => window.clearTimeout(timer);
    }, [remoteThemePending, remoteTheme, songKey]);
    // 自动生成：当前歌曲没有可用缓存时才请求；主界面和悬浮窗的请求由原生按 prompt 去重。
    // 远端主题由对方给，本机不生成；先等对方推，等不到再自己生成。
    useEffect(() => {
        if (remoteTheme) return;
        if (remoteThemePending && !remoteThemeWaitDone) return;
        if (!autoGenerateEnabled || !songKey || songHasCache || generating) return;
        if (!cacheCheckedKey || cacheCheckedKey !== String(songKey)) return;
        const key = String(songKey);
        if (autoGeneratedRef.current.has(key)) return;
        const source = lyricsText.trim();
        if (!source) return;
        autoGeneratedRef.current.add(key);
        void generateTheme(source);
    }, [autoGenerateEnabled, cacheCheckedKey, generateTheme, generating, lyricsText, songHasCache, songKey, remoteTheme, remoteThemePending, remoteThemeWaitDone]);

    /*
     * 动画强度（calm / normal / chaotic）是 themePreferences 里独立存的一项，被控端样式同步会改它。
     * 改的时候同时更新 dualTheme 里的强度（本机主题生成/保存时也读同一个键），并广播给其它 WebView，
     * 这样悬浮窗/锁屏下次收到主题推送时也带着新强度。
     */
    const changeAnimationIntensity = useCallback((value: string) => {
        const next: ThemeAnimationIntensity = isThemeAnimationIntensity(value) ? value : 'normal';
        if (readStoredAnimationIntensity() === next && animationIntensity === next) return;
        saveStoredAnimationIntensity(next);
        setAnimationIntensity(next);
        const current = dualTheme;
        if (!current) return;
        const updated: DualTheme = {
            light: { ...current.light, animationIntensity: next },
            dark: { ...current.dark, animationIntensity: next },
        };
        setDualTheme(updated);
        try {
            const serialized = JSON.stringify({ dual: updated, mode, songKey: songKey ?? null });
            localStorage.setItem(ACTIVE_THEME_KEY, serialized);
            nativeThemeRef.current = serialized;
            writeNativeThemeCache(serialized);
            pushThemeNative(serialized);
        } catch {
            // localStorage 不可用时只保留本次运行内的强度。
        }
    }, [animationIntensity, dualTheme, mode, songKey]);

    const theme = useMemo<Theme>(() => {
        const base = remoteTheme?.dark ?? dualTheme?.dark ?? DEFAULT_THEME;
        return {
            ...base,
            // 样式同步里的强度优先于主题自带的旧值；主题生成的动画强度与它同源。
            animationIntensity,
            fontStyle: lyricsFontStyle,
            fontFamily: lyricsCustomFont?.family ?? base.fontFamily,
            fontFamilyStack: lyricsFontFallbackFamilies.length
                ? lyricsFontFallbackFamilies
                : base.fontFamilyStack,
        };
    }, [dualTheme, remoteTheme, lyricsCustomFont?.family, lyricsFontFallbackFamilies, lyricsFontStyle, animationIntensity]);

    const openEditor = useCallback(() => {
        useThemeQuickEditorStore.getState().setContext({
            aiTheme: dualTheme,
            customTheme,
            bgMode: mode,
            coverUrl,
            song,
            songKey,
            isDaylight: false,
            promptSourceText: null,
            isPureMusic: false,
            songTitle: song?.title,
        });
        useThemeQuickEditorStore.getState().openEditor('ai');
    }, [coverUrl, customTheme, dualTheme, mode, song, songKey]);

    const saveAiTheme = useCallback((next: DualTheme, editedSong: SongResult | null, editedKey: string | number | null) => {
        const key = editedKey != null ? String(editedKey) : (editedSong ? String(getPlaybackSongKey(editedSong)) : songKey);
        persist(next, 'ai', key);
        if (key) saveAiThemeNative(key, JSON.stringify(next));
    }, [persist, songKey]);

    const saveCustomTheme = useCallback((next: DualTheme) => {
        const normalized = sanitizeDualTheme(next);
        setCustomTheme(normalized);
        try {
            localStorage.setItem(CUSTOM_DUAL_THEME_KEY, JSON.stringify(normalized));
        } catch {
            // ignore
        }
        persist(normalized, 'custom', songKey ? String(songKey) : null);
    }, [persist, songKey]);

    const changeAutoSwitch = useCallback((enabled: boolean) => {
        setAutoSwitchEnabled(enabled);
        saveStoredThemeAutoSwitchEnabled(enabled);
    }, []);

    const changeAutoGenerate = useCallback((enabled: boolean) => {
        setAutoGenerateEnabled(enabled);
        saveStoredThemeAutoGenerateEnabled(enabled);
    }, []);

    const changeGenerationSource = useCallback((source: ThemeGenerationSource) => {
        setGenerationSource(source);
        saveStoredThemeGenerationSource(source);
    }, []);

    return {
        theme,
        /** 不含远端覆盖/跟随的本机主题（被控端宿主代理推送 / 控制端“覆盖被控端”用）。 */
        localTheme: dualTheme?.dark ?? DEFAULT_THEME,
        /** 当前生效的动画强度（响应式；被控端/控制端样式同步都改它）。 */
        animationIntensity,
        changeAnimationIntensity,
        dualTheme: dualTheme ?? FALLBACK_AI_DUAL_THEME,
        hasTheme: songHasCache,
        mode,
        customTheme,
        cachedName,
        autoSwitchEnabled,
        autoGenerateEnabled,
        generationSource,
        generating,
        aiError,
        generateTheme,
        openEditor,
        saveAiTheme,
        saveCustomTheme,
        changeAutoSwitch,
        changeAutoGenerate,
        changeGenerationSource,
    };
}

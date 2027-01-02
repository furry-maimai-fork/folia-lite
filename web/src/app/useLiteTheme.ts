import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_THEME } from '@/services/baseThemes';
import { saveToCache } from '@/services/db';
import {
    FALLBACK_AI_DUAL_THEME,
    sanitizeDualTheme,
} from '@/services/themeSanitizer';
import { applyAiThemeDecorationPreference } from '@/utils/aiThemeDecorations';
import { coreSwatches, savedSwatches, showMelaninPalette } from '@/utils/melaninChroma';
import { generateLocalTheme } from '@/services/localTheme/modelClient';
import { asMelaninTheme, canVaryMelaninTheme } from '@/services/localTheme/melaninTheme';
import { createCoverReader, generateFusionSongTheme } from '@/services/localTheme/songTheme';
import { isPureMusicLyricText } from '@/utils/lyrics/pureMusic';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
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
    saveStoredAnimationIntensity,
    saveStoredLastAppliedThemePointer,
    saveStoredThemeAutoGenerateEnabled,
    saveStoredThemeAutoSwitchEnabled,
} from '@/services/themePreferences';
import { useThemeQuickEditorStore } from '@/stores/useThemeQuickEditorStore';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
import { lt, ltp } from '../i18n/liteT';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import type { ThemeAnimationIntensity } from '@/services/themePreferences';
import type { DualTheme, SongResult, Theme, ThemeMode } from '@/types';
import {
    cachedTheme,
    pushThemeNative,
    readNativeThemeCache,
    saveThemeNative,
    writeNativeThemeCache,
} from '../bridge';

const ACTIVE_THEME_KEY = 'folia_lite_active_theme_v1';
const CUSTOM_DUAL_THEME_KEY = 'custom_dual_theme';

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

/**
 * Melanin 主题只在 JSON 里保存几个参考色板。用户拖动「色彩浓度」到中间值时，
 * 用同一个本地模型重放并核验原始色板，不把歌词位置或中间结果写回主题。
 * 上游同名 hook 读的是上游 playback store，Lite 的数据不经过它，因此这里显式传入歌词。
 */
function useLocalMelaninReplay(
    pair: DualTheme,
    chroma: number,
    enabled: boolean,
    lyrics: string,
    title: string,
): DualTheme {
    const model = pair.extensions?.melanin;
    const left = model?.palettes?.light;
    const right = model?.palettes?.dark;
    const { seed, primary, titleOnly } = model ?? {};
    const active = Boolean(
        enabled && left && right && seed !== undefined && chroma !== model?.level && !savedSwatches(left, chroma),
    );
    const signature = active ? JSON.stringify([...(left?.raw ?? []), ...(right?.raw ?? [])]) : '';
    const songText = titleOnly ? title : lyrics;
    const request = useMemo(() => (
        active && signature && songText.trim()
            ? {
                song: { lyrics, title, instrumental: !!titleOnly },
                seed,
                primary,
                chroma,
                verify: JSON.parse(signature) as string[],
            }
            : null
    ), [active, signature, songText, lyrics, title, seed, primary, chroma, titleOnly]);
    const key = active ? JSON.stringify([signature, seed, primary, titleOnly, chroma]) : '';
    const [answer, setAnswer] = useState<{ key: string; light: string[]; dark: string[] }>();

    useEffect(() => {
        if (!request) {
            if (!key) setAnswer(undefined);
            return undefined;
        }
        let disposed = false;
        void generateLocalTheme(request).then(result => {
            if (!disposed && !result.mismatch) {
                setAnswer({ key, light: coreSwatches(result.theme.light), dark: coreSwatches(result.theme.dark) });
            }
        }, () => {
            // 模型暂不可用时保留已保存的主题，不清空调色板。
        });
        return () => { disposed = true; };
    }, [key, request]);

    return useMemo(() => (
        answer && answer.key === key && model
            ? {
                ...pair,
                light: showMelaninPalette(pair.light, model, 'light', chroma, answer.light),
                dark: showMelaninPalette(pair.dark, model, 'dark', chroma, answer.dark),
            }
            : pair
    ), [answer, key, pair, chroma, model]);
}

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
     * 控制端已连接但还没收到主题：先等一会儿，别在本机抢先生成主题。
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
    // 动画强度存在 themePreferences 的独立键里（不在 dualTheme 持久化内容中）；这里拿一份响应式副本。
    const [animationIntensity, setAnimationIntensity] = useState<ThemeAnimationIntensity>(readStoredAnimationIntensity);
    const [songHasCache, setSongHasCache] = useState(false);
    const [cacheCheckedKey, setCacheCheckedKey] = useState<string | null>(null);
    const [generating, setGenerating] = useState(false);
    const nativeThemeRef = useRef(readNativeThemeCache());
    const [themeError, setThemeError] = useState('');
    const requestRef = useRef(0);
    const autoGeneratedRef = useRef(new Set<string>());

    const songKey = song ? getPlaybackSongKey(song) : null;
    const lyricsFontStyle = useTypographySettingsStore(state => state.lyricsFontStyle);
    const lyricsCustomFont = useTypographySettingsStore(state => state.lyricsCustomFont);
    const lyricsFontFallbackFamilies = useTypographySettingsStore(state => state.lyricsFontFallbackFamilies);
    const melaninChromaPercent = useThemeSettingsStore(state => state.melaninChromaPercent);
    const melaninHighlightPercent = useThemeSettingsStore(state => state.melaninHighlightPercent);
    const themeWordColorsEnabled = useThemeSettingsStore(state => state.aiThemeWordColorsEnabled);
    const themeLyricsIconsEnabled = useThemeSettingsStore(state => state.aiThemeLyricsIconsEnabled);
    const coverReader = useMemo(() => createCoverReader(coverUrl), [coverUrl]);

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
        // reload 会把悬浮窗/壁纸 WebView 整个销毁重建，每次主题生效都闪一下。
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
                setCachedName(normalized.dark.name || '主题');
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

    // Gecko 没有 addJavascriptInterface 的广播注入；其它页面生成主题后写进
    // Prefs.activeThemeJson，这里轮询一次把它应用到当前页面。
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
                setDualTheme(normalized);
                setAnimationIntensity(normalized.dark.animationIntensity);
                setMode(parsed.mode === 'custom' ? 'custom' : 'ai');
                setCachedName(normalized.dark.name || '主题');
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

    // 当前歌曲缓存：原生与 IndexedDB 都可用。旧版保存的主题仍然兼容；是否由本地模型
    // 补充整曲词色由显示层的装饰逻辑决定，不再要求缓存里必须有 wordColors。
    useEffect(() => {
        if (!songKey) {
            setSongHasCache(false);
            setCacheCheckedKey(null);
            return undefined;
        }
        const token = ++requestRef.current;
        const key = String(songKey);
        const apply = (theme: DualTheme) => {
            setSongHasCache(true);
            setCacheCheckedKey(key);
            if (autoSwitchEnabled) {
                persist(theme, 'ai', key);
            }
        };
        const cachedNative = cachedTheme(key);
        if (cachedNative) {
            try {
                const cachedThemeValue = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(JSON.parse(cachedNative) as DualTheme));
                apply(cachedThemeValue);
                return undefined;
            } catch {
                // 原生缓存坏了就继续走 IndexedDB。
            }
        }
        void getCachedThemeStateForSong(song).then(cached => {
            if (token !== requestRef.current) return;
            if (cached.kind === 'dual') {
                apply(cached.theme);
                return;
            }
            if (cached.kind === 'legacy') {
                apply({ light: cached.theme, dark: cached.theme });
                return;
            }
            setSongHasCache(false);
            setCacheCheckedKey(key);
        }).catch(() => {
            setSongHasCache(false);
            setCacheCheckedKey(key);
        });
        return () => {
            requestRef.current++;
        };
    }, [autoSwitchEnabled, persist, song, songKey]);

    /**
     * 用本机 Melanin-Fusion-5 生成歌曲主题，不联网、不需要 API Key。
     * 手动再次生成时，如果这首歌已有模型生成的主题，就换一个随机种子「换一版」。
     * 自动生成失败不会覆盖已有缓存；模型不可用或曲目已切换时也不会写回旧结果。
     */
    const generateTheme = useCallback(async ({ manual = true }: { manual?: boolean } = {}): Promise<boolean> => {
        const title = (song?.name ?? '').trim();
        const sourceText = lyricsText;
        if (!sourceText.trim() && !title) {
            setThemeError(lt('toast.noLyricsTheme', '现在没有歌词，没法生成主题'));
            setStatusMessage({ type: 'error', text: lt('toast.noLyricsTheme', '现在没有歌词，没法生成主题') });
            return false;
        }

        const token = requestRef.current;
        const key = songKey ? String(songKey) : null;
        setGenerating(true);
        setThemeError('');
        setStatusMessage({ type: 'info', text: lt('toast.themeThinking', '正在用本地模型配色…') });
        try {
            let previous: DualTheme | null = null;
            if (manual && key) {
                const cachedNative = cachedTheme(key);
                if (cachedNative) {
                    try {
                        previous = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(JSON.parse(cachedNative) as DualTheme));
                    } catch {
                        // 损坏的缓存不参与换版判断，生成成功后会被覆盖。
                    }
                }
                if (!previous && song) {
                    const cached = await getCachedThemeStateForSong(song);
                    if (cached.kind === 'dual') previous = cached.theme;
                }
            }

            const palette = await coverReader();
            const isPureMusic = Boolean(song?.isPureMusic)
                || (sourceText.trim() ? isPureMusicLyricText(sourceText) : false);
            const local = await generateFusionSongTheme(
                { lyrics: sourceText, title, instrumental: isPureMusic },
                palette,
                manual && canVaryMelaninTheme(previous),
                melaninChromaPercent,
            );
            if (local.fallback) {
                throw new Error('本地智能配色模型不可用，请稍后重试');
            }
            // 等模型期间切了歌：旧结果作废，不能写到新曲目界面或缓存里。
            if (token !== requestRef.current) return false;

            const generated = asMelaninTheme(local.theme);
            const applied = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(generated));
            persist(applied, 'ai', key);
            setSongHasCache(true);
            if (key) saveThemeNative(key, JSON.stringify(applied));
            setStatusMessage({
                type: 'success',
                text: ltp('toast.appliedTheme', '已用上主题：{{name}}', { name: applied.dark.name || applied.light.name || '主题' }),
            });
            return true;
        } catch (error) {
            if (token === requestRef.current) {
                const message = error instanceof Error ? error.message : '本地智能配色失败';
                setThemeError(message);
                setStatusMessage({ type: 'error', text: lt('toast.themeFailed', '主题没生成出来') });
            }
            return false;
        } finally {
            setGenerating(false);
        }
    }, [coverReader, lyricsText, melaninChromaPercent, persist, song, songKey]);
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
    // 自动生成：当前歌曲没有可用缓存时才用本地模型配色。主界面和悬浮窗各自持有 WebView，
    // 生成完会通过 ThemePush 广播同一份主题；模型在本地 worker 中运行，不发起网络请求。
    // 远端主题由对方给，本机不生成；先等对方推，等不到再自己生成。
    useEffect(() => {
        if (remoteTheme) return;
        if (remoteThemePending && !remoteThemeWaitDone) return;
        if (!autoGenerateEnabled || !songKey || songHasCache || generating) return;
        if (!cacheCheckedKey || cacheCheckedKey !== String(songKey)) return;
        const key = String(songKey);
        if (autoGeneratedRef.current.has(key)) return;
        if (!lyricsText.trim() && !(song?.name ?? '').trim()) return;
        autoGeneratedRef.current.add(key);
        void generateTheme({ manual: false });
    }, [autoGenerateEnabled, cacheCheckedKey, generateTheme, generating, lyricsText, song?.name, songHasCache, songKey, remoteTheme, remoteThemePending, remoteThemeWaitDone]);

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
            ...current,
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

    // 本地模型主题的参考色板可随「色彩浓度」在设备上重放；远端覆盖主题不参与重放。
    const rawPair = dualTheme ?? FALLBACK_AI_DUAL_THEME;
    const replayPair = useLocalMelaninReplay(
        rawPair,
        melaninChromaPercent,
        !remoteTheme,
        lyricsText,
        (song?.name ?? '').trim(),
    );
    // 装饰只在显示层做：设置更新即时生效，序列化仍只写原始主题和参考色板。
    // 上游的 applyAiThemeDecorationPreference 会把歌词绘制元数据挂到 wordColors 数组上
    // （WeakMap，无法序列化），因此每个 WebView 都必须在自己的 useLiteTheme 中重新挂一次。
    const decoratedPair = useMemo<DualTheme>(() => {
        // 上游沿用 'ai' 作为歌曲主题槽位的值（旧缓存和 ThemePark 也使用它），不代表远端 AI。
        const localPaintSlot = !remoteTheme && mode === 'ai' && dualTheme !== null;
        return {
            light: applyAiThemeDecorationPreference(
                replayPair.light,
                themeWordColorsEnabled,
                themeLyricsIconsEnabled,
                melaninHighlightPercent,
                melaninChromaPercent,
                rawPair,
                'light',
                localPaintSlot,
            ),
            dark: applyAiThemeDecorationPreference(
                replayPair.dark,
                themeWordColorsEnabled,
                themeLyricsIconsEnabled,
                melaninHighlightPercent,
                melaninChromaPercent,
                rawPair,
                'dark',
                localPaintSlot,
            ),
        };
    }, [
        dualTheme,
        melaninChromaPercent,
        melaninHighlightPercent,
        mode,
        rawPair,
        remoteTheme,
        replayPair,
        themeLyricsIconsEnabled,
        themeWordColorsEnabled,
    ]);

    const theme = useMemo<Theme>(() => {
        const base = remoteTheme?.dark ?? decoratedPair.dark ?? DEFAULT_THEME;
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
    }, [decoratedPair, remoteTheme, lyricsCustomFont?.family, lyricsFontFallbackFamilies, lyricsFontStyle, animationIntensity]);

    const openEditor = useCallback(() => {
        const isPureMusic = Boolean(song?.isPureMusic)
            || (lyricsText.trim() ? isPureMusicLyricText(lyricsText) : false);
        useThemeQuickEditorStore.getState().setContext({
            aiTheme: dualTheme,
            customTheme,
            bgMode: mode,
            coverUrl,
            song,
            songKey,
            isDaylight: false,
            promptSourceText: lyricsText,
            isPureMusic,
            songTitle: song?.name,
        });
        useThemeQuickEditorStore.getState().openEditor('ai');
    }, [coverUrl, customTheme, dualTheme, lyricsText, mode, song, songKey]);

    const saveTheme = useCallback((next: DualTheme, editedSong: SongResult | null, editedKey: string | number | null) => {
        const key = editedKey != null ? String(editedKey) : (editedSong ? String(getPlaybackSongKey(editedSong)) : songKey);
        const normalized = applyStoredAnimationIntensityToDualTheme(sanitizeDualTheme(next));
        persist(normalized, 'ai', key);
        if (key) saveThemeNative(key, JSON.stringify(normalized));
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

    const changeThemeLyricsIcons = useCallback((enabled: boolean) => {
        useThemeSettingsStore.getState().handleToggleAiThemeLyricsIcons(enabled);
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
        generating,
        themeError,
        themeLyricsIconsEnabled,
        generateTheme,
        openEditor,
        saveTheme,
        saveCustomTheme,
        changeAutoSwitch,
        changeAutoGenerate,
        changeThemeLyricsIcons,
    };
}

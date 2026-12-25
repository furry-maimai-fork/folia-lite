import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useShallow } from 'zustand/react/shallow';
import VisualizerRenderer from '@/components/visualizer/VisualizerRenderer';
import { PlayerBottomBarLayoutContext } from '@/components/floating-player/PlayerBottomBarLayoutContext';
import { resolveTextOnAccent } from '@/components/app/presentation/buildAppStyle';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import { useVisualizerBackgroundConfig } from '@/components/visualizer/useVisualizerBackgroundConfig';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { audioBands, audioPower } from '@/stores/motionSignals';
import { useLiteModel } from './useLiteModel';
import { resolveLanRole } from './lanSync';
import { useFoliaSync } from './useFoliaSync';
import { useLiteFx } from './useLiteFx';
import { useLiteAssets } from './useLiteAssets';
import { useLiteVideoBackground } from './liteVideoBackground';
import { useLiteRandomVisualizerMode } from './useLiteRandomVisualizerMode';
import { ModBackgroundHost, useLiteModRegistrations, useLiteModRegistry } from './LiteModHost';
import { areLiteModsLoaded } from './liteMods';
import { installOverlayModTransparency } from './overlayModTransparency';
import SceneHost from '@/components/scenes/engine/SceneHost';
import { VisualizerBackdropLayers } from '@/components/visualizer/VisualizerBackdrop';
import WallpaperControls from './WallpaperControls';

const LOCK_SCREEN_MODE = new URLSearchParams(window.location.search).get('lock') === '1';
/** 壁纸显示：同一块舞台直接画到动态壁纸上——界面壳全都没有，但背景 / 视频 / 场景都保留。 */
const WALLPAPER_MODE = new URLSearchParams(window.location.search).get('wallpaper') === '1';
/** 锁屏和壁纸都是完整舞台（有背景、可吃场景）；悬浮窗才是只要一层透明歌词。 */
const FULL_STAGE_MODE = LOCK_SCREEN_MODE || WALLPAPER_MODE;
import type { Line } from '@/types';

import { lt } from '../i18n/liteT';
const NO_LINES: Line[] = [];

// src/app/LiteOverlayApp.tsx
// 悬浮窗里只跑可视化舞台：没有返回键、歌名、封面、胶囊、面板。窗口本身由原生
// OverlayService 负责，页面只是把 Folia 的舞台按当前设置铺满；背景层由 CSS 隐藏，
// 保证整页透明、没有灰色遮罩。
export default function LiteOverlayApp() {
    // 悬浮窗没有宿主背景，screen 混合的 LIZI 系舞台会把黑底留在窗口上；在模组动态加载之前
    // 装好宿主垫片，把黑底按亮度转成透明。锁屏模式有背景层，不需要也不该动它。
    useLayoutEffect(() => {
        if (!FULL_STAGE_MODE) installOverlayModTransparency();
    }, []);
    // 原生资产要先落到 asset store：StyleSync 挂载时就会应用 cappella tuning，
    // 晚一步的话「自定义表情包」守卫看到空包，会把 emojiPackSource 改回内置。
    useLiteAssets();
    const model = useLiteModel();
    useLiteVideoBackground();

    const randomEnabled = useVisualizerSettingsStore(state => state.randomVisualizerModePerSong);
    const randomModes = useVisualizerSettingsStore(state => state.randomVisualizerModes);
    const randomVisualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);
    const setRandomVisualizerMode = useVisualizerSettingsStore(state => state.handleSetVisualizerMode);
    useLiteRandomVisualizerMode({
        currentSong: model.song,
        enabled: randomEnabled,
        controlMode: resolveLanRole(model.state.lan) === 'control',
        visualizerMode: randomVisualizerMode,
        modes: randomModes,
        setVisualizerMode: setRandomVisualizerMode,
    });
    useFoliaSync(model, 'player');
    // 悬浮窗同样要跑智能动感搬运、频谱联动与预览时钟——以前只有主界面 LiteApp 接了，
    // 这里漏接导致悬浮窗歌词读不到包络。统一走 useLiteFx，和主界面完全一致。
    useLiteFx(model);

    const mode = useVisualizerSettingsStore(state => state.visualizerMode);
    const cappellaCustomAvatarImages = useVisualizerAssetStore(state => state.cappellaCustomAvatarImages);
    const cappellaCustomEmojiImages = useVisualizerAssetStore(state => state.cappellaCustomEmojiImages);
    const visualizerTunings = useVisualizerTunings();
    const background = useVisualizerBackgroundConfig();
    const mods = useLiteModRegistrations();
    useLiteModRegistry(mods);
    const modVisualizer = mods.find(item => item.kind === 'visualizer' && item.mode === mode);
    const modBackground = mods.find(item => item.kind === 'background' && item.mode === background.mode);
    /*
     * 悬浮窗是贴在其他 App 上的一层，绝对不能有自己的底色。
     * 「调谐」这类自己画满屏背景的样式，会按 theme.backgroundColor 铺一层不透明底（它只有收到
     * background.transparent 才肯让出来），所以这里无条件打开 transparent；模组背景本来就走
     * 透明舞台，保持原样。锁屏页要有自己的背景，不能开。
     */
    const effectiveBackground = modBackground
        ? { ...background, mode: undefined, transparent: true }
        : FULL_STAGE_MODE ? background : { ...background, transparent: true };
    // 悬浮窗里不要样式自己铺的不透明层：花火把夜空调到 0；莫奈藏掉右侧那张封面立绘，
    // 只留歌词等文字。都只改传给舞台的副本，保存的调谐值不变，锁屏 / 壁纸仍保留原样。
    const effectiveVisualizerTunings = useMemo(() => {
        if (FULL_STAGE_MODE) return visualizerTunings;
        const bundle = visualizerTunings as Record<string, unknown>;
        if (mode === 'hanabi') {
            const tuning = bundle.hanabi;
            if (!tuning || typeof tuning !== 'object') return visualizerTunings;
            return {
                ...visualizerTunings,
                hanabi: { ...(tuning as Record<string, unknown>), sky: 0 },
            } as typeof visualizerTunings;
        }
        if (mode === 'monet') {
            const tuning = bundle.monet;
            if (!tuning || typeof tuning !== 'object') return visualizerTunings;
            return {
                ...visualizerTunings,
                monet: { ...(tuning as Record<string, unknown>), portraitSource: 'none' },
            } as typeof visualizerTunings;
        }
        return visualizerTunings;
    }, [mode, visualizerTunings]);
    const typography = useTypographySettingsStore(useShallow(state => ({
        lyricsFontScale: state.lyricsFontScale,
        subtitleFontScale: state.subtitleFontScale,
        subtitleOverlayLayout: state.subtitleOverlayLayout,
        subtitleOverlayOpacity: state.subtitleOverlayOpacity,
        subtitleOverlayBackground: state.subtitleOverlayBackground,
        subtitleContentMode: state.subtitleContentMode,
        hideTranslationSubtitle: state.hidePlayerTranslationSubtitle,
        subtitleUpcomingLyricsBlur: state.subtitleUpcomingLyricsBlur,
    })));

    const currentTime = model.lyricTime;
    // 主题切换时保留旧舞台，在新主题（含 AI 高亮颜色）画好后再交叉淡入。
    // 这样不会出现“旧画面消失 → 新画面出现 → 又闪一下”的两段跳变。
    const [displayTheme, setDisplayTheme] = useState(model.theme);
    const [outgoingTheme, setOutgoingTheme] = useState<typeof model.theme | null>(null);
    const [stageVisible, setStageVisible] = useState(true);
    // 锁定态的妙控窗由原生决定「要不要并到舞台上」（两边黑白名单独立），这里只负责画。
    const [remoteCard, setRemoteCard] = useState<{
        visible: boolean;
        width: number;
        height: number;
        centerX: number;
        centerY: number;
        rotation: number;
    } | null>(null);
    useEffect(() => {
        const host = window as unknown as { __foliaRemoteCard?: (payload: unknown) => void };
        host.__foliaRemoteCard = payload => {
            const value = payload as {
                visible?: boolean;
                width?: number;
                height?: number;
                centerX?: number;
                centerY?: number;
                rotation?: number;
            } | null;
            if (!value || typeof value !== 'object') return;
            const width = Math.max(120, Number(value.width) || 240);
            setRemoteCard({
                visible: Boolean(value.visible),
                width,
                height: Math.max(48, Number(value.height) || Math.round(width * 176 / 594)),
                centerX: Number(value.centerX) || 0,
                centerY: Number(value.centerY) || 0,
                rotation: Number(value.rotation) || 0,
            });
        };
        return () => {
            delete host.__foliaRemoteCard;
        };
    }, []);
    const displayThemeRef = useRef(displayTheme);
    displayThemeRef.current = displayTheme;
    useEffect(() => {
        if (model.theme === displayThemeRef.current) return undefined;
        const previous = displayThemeRef.current;
        displayThemeRef.current = model.theme;
        setOutgoingTheme(previous);
        setDisplayTheme(model.theme);
        setStageVisible(false);
        let frame = window.requestAnimationFrame(() => {
            frame = window.requestAnimationFrame(() => setStageVisible(true));
        });
        const timer = window.setTimeout(() => setOutgoingTheme(null), 280);
        return () => {
            window.cancelAnimationFrame(frame);
            window.clearTimeout(timer);
        };
    }, [model.theme]);
    useEffect(() => {
        setStageVisible(false);
        let frame = window.requestAnimationFrame(() => {
            frame = window.requestAnimationFrame(() => setStageVisible(true));
        });
        return () => window.cancelAnimationFrame(frame);
    }, [mode, model.state.lyricRev]);

    const themeStyle = useMemo<CSSProperties>(() => ({
        '--bg-color': displayTheme.backgroundColor,
        '--text-primary': displayTheme.primaryColor,
        '--text-secondary': displayTheme.secondaryColor,
        '--text-accent': displayTheme.accentColor,
        '--text-on-accent': resolveTextOnAccent(displayTheme.accentColor, displayTheme.backgroundColor, displayTheme.primaryColor),
    }) as CSSProperties, [displayTheme]);

    // 原生换歌/歌词更新时会调这个，避免悬浮窗只靠 700ms 轮询（WebView 在后台可能被节流）。
    useEffect(() => {
        (window as unknown as { __foliaOverlayRefresh?: () => void }).__foliaOverlayRefresh = model.refresh;
        return () => {
            delete (window as unknown as { __foliaOverlayRefresh?: () => void }).__foliaOverlayRefresh;
        };
    }, [model.refresh]);

    /*
     * 从最近任务划掉应用后：原生会把壁纸切成「只有背景的一帧静态画面」——
     * 这里负责把画面切成只剩背景层（没有歌词样式、没有控件），画好两帧后通知原生来抓图；
     * 原生抓到图就销毁 WebView 并一直显示那张图，不再有任何更新。
     */
    const [wallpaperBgOnly, setWallpaperBgOnly] = useState(false);
    useEffect(() => {
        if (!WALLPAPER_MODE) return undefined;
        const host = window as unknown as { __foliaWallpaperBackgroundOnly?: () => void };
        const handler = () => setWallpaperBgOnly(true);
        host.__foliaWallpaperBackgroundOnly = handler;
        return () => {
            if (host.__foliaWallpaperBackgroundOnly === handler) delete host.__foliaWallpaperBackgroundOnly;
        };
    }, []);
    useEffect(() => {
        if (!WALLPAPER_MODE || !wallpaperBgOnly) return undefined;
        let raf1 = 0;
        let raf2 = 0;
        let timer = 0;
        raf1 = window.requestAnimationFrame(() => {
            raf2 = window.requestAnimationFrame(() => {
                timer = window.setTimeout(() => {
                    (window as unknown as { FoliaNative?: { notifyWallpaperBackgroundReady?: () => void } })
                        .FoliaNative?.notifyWallpaperBackgroundReady?.();
                }, 80);
            });
        });
        return () => {
            window.cancelAnimationFrame(raf1);
            window.cancelAnimationFrame(raf2);
            window.clearTimeout(timer);
        };
    }, [wallpaperBgOnly]);

    // 歌词舞台首帧画好后再通知原生淡入；否则会先闪一下空舞台，更新歌词时也会闪。
    const hasLyrics = model.lines.length > 0;
    useEffect(() => {
        if (!hasLyrics) return undefined;
        let raf1 = 0;
        let raf2 = 0;
        let timer = 0;
        raf1 = window.requestAnimationFrame(() => {
            raf2 = window.requestAnimationFrame(() => {
                timer = window.setTimeout(() => {
                    (window as unknown as { FoliaNative?: { notifyOverlayReady?: () => void } })
                        .FoliaNative?.notifyOverlayReady?.();
                }, 120);
            });
        });
        return () => {
            window.cancelAnimationFrame(raf1);
            window.cancelAnimationFrame(raf2);
            window.clearTimeout(timer);
        };
    }, [hasLyrics, model.state.lyricRev]);

    // WebView 默认白底；舞台页必须整页透明，否则悬浮窗会发灰。
    // 注意 lite.css 还给 #root 铺了 #09090b，光改 body 不够，整块会变成灰色遮罩。
    useEffect(() => {
        const html = document.documentElement;
        const body = document.body;
        const root = document.getElementById('root');
        const prevHtml = html.style.background;
        const prevBody = body.style.background;
        const prevRoot = root?.style.background ?? '';
        html.style.background = 'transparent';
        body.style.background = 'transparent';
        if (root) root.style.background = 'transparent';
        return () => {
            html.style.background = prevHtml;
            body.style.background = prevBody;
            if (root) root.style.background = prevRoot;
        };
    }, []);

    const renderStage = (theme: typeof model.theme, opacity: number) => {
        const stageProps = {
            mode,
            animateStyleSwitch: true,
            visualizerTunings: effectiveVisualizerTunings,
            background: effectiveBackground,
            currentTime,
            duration: model.duration,
            currentLineIndex: model.currentLineIndex,
            lines: model.lines.length ? model.lines : NO_LINES,
            theme,
            isDaylight: false,
            cappellaCustomAvatarImages,
            cappellaCustomEmojiImages,
            audioPower,
            audioBands,
            songTitle: model.song?.name,
            songArtist: model.song?.artists?.[0]?.name,
            songAlbum: model.song?.album?.name,
            coverUrl: model.coverUrl,
            showText: true,
            seed: model.song?.id ?? 'folia-lite',
            paused: model.playerState !== 'PLAYING',
            lyricsFontScale: typography.lyricsFontScale,
            subtitleFontScale: typography.subtitleFontScale,
            subtitleOverlayLayout: typography.subtitleOverlayLayout,
            subtitleOverlayOpacity: typography.subtitleOverlayOpacity,
            subtitleOverlayBackground: typography.subtitleOverlayBackground,
            hideTranslationSubtitle: typography.hideTranslationSubtitle,
            showSubtitleTranslation: !typography.hideTranslationSubtitle,
            subtitleContentMode: typography.subtitleContentMode,
            subtitleUpcomingLyricsBlur: typography.subtitleUpcomingLyricsBlur,
            isPlayerChromeHidden: true,
            isPanelOpen: false,
            alwaysShowBackButton: false,
            onBack: undefined,
            onLyricLineSeek: undefined,
        };
        return (
            <div className="absolute inset-0" style={{ opacity, transition: 'opacity 240ms ease' }}>
                {WALLPAPER_MODE && modBackground && (
                    <ModBackgroundHost model={model} registration={modBackground} />
                )}
                {/* 壁纸就是主界面那块完整舞台：SceneHost 没选场景时等价于原来的 VisualizerRenderer，
                    选了场景（含模组 / 数据包场景）就在壁纸上真正加载并跑起来，WebGL 走 Presentation 的硬件加速。 */}
                {WALLPAPER_MODE
                    ? <SceneHost {...stageProps} />
                    : <VisualizerRenderer {...stageProps} />}
            </div>
        );
    };

    return (
        <div
            className={WALLPAPER_MODE
                ? 'lite-wallpaper-stage fixed inset-0 overflow-hidden'
                : `lite-overlay-stage fixed inset-0 overflow-hidden${LOCK_SCREEN_MODE ? ' lite-lock-stage' : ''}`}
            style={{ ...themeStyle, backgroundColor: 'transparent', color: 'var(--text-primary)' }}
        >
            {WALLPAPER_MODE && wallpaperBgOnly ? (
                // 「后台划掉」后的静态壁纸：只保留背景层，没有歌词样式 / 文字 / 触摸控件。
                <div className="absolute inset-0" style={{ backgroundColor: 'var(--bg-color)' }}>
                    <VisualizerBackdropLayers
                        theme={displayTheme}
                        audioPower={audioPower}
                        audioBands={audioBands}
                        renderBackground
                        sharedProps={{
                            coverUrl: model.coverUrl,
                            isDaylight: false,
                            seed: model.song?.id ?? 'folia-lite',
                            background: effectiveBackground,
                            staticMode: true,
                            backgroundStaticMode: true,
                            paused: true,
                            isPreviewMode: false,
                        }}
                    />
                </div>
            ) : (
            <>
            <PlayerBottomBarLayoutContext.Provider value>
                {mode.startsWith('mod:') && !modVisualizer && areLiteModsLoaded() ? (
                    <div className="absolute inset-0 z-0 flex items-center justify-center bg-transparent px-6 text-center text-[12px] text-white/55">{lt("auto.ef5b18873a", "模组没加载或已关掉，换个歌词样式试试")}</div>
                ) : (
                    <>
                        {/* 壁纸里同一块场景不能同时挂两份（两个 WebGL 上下文）；主题换色直接交给舞台和场景自己过渡。 */}
                        {!WALLPAPER_MODE && outgoingTheme && renderStage(outgoingTheme, 1)}
                        {renderStage(displayTheme, WALLPAPER_MODE ? 1 : (stageVisible ? 1 : 0))}
                    </>
                )}
            </PlayerBottomBarLayoutContext.Provider>
            {/* 壁纸触摸支持：只显示一块可点的播放条（上一首 / 播放暂停 / 下一首 / 切换动画）。
                触摸由原生 WallpaperService 过滤成「点击」再转发进来，手势不会传到这里。 */}
            {WALLPAPER_MODE && model.state.wallpaperTouchEnabled && (
                <WallpaperControls
                    model={model}
                    heightDp={Number(model.state.wallpaperBarHeight ?? 96)}
                />
            )}
            {remoteCard?.visible && !LOCK_SCREEN_MODE && (
                /*
                 * 锁定状态的妙控窗并到舞台上画：两个 overlay 窗口叠加时，Android 12+ 按「同一 UID
                 * 的系统警报窗口组合不透明度」算遮挡，锁定时怎么调都超过上限、触摸穿不过去。
                 * 合成一张卡以后只剩舞台自己的透明度（跟随悬浮窗设置）。
                 */
                <div
                    className="pointer-events-none absolute z-20"
                    style={{
                        left: remoteCard.centerX,
                        top: remoteCard.centerY,
                        width: remoteCard.width,
                        height: remoteCard.height,
                        transform: `translate(-50%, -50%) rotate(${remoteCard.rotation}deg)`,
                        transformOrigin: 'center center',
                        overflow: 'hidden',
                    }}
                    data-lite-merged-remote=""
                >
                    <iframe
                        title="remote-card"
                        src={`${window.location.pathname}?page=remote`}
                        scrolling="no"
                        style={{
                            width: 594,
                            height: 176,
                            border: 0,
                            background: 'transparent',
                            transform: `scale(${remoteCard.width / 594})`,
                            transformOrigin: 'top left',
                            pointerEvents: 'none',
                        }}
                    />
                </div>
            )}
            </>
            )}
        </div>
    );
}

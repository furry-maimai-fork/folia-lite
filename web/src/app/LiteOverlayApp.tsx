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
import { useLiteUiScale } from './useLiteUiScale';
import { ModBackgroundHost, useLiteModRegistrations, useLiteModRegistry } from './LiteModHost';
import { areLiteModsLoaded } from './liteMods';
import { installOverlayModTransparency } from './overlayModTransparency';
import SceneHost from '@/components/scenes/engine/SceneHost';
import { VisualizerBackdropLayers } from '@/components/visualizer/VisualizerBackdrop';
import LitePlayerPage from '../pages/LitePlayerPage';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import { WALLPAPER_OWN_BACKGROUND_MODE, type WallpaperOwnBackgroundAsset } from './wallpaperBackground';
import { wallpaperBackgroundAssetUrl } from '../bridge';

const LOCK_SCREEN_MODE = new URLSearchParams(window.location.search).get('lock') === '1';
/** 壁纸显示：同一块舞台直接画到动态壁纸上——界面壳全都没有，但背景 / 视频 / 场景都保留。 */
const WALLPAPER_MODE = new URLSearchParams(window.location.search).get('wallpaper') === '1';
/** 桌面小部件复用壁纸舞台，但小部件本身没有触摸，始终只显示完整舞台而不是壁纸触摸页。 */
const WIDGET_MODE = new URLSearchParams(window.location.search).get('widget') === '1';
/** 1/2/3 号小部件在设置里选好的固定样式；跟随小部件没有这个参数。 */
const WIDGET_PINNED_STYLE = WIDGET_MODE
    ? (new URLSearchParams(window.location.search).get('style') ?? '').trim()
    : '';
if (WIDGET_PINNED_STYLE) {
    useVisualizerSettingsStore.setState({ visualizerMode: WIDGET_PINNED_STYLE as VisualizerMode });
    // 兜底：换歌时原生还会写共享的 visualizer_mode、广播随机结果，或 LAN / 设置变化改 store；
    // 固定样式小部件这一页的 store 只要被改成别的值就立刻拉回锁定样式。
    useVisualizerSettingsStore.subscribe(state => {
        if (state.visualizerMode !== WIDGET_PINNED_STYLE) {
            useVisualizerSettingsStore.setState({ visualizerMode: WIDGET_PINNED_STYLE as VisualizerMode });
        }
    });
}
/** 锁屏和壁纸都是完整舞台（有背景、可吃场景）；悬浮窗才是只要一层透明歌词。 */
const FULL_STAGE_MODE = LOCK_SCREEN_MODE || WALLPAPER_MODE;
import type { Line, VisualizerMode } from '@/types';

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
    // 触摸支持时会渲染主界面同款的 LitePlayerPage，界面缩放也要跟主界面用同一个值。
    useLiteUiScale(model.state.uiScale);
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
        lockedMode: WIDGET_PINNED_STYLE || null,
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
     * 「壁纸独立背景」：只在壁纸层、只在打开开关且有文件时生效。把 mode 换成自己注册的
     * mod:wallpaper:own，并通过 config 上的 wallpaperOwnAsset 传文件 URL（图片 / 视频）。
     * 它不走也不写全局的 visualizerBackgroundMode / 全局视频背景 store，主界面和其它窗口不受影响。
     */
    // 独立背景：开关 + 上传的图片 / 视频 + 「用到」里的壁纸 / 小部件。没有上传文件时回退全局背景。
    const ownBackgroundEnabled = WALLPAPER_MODE
        && Boolean(model.state.wallpaperBackgroundEnabled)
        && (WIDGET_MODE
            ? Boolean(model.state.wallpaperOwnBackgroundOnWidget ?? true)
            : Boolean(model.state.wallpaperOwnBackgroundOnWallpaper ?? true));
    const ownBackgroundFile = WALLPAPER_MODE ? String(model.state.wallpaperBackgroundFile ?? '') : '';
    const ownBackgroundKind: 'image' | 'video' = model.state.wallpaperBackgroundKind === 'video' ? 'video' : 'image';
    const ownBackgroundAsset = useMemo<WallpaperOwnBackgroundAsset | undefined>(() => {
        if (!ownBackgroundEnabled || !ownBackgroundFile) return undefined;
        return { kind: ownBackgroundKind, url: wallpaperBackgroundAssetUrl(ownBackgroundFile) };
    }, [ownBackgroundEnabled, ownBackgroundFile, ownBackgroundKind]);
    const ownBackgroundConfig = useMemo(() => {
        if (!ownBackgroundAsset) return null;
        return {
            ...background,
            mode: WALLPAPER_OWN_BACKGROUND_MODE,
            wallpaperOwnAsset: ownBackgroundAsset,
        } as typeof background & { wallpaperOwnAsset?: WallpaperOwnBackgroundAsset };
    }, [background, ownBackgroundAsset]);
    /*
     * 悬浮窗是贴在其他 App 上的一层，绝对不能有自己的底色。
     * 「调谐」这类自己画满屏背景的样式，会按 theme.backgroundColor 铺一层不透明底（它只有收到
     * background.transparent 才肯让出来），所以这里无条件打开 transparent；模组背景本来就走
     * 透明舞台，保持原样。锁屏页要有自己的背景，不能开。
     */
    const effectiveBackground = ownBackgroundConfig
        ? ownBackgroundConfig
        : modBackground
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
    const hideSurfaceSubtitle = WALLPAPER_MODE && (WIDGET_MODE
        ? Boolean(model.state.widgetHideSubtitle)
        : Boolean(model.state.wallpaperHideSubtitle));
    const hideTranslationSubtitle = typography.hideTranslationSubtitle || hideSurfaceSubtitle;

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
     * 壁纸层的「点击回传」：WallpaperService.onTouchEvent 把一次合法点击的表面坐标发过来，
     * 这里换算成 CSS 坐标后自己命中元素并派发 pointerdown/up + click。
     * 虚拟屏里的 WebView 对合成 MotionEvent 的命中不稳定，所以走页面内同一套 DOM 事件链；
     * 每次只发一组 down/up/click，不发 pointermove（不拖拽、不识别手势）。
     */
    useEffect(() => {
        if (!WALLPAPER_MODE) return undefined;
        const host = window as unknown as {
            __foliaWallpaperTap?: (x: number, y: number) => boolean;
            __foliaWallpaperDragStart?: (x: number, y: number) => void;
            __foliaWallpaperDragMove?: (x: number, y: number) => void;
            __foliaWallpaperDragEnd?: (x: number, y: number) => void;
            __foliaWallpaperDragCancel?: () => void;
        };
        // <input type=range>：合成 click 不会改值，按横向位置直接算一个值写回（点击 / 拖动共用）。
        const writeRangeValue = (range: HTMLInputElement, x: number) => {
            const rect = range.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (x - rect.left) / Math.max(1, rect.width)));
            const min = Number(range.min || 0);
            const max = Number(range.max || 100);
            const step = Number(range.step || 1);
            const raw = min + ratio * (max - min);
            const value = Math.max(min, Math.min(max, Math.round(raw / step) * step));
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(range, String(value));
            range.dispatchEvent(new Event('input', { bubbles: true }));
            range.dispatchEvent(new Event('change', { bubbles: true }));
        };
        host.__foliaWallpaperTap = (x, y) => {
            try {
                const target = document.elementFromPoint(x, y) as HTMLElement | null;
                if (!target) return false;
                // <input type=range>：合成 click 不会改值，按点击的横向位置直接算值写回。
                const range = target instanceof HTMLInputElement && target.type === 'range'
                    ? target
                    : (target.closest('input[type=range]') as HTMLInputElement | null);
                if (range) {
                    writeRangeValue(range, x);
                    return true;
                }
                const init = {
                    bubbles: true,
                    cancelable: true,
                    composed: true,
                    view: window,
                    clientX: x,
                    clientY: y,
                    button: 0,
                };
                try {
                    target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerId: 1, pointerType: 'touch', isPrimary: true, buttons: 1 }));
                    target.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerId: 1, pointerType: 'touch', isPrimary: true, buttons: 0 }));
                } catch (_) {
                    // 老内核没有 PointerEvent 就算了，后面的 click 仍会走 React 的 onClick。
                }
                try {
                    target.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
                    target.dispatchEvent(new MouseEvent('mouseup', init));
                } catch (_) {
                    // ignore
                }
                target.dispatchEvent(new MouseEvent('click', init));
                return true;
            } catch (_) {
                return false;
            }
        };

        /*
         * 面板里要能滚、滑杆要能拖：手指移过 24dp 后原生调 DragStart/Move/End（不再当点击）。
         * 浏览器的原生滚动 / range 拖动只认真实触摸，合成的 PointerEvent 推不动，所以这里自己来：
         * - 按在 <input type=range> 上 → 按当前横坐标写值，移动时连续写；
         * - 按在可滚动容器（overflow-y:auto/scroll 且 scrollHeight>clientHeight，或横向）上 → 改 scrollTop/Left；
         * - 其它地方（壁纸空白处、按钮等）→ 什么都不做，只有原地抬手的那一下才是点击。
         */
        type WallpaperDrag = {
            range: HTMLInputElement | null;
            scroller: HTMLElement | null;
            lastX: number;
            lastY: number;
        };
        let drag: WallpaperDrag | null = null;
        const findScroller = (start: Element): HTMLElement | null => {
            let node: Element | null = start;
            while (node && node !== document.documentElement) {
                if (node instanceof HTMLElement) {
                    const style = window.getComputedStyle(node);
                    const canY = /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
                    const canX = /(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
                    if (canY || canX) return node;
                }
                node = node.parentElement;
            }
            return null;
        };
        host.__foliaWallpaperDragStart = (x, y) => {
            drag = null;
            try {
                const target = document.elementFromPoint(x, y) as Element | null;
                if (!target) return;
                const range = target instanceof HTMLInputElement && target.type === 'range'
                    ? target
                    : (target.closest('input[type=range]') as HTMLInputElement | null);
                if (range) {
                    drag = { range, scroller: null, lastX: x, lastY: y };
                    writeRangeValue(range, x);
                    return;
                }
                const scroller = findScroller(target);
                if (!scroller) return;
                drag = { range: null, scroller, lastX: x, lastY: y };
            } catch (_) {
                drag = null;
            }
        };
        host.__foliaWallpaperDragMove = (x, y) => {
            if (!drag) return;
            const current = drag;
            try {
                if (current.range) {
                    writeRangeValue(current.range, x);
                } else if (current.scroller) {
                    // 内容跟着手指走：手指上移（y 变小）→ scrollTop 变大。
                    const dy = y - current.lastY;
                    const dx = x - current.lastX;
                    if (dy) current.scroller.scrollTop -= dy;
                    if (dx) current.scroller.scrollLeft -= dx;
                }
            } catch (_) {
                // ignore
            }
            current.lastX = x;
            current.lastY = y;
        };
        host.__foliaWallpaperDragEnd = (x, y) => {
            if (!drag) return;
            try {
                if (drag.range) writeRangeValue(drag.range, x);
            } catch (_) {
                // ignore
            }
            drag = null;
        };
        host.__foliaWallpaperDragCancel = () => {
            drag = null;
        };
        return () => {
            delete host.__foliaWallpaperTap;
            delete host.__foliaWallpaperDragStart;
            delete host.__foliaWallpaperDragMove;
            delete host.__foliaWallpaperDragEnd;
            delete host.__foliaWallpaperDragCancel;
        };
    }, []);

    /*
     * 「播放条高度」只作用于壁纸层：主界面的底部胶囊用的是同一个全局偏移量 playerBottomBarOffset。
     * 这里只在本页内存里把它改成壁纸设置的值（setState 不写 localStorage），主界面播放条不受影响。
     */
    useLayoutEffect(() => {
        if (!WALLPAPER_MODE) return;
        const height = Math.max(32, Math.min(300, Math.round(Number(model.state.wallpaperBarHeight ?? 96))));
        usePlayerChromeSettingsStore.setState({ playerBottomBarOffset: height });
    }, [model.state.wallpaperBarHeight]);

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
            hideTranslationSubtitle,
            showSubtitleTranslation: !hideTranslationSubtitle,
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
                {WALLPAPER_MODE && modBackground && !ownBackgroundConfig && (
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

    /*
     * 没有歌词（没歌 / 歌词还没匹配到 / 播放器被划掉）时，壁纸只剩背景：隐藏歌词、控件等所有 UI；
     * 背景用 staticMode + paused 渲染，不再跟着时钟 / 频谱跳动 —— 无歌词时空舞台会一直乱跳又低帧。
     */
    const noLyrics = !model.song || model.lines.length === 0;
    if (WALLPAPER_MODE && noLyrics) {
        return (
            <div
                className="lite-wallpaper-stage fixed inset-0 overflow-hidden"
                style={{ ...themeStyle, backgroundColor: 'var(--bg-color)', color: 'var(--text-primary)' }}
            >
                <PlayerBottomBarLayoutContext.Provider value>
                    <div className="absolute inset-0" style={{ backgroundColor: 'var(--bg-color)' }}>
                        {/* 模组背景以前在无歌词分支整个消失：补上它自己的宿主（独立壁纸背景开着时除外）。 */}
                        {!ownBackgroundConfig && modBackground && (
                            <ModBackgroundHost model={model} registration={modBackground} />
                        )}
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
                </PlayerBottomBarLayoutContext.Provider>
            </div>
        );
    }

    /*
     * 触摸支持打开后，壁纸直接渲染主界面同款的 LitePlayerPage：一样的底部播放条、快捷按钮、
     * 右下角面板把手，以及可以调所有设置的完整面板。它只是画在壁纸的虚拟屏窗口里；
     * 触摸由原生过滤成「点击」后经 __foliaWallpaperTap 回传。
     */
    if (WALLPAPER_MODE && !WIDGET_MODE && model.state.wallpaperTouchEnabled) {
        // 主题 CSS 变量（--text-primary 等）必须在这一层给到：底部胶囊的进度条高亮 / 滑块圆点用的是
        // var(--text-primary)，少了这层会只剩时间文字和一个空轨道。
        return (
            <div
                className="lite-wallpaper-stage fixed inset-0 overflow-hidden"
                style={{ ...themeStyle, backgroundColor: 'transparent', color: 'var(--text-primary)' }}
            >
                <LitePlayerPage
                    model={model}
                    wallpaperTouch
                    backgroundOverride={ownBackgroundConfig ?? undefined}
                    hideTranslationSubtitle={hideSurfaceSubtitle}
                />
            </div>
        );
    }

    return (
        <div
            className={WALLPAPER_MODE
                ? 'lite-wallpaper-stage fixed inset-0 overflow-hidden'
                : `lite-overlay-stage fixed inset-0 overflow-hidden${LOCK_SCREEN_MODE ? ' lite-lock-stage' : ''}`}
            style={{ ...themeStyle, backgroundColor: 'transparent', color: 'var(--text-primary)' }}
        >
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
        </div>
    );
}

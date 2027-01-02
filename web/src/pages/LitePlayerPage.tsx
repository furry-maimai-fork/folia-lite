import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import FloatingPlayerControls from '@/components/FloatingPlayerControls';
import SceneHost from '@/components/scenes/engine/SceneHost';
import { PlayerBottomBarLayoutContext } from '@/components/floating-player/PlayerBottomBarLayoutContext';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import { useVisualizerBackgroundConfig } from '@/components/visualizer/useVisualizerBackgroundConfig';
import type { VisualizerBackgroundConfig } from '@/components/visualizer/backgrounds/definition';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useSleepTimerStore } from '@/stores/useSleepTimerStore';
import { usePlayerBottomBarLayoutStore } from '@/stores/usePlayerBottomBarLayoutStore';
import { audioBands, audioPower } from '@/stores/motionSignals';
import { Timer, Projector } from 'lucide-react';
import type { Line } from '@/types';
import { control, setHudMode, setLockScreenChromeVisible } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';
import { useLiteFloatingControls } from '../app/useLiteFloatingControls';
import { usePlayerBottomBarOffset } from '@/hooks/usePlayerBottomBarOffset';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import LitePanel from '../panel/LitePanel';
import { LiteLyricFilterQuickAction } from '../panel/LiteLyricFilterHost';
import LiteSubtitleSettings from '../panel/LiteSubtitleSettings';
import LiteVisualizerPicker from '../panel/LiteVisualizerPicker';
import LiteSleepTimer from '../panel/LiteSleepTimer';
import LiteUiScalePreview from '../app/LiteUiScalePreview';
import { ModBackgroundHost, ModVisualizerHost, useLiteModRegistrations, useLiteModRegistry } from '../app/LiteModHost';
import { areLiteModsLoaded } from '../app/liteMods';

import { lt } from '../i18n/liteT';
// src/pages/LitePlayerPage.tsx
// 精简版的播放页：整页就是原版的歌词页——可视化铺满、
// 底部是原版播放胶囊、右下是原版面板。歌词样式、背景、字幕和各自的参数都存在原版的设置 store 里。
// 点可视化区域的任意位置会把整套界面收起来（再点一下放回来）。

type Props = {
    model: LiteModel;
    lockMode?: boolean;
    /**
     * 壁纸触摸支持（壁纸层专用）：只留底部控制条 + 面板，不要右上角 HUD 投影按钮 / 睡眠标签等；
     * 单击屏幕任意空白处 = 收起 / 唤回控制条（不做双击暂停、不做滑动切歌、不进入 HUD）。
     */
    wallpaperTouch?: boolean;
    /** 壁纸暂时没有歌词：原舞台保持挂载但冻结，歌词和控件隐藏，和以前无歌词时的界面一致。 */
    idleWithoutLyrics?: boolean;
    /**
     * 壁纸独立背景（只由 LiteOverlayApp 在壁纸模式传进来）：替代全局的 useVisualizerBackgroundConfig()，
     * 不写全局 store；场景 / 歌词照常画在这张图片或视频上面。
     */
    backgroundOverride?: VisualizerBackgroundConfig;
    /** 壁纸 / 小部件自己的「隐藏字幕层」开关：不改全局排版设置。 */
    hideTranslationSubtitle?: boolean;
};

const NO_LINES: Line[] = [];

export default function LitePlayerPage({
    model,
    lockMode = false,
    wallpaperTouch = false,
    idleWithoutLyrics = false,
    backgroundOverride,
    hideTranslationSubtitle = false,
}: Props) {
    const [panelOpen, setPanelOpen] = useState(false);
    const [subtitleOpen, setSubtitleOpen] = useState(false);
    const [lyricStyleOpen, setLyricStyleOpen] = useState(false);
    const [sleepOpen, setSleepOpen] = useState(false);
    const [hudActive, setHudActive] = useState(false);
    const [uiHidden, setUiHidden] = useState(false);
    const freezeForNoLyrics = wallpaperTouch && idleWithoutLyrics;
    const chromeHidden = uiHidden || freezeForNoLyrics;
    const isPositioning = usePlayerBottomBarLayoutStore(state => state.isPositioning);
    useEffect(() => {
        if (!isPositioning) return;
        // 从设置里点「调整」后原版定位模式会接管胶囊；把 Lite 面板收起来，避免挡住拖动。
        setPanelOpen(false);
        setUiHidden(false);
    }, [isPositioning]);
    const currentTime = model.lyricTime;

    // 原版的视觉设置：和设置窗口/播放面板是同一份 store。
    const mode = useVisualizerSettingsStore(state => state.visualizerMode);
    const cappellaCustomAvatarImages = useVisualizerAssetStore(state => state.cappellaCustomAvatarImages);
    const cappellaCustomEmojiImages = useVisualizerAssetStore(state => state.cappellaCustomEmojiImages);
    const visualizerTunings = useVisualizerTunings();
    const storedBackground = useVisualizerBackgroundConfig();
    // 壁纸独立背景：只替换这个组件拿到的配置，全局 store 里的背景设置保持不动。
    const background = backgroundOverride ?? storedBackground;
    const mods = useLiteModRegistrations();
    useLiteModRegistry(mods);
    const modVisualizer = mods.find(item => item.kind === 'visualizer' && item.mode === mode);
    const modBackground = mods.find(item => item.kind === 'background' && item.mode === background.mode);
    const effectiveBackground = modBackground ? { ...background, mode: undefined, transparent: true } : background;
    // 字幕（底部字幕的行、透明度、背景、字号）也存在原版的排版设置里。
    const typography = useTypographySettingsStore(useShallow(state => ({
        lyricsFontScale: state.lyricsFontScale,
        subtitleFontScale: state.subtitleFontScale,
        subtitleOverlayLayout: state.subtitleOverlayLayout,
        subtitleOverlayOpacity: state.subtitleOverlayOpacity,
        subtitleOverlayBackground: state.subtitleOverlayBackground,
        subtitleContentMode: state.subtitleContentMode,
        hideTranslationSubtitle: state.hidePlayerTranslationSubtitle || hideTranslationSubtitle,
        subtitleUpcomingLyricsBlur: state.subtitleUpcomingLyricsBlur,
    })));

    // 收界面时把面板一起关掉，否则下一次点出来面板还开着。
    useEffect(() => {
        if (!uiHidden && !freezeForNoLyrics) return;
        // 无歌词时只藏界面，不销毁舞台；歌词回来后原来的背景继续运行。
        setPanelOpen(false);
        setSubtitleOpen(false);
        setLyricStyleOpen(false);
        setSleepOpen(false);
    }, [uiHidden, freezeForNoLyrics]);

    // 睡眠定时的倒计时：显示在播放控制条上方。
    const sleepEnabled = useSleepTimerStore(state => state.sleepTimerEnabled);
    const sleepDeadline = useSleepTimerStore(state => state.sleepTimerDeadlineMs);
    const [nowMs, setNowMs] = useState(() => Date.now());
    useEffect(() => {
        if (!sleepEnabled || sleepDeadline === null) return undefined;
        setNowMs(Date.now());
        const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [sleepEnabled, sleepDeadline]);
    const sleepRemainingSec = sleepEnabled && sleepDeadline !== null
        ? Math.max(0, Math.ceil((sleepDeadline - nowMs) / 1000))
        : null;
    const sleepLabel = sleepRemainingSec === null
        ? ''
        : sleepRemainingSec >= 3600
            ? `${Math.floor(sleepRemainingSec / 3600)}:${String(Math.floor((sleepRemainingSec % 3600) / 60)).padStart(2, '0')}:${String(sleepRemainingSec % 60).padStart(2, '0')}`
            : `${String(Math.floor(sleepRemainingSec / 60)).padStart(2, '0')}:${String(sleepRemainingSec % 60).padStart(2, '0')}`;

    // HUD：亮度拉满、镜像整页、藏起所有界面；双击任意位置退出。
    useEffect(() => {
        if (!hudActive) return undefined;
        setPanelOpen(false);
        setSubtitleOpen(false);
        setLyricStyleOpen(false);
        setSleepOpen(false);
        setHudMode(true);
        return () => setHudMode(false);
    }, [hudActive]);

    const lastHudTapRef = useRef(0);
    const handleHudTap = () => {
        const now = Date.now();
        if (now - lastHudTapRef.current <= 320) {
            lastHudTapRef.current = 0;
            setHudActive(false);
            return;
        }
        lastHudTapRef.current = now;
    };

    const savedBarOffset = usePlayerChromeSettingsStore(state => state.playerBottomBarOffset);
    // 字幕跟播放条共用同一份底距；这里再兜底同步一次，避免某些样式没走到 FloatingPlayerControls 的 hook。
    usePlayerBottomBarOffset(savedBarOffset);
    const floating = useLiteFloatingControls(
        model,
        'player',
        () => {},
        () => {},
        () => setSubtitleOpen(true),
        () => setLyricStyleOpen(true),
        () => setSleepOpen(true),
        () => setHudActive(true),
    );

    // 锁屏上的原生「退出」跟随播放页 UI 一起隐藏/显示。
    useEffect(() => {
        setLockScreenChromeVisible(!uiHidden);
    }, [uiHidden]);

    // 点空白的行为分两种：胶囊展开着（或面板开着）时，这一下只用来收起；胶囊本来就收着，
    // 才把整套界面藏起来。Folia 自己在 window 的 pointerdown 捕获里就会把展开收回去，
    // 所以要在它之前记下状态：父组件的 useLayoutEffect 早于子组件的 useEffect 注册。
    const capsuleAtPress = useRef('none');
    const panelAtPress = useRef(false);
    const panelOpenRef = useRef(panelOpen);
    panelOpenRef.current = panelOpen;

    useLayoutEffect(() => {
        const onPointerDown = () => {
            capsuleAtPress.current = document.documentElement.getAttribute('data-capsule') ?? 'none';
            panelAtPress.current = panelOpenRef.current;
        };
        window.addEventListener('pointerdown', onPointerDown, true);
        return () => window.removeEventListener('pointerdown', onPointerDown, true);
    }, []);

    const handleSurfaceClick = () => {
        const capsuleState = capsuleAtPress.current;
        capsuleAtPress.current = 'none';
        if (capsuleState === 'expanded' || capsuleState === 'quick') return;
        if (panelAtPress.current) {
            panelAtPress.current = false;
            setPanelOpen(false);
            return;
        }
        setUiHidden(hidden => !hidden);
    };

    // Diorama/Monet/Machi own their canvas gestures, so the normal surface handler
    // ignores them. Listen passively at window level for a clean tap: the scene
    // still gets its drag/click events, but tapping blank space can still
    // hide/show the player chrome. Machi's drag is its camera angle — never a song swipe.
    useEffect(() => {
        if (wallpaperTouch) return undefined;
        if (mode !== 'monet' && mode !== 'diorama' && mode !== 'machi') return undefined;
        let tapStart: { id: number; x: number; y: number; time: number } | null = null;
        let touchStart: { x: number; y: number; time: number } | null = null;
        let panelAtStart = false;
        let lastTapAt = 0;
        let lastDoubleTapAt = 0;
        let singleTapTimer = 0;
        const interactive = 'button,a,input,select,textarea,label,[contenteditable="true"],[role="button"],[data-gesture-ignore],[data-ponder="player-bar"],[data-compact-capsule],[data-capsule-action],.lite-panel,.lite-panel-sheet,.lite-lyric-match';
        const cleanTarget = (target: EventTarget | null) => (
            target instanceof Element && !target.closest(interactive)
        );
        const toggleChrome = () => {
            setUiHidden(hidden => !hidden);
        };
        const finishGesture = (start: { x: number; y: number; time: number }, x: number, y: number) => {
            const dx = x - start.x;
            const dy = y - start.y;
            const elapsed = Date.now() - start.time;
            lastTapAt = Date.now();
            if (elapsed <= 1200 && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.1) {
                window.clearTimeout(singleTapTimer);
                // 町景的横向拖动是在转视角，不是切歌。
                if (mode !== 'machi' && model.state.gestureSwipeSwitch !== false) {
                    control(dx > 0 ? 'prev' : 'next');
                }
                return;
            }
            if (Math.abs(dx) <= 16 && Math.abs(dy) <= 16 && elapsed <= 420) {
                // The capsule and panel have their own press behavior. A tap
                // there closes them; it must not toggle the whole UI.
                if (panelAtStart) {
                    setPanelOpen(false);
                    return;
                }
                // A paused player keeps its capsule expanded. Blank taps must
                // still hide/show the chrome instead of waiting for a collapse
                // that never comes.
                // Same double-tap pause as the normal player surface.
                if (model.state.gestureDoubleTapPause === false) {
                    toggleChrome();
                    return;
                }
                const now = Date.now();
                if (now - lastDoubleTapAt < 300) {
                    window.clearTimeout(singleTapTimer);
                    lastDoubleTapAt = 0;
                    control('toggle');
                    return;
                }
                lastDoubleTapAt = now;
                window.clearTimeout(singleTapTimer);
                singleTapTimer = window.setTimeout(() => {
                    singleTapTimer = 0;
                    lastDoubleTapAt = 0;
                    toggleChrome();
                }, 280);
            }
        };
        const onDown = (event: PointerEvent) => {
            if (hudActive || (event.pointerType === 'mouse' && event.button !== 0)) return;
            if (!cleanTarget(event.target)) {
                tapStart = null;
                return;
            }
            panelAtStart = panelOpenRef.current;
            tapStart = { id: event.pointerId, x: event.clientX, y: event.clientY, time: Date.now() };
        };
        const onUp = (event: PointerEvent) => {
            const start = tapStart;
            tapStart = null;
            if (!start || start.id !== event.pointerId || hudActive) return;
            finishGesture(start, event.clientX, event.clientY);
        };
        const onTouchStart = (event: TouchEvent) => {
            if (hudActive || !cleanTarget(event.target)) {
                touchStart = null;
                return;
            }
            const touch = event.changedTouches[0];
            if (!touch) return;
            panelAtStart = panelOpenRef.current;
            touchStart = { x: touch.clientX, y: touch.clientY, time: Date.now() };
        };
        const onTouchEnd = (event: TouchEvent) => {
            const start = touchStart;
            touchStart = null;
            if (!start || hudActive || Date.now() - lastTapAt < 500) return;
            const touch = event.changedTouches[0];
            if (!touch) return;
            finishGesture(start, touch.clientX, touch.clientY);
        };
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('touchstart', onTouchStart, true);
        window.addEventListener('touchend', onTouchEnd, true);
        return () => {
            window.clearTimeout(singleTapTimer);
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('touchstart', onTouchStart, true);
            window.removeEventListener('touchend', onTouchEnd, true);
        };
    }, [mode, hudActive, model.state.gestureSwipeSwitch, model.state.gestureDoubleTapPause, wallpaperTouch]);

    const gestureRef = useRef<{ id: number; x: number; y: number; time: number } | null>(null);
    const tapTimerRef = useRef<number | null>(null);
    const lastTapRef = useRef(0);

    const clearTapTimer = () => {
        if (tapTimerRef.current !== null) {
            window.clearTimeout(tapTimerRef.current);
            tapTimerRef.current = null;
        }
    };

    useEffect(() => clearTapTimer, []);

    // Interactive widgets and visuals that own pointer gestures must keep them.
    // Monet/Metaphor-style scenes and all mod visualizers are excluded too; their
    // lyric rails, covers and camera controls are draggable.
    const gestureBlocked = (target: EventTarget | null) => {
        if (mode === 'monet' || mode === 'diorama' || mode === 'machi') return true;
        if (!(target instanceof Element)) return true;
        return Boolean(target.closest(
            'button,a,input,select,textarea,label,[contenteditable="true"],[role="button"],'
            + '[data-gesture-ignore],[data-scene],[data-scene-surface],[data-takes-drag],.lite-panel,.lite-panel-sheet,.lite-lyric-match',
        ));
    };

    /*
     * 壁纸触摸支持：只吃「点一下」。原生把壁纸上的点击转成 DOM pointerdown/up 后：
     * - 落在按钮 / 面板 / 胶囊等交互控件上 → 交给它们自己处理；
     * - 落在空白处 → 单击立即收起 / 唤回整套控制条（和主界面点空白一样，但不等双击判定）。
     * 不走 onGesturePointerUp 的滑动切歌 / 双击暂停；原生那头也已经过滤掉滑动和长按。
     */
    useEffect(() => {
        if (!wallpaperTouch || freezeForNoLyrics) return undefined;
        const interactive = 'button,a,input,select,textarea,label,[contenteditable="true"],[role="button"],'
            + '[data-gesture-ignore],[data-ponder="player-bar"],[data-compact-capsule],[data-capsule-action],'
            // 歌词搜索窗挂在 body 上，结果行本身是 div；不把它算作交互层的话，壁纸触摸的
            // 空白处点击会穿透到这里，刚点一首歌就会把整个播放面板收起。
            + '.lite-panel,.lite-panel-sheet,.lite-lyric-match';
        let start: { id: number; x: number; y: number; time: number } | null = null;
        const onDown = (event: PointerEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target && target.closest(interactive)) {
                start = null;
                return;
            }
            start = { id: event.pointerId, x: event.clientX, y: event.clientY, time: Date.now() };
        };
        const onUp = (event: PointerEvent) => {
            const down = start;
            start = null;
            if (!down || down.id !== event.pointerId) return;
            if (Math.abs(event.clientX - down.x) > 16 || Math.abs(event.clientY - down.y) > 16) return;
            if (Date.now() - down.time > 450) return;
            handleSurfaceClick();
        };
        const onCancel = () => {
            start = null;
        };
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        return () => {
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('pointercancel', onCancel, true);
        };
    }, [wallpaperTouch, freezeForNoLyrics]);

    const onGesturePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (wallpaperTouch) return;
        if (hudActive || event.pointerType === 'mouse' && event.button !== 0) return;
        if (gestureBlocked(event.target)) {
            gestureRef.current = null;
            return;
        }
        gestureRef.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            time: Date.now(),
        };
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // Pointer capture is best-effort on older WebViews.
        }
    };

    const onGesturePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (wallpaperTouch) return;
        const start = gestureRef.current;
        gestureRef.current = null;
        if (!start || start.id !== event.pointerId || hudActive) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        const elapsed = Date.now() - start.time;

        // Horizontal swipe: right -> previous, left -> next.
        if (
            model.state.gestureSwipeSwitch !== false
            && Math.abs(dx) > 48
            && Math.abs(dx) > Math.abs(dy) * 1.1
            && elapsed < 1200
        ) {
            clearTapTimer();
            lastTapRef.current = 0;
            control(dx > 0 ? 'prev' : 'next');
            return;
        }

        if (Math.abs(dx) > 16 || Math.abs(dy) > 16 || elapsed > 420) return;

        if (model.state.gestureDoubleTapPause === false) {
            handleSurfaceClick();
            return;
        }

        const now = Date.now();
        if (now - lastTapRef.current < 300) {
            clearTapTimer();
            lastTapRef.current = 0;
            control('toggle');
            return;
        }
        lastTapRef.current = now;
        clearTapTimer();
        tapTimerRef.current = window.setTimeout(() => {
            tapTimerRef.current = null;
            lastTapRef.current = 0;
            handleSurfaceClick();
        }, 280);
    };

    const onGesturePointerCancel = () => {
        gestureRef.current = null;
    };

    return (
        <div
            className={`lite-player absolute inset-0 overflow-hidden${hudActive ? ' hud-active' : ''}${chromeHidden ? ' lite-ui-hidden' : ''}${panelOpen ? ' lite-panel-open' : ''}`}
            style={hudActive ? { transform: 'scaleX(-1)' } : undefined}
        >
            <div
                className={`absolute inset-0 z-0${chromeHidden || hudActive ? ' cursor-none' : ''}`}
                data-testid="player-visual-surface"
                style={{ touchAction: 'none' }}
                onPointerDown={onGesturePointerDown}
                onPointerUp={onGesturePointerUp}
                onPointerCancel={onGesturePointerCancel}
            >
                <PlayerBottomBarLayoutContext.Provider value>
                    {modBackground && <ModBackgroundHost model={model} registration={modBackground} />}
                    {mode.startsWith('mod:') && !modVisualizer && areLiteModsLoaded() ? (
                        <div className="absolute inset-0 z-0 flex items-center justify-center bg-transparent px-6 text-center text-[12px] text-white/55">{lt("auto.ef5b18873a", "模组没加载或已关掉，换个歌词样式试试")}</div>
                    ) : (
                    <SceneHost
                        mode={mode}
                        animateStyleSwitch
                        visualizerTunings={visualizerTunings}
                        background={effectiveBackground}
                        currentTime={currentTime}
                        duration={model.duration}
                        currentLineIndex={model.currentLineIndex}
                        lines={model.lines.length ? model.lines : NO_LINES}
                        theme={model.theme}
                        isDaylight={false}
                        cappellaCustomAvatarImages={cappellaCustomAvatarImages}
                        cappellaCustomEmojiImages={cappellaCustomEmojiImages}
                        audioPower={audioPower}
                        audioBands={audioBands}
                        songTitle={model.song?.name}
                        songArtist={model.song?.artists?.[0]?.name}
                        songAlbum={model.song?.album?.name}
                        coverUrl={model.coverUrl}
                        showText={!freezeForNoLyrics}
                        seed={model.song?.id ?? 'folia-lite'}
                        paused={freezeForNoLyrics || model.playerState !== 'PLAYING'}
                        lyricsFontScale={typography.lyricsFontScale}
                        subtitleFontScale={typography.subtitleFontScale}
                        subtitleOverlayLayout={typography.subtitleOverlayLayout}
                        subtitleOverlayOpacity={typography.subtitleOverlayOpacity}
                        subtitleOverlayBackground={typography.subtitleOverlayBackground}
                        hideTranslationSubtitle={typography.hideTranslationSubtitle}
                        showSubtitleTranslation={!typography.hideTranslationSubtitle}
                        subtitleContentMode={typography.subtitleContentMode}
                        subtitleUpcomingLyricsBlur={typography.subtitleUpcomingLyricsBlur}
                        isPlayerChromeHidden={hudActive}
                        onBack={undefined}
                        isPanelOpen={panelOpen && !chromeHidden && !hudActive}
                        alwaysShowBackButton={false}
                        onLyricLineSeek={chromeHidden || hudActive ? undefined : time => control('seek', Math.round(time * 1000))}
                    />
                    )}
                </PlayerBottomBarLayoutContext.Provider>
            </div>

            {!wallpaperTouch && !hudActive && (
                <button
                    type="button"
                    aria-label={lt("auto.8c1fc13d56", "HUD 投影")}
                    tabIndex={uiHidden ? -1 : 0}
                    onClick={() => setHudActive(true)}
                    className="lite-hud-toggle lite-ui-zoom lite-chrome-item absolute right-4 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-black/35 text-white/60 backdrop-blur-md transition-colors hover:bg-black/50 hover:text-white active:scale-95"
                    style={{
                        top: 'calc(var(--lite-safe-top, 0px) + 12px)',
                        right: 'calc(var(--lite-safe-right, 0px) + 16px)',
                    }}
                >
                    <Projector size={18} />
                </button>
            )}
            {!hudActive && floating && (
                <div className="lite-ui-zoom lite-chrome-item pointer-events-none absolute inset-0">
                    <FloatingPlayerControls {...floating} />
                </div>
            )}
            {!wallpaperTouch && !hudActive && sleepLabel && (
                <div
                    className="lite-chrome-item pointer-events-none absolute z-30 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-2.5 py-1 text-[11px] font-medium tabular-nums text-white/70 backdrop-blur-md"
                    style={{
                        bottom: 'calc(var(--lite-safe-bottom, env(safe-area-inset-bottom, 0px)) + 88px)',
                        right: 'calc(var(--lite-safe-right, env(safe-area-inset-right, 0px)) + 16px)',
                    }}
                >
                    <Timer size={12} />
                    {sleepLabel}
                </div>
            )}
            {!hudActive && (
                <>
                    {!wallpaperTouch && <LiteLyricFilterQuickAction />}
                    <LitePanel
                        model={model}
                        isOpen={panelOpen}
                        onToggle={() => setPanelOpen(open => !open)}
                        onOpenSubtitleSettings={() => setSubtitleOpen(true)}
                        onStartHud={() => setHudActive(true)}
                        onOpenSleepTimer={() => setSleepOpen(true)}
                        onClosePanel={() => setPanelOpen(false)}
                        hidePanelHandle={lockMode}
                    />
                </>
            )}
            {subtitleOpen && !hudActive && (
                <LiteSubtitleSettings theme={model.theme} onClose={() => setSubtitleOpen(false)} />
            )}
            {lyricStyleOpen && !hudActive && (
                <LiteVisualizerPicker theme={model.theme} onClose={() => setLyricStyleOpen(false)} />
            )}
            {sleepOpen && !hudActive && (
                <LiteSleepTimer theme={model.theme} onClose={() => setSleepOpen(false)} />
            )}
            <LiteUiScalePreview nativeScale={Number(model.state.uiScale ?? 0)} />
            {hudActive && (
                <div
                    data-testid="hud-layer"
                    className="absolute inset-0 z-[400]"
                    onPointerUp={handleHudTap}
                />
            )}
        </div>
    );
}

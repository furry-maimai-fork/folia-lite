import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlignJustify, Captions, Check, Maximize2, Projector, RotateCcw, Trash2, Type, WholeWord, Activity } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { VisualizerBackgroundMode, VisualizerMode } from '@/types';
import { Segmented } from '@/components/modal/settings/kit';
import { VISUALIZER_FRAME_RATE_OPTIONS } from '@/utils/frameRateLimiter';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import ModeStepperRow from '@/components/panelTab/controls/ModeStepperRow';
import type { VisualizerSettingsPanelProps } from '@/components/visualizer/definition';
import type { VisualizerBackgroundActions } from '@/components/visualizer/backgrounds/definition';
import {
    VISUALIZER_BACKGROUND_REGISTRY,
    getVisualizerBackgroundModeLabel,
    getVisualizerBackgroundRegistryEntry,
} from '@/components/visualizer/backgrounds/registry';
import { BackgroundModeGlyph } from '@/components/visualizer/modeGlyphs';
import BackgroundPicture from '@/components/visualizer/preview/BackgroundPicture';
import { LyricPreviewProvider } from '@/components/visualizer/preview/LyricPreviewContext';
import { usePreviewClock } from '@/components/visualizer/preview/usePreviewClock';
import { VISUALIZER_REGISTRY, getVisualizerModeLabel, getVisualizerRegistryEntry } from '@/components/visualizer/registry';
import { drawLyricStyleChoice, drawLyricStyleChoiceGlyph, RANDOM_VISUALIZER_CHOICE, selectLyricStyleChoice } from '@/components/visualizer/random/lyricStyleChoices';
import { backgroundTuningActions, getVisualizerTuning } from '@/components/visualizer/tuningRegistry';
import type { VisualizerTuningSettings } from '@/components/visualizer/tuningDefinition';
import { useVisualizerBackgroundConfig } from '@/components/visualizer/useVisualizerBackgroundConfig';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import { useVisualizerModeStepper } from '@/hooks/useVisualizerModeStepper';
import { selectDisplayPlayerState, usePlaybackStore } from '@/stores/usePlaybackStore';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { usePlayerBottomBarLayoutStore } from '@/stores/usePlayerBottomBarLayoutStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { resolveVisualizerBackgroundMode } from '@/stores/visualizerSettingsPersistence';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { useSleepTimerStore } from '@/stores/useSleepTimerStore';
import { PlayerState } from '@/types';
import { Slider } from '@/components/modal/settings/kit/Slider';
import { Toggle } from '@/components/modal/settings/kit/Toggle';
import { panelMakesImages } from '@/components/panelTab/controls/panelPictures';
import { createSafeObjectUrl } from '@/utils/blobGuards';
import { clearLyricCache, hasNativeCappellaAssets, hasUsageAccess, openFolia, openFullMode, openPermission, openUsageAccessSettings, setFixedWakePlatform, setForceLandscape, setKeepScreenOn, setLockScreenVisualizer, setOverlay, setOverlayOpacity, setPlaybackGestures, setPref, setRemoteWindow, setRemoteWindowLocked, setRemoteWindowOptions, setStartInPlayer, setSystemBarsVisible, setUiScale } from '../bridge';
import { resolveLiteUiScale, previewLiteUiScale, clearLiteUiScalePreview } from '../app/useLiteUiScale';
import { requestLiteUiScalePreview } from '../app/LiteUiScalePreview';
import LiteFontSettings from './LiteFontSettings';
import LiteAppFilter from './LiteAppFilter';
import LiteSegmentationEditor from './LiteSegmentationEditor';
import LiteSpectrumSettings from './LiteSpectrumSettings';
import { useSpectrumSettings } from '../app/spectrum';
import { getAppFilter, setAppFilter } from '../bridge';
import { selectQueueItem } from '../bridge';
import LiteCappellaAssets from './LiteCappellaAssets';
import type { LiteModel } from '../app/useLiteModel';
import { useLiteModRegistrations, useLiteModRegistry } from '../app/LiteModHost';
import LiteModSettingsPanel from './LiteModSettingsPanel';
import SceneRow from '@/components/scenes/settings/SceneRow';
import SceneWindow from '@/components/scenes/settings/SceneWindow';

// src/panel/LiteSettingsTab.tsx
// 面板的「设置」页：字幕设置、HUD 投影、歌词样式、动画参数、背景与背景参数、帧率限制、常亮和歌词字号。
// 原「控制」页里的东西全搬到这里；帧率限制是这次新加的（原版 VISUALIZER_FRAME_RATE_OPTIONS）。

type Props = {
    model: LiteModel;
    onOpenSubtitleSettings: () => void;
    onStartHud: () => void;
    onOpenSleepTimer: () => void;
    onClosePanel: () => void;
};

const buildBackgroundActions = (isLoadingImage: boolean): VisualizerBackgroundActions => {
    const settings = useVisualizerSettingsStore.getState() as Record<string, any>;
    return {
        onModeChange: settings.handleSetVisualizerBackgroundMode,
        common: {
            onCoverColorChange: useThemeSettingsStore.getState().handleToggleCoverColorBg,
            onOpacityChange: settings.handleSetBackgroundOpacity,
            onDisableVignetteChange: settings.handleToggleDisableVisualizerVignette,
            onDisableGeometricChange: settings.handleToggleDisableVisualizerGeometricBackground,
        },
        customImage: {
            onUpload: settings.handleUploadMonetBackgroundImage,
            onClear: settings.handleClearMonetBackgroundImage,
            isLoading: isLoadingImage,
        },
        url: {
            onAdd: settings.handleAddUrlBackgroundItem,
            onUpdate: settings.handleUpdateUrlBackgroundItem,
            onDelete: settings.handleDeleteUrlBackgroundItem,
            onSelect: settings.handleSetUrlBackgroundSelectedId,
        },
        ...backgroundTuningActions(settings),
    } as VisualizerBackgroundActions;
};

const SettingsSection = ({ title, children }: {
    title: string;
    children: React.ReactNode;
    defaultOpen?: boolean;
}) => {
    const [open, setOpen] = useState(false);
    const host = () => document.querySelector('.lite-app') ?? document.body;
    return (
        <>
            <PanelRow label={title}>
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                    className="rounded-lg px-2.5 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                >
                    打开
                </button>
            </PanelRow>
            {open && createPortal(
                <div
                    className="fixed inset-0 z-[300] flex items-center justify-center p-3"
                    style={{ background: 'rgba(0,0,0,.58)', backdropFilter: 'blur(8px)' }}
                    onClick={() => setOpen(false)}
                >
                    <div
                        className="flex max-h-[calc(100vh-24px)] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border shadow-2xl"
                        style={{
                            background: 'var(--st-win, #1a1a1d)',
                            borderColor: 'var(--st-line2, rgba(255,255,255,.14))',
                            color: 'var(--st-t1, var(--text-primary))',
                            '--st-t1': 'var(--text-primary)',
                            '--st-t2': 'color-mix(in srgb, var(--text-primary) 62%, transparent)',
                            '--st-t3': 'color-mix(in srgb, var(--text-primary) 42%, transparent)',
                            '--st-line': 'color-mix(in srgb, var(--text-primary) 8%, transparent)',
                            '--st-line2': 'color-mix(in srgb, var(--text-primary) 16%, transparent)',
                            '--st-fill': 'color-mix(in srgb, var(--text-primary) 7%, transparent)',
                            '--st-fill2': 'color-mix(in srgb, var(--text-primary) 12%, transparent)',
                            '--st-track': 'color-mix(in srgb, var(--text-primary) 26%, transparent)',
                            '--st-knob': 'var(--text-primary)',
                            '--st-raise': 'color-mix(in srgb, var(--text-primary) 20%, transparent)',
                            '--st-menu': 'color-mix(in srgb, var(--text-primary) 12%, transparent)',
                            '--st-pv': 'var(--bg-color)',
                            '--st-card': 'color-mix(in srgb, var(--text-primary) 5%, transparent)',
                            '--st-accent': 'var(--text-accent)',
                            '--st-on-accent': 'var(--text-on-accent)',
                        } as React.CSSProperties}
                        onClick={event => event.stopPropagation()}
                    >
                        <div
                            className="flex shrink-0 items-center justify-between border-b px-4 py-3"
                            style={{ borderColor: 'var(--st-line)' }}
                        >
                            <div className="text-[14px] font-semibold">{title}</div>
                            <button
                                type="button"
                                aria-label="关闭"
                                onClick={() => setOpen(false)}
                                className="grid h-8 w-8 place-items-center rounded-lg text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                            >
                                ✕
                            </button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                            {children}
                        </div>
                    </div>
                </div>,
                host(),
            )}
        </>
    );
};

export default function LiteSettingsTab({ model, onOpenSubtitleSettings, onStartHud, onOpenSleepTimer, onClosePanel }: Props) {
    const { t } = useTranslation();
    const translate = (key: string) => t(key) as string;
    const [stylePickerOpen, setStylePickerOpen] = useState(false);
    const [backgroundPickerOpen, setBackgroundPickerOpen] = useState(false);
    const [styleParamsOpen, setStyleParamsOpen] = useState(false);
    const [backgroundParamsOpen, setBackgroundParamsOpen] = useState(false);
    const [keepAwake, setKeepAwake] = useState(model.state.keepScreenOn);
    const [foliaLink, setFoliaLinkState] = useState(Boolean(model.state.folia?.switchOn));
    useEffect(() => {
        if (!foliaLink) return;
        // 动感是联动的一部分，打开联动就自动打开；不额外要求用户再找一个开关。
        setSmartBeatState(true);
        setPref('smart_beat', true);
    }, [foliaLink]);
    // 智能动感：开关与强度都存在原生（节拍时钟也在 Kotlin 里跑），这里只是把值回读出来。
    const [smartBeat, setSmartBeatState] = useState(Boolean(model.state.smartBeatEnabled));
    /*
     * 动感自检：读 useLiteBeatFx 每秒写下的快照。
     *
     * 「开了没反应」有三种完全不同的原因，界面上必须能分开：
     *   · 没有包络 —— 原生没从 Folia 拿到这首歌的分析；
     *   · 有包络但三个值恒 0 —— 曲线没被采样到（key 对不上、位置为空）；
     *   · 值在动但画面不动 —— 效果本身没启用（样式不在智能动感名单里）。
     */
    const [beatDebug, setBeatDebug] = useState('');
    useEffect(() => {
        if (!smartBeat) {
            setBeatDebug('');
            return undefined;
        }
        const timer = setInterval(() => {
            const snapshot = (window as unknown as { __liteBeatFxDebug?: unknown }).__liteBeatFxDebug;
            const next = snapshot ? JSON.stringify(snapshot) : '';
            setBeatDebug(previous => (previous === next ? previous : next));
        }, 1000);
        return () => clearInterval(timer);
    }, [smartBeat]);
    const [beatStrength, setBeatStrengthState] = useState(Number(model.state.beatStrength ?? 1));
    const [downStrength, setDownStrengthState] = useState(Number(model.state.downbeatStrength ?? 1));
    useEffect(() => setSmartBeatState(Boolean(model.state.smartBeatEnabled)), [model.state.smartBeatEnabled]);
    useEffect(() => setBeatStrengthState(Number(model.state.beatStrength ?? 1)), [model.state.beatStrength]);
    useEffect(() => setDownStrengthState(Number(model.state.downbeatStrength ?? 1)), [model.state.downbeatStrength]);
    const [startInPlayer, setStartInPlayerState] = useState(Boolean(model.state.startInPlayer));
    const [showSystemBars, setShowSystemBars] = useState(Boolean(model.state.systemBarsAlwaysVisible));
    const [lockScreenVisualizer, setLockScreenVisualizerState] = useState(Boolean(model.state.lockScreenVisualizer));
    const [gestureDoubleTapPause, setGestureDoubleTapPauseState] = useState(model.state.gestureDoubleTapPause !== false);
    const [gestureSwipeSwitch, setGestureSwipeSwitchState] = useState(model.state.gestureSwipeSwitch !== false);
    const [remoteWindowEnabled, setRemoteWindowState] = useState(Boolean(model.state.remoteWindowEnabled));
    const [remoteOpacity, setRemoteOpacityState] = useState(Number(model.state.remoteWindowOpacity ?? 0.95));
    const [remoteColor, setRemoteColorState] = useState(model.state.remoteWindowColor || '#111114');
    const [remoteScale, setRemoteScaleState] = useState(Number(model.state.remoteWindowScale ?? 1));
    const [remoteBackground, setRemoteBackgroundState] = useState(model.state.remoteWindowBackground || 'default');
    const [remoteExpandCover, setRemoteExpandCoverState] = useState(model.state.remoteExpandCover !== false);
    const [remoteTextShade, setRemoteTextShadeState] = useState(Boolean(model.state.remoteTextShade));
    const [remotePairs, setRemotePairsState] = useState(model.state.remoteLyricPairs === 1 ? 1 : 2);
    const [remoteRows, setRemoteRowsState] = useState<string[]>(() => {        try {
            const parsed = JSON.parse(model.state.remoteLyricRows ?? '[]');
            return Array.isArray(parsed) && parsed.length >= 4
                ? parsed.slice(0, 4).map(String)
                : ['original', 'auto', 'original', 'none'];
        } catch {
            return ['original', 'auto', 'original', 'none'];
        }
    });
    const [remoteLocked, setRemoteLockedState] = useState(Boolean(model.state.remoteWindowLocked));
    const [remoteNextLine, setRemoteNextLineState] = useState(model.state.remoteNextLineMode || 'next');
    const applyRemoteOptions = (patch: Partial<{        opacity: number;
        color: string;
        scale: number;
        background: string;
        expandCover: boolean;
        textShade: boolean;
        pairs: number;
        rows: string[];
        nextLine: string;
    }> = {}) => {
        const next = {
            opacity: remoteOpacity,
            color: remoteColor,
            scale: remoteScale,
            background: remoteBackground,
            expandCover: remoteExpandCover,
            textShade: remoteTextShade,
            pairs: remotePairs,
            rows: remoteRows,
            nextLine: remoteNextLine,
            ...patch,
        };
        setRemoteOpacityState(next.opacity);
        setRemoteColorState(next.color);
        setRemoteScaleState(next.scale);
        setRemoteBackgroundState(next.background);
        setRemoteExpandCoverState(next.expandCover);
        setRemoteTextShadeState(next.textShade);
        setRemotePairsState(next.pairs);
        setRemoteRowsState(next.rows);
        setRemoteNextLineState(next.nextLine);
        setRemoteWindowOptions(next);
    };
    const [uiScaleState, setUiScaleState] = useState(Number(model.state.uiScale ?? 0));
    const [uiScaleDraft, setUiScaleDraft] = useState<number | null>(null);
    const [queueOpen, setQueueOpen] = useState(false);
    const [uiScalePending, setUiScalePending] = useState<{ preview: number; persist: number } | null>(null);
    const [uiScaleCountdown, setUiScaleCountdown] = useState(5);
    const effectiveUiScale = uiScalePending?.preview ?? resolveLiteUiScale(uiScaleState);
    const [forceLandscape, setForceLandscapeState] = useState(Boolean(model.state.forceLandscape));
    const [forceLandscapeMain, setForceLandscapeMain] = useState(Boolean(model.state.forceLandscapeMain));
    const [forceLandscapeOverlay, setForceLandscapeOverlay] = useState(Boolean(model.state.forceLandscapeOverlay));
    const [forceLandscapeLock, setForceLandscapeLock] = useState(Boolean(model.state.forceLandscapeLock));

    const applyForceLandscape = (enabled: boolean, main: boolean, overlay: boolean, lock: boolean) => {
        setForceLandscapeState(enabled);
        setForceLandscapeMain(main);
        setForceLandscapeOverlay(overlay);
        setForceLandscapeLock(lock);
        setForceLandscape(enabled, main, overlay, lock);
    };
    const knownApps = model.state.knownMusicApps ?? [];
    const [fixedWake, setFixedWake] = useState(Boolean(model.state.fixedWakeEnabled));
    const [fixedPackage, setFixedPackage] = useState(
        model.state.fixedWakePackage || model.state.lastMusicPackage || '',
    );
    const sleepEnabled = useSleepTimerStore(state => state.sleepTimerEnabled);
    const sleepHours = useSleepTimerStore(state => state.sleepTimerHours);
    const sleepMinutes = useSleepTimerStore(state => state.sleepTimerMinutes);
    const toggleSleepTimer = useSleepTimerStore(state => state.handleToggleSleepTimer);
    const setSleepMinutes = useSleepTimerStore(state => state.handleSetSleepTimerMinutes);
    const [overlayEnabled, setOverlayEnabled] = useState(Boolean(model.state.overlayEnabled));
    const [overlayAllApps, setOverlayAllApps] = useState(Boolean(model.state.overlayAllApps));
    const [overlayOpacity, setOverlayOpacityState] = useState(model.state.overlayOpacity ?? 1);
    const [fontOpen, setFontOpen] = useState(false);
    const [overlayOnlyApps, setOverlayOnlyApps] = useState(false);
    const [remoteOnlyApps, setRemoteOnlyApps] = useState(false);
    const [overlayFilterMode, setOverlayFilterMode] = useState<'allow' | 'deny'>('allow');
    const [remoteFilterMode, setRemoteFilterMode] = useState<'allow' | 'deny'>('allow');
    const [usageAccess, setUsageAccess] = useState(true);
    const [appFilterKind, setAppFilterKind] = useState<'overlay' | 'remote' | null>(null);
    const [segmentationOpen, setSegmentationOpen] = useState(false);
    const [spectrumOpen, setSpectrumOpen] = useState(false);
    const spectrum = useSpectrumSettings();
    const [scenePickerOpen, setScenePickerOpen] = useState(false);
    const [sceneSettingsOpen, setSceneSettingsOpen] = useState(false);
    const lyricsFontStyle = useTypographySettingsStore(state => state.lyricsFontStyle);
    const lyricsCustomFont = useTypographySettingsStore(state => state.lyricsCustomFont);
    const frameRate = useVisualizerSettingsStore(state => state.visualizerFrameRate);
    const setFrameRate = useVisualizerSettingsStore(state => state.handleSetVisualizerFrameRate);
    const frameRateLimited = frameRate !== 'off';
    const frameRateChoices = useMemo(
        () => VISUALIZER_FRAME_RATE_OPTIONS.map(rate => ({ value: String(rate), label: `${rate} FPS` })),
        [],
    );

    // 原生每次轮询会把它读回来；本地先翻转，开关不等 700ms。
    useEffect(() => setKeepAwake(model.state.keepScreenOn), [model.state.keepScreenOn]);
    useEffect(() => setFoliaLinkState(Boolean(model.state.folia?.switchOn)), [model.state.folia?.switchOn]);
    useEffect(() => setStartInPlayerState(Boolean(model.state.startInPlayer)), [model.state.startInPlayer]);
    useEffect(() => {
        setShowSystemBars(Boolean(model.state.systemBarsAlwaysVisible));
    }, [model.state.systemBarsAlwaysVisible]);
    useEffect(() => {
        setLockScreenVisualizerState(Boolean(model.state.lockScreenVisualizer));
    }, [model.state.lockScreenVisualizer]);
    useEffect(() => {
        setGestureDoubleTapPauseState(model.state.gestureDoubleTapPause !== false);
        setGestureSwipeSwitchState(model.state.gestureSwipeSwitch !== false);
    }, [model.state.gestureDoubleTapPause, model.state.gestureSwipeSwitch]);
    useEffect(() => {
        setRemoteWindowState(Boolean(model.state.remoteWindowEnabled));
    }, [model.state.remoteWindowEnabled]);
    useEffect(() => {
        setRemoteOpacityState(Number(model.state.remoteWindowOpacity ?? 0.95));
        setRemoteColorState(model.state.remoteWindowColor || '#111114');
        setRemoteScaleState(Number(model.state.remoteWindowScale ?? 1));
        setRemoteBackgroundState(model.state.remoteWindowBackground || 'default');
        setRemoteExpandCoverState(model.state.remoteExpandCover !== false);
        setRemoteTextShadeState(Boolean(model.state.remoteTextShade));
        setRemotePairsState(model.state.remoteLyricPairs === 1 ? 1 : 2);
        setRemoteLockedState(Boolean(model.state.remoteWindowLocked));
        setRemoteNextLineState(model.state.remoteNextLineMode || 'next');
        try {
            const parsed = JSON.parse(model.state.remoteLyricRows ?? '[]');
            if (Array.isArray(parsed) && parsed.length >= 4) setRemoteRowsState(parsed.slice(0, 4).map(String));
        } catch {
            // keep current
        }
    }, [
        model.state.remoteWindowOpacity,
        model.state.remoteWindowColor,
        model.state.remoteWindowScale,
        model.state.remoteWindowBackground,
        model.state.remoteExpandCover,
        model.state.remoteTextShade,
        model.state.remoteLyricPairs,
        model.state.remoteWindowLocked,
        model.state.remoteNextLineMode,
        model.state.remoteLyricRows,
    ]);
    useEffect(() => {
        setUiScaleState(Number(model.state.uiScale ?? 0));
    }, [model.state.uiScale]);
    useEffect(() => {
        setForceLandscapeState(Boolean(model.state.forceLandscape));
        setForceLandscapeMain(Boolean(model.state.forceLandscapeMain));
        setForceLandscapeOverlay(Boolean(model.state.forceLandscapeOverlay));
        setForceLandscapeLock(Boolean(model.state.forceLandscapeLock));
    }, [
        model.state.forceLandscape,
        model.state.forceLandscapeMain,
        model.state.forceLandscapeOverlay,
        model.state.forceLandscapeLock,
    ]);

    const beginUiScaleChange = (preview: number, persist: number) => {
        previewLiteUiScale(preview);
        setUiScalePending({ preview, persist });
        // 面板先收起，露出播放页；预览确认浮层挂在播放页顶层，倒计时结束自动恢复。
        requestLiteUiScalePreview(preview, persist);
        onClosePanel();
    };

    const confirmUiScale = () => {
        if (!uiScalePending) return;
        setUiScale(uiScalePending.persist);
        setUiScaleState(uiScalePending.persist);
        // 保留 preview，等原生状态轮询回来时不会先跳回旧比例。
        setUiScalePending(null);
    };

    const cancelUiScale = () => {
        clearLiteUiScalePreview();
        setUiScaleState(Number(model.state.uiScale ?? 0));
        setUiScalePending(null);
    };
    useEffect(() => {
        setFixedWake(Boolean(model.state.fixedWakeEnabled));
    }, [model.state.fixedWakeEnabled]);
    useEffect(() => {
        setOverlayEnabled(Boolean(model.state.overlayEnabled));
        setOverlayAllApps(Boolean(model.state.overlayAllApps));
        setOverlayOpacityState(model.state.overlayOpacity ?? 1);
    }, [model.state.overlayEnabled, model.state.overlayAllApps, model.state.overlayOpacity]);

    useEffect(() => {
        const overlay = getAppFilter('overlay');
        const remote = getAppFilter('remote');
        setOverlayOnlyApps(overlay.enabled);
        setRemoteOnlyApps(remote.enabled);
        setOverlayFilterMode(overlay.mode === 'deny' ? 'deny' : 'allow');
        setRemoteFilterMode(remote.mode === 'deny' ? 'deny' : 'allow');
        setUsageAccess(hasUsageAccess());
        const refreshUsage = () => setUsageAccess(hasUsageAccess());
        window.addEventListener('focus', refreshUsage);
        return () => window.removeEventListener('focus', refreshUsage);
    }, []);

    const applyOverlay = (enabled: boolean, allApps: boolean, opacity: number) => {
        setOverlayEnabled(enabled);
        setOverlayAllApps(allApps);
        setOverlayOpacityState(opacity);
        // 缺悬浮窗权限时原生会自己打开授权页，这里不再重复拉一次。
        setOverlay(enabled, allApps, opacity);
    };

    const formatCacheSize = (bytes: number) => {
        if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
        if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
        return `${bytes} B`;
    };
    // 新平台是轮询自动加进来的；当前选中的平台不在列表里（或还没选）时，回退到最近播放的。
    useEffect(() => {
        if (fixedPackage && knownApps.some(app => app.package === fixedPackage)) return;
        const fallback = model.state.lastMusicPackage || knownApps[0]?.package || '';
        if (fallback) setFixedPackage(fallback);
    }, [knownApps, model.state.lastMusicPackage, fixedPackage]);

    const applyFixedWake = (enabled: boolean, packageName: string) => {
        setFixedWake(enabled);
        setFixedPackage(packageName);
        setFixedWakePlatform(enabled, packageName);
    };

    const theme = model.theme;
    const visualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);
    const randomVisualizerEnabled = useVisualizerSettingsStore(state => state.randomVisualizerModePerSong);
    const randomVisualizerModes = useVisualizerSettingsStore(state => state.randomVisualizerModes);
    const toggleRandomVisualizer = useVisualizerSettingsStore(state => state.handleToggleRandomVisualizerModePerSong);
    const setRandomVisualizerModes = useVisualizerSettingsStore(state => state.handleSetRandomVisualizerModes);
    const visualizerTunings = useVisualizerTunings();
    const backgroundConfig = useVisualizerBackgroundConfig();
    const isLoadingMonetBackground = useVisualizerAssetStore(state => state.isLoadingMonetBackgroundImage);
    const lyricsFontScale = useTypographySettingsStore(state => state.lyricsFontScale);
    const isPlaying = usePlaybackStore(state => selectDisplayPlayerState(state) === PlayerState.PLAYING);
    const backgroundMode = useVisualizerSettingsStore(state => state.visualizerBackgroundMode);
    const resolvedBackgroundMode = resolveVisualizerBackgroundMode(backgroundMode, visualizerMode);

    const mods = useLiteModRegistrations();
    useLiteModRegistry(mods);
    const modVisualizers = mods.filter(item => item.kind === 'visualizer');
    const modBackgrounds = mods.filter(item => item.kind === 'background');
    const styleEntry = getVisualizerRegistryEntry(visualizerMode);
    const modStyleRegistration = modVisualizers.find(item => item.mode === visualizerMode);
    // 模组样式可能还没注册完（异步加载）：此时 getVisualizerRegistryEntry 会回退到默认样式，
    // 把它的 tuning 面板当默认样式画会崩（tuning 是 undefined）。整个「参数」区先不出。
    const modStylePending = visualizerMode.startsWith('mod:') && !modStyleRegistration;
    const modBackgroundRegistration = modBackgrounds.find(item => item.mode === resolvedBackgroundMode);
    const styleOptions = useMemo(
        () => [
            ...VISUALIZER_REGISTRY.map(entry => ({ value: entry.mode, label: getVisualizerModeLabel(entry.mode, translate) })),
            { value: RANDOM_VISUALIZER_CHOICE, label: '随机' },
        ],
        [t, modVisualizers],
    );
    const styleModes = useMemo(() => [
        ...VISUALIZER_REGISTRY.map(entry => entry.mode),
        RANDOM_VISUALIZER_CHOICE,
    ], [modVisualizers]);
    const stepStyle = (direction: -1 | 1) => {
        const current = randomVisualizerEnabled ? RANDOM_VISUALIZER_CHOICE : visualizerMode;
        const index = styleModes.indexOf(current);
        const next = styleModes[(index + direction + styleModes.length) % styleModes.length];
        if (next === RANDOM_VISUALIZER_CHOICE) {
            toggleRandomVisualizer(true);
        } else {
            useVisualizerSettingsStore.getState().handleSetVisualizerMode(next);
        }
    };

    const backgroundOptions = useMemo(
        () => [
            ...VISUALIZER_BACKGROUND_REGISTRY.map(entry => ({ value: entry.mode, label: getVisualizerBackgroundModeLabel(entry.mode, translate) })),
        ],
        [t, modBackgrounds],
    );
    const stepBackground = (direction: -1 | 1) => {
        const modes = [
            ...VISUALIZER_BACKGROUND_REGISTRY.map(entry => entry.mode),
        ];
        if (modes.length < 2) return;
        const index = modes.indexOf(resolvedBackgroundMode);
        const next = modes[(index + direction + modes.length) % modes.length];
        useVisualizerSettingsStore.getState().handleSetVisualizerBackgroundMode(next);
    };

    const previewClock = usePreviewClock({ mode: visualizerMode, paused: !(stylePickerOpen || backgroundPickerOpen) });
    const pictureLook = useMemo(() => ({ visualizerTunings, lyricsFontScale }), [visualizerTunings, lyricsFontScale]);
    const picturesOpen = stylePickerOpen || backgroundPickerOpen;
    const making = panelMakesImages({ playing: isPlaying, pickerOpen: picturesOpen });

    const styleTuning = getVisualizerTuning(visualizerMode);
    const tuning = styleTuning ? styleTuning.read(visualizerTunings) : undefined;
    const settings = useVisualizerSettingsStore.getState() as unknown as VisualizerTuningSettings;
    const rawSettings = settings as unknown as {
        handleImportCustomCappellaAvatar: (files: File[]) => Promise<{ ok: boolean; error?: string }>;
        handleClearCustomCappellaAvatar: () => Promise<void>;
        handleImportCustomCappellaEmojiPack: (files: File[]) => Promise<{ ok: boolean; error?: string }>;
        handleClearCustomCappellaEmojiPack: () => Promise<void>;
        handleSetCappellaTuning: (patch: {
            avatarSource?: 'cover' | 'builtin' | 'color' | 'custom';
            emojiPackSource?: 'builtin' | 'custom';
        }) => void;
    };
    // 原版「更多设置」里上传完要手动切到自定义；这里上传成功就直接切过去，避免看起来没变化。
    const settingsWithAvatarApply = {
        ...settings,
        handleImportCustomCappellaAvatar: async (files: File[]) => {
            const result = await rawSettings.handleImportCustomCappellaAvatar(files);
            if (result.ok) {
                // 不等 React effect：立刻把 IndexedDB 里的文件换成 object URL，预览槽位马上有图。
                const pack = useVisualizerAssetStore.getState().storedCappellaAvatarPack;
                const images = pack.length
                    ? pack.flatMap(image => {
                        const url = createSafeObjectUrl(image.blob);
                        return url ? [{ id: image.id, name: image.name, url }] : [];
                    })
                    : files.flatMap((file, index) => {
                        const url = createSafeObjectUrl(file);
                        return url ? [{ id: `local-${Date.now()}-${index}`, name: file.name, url }] : [];
                    });
                useVisualizerAssetStore.getState().setCappellaCustomAvatarImages(images);
                useVisualizerAssetStore.getState().setIsLoadingCappellaCustomAvatarPack(false);
                rawSettings.handleSetCappellaTuning({ avatarSource: 'custom' });
            }
            return result;
        },
        handleClearCustomCappellaAvatar: async () => {
            await rawSettings.handleClearCustomCappellaAvatar();
            useVisualizerAssetStore.getState().setCappellaCustomAvatarImages([]);
            rawSettings.handleSetCappellaTuning({ avatarSource: 'builtin' });
        },
        handleImportCustomCappellaEmojiPack: async (files: File[]) => {
            const result = await rawSettings.handleImportCustomCappellaEmojiPack(files);
            if (result.ok) {
                const pack = useVisualizerAssetStore.getState().storedCappellaEmojiPack;
                const images = pack.length
                    ? pack.flatMap(image => {
                        const url = createSafeObjectUrl(image.blob);
                        return url ? [{ id: image.id, name: image.name, url }] : [];
                    })
                    : files.flatMap((file, index) => {
                        const url = createSafeObjectUrl(file);
                        return url ? [{ id: `local-emoji-${Date.now()}-${index}`, name: file.name, url }] : [];
                    });
                useVisualizerAssetStore.getState().setCappellaCustomEmojiImages(images);
                useVisualizerAssetStore.getState().setIsLoadingCappellaCustomEmojiPack(false);
                rawSettings.handleSetCappellaTuning({ emojiPackSource: 'custom' });
            }
            return result;
        },
        handleClearCustomCappellaEmojiPack: async () => {
            await rawSettings.handleClearCustomCappellaEmojiPack();
            useVisualizerAssetStore.getState().setCappellaCustomEmojiImages([]);
            rawSettings.handleSetCappellaTuning({ emojiPackSource: 'builtin' });
        },
    } as VisualizerTuningSettings;
    const onTuningChange = (patch: object) => {
        if (!styleTuning) return;
        const save = (useVisualizerSettingsStore.getState() as unknown as Record<string, unknown>)[styleTuning.settingsSetterKey];
        if (typeof save === 'function') save(patch);
    };

    const backgroundActions = buildBackgroundActions(isLoadingMonetBackground);
    const backgroundEntry = getVisualizerBackgroundRegistryEntry(resolvedBackgroundMode);
    const backgroundQuickControls = modBackgroundRegistration ? null : backgroundEntry.renderQuickControls?.({
        config: backgroundConfig,
        actions: backgroundActions,
        t: translate,
        isDaylight: false,
        theme,
    });
    const styleQuickControls = (modStyleRegistration || modStylePending) ? null : styleEntry.renderQuickControls?.({
        t: translate,
        isDaylight: false,
        theme,
        tuning,
        onTuningChange,
        settings: settingsWithAvatarApply,
    });

    const styleParamsProps: VisualizerSettingsPanelProps | null = (modStyleRegistration || modStylePending) ? null : {
        t: translate,
        isDaylight: false,
        theme,
        controlCardBg: 'var(--st-fill)',
        rangeInputClass: '',
        tuning,
        onTuningChange,
        settings: settingsWithAvatarApply,
    };
    // 模组样式的「更多设置」：模组自己声明的设置 schema / 自绘面板；没有也要能打开随机池。
    const modHasSettings = Boolean(modStyleRegistration && (
        (Array.isArray(modStyleRegistration.def.settings) && modStyleRegistration.def.settings.length > 0)
        || typeof modStyleRegistration.def.settingsPanel === 'function'
    ));
    const styleParamsAvailable = randomVisualizerEnabled
        || (modStyleRegistration ? modHasSettings : modStylePending || Boolean(styleEntry.renderSettingsPanel));

    const changeStyle = (next: VisualizerMode) => {
        useVisualizerSettingsStore.getState().handleSetVisualizerMode(next);
    };

    const resetStyleTuning = () => {
        const store = useVisualizerSettingsStore.getState() as Record<string, unknown>;
        const mode = styleEntry.mode;
        const key = `handleReset${mode.charAt(0).toUpperCase()}${mode.slice(1)}Tuning`;
        const reset = store[key];
        if (typeof reset === 'function') (reset as () => void)();
    };

    const resetBackgroundTuning = () => {
        backgroundEntry.resetSettings?.(backgroundActions);
    };

    const changeBackground = (next: VisualizerBackgroundMode) => {
        useVisualizerSettingsStore.getState().handleSetVisualizerBackgroundMode(next);
    };

    return (
        <div>
                <SceneRow
                    open={scenePickerOpen}
                    onOpenChange={setScenePickerOpen}
                    onOpenMore={() => setSceneSettingsOpen(true)}
                />

            <LyricPreviewProvider
                clock={previewClock}
                theme={theme}
                isDaylight={false}
                look={pictureLook}
                background={backgroundConfig}
                making={making}
            >
                <div data-ponder="lyric-style">
                    <ModeStepperRow<VisualizerMode>
                        value={randomVisualizerEnabled ? RANDOM_VISUALIZER_CHOICE : visualizerMode}
                        options={styleOptions}
                        onSelect={next => selectLyricStyleChoice(next, mode => changeStyle(mode))}
                        onStep={stepStyle}
                        renderGlyph={drawLyricStyleChoiceGlyph}
                        renderPicture={drawLyricStyleChoice}
                        caption={t('ui.animationMode')}
                        moreLabel={t('ui.moreSettings')}
                        onOpenMore={() => setStyleParamsOpen(open => !open)}
                        open={stylePickerOpen}
                        onOpenChange={setStylePickerOpen}
                        params={(
                            <>
                                <button
                                    type="button"
                                    onClick={() => setSegmentationOpen(true)}
                                    aria-label="歌词分词"
                                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--st-fill)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                                >
                                    <WholeWord size={11} /> 拆词
                                </button>
                                {styleQuickControls}
                            </>
                        )}
                    />
                    <ModeStepperRow<VisualizerBackgroundMode>
                        value={resolvedBackgroundMode}
                        options={backgroundOptions}
                        onSelect={changeBackground}
                        onStep={stepBackground}
                        renderGlyph={mode => <BackgroundModeGlyph mode={mode} size={18} />}
                        renderPicture={(mode, state) => <BackgroundPicture mode={mode} {...state} />}
                        caption={t('options.visualizerBackgroundMode')}
                        moreLabel={t('ui.moreSettings')}
                        onOpenMore={() => setBackgroundParamsOpen(open => !open)}
                        open={backgroundPickerOpen}
                        onOpenChange={setBackgroundPickerOpen}
                        params={backgroundQuickControls}
                    />
                </div>
            </LyricPreviewProvider>

            {styleParamsOpen && styleParamsAvailable && (
                <div className="st-card mt-2 px-3 pb-2">
                    <div className="flex items-center gap-2 py-2 text-[13px] text-[color:var(--st-t2)]">
                        <AlignJustify size={14} />
                        {t('ui.moreSettings')}
                        {!modStyleRegistration && !modStylePending && (
                            <button
                                type="button"
                                onClick={resetStyleTuning}
                                className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                            >
                                <RotateCcw size={11} /> 恢复默认
                            </button>
                        )}
                    </div>
                    {randomVisualizerEnabled && (
                        <div className="mb-2 border-b border-[var(--st-line)] pb-2">
                            <div className="mb-1.5 text-[11px] font-medium text-[color:var(--st-t1)]">随机动画池</div>
                            <div className="flex flex-wrap gap-1.5">
                                {VISUALIZER_REGISTRY.map(entry => {
                                    const selected = randomVisualizerModes.includes(entry.mode);
                                    return (
                                        <button
                                            key={entry.mode}
                                            type="button"
                                            onClick={() => {
                                                const next = selected
                                                    ? randomVisualizerModes.filter(mode => mode !== entry.mode)
                                                    : [...randomVisualizerModes, entry.mode];
                                                setRandomVisualizerModes(next);
                                            }}
                                            className={`rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                                                selected
                                                    ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                    : 'bg-[var(--st-fill)] text-[color:var(--st-t2)]'
                                            }`}
                                        >
                                            {getVisualizerModeLabel(entry.mode, translate)}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                    {modStyleRegistration ? (
                        <LiteModSettingsPanel registration={modStyleRegistration} />
                    ) : modStylePending ? (
                        <div className="py-2 text-[11px] text-[color:var(--st-t2)]">模组未加载或已禁用，请切换歌词样式</div>
                    ) : visualizerMode === 'cappella' && hasNativeCappellaAssets()
                        ? <LiteCappellaAssets />
                        : styleParamsProps && styleEntry.renderSettingsPanel?.(styleParamsProps)}
                </div>
            )}

            {backgroundParamsOpen && (modBackgroundRegistration || backgroundEntry.renderSettingsPanel) && (
                <div className="st-card mt-2 px-3 pb-2">
                    <div className="flex items-center gap-2 py-2 text-[13px] text-[color:var(--st-t2)]">
                        <AlignJustify size={14} />
                        {getVisualizerBackgroundModeLabel(resolvedBackgroundMode, translate)}
                        {!modBackgroundRegistration && (
                            <button
                                type="button"
                                onClick={resetBackgroundTuning}
                                className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                            >
                                <RotateCcw size={11} /> 恢复默认
                            </button>
                        )}
                    </div>
                    {modBackgroundRegistration
                        ? <LiteModSettingsPanel registration={modBackgroundRegistration} />
                        : backgroundEntry.renderSettingsPanel?.({
                        config: backgroundConfig,
                        actions: backgroundActions,
                        t: translate,
                        isDaylight: false,
                        theme,
                        controlCardBg: 'var(--st-fill)',
                        rangeInputClass: '',
                    })}
                </div>
            )}

                <PanelRow label="字幕设置" hint="底部字幕的行数、内容、背景、透明度与字号">
                    <PanelIconButton label="打开字幕设置" onClick={onOpenSubtitleSettings}>
                        <Captions size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label="HUD 投影" hint="镜像画面、最高亮度、隐藏全部界面，双击退出">
                    <PanelIconButton label="打开 HUD 投影" onClick={onStartHud}>
                        <Projector size={15} />
                    </PanelIconButton>
                </PanelRow>

                <GroupLine />
                {/* 全量模式：单向入口，进去就把 WebView 交给 B 站 Toy 的完整版 Folia。
                    不落盘、不进启动页，所以下次冷启动仍然是 Lite；退出只能重启应用。 */}
                <PanelRow label="全量模式" hint="打开完整版 Folia（B 站 Toy）；进入后只能重启应用返回">
                    <PanelIconButton label="进入全量模式" onClick={openFullMode}>
                        <Maximize2 size={15} />
                    </PanelIconButton>
                </PanelRow>

            <SettingsSection title="播放与屏幕">
            <div className="mt-3 px-2 text-[11px] font-medium text-[color:var(--st-t2)]">播放与屏幕</div>
                <PanelRow label="保持屏幕常亮" hint="播放时不让屏幕自动熄灭">
                    <Toggle
                        checked={keepAwake}
                        onChange={value => {
                            setKeepAwake(value);
                            setKeepScreenOn(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label="启动直接进入歌词动画" hint="打开 App 就进播放页，下次启动生效">
                    <Toggle
                        checked={startInPlayer}
                        onChange={value => {
                            setStartInPlayerState(value);
                            setStartInPlayer(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label="锁屏显示可视化" hint="锁屏时全屏显示可视化，左上角返回退出">
                    <Toggle
                        checked={lockScreenVisualizer}
                        onChange={value => {
                            setLockScreenVisualizerState(value);
                            setLockScreenVisualizer(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label="双击暂停/播放" hint="播放页双击画面切换暂停；锁屏可视化同样生效">
                    <Toggle
                        checked={gestureDoubleTapPause}
                        onChange={value => {
                            setGestureDoubleTapPauseState(value);
                            setPlaybackGestures(value, gestureSwipeSwitch);
                        }}
                    />
                </PanelRow>
                <PanelRow label="左右滑动切歌" hint="播放页左右滑动切换上一首/下一首；锁屏可视化同样生效">
                    <Toggle
                        checked={gestureSwipeSwitch}
                        onChange={value => {
                            setGestureSwipeSwitchState(value);
                            setPlaybackGestures(gestureDoubleTapPause, value);
                        }}
                    />
                </PanelRow>
            </SettingsSection>

            {/* Folia 联动：默认关，Lite 仍是通用遥控器。
                两端同时打开 + 本机装了 Folia + 同签名，才会切到专属遥控器。 */}
            <SettingsSection title="Folia 联动">
                <PanelRow label="Folia 专属遥控器" hint="读取 Folia 的真实队列与智能动感特征，并精确定位点歌">
                    <Toggle
                        checked={foliaLink}
                        onChange={value => {
                            setFoliaLinkState(value);
                            setPref('folia_link', value);
                        }}
                    />
                </PanelRow>
                <PanelRow label="当前状态" hint={model.state.folia?.error || '需要两端同时开启，且安装包使用同一签名'}>
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {model.state.folia?.label ?? '未安装 Folia'}
                    </span>
                </PanelRow>
                <PanelRow label="打开 Folia" hint="跳到 Folia 主界面；没安装时点了不会有反应">
                    <button
                        type="button"
                        onClick={openFolia}
                        className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                    >
                        打开
                    </button>
                </PanelRow>
            {/* 智能动感：节拍表来自 Folia（它已经用模型分析并存好了），时钟在原生侧推进，
                网页只把每帧两个包络值交给歌词动画。没开「Folia 专属遥控器」时没有数据。 */}
                <PanelRow label="随拍律动" hint="歌词动画跟着节拍呼吸、脉冲、摆镜；需要 Folia 侧也打开联动，且两端同签名">
                    <Toggle
                        checked={smartBeat}
                        onChange={value => {
                            setSmartBeatState(value);
                            setPref('smart_beat', value);
                        }}
                    />
                </PanelRow>
                <PanelRow
                    label="节拍状态"
                    hint={
                        smartBeat && model.state.beatReason
                            ? model.state.beatReason
                            : model.state.folia?.exclusive
                                ? '数据来自同一台手机上的 Folia'
                                : 'Folia 未连接，拿不到节拍表'
                    }
                >
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {!smartBeat
                            ? '已关闭'
                            : model.state.beatReady
                                ? '已就绪'
                                : model.state.beatLoading
                                    ? '正在读取'
                                    : '这首没有拍点'}
                    </span>
                </PanelRow>
                {smartBeat && beatDebug && (() => {
                    try {
                        const data = JSON.parse(beatDebug) as {
                            envelope?: boolean;
                            frames?: number;
                            until?: number;
                            clock?: boolean;
                            live?: boolean;
                            liveEnvelope?: number;
                            pulse?: number;
                            section?: number;
                        };
                        // 画面真正读的是拍点包络（pulse）。它是谁给的，决定了「没效果」该往哪查：
                        // 有 Folia 拍点表 → 数据齐了；只有实时帧 → 这首还没分析、走兜底；
                        // 两样都没有 → 联动断了或没在放。
                        const source = data.clock
                            ? `Folia 拍点表 ${data.frames ?? 0} 帧 / ${Math.round(data.until ?? 0)} 秒`
                            : data.live
                                ? `实时包络兜底 · 能量 ${data.liveEnvelope ?? 0}`
                                : '没有动感数据（Folia 未连接或没在播放）';
                        const section = data.section !== undefined && data.section >= 0
                            ? ` · 段落 ${Math.round(data.section * 100)}%`
                            : '';
                        return (
                            <PanelRow label="动感自检" hint={`${source}${section}`}>
                                <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                    {`脉冲 ${data.pulse ?? 0}`}
                                </span>
                            </PanelRow>
                        );
                    } catch {
                        return null;
                    }
                })()}
                {smartBeat && (
                    <>
                        <PanelRow label="轻拍强度" hint="普通每一拍的力度">
                            <div className="w-[150px]">
                                <Slider
                                    value={beatStrength}
                                    min={0}
                                    max={2}
                                    step={0.05}
                                    onChange={value => {
                                        setBeatStrengthState(value);
                                        setPref('beat_strength', value);
                                    }}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                        <PanelRow label="重拍强度" hint="每小节第一拍的力度">
                            <div className="w-[150px]">
                                <Slider
                                    value={downStrength}
                                    min={0}
                                    max={2}
                                    step={0.05}
                                    onChange={value => {
                                        setDownStrengthState(value);
                                        setPref('downbeat_strength', value);
                                    }}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                    </>
                )}
            </SettingsSection>

            <SettingsSection title="妙控窗与显示">
                <PanelRow label="妙控窗" hint="小尺寸悬浮播放控制卡，按手机宽度等比缩小">
                    <Toggle
                        checked={remoteWindowEnabled}
                        onChange={value => {
                            setRemoteWindowState(value);
                            setRemoteWindow(value);
                        }}
                    />
                </PanelRow>
                {!usageAccess && remoteOnlyApps && (
                    <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                        <span>需要「使用情况访问」才能识别前台应用</span>
                        <button type="button" onClick={openUsageAccessSettings} className="rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]">去授权</button>
                    </div>
                )}
                <PanelRow label={remoteFilterMode === 'deny' ? '黑名单应用' : '仅在指定应用显示'} hint={remoteFilterMode === 'deny' ? '这些应用里不显示妙控窗' : '白名单：只在这些应用里显示'}>
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => {
                                const next = remoteFilterMode === 'deny' ? 'allow' : 'deny';
                                setRemoteFilterMode(next);
                                setAppFilter('remote', remoteOnlyApps, getAppFilter('remote').packages, next);
                            }}
                            className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                        >
                            {remoteFilterMode === 'deny' ? '黑名单' : '白名单'}
                        </button>
                        <button type="button" onClick={() => { setRemoteOnlyApps(true); setAppFilterKind('remote'); }} className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">选择应用</button>
                        <Toggle checked={remoteOnlyApps} onChange={value => { setRemoteOnlyApps(value); setAppFilter('remote', value, getAppFilter('remote').packages, remoteFilterMode); if (value) setAppFilterKind('remote'); }} />
                    </div>
                </PanelRow>
                {remoteWindowEnabled && (
                    <>
                        <PanelRow label="妙控窗透明度">
                            <div className="w-[150px]">
                                <Slider
                                    value={remoteOpacity}
                                    min={0.2}
                                    max={1}
                                    step={0.05}
                                    onChange={value => applyRemoteOptions({ opacity: value })}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                        <PanelRow label="妙控窗颜色">
                            <input
                                type="color"
                                value={remoteColor}
                                onChange={event => applyRemoteOptions({ color: event.target.value })}
                                className="h-8 w-12 cursor-pointer rounded-lg border border-[var(--st-line)] bg-transparent"
                            />
                        </PanelRow>
                        <PanelRow label="妙控窗大小" hint="自由缩放 50%–160%">
                            <div className="w-[150px]">
                                <Slider
                                    value={remoteScale}
                                    min={0.5}
                                    max={1.6}
                                    step={0.05}
                                    onChange={value => applyRemoteOptions({ scale: value })}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                        <PanelRow label="妙控窗背景">
                            <div className="flex gap-1.5">
                                {[
                                    { value: 'default', label: '默认' },
                                    { value: 'cover', label: '封面' },
                                    { value: 'transparent', label: '透明' },
                                ].map(item => (
                                    <button
                                        key={item.value}
                                        type="button"
                                        onClick={() => applyRemoteOptions({ background: item.value })}
                                        className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                                            remoteBackground === item.value
                                                ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                : 'bg-[var(--st-fill2)] text-[color:var(--st-t2)]'
                                        }`}
                                    >
                                        {item.label}
                                    </button>
                                ))}
                            </div>
                        </PanelRow>
                        <PanelRow label="下一行内容">
                            <div className="flex flex-wrap gap-1.5">
                                {[
                                    { value: 'next', label: '下一句' },
                                    { value: 'translation', label: '翻译' },
                                    { value: 'romanization', label: '罗马音' },
                                ].map(item => (
                                    <button
                                        key={item.value}
                                        type="button"
                                        onClick={() => applyRemoteOptions({ nextLine: item.value })}
                                        className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                                            remoteNextLine === item.value
                                                ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                : 'bg-[var(--st-fill2)] text-[color:var(--st-t2)]'
                                        }`}
                                    >
                                        {item.label}
                                    </button>
                                ))}
                            </div>
                        </PanelRow>
                        <PanelRow label="锁定妙控窗" hint="锁定时窗口触摸穿透，右上角保留解锁按钮">
                            <Toggle
                                checked={remoteLocked}
                                onChange={value => {
                                    setRemoteLockedState(value);
                                    setRemoteWindowLocked(value);
                                }}
                            />
                        </PanelRow>
                        <PanelRow label="展开封面">
                            <Toggle
                                checked={remoteExpandCover}
                                onChange={value => applyRemoteOptions({ expandCover: value })}
                            />
                        </PanelRow>
                        <PanelRow label="文字底衬">
                            <Toggle
                                checked={remoteTextShade}
                                onChange={value => applyRemoteOptions({ textShade: value })}
                            />
                        </PanelRow>
                    </>
                )}
                <PanelRow label="始终显示状态栏和导航栏" hint="关闭时保持沉浸式全屏">
                    <Toggle
                        checked={showSystemBars}
                        onChange={value => {
                            setShowSystemBars(value);
                            setSystemBarsVisible(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label="界面缩放" hint={uiScaleState > 0 ? `手动 ${Math.round(effectiveUiScale * 100)}%` : `自动 ${Math.round(effectiveUiScale * 100)}%（按屏幕尺寸）`}>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => beginUiScaleChange(resolveLiteUiScale(0), 0)}
                            className="rounded-lg px-2 py-1 text-[10px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                        >
                            自动
                        </button>
                        <div
                            className="w-[130px]"
                            onPointerUp={() => {
                                if (uiScaleDraft === null) return;
                                beginUiScaleChange(uiScaleDraft, uiScaleDraft);
                                setUiScaleDraft(null);
                            }}
                            onPointerCancel={() => setUiScaleDraft(null)}
                        >
                            <Slider
                                value={uiScaleDraft ?? effectiveUiScale}
                                min={0.6}
                                max={2.5}
                                step={0.05}
                                onChange={value => setUiScaleDraft(value)}
                                format={value => `${Math.round(value * 100)}%`}
                            />
                        </div>
                    </div>
                </PanelRow>
                <PanelRow label="播放条位置" hint="进入定位后上下拖动播放胶囊">
                    <button
                        type="button"
                        onClick={() => usePlayerBottomBarLayoutStore.getState().requestPositioning()}
                        className="rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                    >
                        调整
                    </button>
                </PanelRow>
                <PanelRow label="播放队列" hint="原生记录，点击可切歌">
                    <button
                        type="button"
                        onClick={() => setQueueOpen(true)}
                        className="rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                    >
                        查看
                    </button>
                </PanelRow>
                <PanelRow label="强制横屏" hint="不随手机方向，指定界面始终横屏">
                    <Toggle
                        checked={forceLandscape}
                        onChange={value => applyForceLandscape(
                            value,
                            value
                                ? (forceLandscapeMain || (!forceLandscapeOverlay && !forceLandscapeLock))
                                : forceLandscapeMain,
                            forceLandscapeOverlay,
                            forceLandscapeLock,
                        )}
                    />
                </PanelRow>
                {forceLandscape && (
                    <div className="mb-2 px-2">
                        <div className="mb-1.5 text-[10px] text-[color:var(--st-t2)]">应用到</div>
                        <div className="flex flex-wrap gap-1.5">
                            {[
                                { key: 'main', label: '主界面', selected: forceLandscapeMain },
                                { key: 'overlay', label: '悬浮窗', selected: forceLandscapeOverlay },
                                { key: 'lock', label: '锁屏', selected: forceLandscapeLock },
                            ].map(item => (
                                <button
                                    key={item.key}
                                    type="button"
                                    onClick={() => applyForceLandscape(
                                        true,
                                        item.key === 'main' ? !item.selected : forceLandscapeMain,
                                        item.key === 'overlay' ? !item.selected : forceLandscapeOverlay,
                                        item.key === 'lock' ? !item.selected : forceLandscapeLock,
                                    )}
                                    className={`rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                                        item.selected
                                            ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                            : 'bg-[var(--st-fill)] text-[color:var(--st-t2)]'
                                    }`}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                <PanelRow
                    label="睡眠定时"
                    hint={sleepEnabled
                        ? `${sleepHours > 0 ? `${sleepHours} 小时 ` : ''}${sleepMinutes} 分钟后暂停`
                        : '到点自动暂停播放'}
                >
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onOpenSleepTimer}
                            className="rounded-lg px-2 py-1 text-[11px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                        >
                            时长
                        </button>
                        <Toggle
                            checked={sleepEnabled}
                            onChange={value => {
                                if (value && sleepHours === 0 && sleepMinutes === 0) {
                                    setSleepMinutes(30);
                                }
                                toggleSleepTimer(value);
                            }}
                        />
                    </div>
                </PanelRow>
            <div className="mt-3 px-2 text-[11px] font-medium text-[color:var(--st-t2)]">悬浮窗与唤醒</div>
            </SettingsSection>

            <SettingsSection title="悬浮窗与唤醒">
                <PanelRow
                    label="悬浮窗"
                    hint={overlayEnabled
                        ? '只显示可视化舞台 · 触摸穿透'
                        : '在其他应用上叠加当前歌词舞台'}
                >
                    <Toggle
                        checked={overlayEnabled}
                        onChange={value => applyOverlay(value, overlayAllApps, overlayOpacity)}
                    />
                </PanelRow>
                {!usageAccess && overlayOnlyApps && (
                    <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                        <span>需要「使用情况访问」才能识别前台应用</span>
                        <button type="button" onClick={openUsageAccessSettings} className="rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]">去授权</button>
                    </div>
                )}
                <PanelRow label={overlayFilterMode === 'deny' ? '黑名单应用' : '仅在指定应用显示'} hint={overlayFilterMode === 'deny' ? '这些应用里不显示悬浮窗' : '白名单：只在这些应用里显示'}>
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => {
                                const next = overlayFilterMode === 'deny' ? 'allow' : 'deny';
                                setOverlayFilterMode(next);
                                setAppFilter('overlay', overlayOnlyApps, getAppFilter('overlay').packages, next);
                            }}
                            className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                        >
                            {overlayFilterMode === 'deny' ? '黑名单' : '白名单'}
                        </button>
                        <button type="button" onClick={() => { setOverlayOnlyApps(true); setAppFilterKind('overlay'); }} className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">选择应用</button>
                        <Toggle checked={overlayOnlyApps} onChange={value => { setOverlayOnlyApps(value); setAppFilter('overlay', value, getAppFilter('overlay').packages, overlayFilterMode); if (value) setAppFilterKind('overlay'); }} />
                    </div>
                </PanelRow>
                {overlayEnabled && (
                    <>
                        {!model.state.overlayPermission && (
                            <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                                <span>需要「显示在其他应用上层」权限</span>
                                <button
                                    type="button"
                                    className="rounded-lg px-2 py-1 text-[color:var(--st-t1)] hover:bg-black/10"
                                    onClick={() => openPermission('overlay')}
                                >
                                    去授权
                                </button>
                            </div>
                        )}
                        <PanelRow
                            label="在所有应用上显示"
                            hint={overlayAllApps ? '所有应用；本应用前台时仍隐藏' : '只在桌面显示'}
                        >
                            <Toggle
                                checked={overlayAllApps}
                                onChange={value => applyOverlay(true, value, overlayOpacity)}
                            />
                        </PanelRow>
                        {!overlayAllApps && !model.state.overlayUsageAccess && (
                            <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                                <span>仅桌面显示需要「使用情况访问」权限</span>
                                <button
                                    type="button"
                                    className="rounded-lg px-2 py-1 text-[color:var(--st-t1)] hover:bg-black/10"
                                    onClick={() => openPermission('usage')}
                                >
                                    去授权
                                </button>
                            </div>
                        )}
                        <PanelRow label="悬浮窗透明度" hint={`${Math.round(overlayOpacity * 100)}%`}>
                            <div className="w-[150px]">
                                <Slider
                                    value={overlayOpacity}
                                    min={0.1}
                                    max={1}
                                    step={0.01}
                                    onChange={value => {
                                        setOverlayOpacityState(value);
                                        setOverlayOpacity(value);
                                    }}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                    </>
                )}
                <PanelRow
                    label="固定唤醒平台"
                    hint={fixedWake ? '只唤醒下面选中的音乐 App' : '关：沿用最近播放的平台'}
                >
                    <Toggle
                        checked={fixedWake}
                        onChange={value => {
                            const target = fixedPackage
                                || model.state.lastMusicPackage
                                || knownApps[0]?.package
                                || '';
                            applyFixedWake(value, target);
                        }}
                    />
                </PanelRow>
                {fixedWake && (
                    <div className="mb-1 space-y-1">
                        {knownApps.length === 0 ? (
                            <p className="px-1 py-2 text-[12px] leading-relaxed text-[color:var(--st-t3)]">
                                还没有记录到播放通知。播放一次音乐后，平台会自动出现在这里。
                            </p>
                        ) : knownApps.map(app => (
                            <button
                                key={app.package}
                                type="button"
                                onClick={() => applyFixedWake(true, app.package)}
                                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                                    app.package === fixedPackage
                                        ? 'bg-[var(--st-fill)] text-[color:var(--st-t1)]'
                                        : 'text-[color:var(--st-t2)] hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]'
                                }`}
                            >
                                <span className="min-w-0 flex-1 truncate text-[13px]">
                                    {app.label || app.package}
                                </span>
                                {app.package === model.state.lastMusicPackage && (
                                    <span className="shrink-0 rounded-md bg-[var(--st-fill)] px-1.5 py-0.5 text-[10px] text-[color:var(--st-t3)]">
                                        最近
                                    </span>
                                )}
                                {app.package === fixedPackage && <Check size={15} className="shrink-0" />}
                            </button>
                        ))}
                    </div>
                )}
            <div className="mt-3 px-2 text-[11px] font-medium text-[color:var(--st-t2)]">性能与歌词</div>
            </SettingsSection>

            <SettingsSection title="性能与歌词">
                <PanelRow
                    label="频谱"
                    hint={spectrum.linked
                        ? 'Folia 实时 · 12 段（本地源已暂停）'
                        : spectrum.settings.enabled
                            ? `${spectrum.settings.source === 'file' ? '音频文件' : spectrum.settings.source === 'mic' ? '麦克风' : spectrum.settings.source === 'system' ? '系统音频' : '内置模拟'} · ${spectrum.state === 'running' ? '运行中' : spectrum.state === 'error' ? spectrum.message : '启动中'}`
                            : '关闭'}
                >
                    <PanelIconButton label="频谱设置" onClick={() => setSpectrumOpen(true)}>
                        <Activity size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label="限制帧率" hint="整个界面一起降帧，省电、降温">
                    <Toggle
                        checked={frameRateLimited}
                        onChange={enabled => setFrameRate(enabled ? 60 : 'off')}
                    />
                </PanelRow>
                {frameRateLimited && (
                    <PanelRow label="帧率上限" hint={`${frameRate} FPS`}>
                        <Segmented
                            value={String(frameRate)}
                            options={frameRateChoices}
                            onChange={value => {
                                const next = VISUALIZER_FRAME_RATE_OPTIONS.find(rate => String(rate) === value);
                                if (next) setFrameRate(next);
                            }}
                        />
                    </PanelRow>
                )}
                <PanelRow
                    label="歌词缓存"
                    hint={`${formatCacheSize(model.state.cacheSize ?? 0)} · ${model.state.cacheCount ?? 0} 首`}
                >
                    <PanelIconButton label="清除歌词缓存" onClick={clearLyricCache}>
                        <Trash2 size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label="歌词字体" hint={lyricsCustomFont?.label || lyricsCustomFont?.family || (lyricsFontStyle === 'serif' ? '衬线' : lyricsFontStyle === 'mono' ? '等宽' : '无衬线')}>
                    <PanelIconButton label="选择歌词字体" onClick={() => setFontOpen(true)}>
                        <Type size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label="歌词字号">
                    <div className="w-[150px]">
                        <Slider
                            value={lyricsFontScale}
                            min={0.72}
                            max={1.65}
                            step={0.01}
                            onChange={value => useTypographySettingsStore.getState().handleSetLyricsFontScale(value)}
                            format={value => `${Math.round(value * 100)}%`}
                        />
                    </div>
                </PanelRow>
                {fontOpen && <LiteFontSettings onClose={() => setFontOpen(false)} />}
            </SettingsSection>
            {appFilterKind && createPortal(
                <LiteAppFilter kind={appFilterKind} title={appFilterKind === 'overlay' ? '悬浮窗' : '妙控窗'} onClose={() => {
                    setAppFilter(appFilterKind, true, getAppFilter(appFilterKind).packages, getAppFilter(appFilterKind).mode ?? 'allow');
                    if (appFilterKind === 'overlay') setOverlayOnlyApps(getAppFilter('overlay').enabled);
                    else setRemoteOnlyApps(getAppFilter('remote').enabled);
                    setAppFilterKind(null);
                }} />,
                document.body,
            )}
            {spectrumOpen && (
                <LiteSpectrumSettings onClose={() => setSpectrumOpen(false)} />
            )}
            {segmentationOpen && (
                <LiteSegmentationEditor model={model} theme={theme} onClose={() => setSegmentationOpen(false)} />
            )}
            {sceneSettingsOpen && (
                <SceneWindow isDaylight={false} theme={theme} onClose={() => setSceneSettingsOpen(false)} />
            )}
            {queueOpen && (
                <div className="fixed inset-0 z-[340] flex items-center justify-center bg-black/60 p-4" onClick={() => setQueueOpen(false)}>
                    <div className="lite-ui-zoom flex max-h-[72vh] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#17171a] text-white shadow-2xl" onClick={event => event.stopPropagation()}>
                        <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
                            <div className="text-[14px] font-semibold">播放队列</div>
                            <button type="button" onClick={() => setQueueOpen(false)} className="text-white/55">关闭</button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto p-2">
                            {(model.state.queue?.entries ?? []).map((entry, index) => {
                                const active = entry.key === model.song?.id;
                                return (
                                    <button
                                        key={`${entry.key}-${index}`}
                                        type="button"
                                        onClick={() => {
                                            if (!active) selectQueueItem(entry.key);
                                            setQueueOpen(false);
                                        }}
                                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${active ? 'bg-white/15' : 'hover:bg-white/8'}`}
                                    >
                                        <span className="w-5 shrink-0 text-center text-[11px] text-white/40">{index + 1}</span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-[12px]">{entry.title || '未知歌曲'}</span>
                                            <span className="block truncate text-[10px] text-white/45">{entry.artist}</span>
                                        </span>
                                        {active && <span className="text-[10px] text-white/55">正在播放</span>}
                                    </button>
                                );
                            })}
                            {(model.state.queue?.entries ?? []).length === 0 && (
                                <div className="px-3 py-6 text-center text-[12px] text-white/45">还没有记录到播放队列</div>
                            )}
                        </div>
                        {model.state.queue?.error && (
                            <div className="shrink-0 border-t border-white/10 px-4 py-2 text-[11px] text-amber-300/80">{model.state.queue.error}</div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

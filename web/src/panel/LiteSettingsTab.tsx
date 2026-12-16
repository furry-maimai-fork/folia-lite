import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlignJustify, Captions, Check, ChevronRight, Languages, Maximize2, Projector, RotateCcw, Search, SlidersHorizontal, Trash2, Type, Volume2, VolumeX, WholeWord, Activity, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { VisualizerBackgroundMode, VisualizerMode } from '@/types';
import { Segmented } from '@/components/modal/settings/kit';
import { VISUALIZER_FRAME_RATE_OPTIONS } from '@/utils/frameRateLimiter';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { QuickControlChip } from '@/components/shared/QuickControlChip';
import { Select } from '@/components/modal/settings/kit/Select';
import { readLiteLanguagePreference, setLiteLanguagePreference, type LiteLanguagePreference } from '../i18n/liteLanguage';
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
import { kitMotionTokens, useKitReducedMotion } from '@/components/modal/settings/kit/motion';
import { panelMakesImages } from '@/components/panelTab/controls/panelPictures';
import { createSafeObjectUrl } from '@/utils/blobGuards';
import { clearLyricCache, hasNativeCappellaAssets, hasRoot, hasUsageAccess, lanConnect, lanDisconnect, lanScan, openFolia, openFullMode, openPermission, openUsageAccessSettings, requestIgnoreBatteryOptimization, resetLanStyle, scanQrImage, setFixedWakePlatform, setForceLandscape, setKeepScreenOn, setLanBackground, setLanIntensity, setLanMuted, setLanStyle, setLanTuning, setLanVolume, setLockScreenVisualizer, setLyricApiEnabled, setLyricApiMode, setOverlay, setOverlayOpacity, setStatusBarLyricsEnabled, setStatusBarLyricsOptions, setPlaybackGestures, setPref, setRemoteWindow, setRemoteWindowLocked, setRemoteWindowOptions, setSystemBarsVisible, setUiScale , setAutoWakeOnStart } from '../bridge';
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
import { useLiteModRegistrations } from '../app/LiteModHost';
import LiteModSettingsPanel from './LiteModSettingsPanel';
import { openLiteLyricFilter } from './LiteLyricFilterHost';
import SceneRow from '@/components/scenes/settings/SceneRow';
import SceneWindow from '@/components/scenes/settings/SceneWindow';
import { LiteCollapse } from './LiteCollapse';
import { openSetting, searchSettings, type LiteSettingEntry } from './liteSettingsIndex';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt, ltp } from '../i18n/liteT';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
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
    const { closing, close, reset } = useLiteOverlayClose(() => setOpen(false));
    const reducedMotion = useKitReducedMotion();
    const host = () => document.querySelector('.lite-app') ?? document.body;
    return (
        <>
            <PanelRow label={title}>
                <button
                    type="button"
                    onClick={() => { reset(); setOpen(true); }}
                    className="rounded-lg px-2.5 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                >{lt("auto.65fc81e161", "打开")}</button>
            </PanelRow>
            {open && createPortal(
                <div
                    className={`lite-overlay fixed inset-0 z-[300] flex items-center justify-center p-3${closing ? ' lite-overlay-out' : ''}`}
                    style={{
                        background: 'rgba(0,0,0,.58)',
                        backdropFilter: 'blur(8px)',
                        padding: 'max(12px, var(--lite-safe-top, env(safe-area-inset-top, 0px))) max(12px, var(--lite-safe-right, env(safe-area-inset-right, 0px))) max(12px, var(--lite-safe-bottom, env(safe-area-inset-bottom, 0px))) max(12px, var(--lite-safe-left, env(safe-area-inset-left, 0px)))',
                    }}
                    onClick={close}
                >
                    <div
                        className="st-window relative flex max-h-[calc(100vh-24px)] w-full max-w-[560px] flex-col overflow-hidden rounded-2xl border shadow-2xl"
                        style={{
                            // 这个弹窗里的行、下拉、滑杆全是 kit 组件：没有 --st-dur-* 时它们的
                            // 展开/收起动画时长都是 0s（Popover 直接出现），所以补上动效变量。
                            ...kitMotionTokens(reducedMotion),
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
                                aria-label={lt("auto.6c14bd7f6f", "关闭")}
                                onClick={close}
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
    const { t, i18n } = useTranslation();
    const translate = (key: string) => t(key) as string;
    const [stylePickerOpen, setStylePickerOpen] = useState(false);
    const [backgroundPickerOpen, setBackgroundPickerOpen] = useState(false);
    const [styleParamsOpen, setStyleParamsOpen] = useState(false);
    const [remoteStylePickerOpen, setRemoteStylePickerOpen] = useState(false);
    const [remoteBackgroundPickerOpen, setRemoteBackgroundPickerOpen] = useState(false);
    const [remoteStyleParamsOpen, setRemoteStyleParamsOpen] = useState(false);
    const [settingSearch, setSettingSearch] = useState('');
    const [settingResults, setSettingResults] = useState<LiteSettingEntry[]>([]);
    const [searchHint, setSearchHint] = useState('');
    const [languagePref, setLanguagePref] = useState<LiteLanguagePreference>(readLiteLanguagePreference());
    const [autoWakeOnStart, setAutoWakeOnStartState] = useState(Boolean(model.state.autoWakeOnStart));
    const languageKeyByCode: Record<string, string> = {
        'zh-CN': 'zhCN',
        miao: 'miao',
        'zh-TW': 'zhTW',
        en: 'en',
        in: 'in',
        vi: 'vi',
    };
    const currentLanguageLabel = t(`lite.language.${languageKeyByCode[i18n.language] ?? 'en'}`);
    const [backgroundParamsOpen, setBackgroundParamsOpen] = useState(false);
    const [keepAwake, setKeepAwake] = useState(model.state.keepScreenOn);
    const [foliaLink, setFoliaLinkState] = useState(Boolean(model.state.folia?.switchOn));
    /*
     * 局域网联动（电脑版）：目标、扫描结果、配对码都是原生状态的一部分，这里只留一个受控输入框。
     * 扫描是后台跑的，界面靠 state().lan 刷新——所以不要自己另存一份「找到了几台」。
     */
    const lan = model.state.lan;
    const lanConnected = Boolean(lan?.connected);
    const peers = lan?.peers ?? [];
    const [lanTarget, setLanTarget] = useState<'device' | 'lan'>(lan?.target === 'lan' ? 'lan' : 'device');
    const [lanCode, setLanCode] = useState('');
    const [lanVolumeDraft, setLanVolumeDraft] = useState(0.6);
    const lanVolumeTouchedAt = useRef(0);
    const lanVolumeTimer = useRef<number | null>(null);
    useEffect(() => {
        if (Date.now() - lanVolumeTouchedAt.current > 1200) setLanVolumeDraft(lan?.volume ?? 0.6);
    }, [lan?.volume]);
    useEffect(() => () => {
        if (lanVolumeTimer.current !== null) window.clearTimeout(lanVolumeTimer.current);
    }, []);
    useEffect(() => {
        setLanTarget(lan?.target === 'lan' ? 'lan' : 'device');
    }, [lan?.target]);
    /*
     * 电脑样式的参数（动画参数）：拖动时只改本地草稿，松手才发给电脑。
     *
     * 以前滑杆每动一像素就发一条 tuning，电脑改完再广播回来，界面又按回传值重画，
     * 两边互相打架，滑杆就「拖不动」。现在拖动期间只更新草稿（面板立刻跟手），
     * 松手（pointerup / keyup）才把攒下的这几次改动一次发出去；回传值对上了就把草稿清掉。
     */
    const [lanTuningDraft, setLanTuningDraft] = useState<Record<string, number | boolean | string>>({});
    const lanTuningPending = useRef<Record<string, number | boolean | string>>({});
    const [lanTuningDirty, setLanTuningDirty] = useState(false);
    useEffect(() => {
        const values = lan?.styles?.tuningValues;
        if (!values) return;
        setLanTuningDraft(draft => {
            const keys = Object.keys(draft);
            if (!keys.length) return draft;
            const same = keys.every(key => String((values as Record<string, unknown>)[key]) === String(draft[key]));
            return same ? {} : draft;
        });
    }, [lan?.styles?.tuningValues]);
    useEffect(() => {
        // 换样式/断开电脑：草稿作废，免得把上一种样式的参数带到新样式上。
        setLanTuningDraft({});
        lanTuningPending.current = {};
        setLanTuningDirty(false);
    }, [lan?.styles?.mode, lanConnected]);
    const flushLanTuning = () => {
        const pending = lanTuningPending.current;
        lanTuningPending.current = {};
        setLanTuningDirty(false);
        if (Object.keys(pending).length === 0) return;
        const mode = (lan?.styles?.mode ?? '') as string;
        if (!mode) return;
        setLanTuning(mode, pending);
    };
    useEffect(() => {
        if (!lanTuningDirty) return undefined;
        // 松手位置可能落在面板外面，所以挂在 document 上兜住。
        const flush = () => flushLanTuning();
        document.addEventListener('pointerup', flush, true);
        document.addEventListener('pointercancel', flush, true);
        document.addEventListener('keyup', flush, true);
        return () => {
            document.removeEventListener('pointerup', flush, true);
            document.removeEventListener('pointercancel', flush, true);
            document.removeEventListener('keyup', flush, true);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lanTuningDirty, lan?.styles?.mode]);
    useEffect(() => {
        // 收起参数面板时把没发出去的改动补发一次。
        if (!remoteStyleParamsOpen) flushLanTuning();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [remoteStyleParamsOpen]);
    useEffect(() => {
        if (!settingSearch.trim()) {
            setSettingResults([]);
            return;
        }
        setSettingResults(searchSettings(
            settingSearch,
            (key, fallback) => (key ? String(t(key, { defaultValue: fallback })) : fallback),
        ));
    }, [settingSearch, i18n.language]);

    const jumpToSetting = async (entry: LiteSettingEntry) => {
        setSettingSearch('');
        setSettingResults([]);
        const translate = (key: string, fallback: string) => (key ? String(t(key, { defaultValue: fallback })) : fallback);
        const result = await openSetting(entry, translate);
        if (result.status === 'gated') {
            setSearchHint(ltp('search.gated', '得先开「{{gate}}」才能用「{{setting}}」', {
                setting: entry.displayLabel,
                gate: result.gateLabel ?? '',
            }));
        } else if (result.status === 'missing') {
            setSearchHint(lt('search.missing', '没找到，已经切到对应分区'));
        } else {
            setSearchHint('');
        }
        if (result.status !== 'opened') {
            window.setTimeout(() => setSearchHint(''), 4200);
        }
    };

    const lanHint = (() => {
        if (lanConnected) return t('lite.link.connectedHint');
        if (lan?.scanning) return t('lite.link.scanningHint');
        if (lan?.error) return lan.error;
        if (peers.length > 0) return t('lite.link.peersFound', { count: peers.length, hosts: peers.map(peer => peer.host).join(', ') });
        return t('lite.link.scanHint');
    })();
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
    const [showSystemBars, setShowSystemBars] = useState(Boolean(model.state.systemBarsAlwaysVisible));
    const [lockScreenVisualizer, setLockScreenVisualizerState] = useState(Boolean(model.state.lockScreenVisualizer));
    const [gestureDoubleTapPause, setGestureDoubleTapPauseState] = useState(model.state.gestureDoubleTapPause !== false);
    const [gestureSwipeSwitch, setGestureSwipeSwitchState] = useState(model.state.gestureSwipeSwitch !== false);
    const [remoteWindowEnabled, setRemoteWindowState] = useState(Boolean(model.state.remoteWindowEnabled));
    const [remoteOpacity, setRemoteOpacityState] = useState(Number(model.state.remoteWindowOpacity ?? 0.95));
    const [remoteColor, setRemoteColorState] = useState(model.state.remoteWindowColor || '#111114');
    const [remoteScalePortrait, setRemoteScalePortraitState] = useState(
        Number(model.state.remoteWindowScalePortrait ?? model.state.remoteWindowScale ?? 1),
    );
    const [remoteScaleLandscape, setRemoteScaleLandscapeState] = useState(
        Number(model.state.remoteWindowScaleLandscape ?? model.state.remoteWindowScale ?? 1),
    );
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
        scalePortrait: number;
        scaleLandscape: number;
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
            scalePortrait: remoteScalePortrait,
            scaleLandscape: remoteScaleLandscape,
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
        setRemoteScalePortraitState(next.scalePortrait);
        setRemoteScaleLandscapeState(next.scaleLandscape);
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
    const [forceLandscapeRemote, setForceLandscapeRemote] = useState(Boolean(model.state.forceLandscapeRemote));

    const applyForceLandscape = (
        enabled: boolean,
        main: boolean,
        overlay: boolean,
        lock: boolean,
        remote: boolean,
    ) => {
        setForceLandscapeState(enabled);
        setForceLandscapeMain(main);
        setForceLandscapeOverlay(overlay);
        setForceLandscapeLock(lock);
        setForceLandscapeRemote(remote);
        setForceLandscape(enabled, main, overlay, lock, remote);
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
    const setSleepHours = useSleepTimerStore(state => state.handleSetSleepTimerHours);
    const setSleepMinutes = useSleepTimerStore(state => state.handleSetSleepTimerMinutes);
    // 睡眠定时在这一行里直接填；输入框留草稿，松手/回车才落到 store（输入过程中不要抢光标）。
    const [sleepHoursDraft, setSleepHoursDraft] = useState(String(sleepHours));
    const [sleepMinutesDraft, setSleepMinutesDraft] = useState(String(sleepMinutes));
    const sleepHoursInput = useRef<HTMLInputElement | null>(null);
    const sleepMinutesInput = useRef<HTMLInputElement | null>(null);
    useEffect(() => { setSleepHoursDraft(String(sleepHours)); }, [sleepHours]);
    useEffect(() => { setSleepMinutesDraft(String(sleepMinutes)); }, [sleepMinutes]);
    const commitSleepDraft = () => {
        // 直接读输入框：blur 可能发生在同一帧里，闭包里的草稿还是上一次的值。
        const hoursText = sleepHoursInput.current?.value ?? sleepHoursDraft;
        const minutesText = sleepMinutesInput.current?.value ?? sleepMinutesDraft;
        const hours = Math.max(0, Math.min(999, Math.floor(Number(hoursText) || 0)));
        const minutes = Math.max(0, Math.min(59, Math.floor(Number(minutesText) || 0)));
        setSleepHours(hours);
        setSleepMinutes(minutes);
        setSleepHoursDraft(String(hours));
        setSleepMinutesDraft(String(minutes));
    };
    const [overlayEnabled, setOverlayEnabled] = useState(Boolean(model.state.overlayEnabled));
    const [overlayAllApps, setOverlayAllApps] = useState(Boolean(model.state.overlayAllApps));
    const [overlayOpacity, setOverlayOpacityState] = useState(model.state.overlayOpacity ?? 1);
    const [statusBarLyricsEnabled, setStatusBarLyricsEnabledState] = useState(Boolean(model.state.statusBarLyricsEnabled));
    const [statusBarLyricsOpacity, setStatusBarLyricsOpacityState] = useState(Number(model.state.statusBarLyricsBackgroundOpacity ?? 0.62));
    const [statusBarLyricsWidth, setStatusBarLyricsWidthState] = useState(Number(model.state.statusBarLyricsWidth ?? 0.8));
    const [statusBarLyricsOffsetX, setStatusBarLyricsOffsetXState] = useState(Number(model.state.statusBarLyricsOffsetX ?? 0.5));
    const [statusBarLyricsFill, setStatusBarLyricsFillState] = useState(Boolean(model.state.statusBarLyricsFill));
    const [statusBarLyricsAvoidWidth, setStatusBarLyricsAvoidWidthState] = useState(Number(model.state.statusBarLyricsAvoidWidth ?? 0.12));
    const [statusBarLyricsAvoidOffsetX, setStatusBarLyricsAvoidOffsetXState] = useState(Number(model.state.statusBarLyricsAvoidOffsetX ?? 0.5));
    const [statusBarLyricsFontSize, setStatusBarLyricsFontSizeState] = useState(Number(model.state.statusBarLyricsFontSize ?? 14));
    const [statusBarLyricsMode, setStatusBarLyricsModeState] = useState<'statusbar' | 'floating'>(
        model.state.statusBarLyricsMode === 'floating' ? 'floating' : 'statusbar',
    );
    const [statusBarLyricsLocked, setStatusBarLyricsLockedState] = useState(Boolean(model.state.statusBarLyricsLocked));
    const [lyricApiEnabled, setLyricApiEnabledState] = useState(Boolean(model.state.lyricApiEnabled));
    const [lyricApiMode, setLyricApiModeState] = useState(String(model.state.lyricApiMode || 'send_lyricon'));
    const batteryIgnored = model.state.batteryOptimizationIgnored !== false;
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
        setRemoteScalePortraitState(
            Number(model.state.remoteWindowScalePortrait ?? model.state.remoteWindowScale ?? 1),
        );
        setRemoteScaleLandscapeState(
            Number(model.state.remoteWindowScaleLandscape ?? model.state.remoteWindowScale ?? 1),
        );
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
        model.state.remoteWindowScalePortrait,
        model.state.remoteWindowScaleLandscape,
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
        setForceLandscapeRemote(Boolean(model.state.forceLandscapeRemote));
    }, [
        model.state.forceLandscape,
        model.state.forceLandscapeMain,
        model.state.forceLandscapeOverlay,
        model.state.forceLandscapeLock,
        model.state.forceLandscapeRemote,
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
        setStatusBarLyricsEnabledState(Boolean(model.state.statusBarLyricsEnabled));
    }, [model.state.statusBarLyricsEnabled]);
    useEffect(() => {
        setStatusBarLyricsOpacityState(Number(model.state.statusBarLyricsBackgroundOpacity ?? 0.62));
        setStatusBarLyricsWidthState(Number(model.state.statusBarLyricsWidth ?? 0.8));
        setStatusBarLyricsOffsetXState(Number(model.state.statusBarLyricsOffsetX ?? 0.5));
        setStatusBarLyricsFillState(Boolean(model.state.statusBarLyricsFill));
        setStatusBarLyricsAvoidWidthState(Number(model.state.statusBarLyricsAvoidWidth ?? 0.12));
        setStatusBarLyricsAvoidOffsetXState(Number(model.state.statusBarLyricsAvoidOffsetX ?? 0.5));
        setStatusBarLyricsFontSizeState(Number(model.state.statusBarLyricsFontSize ?? 14));
        setStatusBarLyricsModeState(model.state.statusBarLyricsMode === 'floating' ? 'floating' : 'statusbar');
        setStatusBarLyricsLockedState(Boolean(model.state.statusBarLyricsLocked));
    }, [
        model.state.statusBarLyricsBackgroundOpacity,
        model.state.statusBarLyricsWidth,
        model.state.statusBarLyricsOffsetX,
        model.state.statusBarLyricsFill,
        model.state.statusBarLyricsAvoidWidth,
        model.state.statusBarLyricsAvoidOffsetX,
        model.state.statusBarLyricsFontSize,
        model.state.statusBarLyricsMode,
        model.state.statusBarLyricsLocked,
    ]);
    useEffect(() => {
        setLyricApiEnabledState(Boolean(model.state.lyricApiEnabled));
    }, [model.state.lyricApiEnabled]);
    useEffect(() => {
        setLyricApiModeState(String(model.state.lyricApiMode || 'send_lyricon'));
    }, [model.state.lyricApiMode]);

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

    const applyStatusBarLyrics = (enabled: boolean) => {
        const ok = setStatusBarLyricsEnabled(enabled);
        setStatusBarLyricsEnabledState(ok ? enabled : Boolean(model.state.statusBarLyricsEnabled));
    };

    const applyStatusBarLyricsOptions = (patch: Partial<{
        backgroundOpacity: number;
        width: number;
        offsetX: number;
        fill: boolean;
        avoidWidth: number;
        avoidOffsetX: number;
        fontSize: number;
        mode: 'statusbar' | 'floating';
        locked: boolean;
    }> = {}) => {
        const next = {
            backgroundOpacity: statusBarLyricsOpacity,
            width: statusBarLyricsWidth,
            offsetX: statusBarLyricsOffsetX,
            fill: statusBarLyricsFill,
            avoidWidth: statusBarLyricsAvoidWidth,
            avoidOffsetX: statusBarLyricsAvoidOffsetX,
            fontSize: statusBarLyricsFontSize,
            mode: statusBarLyricsMode,
            locked: statusBarLyricsLocked,
            ...patch,
        };
        setStatusBarLyricsOpacityState(next.backgroundOpacity);
        setStatusBarLyricsWidthState(next.width);
        setStatusBarLyricsOffsetXState(next.offsetX);
        setStatusBarLyricsFillState(next.fill);
        setStatusBarLyricsAvoidWidthState(next.avoidWidth);
        setStatusBarLyricsAvoidOffsetXState(next.avoidOffsetX);
        setStatusBarLyricsFontSizeState(next.fontSize);
        setStatusBarLyricsModeState(next.mode);
        setStatusBarLyricsLockedState(next.locked);
        setStatusBarLyricsOptions(next);
    };

    const requireRootForLyricApi = (): boolean => {
        if (hasRoot()) return true;
        const canUseNotification = !model.state.notificationAccess;
        setStatusMessage({
            type: 'error',
            text: lt('root.required', '需要 root 权限才能打开歌词 API'),
            subtitle: canUseNotification
                ? lt('permission.noRootHint', '没有 root？授权通知权限也可以')
                : undefined,
            actionLabel: canUseNotification
                ? lt('permission.authorizeNotification', '授权通知权限')
                : undefined,
            onAction: canUseNotification ? () => openPermission('notification') : undefined,
            durationMs: canUseNotification ? 6000 : 3000,
        });
        return false;
    };

    const applyLyricApi = (enabled: boolean) => {
        if (enabled && !requireRootForLyricApi()) return;
        const ok = setLyricApiEnabled(enabled);
        setLyricApiEnabledState(ok ? enabled : Boolean(model.state.lyricApiEnabled));
    };

    const applyLyricApiMode = (mode: string) => {
        if (!requireRootForLyricApi()) return;
        const ok = setLyricApiMode(mode);
        setLyricApiModeState(ok ? mode : String(model.state.lyricApiMode || 'send_lyricon'));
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
            { value: RANDOM_VISUALIZER_CHOICE, label: lt("auto.834fd63c81", "随机") },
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

    const previewClock = usePreviewClock({ mode: visualizerMode, paused: !(stylePickerOpen || backgroundPickerOpen || remoteStylePickerOpen || remoteBackgroundPickerOpen) });
    const pictureLook = useMemo(() => ({ visualizerTunings, lyricsFontScale }), [visualizerTunings, lyricsFontScale]);
    const picturesOpen = stylePickerOpen || backgroundPickerOpen || remoteStylePickerOpen || remoteBackgroundPickerOpen;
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

    /*
     * 电脑版：把「设置」页最上面这套外观行直接当成电脑的控制面板——数据换成电脑的，
     * 选/步进/动画强度/更多设置全部发命令回去。UI 一行都不另画，和本地样式完全同一套组件。
     */
    const remoteStyles = lanTarget === 'lan' && lanConnected && lan?.styles ? lan.styles : null;
    const remoteMode = (remoteStyles?.mode ?? '') as VisualizerMode;
    const remoteStyleBackground = (remoteStyles?.background ?? '') as VisualizerBackgroundMode;
    const remoteModeItems = remoteStyles?.modes ?? [];
    const remoteBackgroundItems = remoteStyles?.backgrounds ?? [];
    const remoteCurrentMode = remoteModeItems.find(item => item.id === remoteMode);
    const remoteIntensity = remoteStyles?.intensity || 'normal';
    const remoteIntensityKey = remoteIntensity === 'calm' ? 'animation.calm' : remoteIntensity === 'chaotic' ? 'animation.chaotic' : 'animation.normal';
    const remoteStyleOptions = remoteStyles
        ? remoteModeItems.map(item => ({ value: item.id as VisualizerMode, label: item.label }))
        : styleOptions;
    const remoteBackgroundOptions = remoteStyles
        ? remoteBackgroundItems.map(item => ({ value: item.id as VisualizerBackgroundMode, label: item.label }))
        : backgroundOptions;
    const remoteStyleEntry = remoteStyles ? getVisualizerRegistryEntry(remoteMode) : null;
    /*
     * 参数面板要的是「整套」参数：电脑那边给的是它当前的完整 tuning，但老模组/新加键可能少项，
     * 所以先铺一层本机的默认值（同一次 read 归一化），再把电脑的值盖上去，面板不会因为缺键崩掉。
     */
    const remoteTuning = remoteStyles
        ? {
            ...(getVisualizerTuning(remoteMode)?.read(visualizerTunings) ?? {}),
            ...(remoteStyles.tuningValues ?? {}),
            // 松手前以本地草稿为准：否则回传值会把滑杆按回去，拖不动。
            ...lanTuningDraft,
        }
        : undefined;
    const remoteStyleParamsProps: VisualizerSettingsPanelProps | null = remoteStyleEntry?.renderSettingsPanel ? {
        t: translate,
        isDaylight: false,
        theme,
        controlCardBg: 'var(--st-fill)',
        rangeInputClass: '',
        tuning: remoteTuning as VisualizerSettingsPanelProps['tuning'],
        onTuningChange: (patch: object) => {
            const values = patch as Record<string, number | boolean | string>;
            if (!Object.keys(values).length) return;
            lanTuningPending.current = { ...lanTuningPending.current, ...values };
            setLanTuningDraft(draft => ({ ...draft, ...values }));
            setLanTuningDirty(true);
        },
        settings: settingsWithAvatarApply,
    } : null;
    const stepRemoteMode = (direction: -1 | 1) => {
        if (remoteModeItems.length < 2) return;
        const index = remoteModeItems.findIndex(item => item.id === remoteMode);
        const next = remoteModeItems[(index + direction + remoteModeItems.length) % remoteModeItems.length];
        if (next) setLanStyle(next.id);
    };
    const stepRemoteBackground = (direction: -1 | 1) => {
        if (remoteBackgroundItems.length < 2) return;
        const index = remoteBackgroundItems.findIndex(item => item.id === remoteStyleBackground);
        const next = remoteBackgroundItems[(index + direction + remoteBackgroundItems.length) % remoteBackgroundItems.length];
        if (next) setLanBackground(next.id);
    };
    const cycleRemoteIntensity = () => {
        const order = ['calm', 'normal', 'chaotic'];
        const next = order[(order.indexOf(remoteIntensity) + 1) % order.length];
        setLanIntensity(next);
    };

    return (
        <div className="lite-settings-content">
            <div className="lite-settings-top">
            <PanelRow
                label={(
                    <span className="inline-flex items-center gap-1.5">
                        <Languages size={15} className="text-[color:var(--st-t2)]" />
                        {t('lite.language.title')}
                    </span>
                )}
                hint={`${t('lite.language.hint')} ${t('lite.language.current', { language: currentLanguageLabel })}`}
            >
                <Select
                    value={languagePref}
                    options={[
                        { value: 'system', label: t('lite.language.system') },
                        { value: 'zh-CN', label: t('lite.language.zhCN') },
                        { value: 'miao', label: t('lite.language.miao') },
                        { value: 'zh-TW', label: t('lite.language.zhTW') },
                        { value: 'en', label: t('lite.language.en') },
                        { value: 'in', label: t('lite.language.in') },
                        { value: 'vi', label: t('lite.language.vi') },
                    ]}
                    onChange={(next) => {
                        setLanguagePref(next);
                        setLiteLanguagePreference(next);
                    }}
                />
            </PanelRow>

            <div className="relative mx-1 mb-2 mt-1" data-lite-search>
                <div className="flex items-center gap-2 rounded-xl bg-[var(--st-fill)] px-3 py-2">
                    <Search size={14} className="shrink-0 text-[color:var(--st-t3)]" />
                    <input
                        value={settingSearch}
                        onChange={event => { setSettingSearch(event.target.value); setSearchHint(''); }}
                        placeholder={lt('search.placeholder', '搜设置')}
                        className="min-w-0 flex-1 bg-transparent text-[12px] text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)]"
                    />
                </div>
                {settingSearch.trim() && (
                    <div className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-xl border border-[var(--st-line)] bg-[var(--st-win,#1a1a1d)] shadow-2xl">
                        {settingResults.length > 0 ? settingResults.map(result => (
                            <button
                                key={result.id}
                                type="button"
                                onClick={() => void jumpToSetting(result)}
                                className="flex w-full items-baseline gap-2 px-3 py-2 text-left text-[12px] text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-fill)]"
                            >
                                <span className="min-w-0 flex-1 truncate">{result.displayLabel}</span>
                                {result.displaySection && (
                                    <span className="shrink-0 text-[10px] text-[color:var(--st-t3)]">{result.displaySection}</span>
                                )}
                            </button>
                        )) : (
                            <div className="px-3 py-2 text-[11px] text-[color:var(--st-t3)]">{lt('search.empty', '没找到这个设置')}</div>
                        )}
                    </div>
                )}
                {searchHint && (
                    <div className="mt-1 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[11px] leading-4 text-[color:var(--st-t2)]">{searchHint}</div>
                )}
            </div>
            {/* 横屏设置页会藏掉歌曲头，关闭入口就放在这行的最右边。 */}
            <button
                type="button"
                className="lite-settings-close"
                aria-label={lt('auto.6c14bd7f6f', '关闭')}
                onClick={onClosePanel}
            >
                <X size={16} />
            </button>
            </div>

            <div className="lite-settings-columns">
            <div className="lite-settings-col lite-settings-col--look">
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
                                    aria-label={lt("auto.9e2d5718bb", "歌词分词")}
                                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--st-fill)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                                >
                                    <WholeWord size={11} />{lt("auto.39c3d975f3", "拆词")}</button>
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

            <LiteCollapse open={styleParamsOpen && styleParamsAvailable}>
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
                                <RotateCcw size={11} /> {t('lite.common.reset')}
                            </button>
                        )}
                    </div>
                    <LiteCollapse open={randomVisualizerEnabled}>
                        <div className="mb-2 border-b border-[var(--st-line)] pb-2">
                            <div className="mb-1.5 text-[11px] font-medium text-[color:var(--st-t1)]">{lt("auto.2cd0556c6f", "随机动画池")}</div>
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
                    </LiteCollapse>
                    {modStyleRegistration ? (
                        <LiteModSettingsPanel registration={modStyleRegistration} />
                    ) : modStylePending ? (
                        <div className="py-2 text-[11px] text-[color:var(--st-t2)]">{lt("auto.ef5b18873a", "模组没加载或已关掉，换个歌词样式试试")}</div>
                    ) : visualizerMode === 'cappella' && hasNativeCappellaAssets()
                        ? <LiteCappellaAssets />
                        : styleParamsProps && styleEntry.renderSettingsPanel?.(styleParamsProps)}
                </div>
            </LiteCollapse>

            <LiteCollapse open={backgroundParamsOpen && Boolean(modBackgroundRegistration || backgroundEntry.renderSettingsPanel)}>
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
                                <RotateCcw size={11} /> {t('lite.common.reset')}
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
            </LiteCollapse>

                <PanelRow
                    label={(
                        <span className="inline-flex items-center gap-1.5">
                            <Captions size={15} className="text-[color:var(--st-t2)]" />
                            {t('lite.settings.subtitles')}
                        </span>
                    )}
                    hint={t('lite.settings.subtitlesHint')}
                >
                    <PanelIconButton label={t('lite.settings.subtitlesOpen')} onClick={onOpenSubtitleSettings}>
                        <ChevronRight size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow
                    label={(
                        <span className="inline-flex items-center gap-1.5">
                            <Projector size={15} className="text-[color:var(--st-t2)]" />
                            {t('lite.settings.hud')}
                        </span>
                    )}
                    hint={t('lite.settings.hudHint')}
                >
                    <PanelIconButton label={t('lite.settings.hudOpen')} onClick={onStartHud}>
                        <ChevronRight size={15} />
                    </PanelIconButton>
                </PanelRow>

                <GroupLine />
                {/* 全量模式：单向入口，进去就把 WebView 交给 B 站 Toy 的完整版 Folia。
                    不落盘、不进启动页，所以下次冷启动仍然是 Lite；退出只能重启应用。 */}
                <PanelRow label={t('lite.settings.fullMode')} hint={t('lite.settings.fullModeHint')}>
                    <PanelIconButton label={t('lite.settings.fullModeOpen')} onClick={openFullMode}>
                        <Maximize2 size={15} />
                    </PanelIconButton>
                </PanelRow>
            </div>

            <div className="lite-settings-col lite-settings-col--settings">
            <SettingsSection title={t('lite.settings.playbackSection')}>
                <PanelRow label={t('lite.settings.autoWakeOnStart')} hint={t('lite.settings.autoWakeOnStartHint')}>
                    <Toggle
                        checked={autoWakeOnStart}
                        onChange={value => {
                            setAutoWakeOnStartState(value);
                            setAutoWakeOnStart(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label={t('lite.settings.keepAwake')} hint={t('lite.settings.keepAwakeHint')}>
                    <Toggle
                        checked={keepAwake}
                        onChange={value => {
                            setKeepAwake(value);
                            setKeepScreenOn(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label={t('lite.settings.lockVisualizer')} hint={t('lite.settings.lockVisualizerHint')}>
                    <Toggle
                        checked={lockScreenVisualizer}
                        onChange={value => {
                            setLockScreenVisualizerState(value);
                            setLockScreenVisualizer(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label={t('lite.settings.doubleTap')} hint={t('lite.settings.doubleTapHint')}>
                    <Toggle
                        checked={gestureDoubleTapPause}
                        onChange={value => {
                            setGestureDoubleTapPauseState(value);
                            setPlaybackGestures(value, gestureSwipeSwitch);
                        }}
                    />
                </PanelRow>
                <PanelRow label={t('lite.settings.swipe')} hint={t('lite.settings.swipeHint')}>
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
                「电脑版」= 同一 Wi-Fi 上的桌面版 Folia（数据从电脑来）；
                「KT 版」= 同一台手机上的 Folia（妙控窗、专属遥控器原来的用法）。
                只有数据来源不同，控制界面一律用原来那套。 */}
            <SettingsSection title={t('lite.link.title')}>
                <PanelRow label={t('lite.link.switch')} hint={t('lite.link.switchHint')}>
                    <Toggle
                        checked={foliaLink}
                        onChange={value => {
                            setFoliaLinkState(value);
                            setPref('folia_link', value);
                        }}
                    />
                </PanelRow>
                <PanelRow
                    label={t('lite.link.target')}
                    hint={lanTarget === 'lan'
                        ? t('lite.link.targetHint')
                        : t('lite.link.deviceHint')}
                >
                    <Segmented
                        value={lanTarget}
                        options={[
                            { value: 'lan', label: t('lite.link.lan') },
                            { value: 'device', label: t('lite.link.device') },
                        ]}
                        onChange={value => {
                            const next = value === 'lan' ? 'lan' : 'device';
                            setLanTarget(next);
                            setPref('lan_target', next);
                        }}
                    />
                </PanelRow>
                <LiteCollapse open={foliaLink && lanTarget === 'lan'}>
                    <>
                        <PanelRow
                            label={t('lite.link.network')}
                            hint={lanHint}
                        >
                            <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                {lanConnected ? (lan?.name || lan?.host) : (lan?.scanning ? t('lite.link.scanning') : t('lite.link.unpaired'))}
                            </span>
                            <button
                                type="button"
                                onClick={() => lanScan()}
                                className="ml-2 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                            >
                                {lan?.scanning ? t('lite.link.scanning') : t('lite.link.scan')}
                            </button>
                            <button
                                type="button"
                                onClick={() => scanQrImage()}
                                className="ml-2 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                            >
                                {t('lite.link.scanQr')}
                            </button>
                        </PanelRow>
                        {peers.length > 0 && !lanConnected && (
                            <PanelRow label={t('lite.link.pairCode')} hint={t('lite.link.pairCodeHint')}>
                                <input
                                    value={lanCode}
                                    onChange={event => setLanCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                                    inputMode="numeric"
                                    placeholder="123456"
                                    className="h-8 w-24 rounded-lg border border-[var(--st-line)] bg-transparent px-2 text-center text-[13px] tracking-[0.2em]"
                                />
                                <button
                                    type="button"
                                    onClick={() => lanConnect(lanCode)}
                                    className="ml-2 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                                >
                                    {t('lite.link.connect')}
                                </button>
                            </PanelRow>
                        )}
                        {lanConnected && (
                            <PanelRow label={t('lite.link.connected')} hint={t('lite.link.connectedAt', { host: `${lan?.host}:${lan?.port}` })}>
                                <button
                                    type="button"
                                    onClick={() => {
                                        lanDisconnect();
                                        setLanCode('');
                                    }}
                                    className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                                >
                                    {t('lite.link.disconnect')}
                                </button>
                            </PanelRow>
                        )}
                        {lanConnected && remoteStyles && (
                            <>
                                <div className="mx-1 mt-2 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                    {t('lite.link.styleHint')}
                                </div>
                                <LyricPreviewProvider
                                    clock={previewClock}
                                    theme={theme}
                                    isDaylight={false}
                                    look={pictureLook}
                                    background={backgroundConfig}
                                    making={making}
                                >
                                    <div data-ponder="lan-lyric-style">
                                        <ModeStepperRow<VisualizerMode>
                                            value={remoteMode}
                                            options={remoteStyleOptions}
                                            onSelect={next => setLanStyle(next)}
                                            onStep={stepRemoteMode}
                                            renderGlyph={drawLyricStyleChoiceGlyph}
                                            renderPicture={drawLyricStyleChoice}
                                            caption={t('ui.animationMode')}
                                            moreLabel={t('ui.moreSettings')}
                                            onOpenMore={() => setRemoteStyleParamsOpen(open => !open)}
                                            open={remoteStylePickerOpen}
                                            onOpenChange={setRemoteStylePickerOpen}
                                            aside={(
                                                <QuickControlChip
                                                    label={t(remoteIntensityKey)}
                                                    title={`${t('ui.animationIntensity')}: ${t(remoteIntensityKey)}`}
                                                    onClick={cycleRemoteIntensity}
                                                />
                                            )}
                                            params={remoteCurrentMode?.kind === 'builtin' && (remoteCurrentMode.tuningCount ?? 0) > 0 ? (
                                                <span className="rounded-lg bg-[var(--st-fill)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                                    {t('lite.common.params', { count: remoteCurrentMode.tuningCount })}
                                                </span>
                                            ) : null}
                                        />
                                        <ModeStepperRow<VisualizerBackgroundMode>
                                            value={remoteStyleBackground}
                                            options={remoteBackgroundOptions}
                                            onSelect={next => setLanBackground(next)}
                                            onStep={stepRemoteBackground}
                                            renderGlyph={mode => <BackgroundModeGlyph mode={mode} size={18} />}
                                            renderPicture={(mode, state) => <BackgroundPicture mode={mode} {...state} />}
                                            caption={t('options.visualizerBackgroundMode')}
                                            moreLabel={t('ui.moreSettings')}
                                            onOpenMore={() => undefined}
                                            open={remoteBackgroundPickerOpen}
                                            onOpenChange={setRemoteBackgroundPickerOpen}
                                            params={null}
                                        />
                                    </div>
                                </LyricPreviewProvider>
                                <LiteCollapse open={remoteStyleParamsOpen}>
                                    <div className="st-card mt-2 px-3 pb-2">
                                        <div className="flex items-center gap-2 py-2 text-[13px] text-[color:var(--st-t2)]">
                                            <AlignJustify size={14} />
                                            {t('ui.moreSettings')}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setLanTuningDraft({});
                                                    lanTuningPending.current = {};
                                                    setLanTuningDirty(false);
                                                    resetLanStyle();
                                                }}
                                                className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-[color:var(--st-t3)] hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                                            >
                                                <RotateCcw size={11} /> {t('lite.common.reset')}
                                            </button>
                                        </div>
                                        {remoteCurrentMode?.kind === 'mod' ? (
                                            <div className="py-2 text-[11px] leading-4 text-[color:var(--st-t2)]">{lt("auto.6b0253998b", "模组样式参数要在电脑上调，手机只能换样式和强度")}</div>
                                        ) : remoteStyleEntry?.renderSettingsPanel && remoteStyleParamsProps ? (
                                            remoteStyleEntry.renderSettingsPanel(remoteStyleParamsProps)
                                        ) : (
                                            <div className="py-2 text-[11px] text-[color:var(--st-t2)]">{lt("auto.2f28db05a0", "这个样式没有可调参数")}</div>
                                        )}
                                    </div>
                                </LiteCollapse>
                            </>
                        )}
                        {lanConnected && (
                            <PanelRow
                                label={t('lite.link.volume')}
                                hint={lan?.muted ? t('lite.link.muted') : t('lite.link.volumeValue', { percent: Math.round(lanVolumeDraft * 100) })}
                            >
                                <button
                                    type="button"
                                    aria-label={lan?.muted ? t('lite.link.unmute') : t('lite.link.mute')}
                                    onClick={() => setLanMuted(!lan?.muted)}
                                    className="mr-1 rounded-lg p-1.5 text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                                >
                                    {lan?.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                                </button>
                                <div className="w-[120px]">
                                    <Slider
                                        value={lanVolumeDraft}
                                        min={0}
                                        max={1}
                                        step={0.01}
                                        onChange={value => {
                                            lanVolumeTouchedAt.current = Date.now();
                                            setLanVolumeDraft(value);
                                            if (lanVolumeTimer.current !== null) window.clearTimeout(lanVolumeTimer.current);
                                            lanVolumeTimer.current = window.setTimeout(() => setLanVolume(value), 220);
                                        }}
                                        format={value => `${Math.round(value * 100)}%`}
                                    />
                                </div>
                            </PanelRow>
                        )}
                        {!lanConnected && (
                            <div className="mx-1 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                {t('lite.link.guide')}
                            </div>
                        )}
                    </>
                </LiteCollapse>
                {/* 以下是 KT 版（同一台手机上的 Folia）专属：选电脑版时全部收起，免得看一堆用不上的开关。 */}
                <LiteCollapse open={foliaLink && lanTarget === 'device'}>
                    <>
                <PanelRow label={lt("auto.045859e792", "当前状态")} hint={model.state.folia?.error || lt('settings.linkNeedsBoth', '两边都得打开，而且签名要一致')}>
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {model.state.folia?.label ?? lt('settings.foliaNotInstalled', '还没装 Folia')}
                    </span>
                </PanelRow>
                <PanelRow label={lt("auto.7a68345a03", "打开 Folia")} hint={lt("auto.a5584bb063", "打开 Folia（没装的话点着没反应）")}>
                    <button
                        type="button"
                        onClick={openFolia}
                        className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                    >{lt("auto.65fc81e161", "打开")}</button>
                </PanelRow>
            {/* 智能动感：节拍表来自 Folia（它已经用模型分析并存好了），时钟在原生侧推进，
                网页只把每帧两个包络值交给歌词动画。没开「Folia 专属遥控器」时没有数据。 */}
                <PanelRow label={lt("auto.5334113a6b", "踩点律动")} hint={lt("auto.d236f85615", "歌词跟着节拍动（需 Folia 开联动且签名一致）")}>
                    <Toggle
                        checked={smartBeat}
                        onChange={value => {
                            setSmartBeatState(value);
                            setPref('smart_beat', value);
                        }}
                    />
                </PanelRow>
                <PanelRow
                    label={lt("auto.4cfeb4ad3d", "节拍状态")}
                    hint={
                        smartBeat && model.state.beatReason
                            ? model.state.beatReason
                            : model.state.folia?.exclusive
                                ? lt("auto.dda7b1e48d", "数据来自同一台手机上的 Folia")
                                : lt("auto.51e5ce63ee", "没连上 Folia，拿不到节拍表")
                    }
                >
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {!smartBeat
                            ? lt("auto.f628761bf5", "已关掉")
                            : model.state.beatReady
                                ? lt("auto.f2afde8960", "准备好了")
                                : model.state.beatLoading
                                    ? lt("auto.62e5156191", "正在读…")
                                    : lt("auto.37d9341f34", "这首歌没有拍点")}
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
                                : lt("auto.41fdc09982", "没有律动数据（Folia 没连上，或者没在播放）");
                        const section = data.section !== undefined && data.section >= 0
                            ? ` · 段落 ${Math.round(data.section * 100)}%`
                            : '';
                        return (
                            <PanelRow label={lt("auto.746ac15889", "动感自检")} hint={`${source}${section}`}>
                                <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                    {`脉冲 ${data.pulse ?? 0}`}
                                </span>
                            </PanelRow>
                        );
                    } catch {
                        return null;
                    }
                })()}
                <LiteCollapse open={smartBeat}>
                    <>
                        <PanelRow label={lt("auto.dae713bc7d", "轻拍强度")} hint={lt("auto.87ff612b3a", "普通拍力度")}>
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
                        <PanelRow label={lt("auto.f0335307a0", "重拍强度")} hint={lt("auto.08b169462c", "每小节第一拍力度")}>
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
                </LiteCollapse>
                    </>
                </LiteCollapse>
            </SettingsSection>

            <SettingsSection title={lt("auto.fe9567beee", "妙控窗与显示")}>
                <PanelRow label={lt("auto.4acf1a0a47", "妙控窗")} hint={lt("auto.8b1896fe30", "迷你悬浮播放卡，按手机宽度等比缩小")}>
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
                        <span>{lt("auto.39c504b4db", "需要「使用情况访问」权限才能识别当前前台应用")}</span>
                        <button type="button" onClick={openUsageAccessSettings} className="rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]">{lt("auto.762ec4b3a1", "去授权")}</button>
                    </div>
                )}
                <PanelRow label={remoteFilterMode === 'deny' ? lt("auto.7ece3cca4d", "黑名单应用") : lt("auto.954c5db889", "只在指定应用显示")} hint={remoteFilterMode === 'deny' ? lt("auto.ec14d64948", "在这些应用里不显示妙控窗") : lt("auto.80c398d7de", "白名单：只在这些应用里显示")}>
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
                            {remoteFilterMode === 'deny' ? lt("auto.2faec64b3c", "黑名单") : lt("auto.8f74cd015b", "白名单")}
                        </button>
                        <button type="button" onClick={() => { setRemoteOnlyApps(true); setAppFilterKind('remote'); }} className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">{lt("auto.9ec480c1e4", "选应用")}</button>
                        <Toggle checked={remoteOnlyApps} onChange={value => { setRemoteOnlyApps(value); setAppFilter('remote', value, getAppFilter('remote').packages, remoteFilterMode); if (value) setAppFilterKind('remote'); }} />
                    </div>
                </PanelRow>
                <LiteCollapse open={remoteWindowEnabled}>
                    <>
                        <PanelRow label={lt("auto.a99520dcf0", "妙控窗透明度")}>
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
                        <PanelRow label={lt("auto.5ee9e65833", "妙控窗颜色")}>
                            <input
                                type="color"
                                value={remoteColor}
                                onChange={event => applyRemoteOptions({ color: event.target.value })}
                                className="h-8 w-12 cursor-pointer rounded-lg border border-[var(--st-line)] bg-transparent"
                            />
                        </PanelRow>
                        <PanelRow
                            label={lt('settings.remoteScalePortrait', '妙控窗竖屏缩放')}
                            hint={lt('settings.remoteScalePortraitHint', '手机竖屏时使用')}
                        >
                            <div className="w-[150px]">
                                <Slider
                                    value={remoteScalePortrait}
                                    min={0.5}
                                    max={1.6}
                                    step={0.05}
                                    onChange={value => applyRemoteOptions({ scalePortrait: value })}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                        <PanelRow
                            label={lt('settings.remoteScaleLandscape', '妙控窗横屏缩放')}
                            hint={lt('settings.remoteScaleLandscapeHint', '手机横屏或强制横屏时使用')}
                        >
                            <div className="w-[150px]">
                                <Slider
                                    value={remoteScaleLandscape}
                                    min={0.5}
                                    max={1.6}
                                    step={0.05}
                                    onChange={value => applyRemoteOptions({ scaleLandscape: value })}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                        <PanelRow label={lt("auto.32c6aac05f", "妙控窗背景")}>
                            <div className="flex gap-1.5">
                                {[
                                    { value: 'default', label: lt("auto.c8d09cf955", "默认") },
                                    { value: 'cover', label: lt("auto.b8bb31e170", "封面") },
                                    { value: 'transparent', label: lt("auto.b1a302e2c2", "透明") },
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
                        <PanelRow label={lt("auto.b8f6f88f90", "下一行内容")}>
                            <div className="flex flex-wrap gap-1.5">
                                {[
                                    { value: 'next', label: lt("auto.2774dcd202", "下一句") },
                                    { value: 'translation', label: lt("auto.23141370a4", "翻译") },
                                    { value: 'romanization', label: lt("auto.ec31610822", "罗马音") },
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
                        <PanelRow label={lt("auto.371aff3576", "锁定妙控窗")} hint={lt("auto.531d5e8a31", "锁定后点不透，去「设置 → 妙控窗与显示」解锁")}>
                            <Toggle
                                checked={remoteLocked}
                                onChange={value => {
                                    setRemoteLockedState(value);
                                    setRemoteWindowLocked(value);
                                }}
                            />
                        </PanelRow>
                        <PanelRow label={lt("auto.30a241f800", "展开封面")}>
                            <Toggle
                                checked={remoteExpandCover}
                                onChange={value => applyRemoteOptions({ expandCover: value })}
                            />
                        </PanelRow>
                        <PanelRow label={lt("auto.cdee449a5d", "文字底衬")}>
                            <Toggle
                                checked={remoteTextShade}
                                onChange={value => applyRemoteOptions({ textShade: value })}
                            />
                        </PanelRow>
                    </>
                </LiteCollapse>
                <PanelRow label={lt("auto.4082810b96", "一直显示状态栏和导航栏")} hint={lt("systemBars.hint", "关掉只隐藏系统栏，安全区仍会保留")}>
                    <Toggle
                        checked={showSystemBars}
                        onChange={value => {
                            setShowSystemBars(value);
                            setSystemBarsVisible(value);
                        }}
                    />
                </PanelRow>
                <PanelRow label={lt("auto.7fec9db5d2", "界面缩放")} hint={uiScaleState > 0
                    ? t('lite.settings.uiScaleManual', { percent: Math.round(effectiveUiScale * 100) })
                    : t('lite.settings.uiScaleAuto', { percent: Math.round(effectiveUiScale * 100) })}>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={() => beginUiScaleChange(resolveLiteUiScale(0), 0)}
                            className="rounded-lg px-2 py-1 text-[10px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                        >{lt("auto.4afad87755", "自动")}</button>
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
                <PanelRow label={lt("auto.bd0f957da9", "播放条位置")} hint={lt("auto.8f7671293d", "进入定位后上下拖播放胶囊")}>
                    <button
                        type="button"
                        onClick={() => usePlayerBottomBarLayoutStore.getState().requestPositioning()}
                        className="rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                    >{lt("auto.0a4d26e42b", "调整")}</button>
                </PanelRow>
                <PanelRow label={lt("auto.d319af5a70", "播放队列")} hint={lt("auto.8b99ac150a", "系统播放记录，点一下就能切歌")}>
                    <button
                        type="button"
                        onClick={() => setQueueOpen(true)}
                        className="rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                    >{lt("auto.f7acefd2d4", "查看")}</button>
                </PanelRow>
                <PanelRow label={lt("auto.61b70867d6", "强制横屏")} hint={lt("auto.d459cea704", "不管手机怎么转，指定界面都横屏")}>
                    <Toggle
                        checked={forceLandscape}
                        onChange={value => applyForceLandscape(
                            value,
                            value
                                ? (forceLandscapeMain
                                    || (!forceLandscapeOverlay && !forceLandscapeLock && !forceLandscapeRemote))
                                : forceLandscapeMain,
                            forceLandscapeOverlay,
                            forceLandscapeLock,
                            forceLandscapeRemote,
                        )}
                    />
                </PanelRow>
                <LiteCollapse open={forceLandscape}>
                    <div className="mb-2 px-2">
                        <div className="mb-1.5 text-[10px] text-[color:var(--st-t2)]">{lt("auto.ae43d3746a", "用到")}</div>
                        <div className="flex flex-wrap gap-1.5">
                            {[
                                { key: 'main', label: lt("auto.eb943fa97b", "主界面"), selected: forceLandscapeMain },
                                { key: 'overlay', label: lt("auto.1727a144e2", "悬浮窗"), selected: forceLandscapeOverlay },
                                { key: 'remote', label: lt("auto.4acf1a0a47", "妙控窗"), selected: forceLandscapeRemote },
                                { key: 'lock', label: lt("auto.9778b093c2", "锁屏"), selected: forceLandscapeLock },
                            ].map(item => (
                                <button
                                    key={item.key}
                                    type="button"
                                    onClick={() => applyForceLandscape(
                                        true,
                                        item.key === 'main' ? !item.selected : forceLandscapeMain,
                                        item.key === 'overlay' ? !item.selected : forceLandscapeOverlay,
                                        item.key === 'lock' ? !item.selected : forceLandscapeLock,
                                        item.key === 'remote' ? !item.selected : forceLandscapeRemote,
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
                </LiteCollapse>
                <PanelRow
                    label={lt("auto.d0530780e5", "睡眠定时")}
                    hint={sleepEnabled
                        ? `${sleepHours > 0 ? `${sleepHours} 小时 ` : ''}${sleepMinutes} 分钟后暂停`
                        : lt("auto.0424b5faff", "到时间自动暂停")}
                >
                    {/*
                     * 直接在这一行里填时长：以前点「时长」会在父弹层下面再开一层，被父层盖住。
                     * 进度条胶囊上的那个入口还是打开完整面板（LiteSleepTimer），这里不动。
                     */}
                    <div className="flex items-center gap-1">
                        <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={999}
                            value={sleepHoursDraft}
                            ref={sleepHoursInput}
                            aria-label={lt('settings.sleepTimerHours', '小时')}
                            onChange={event => setSleepHoursDraft(event.target.value)}
                            onBlur={commitSleepDraft}
                            onKeyDown={event => { if (event.key === 'Enter') commitSleepDraft(); }}
                            className="h-8 w-11 rounded-lg bg-[var(--st-fill)] px-1 text-center text-[12px] text-[color:var(--st-t1)] outline-none"
                        />
                        <span className="text-[10px] text-[color:var(--st-t3)]">时</span>
                        <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={59}
                            value={sleepMinutesDraft}
                            ref={sleepMinutesInput}
                            aria-label={lt('settings.sleepTimerMinutes', '分钟')}
                            onChange={event => setSleepMinutesDraft(event.target.value)}
                            onBlur={commitSleepDraft}
                            onKeyDown={event => { if (event.key === 'Enter') commitSleepDraft(); }}
                            className="h-8 w-11 rounded-lg bg-[var(--st-fill)] px-1 text-center text-[12px] text-[color:var(--st-t1)] outline-none"
                        />
                        <span className="text-[10px] text-[color:var(--st-t3)]">分</span>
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
            </SettingsSection>

            <SettingsSection title={lt("auto.192d9f2d9a", "悬浮窗与唤醒")}>
                <PanelRow
                    label={lt("auto.1727a144e2", "悬浮窗")}
                    hint={overlayEnabled
                        ? lt("auto.3c5b2c6129", "只留可视化画面 · 点不透")
                        : lt("auto.5e3bab7435", "在其他应用上方显示当前歌词")}
                >
                    <Toggle
                        checked={overlayEnabled}
                        onChange={value => applyOverlay(value, overlayAllApps, overlayOpacity)}
                    />
                </PanelRow>
                {!usageAccess && overlayOnlyApps && (
                    <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                        <span>{lt("auto.39c504b4db", "需要「使用情况访问」权限才能识别当前前台应用")}</span>
                        <button type="button" onClick={openUsageAccessSettings} className="rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]">{lt("auto.762ec4b3a1", "去授权")}</button>
                    </div>
                )}
                <PanelRow label={overlayFilterMode === 'deny' ? lt("auto.7ece3cca4d", "黑名单应用") : lt("auto.954c5db889", "只在指定应用显示")} hint={overlayFilterMode === 'deny' ? lt("auto.8eac3032ed", "在这些应用里不显示悬浮窗") : lt("auto.80c398d7de", "白名单：只在这些应用里显示")}>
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
                            {overlayFilterMode === 'deny' ? lt("auto.2faec64b3c", "黑名单") : lt("auto.8f74cd015b", "白名单")}
                        </button>
                        <button type="button" onClick={() => { setOverlayOnlyApps(true); setAppFilterKind('overlay'); }} className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">{lt("auto.9ec480c1e4", "选应用")}</button>
                        <Toggle checked={overlayOnlyApps} onChange={value => { setOverlayOnlyApps(value); setAppFilter('overlay', value, getAppFilter('overlay').packages, overlayFilterMode); if (value) setAppFilterKind('overlay'); }} />
                    </div>
                </PanelRow>
                <LiteCollapse open={overlayEnabled}>
                    <>
                        {!model.state.overlayPermission && (
                            <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                                <span>{lt("auto.78562294c1", "需要「显示在其他应用上层」权限")}</span>
                                <button
                                    type="button"
                                    className="rounded-lg px-2 py-1 text-[color:var(--st-t1)] hover:bg-black/10"
                                    onClick={() => openPermission('overlay')}
                                >{lt("auto.762ec4b3a1", "去授权")}</button>
                            </div>
                        )}
                        <PanelRow
                            label={lt("auto.90d030871f", "显示在其他应用上层")}
                            hint={overlayAllApps ? lt("auto.bf58ba329c", "所有应用（自己在前台时会藏起来）") : lt("auto.8ec54fddd4", "只在桌面显示")}
                        >
                            <Toggle
                                checked={overlayAllApps}
                                onChange={value => applyOverlay(true, value, overlayOpacity)}
                            />
                        </PanelRow>
                        {!overlayAllApps && !model.state.overlayUsageAccess && (
                            <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                                <span>{lt("auto.7f3b7c42a9", "仅在桌面显示需要「使用情况访问」权限")}</span>
                                <button
                                    type="button"
                                    className="rounded-lg px-2 py-1 text-[color:var(--st-t1)] hover:bg-black/10"
                                    onClick={() => openPermission('usage')}
                                >{lt("auto.762ec4b3a1", "去授权")}</button>
                            </div>
                        )}
                        <PanelRow label={lt("auto.ee57a11285", "悬浮窗透明度")} hint={`${Math.round(overlayOpacity * 100)}%`}>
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
                        {!batteryIgnored && (
                            <div className="mb-1 flex items-center justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                                <span>{t('lite.settings.batteryWhitelistOverlayHint')}</span>
                                <button
                                    type="button"
                                    onClick={requestIgnoreBatteryOptimization}
                                    className="shrink-0 rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]"
                                >
                                    {t('lite.settings.batteryWhitelistAction')}
                                </button>
                            </div>
                        )}
                    </>
                </LiteCollapse>
                <PanelRow
                    label={lt('settings.statusBarLyrics', '状态栏歌词')}
                    hint={statusBarLyricsEnabled
                        ? (statusBarLyricsMode === 'floating'
                            ? lt('settings.statusBarLyricsFloatingOnHint', '当前歌词显示在自由悬浮窗')
                            : lt('settings.statusBarLyricsOnHint', '当前歌词已贴在状态栏上'))
                        : lt('settings.statusBarLyricsHint', '在状态栏或自由悬浮窗显示当前歌词，需要悬浮窗权限')}
                >
                    <Toggle
                        checked={statusBarLyricsEnabled}
                        onChange={applyStatusBarLyrics}
                    />
                </PanelRow>
                <LiteCollapse open={statusBarLyricsEnabled}>
                    <>
                        {!model.state.overlayPermission && (
                            <div className="mb-1 flex items-center justify-between rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                                <span>{lt('settings.statusBarLyricsPermission', '需要「显示在其他应用上层」权限')}</span>
                                <button
                                    type="button"
                                    className="rounded-lg px-2 py-1 text-[color:var(--st-t1)] hover:bg-black/10"
                                    onClick={() => openPermission('overlay')}
                                >{lt('auto.762ec4b3a1', '去授权')}</button>
                            </div>
                        )}
                        <PanelRow
                            label={lt('settings.statusBarLyricsMode', '模式')}
                            hint={statusBarLyricsMode === 'floating'
                                ? lt('settings.statusBarLyricsModeFloating', '自由悬浮')
                                : lt('settings.statusBarLyricsModeStatusBar', '状态栏')}
                        >
                            <Segmented
                                value={statusBarLyricsMode}
                                options={[
                                    {
                                        value: 'statusbar',
                                        label: lt('settings.statusBarLyricsModeStatusBar', '状态栏'),
                                    },
                                    {
                                        value: 'floating',
                                        label: lt('settings.statusBarLyricsModeFloating', '自由悬浮'),
                                    },
                                ]}
                                onChange={value => applyStatusBarLyricsOptions({
                                    mode: value === 'floating' ? 'floating' : 'statusbar',
                                })}
                            />
                        </PanelRow>
                        <PanelRow
                            label={lt('settings.statusBarLyricsBackgroundOpacity', '底色不透明度')}
                            hint={`${Math.round(statusBarLyricsOpacity * 100)}%`}
                        >
                            <div className="w-[150px]">
                                <Slider
                                    value={statusBarLyricsOpacity}
                                    min={0}
                                    max={1}
                                    step={0.02}
                                    onChange={value => applyStatusBarLyricsOptions({ backgroundOpacity: value })}
                                    format={value => `${Math.round(value * 100)}%`}
                                />
                            </div>
                        </PanelRow>
                        {statusBarLyricsMode === 'floating' ? (
                            <>
                                <PanelRow
                                    label={lt('settings.statusBarLyricsLocked', '锁定位置')}
                                    hint={lt('settings.statusBarLyricsLockedHint', '锁定后不能拖动，触摸会穿透')}
                                >
                                    <Toggle
                                        checked={statusBarLyricsLocked}
                                        onChange={value => applyStatusBarLyricsOptions({ locked: value })}
                                    />
                                </PanelRow>
                                <PanelRow
                                    label={lt('settings.statusBarLyricsWidth', '宽度')}
                                    hint={`${Math.round(statusBarLyricsWidth * 100)}%`}
                                >
                                    <div className="w-[150px]">
                                        <Slider
                                            value={statusBarLyricsWidth}
                                            min={0.5}
                                            max={1}
                                            step={0.01}
                                            onChange={value => applyStatusBarLyricsOptions({ width: value })}
                                            format={value => `${Math.round(value * 100)}%`}
                                        />
                                    </div>
                                </PanelRow>
                            </>
                        ) : (
                            <>
                                <PanelRow
                                    label={lt('settings.statusBarLyricsFill', '占满整条')}
                                    hint={lt('settings.statusBarLyricsFillHint', '横屏时自动退回宽度设置')}
                                >
                                    <Toggle
                                        checked={statusBarLyricsFill}
                                        onChange={value => applyStatusBarLyricsOptions({ fill: value })}
                                    />
                                </PanelRow>
                                {statusBarLyricsFill ? (
                                    <>
                                        <PanelRow
                                            label={lt('settings.statusBarLyricsAvoidWidth', '避开区域宽度')}
                                            hint={`${Math.round(statusBarLyricsAvoidWidth * 100)}%`}
                                        >
                                            <div className="w-[150px]">
                                                <Slider
                                                    value={statusBarLyricsAvoidWidth}
                                                    min={0}
                                                    max={0.5}
                                                    step={0.01}
                                                    onChange={value => applyStatusBarLyricsOptions({ avoidWidth: value })}
                                                    format={value => `${Math.round(value * 100)}%`}
                                                />
                                            </div>
                                        </PanelRow>
                                        <PanelRow
                                            label={lt('settings.statusBarLyricsAvoidOffsetX', '避开区域位置')}
                                            hint={`${Math.round(statusBarLyricsAvoidOffsetX * 100)}%`}
                                        >
                                            <div className="w-[150px]">
                                                <Slider
                                                    value={statusBarLyricsAvoidOffsetX}
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    onChange={value => applyStatusBarLyricsOptions({ avoidOffsetX: value })}
                                                    format={value => `${Math.round(value * 100)}%`}
                                                />
                                            </div>
                                        </PanelRow>
                                    </>
                                ) : (
                                    <>
                                        <PanelRow
                                            label={lt('settings.statusBarLyricsWidth', '宽度')}
                                            hint={`${Math.round(statusBarLyricsWidth * 100)}%`}
                                        >
                                            <div className="w-[150px]">
                                                <Slider
                                                    value={statusBarLyricsWidth}
                                                    min={0.5}
                                                    max={1}
                                                    step={0.01}
                                                    onChange={value => applyStatusBarLyricsOptions({ width: value })}
                                                    format={value => `${Math.round(value * 100)}%`}
                                                />
                                            </div>
                                        </PanelRow>
                                        <PanelRow
                                            label={lt('settings.statusBarLyricsOffsetX', '左右位置')}
                                            hint={`${Math.round(statusBarLyricsOffsetX * 100)}%`}
                                        >
                                            <div className="w-[150px]">
                                                <Slider
                                                    value={statusBarLyricsOffsetX}
                                                    min={0}
                                                    max={1}
                                                    step={0.01}
                                                    onChange={value => applyStatusBarLyricsOptions({ offsetX: value })}
                                                    format={value => `${Math.round(value * 100)}%`}
                                                />
                                            </div>
                                        </PanelRow>
                                    </>
                                )}
                            </>
                        )}
                        <PanelRow
                            label={lt('settings.statusBarLyricsFontSize', '字号')}
                            hint={`${Math.round(statusBarLyricsFontSize)}`}
                        >
                            <div className="w-[150px]">
                                <Slider
                                    value={statusBarLyricsFontSize}
                                    min={10}
                                    max={32}
                                    step={1}
                                    onChange={value => applyStatusBarLyricsOptions({ fontSize: value })}
                                    format={value => `${Math.round(value)}`}
                                />
                            </div>
                        </PanelRow>
                    </>
                </LiteCollapse>
                <PanelRow
                    label={lt("auto.48f51d41cf", "固定唤醒平台")}
                    hint={fixedWake ? lt("auto.5256ba8e94", "只唤起下面勾上的音乐 App") : lt("auto.aa3ead08fd", "关掉：接着用最近播放的平台")}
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
                <LiteCollapse open={fixedWake}>
                    <div className="mb-1 space-y-1">
                        {knownApps.length === 0 ? (
                            <p className="px-1 py-2 text-[12px] leading-relaxed text-[color:var(--st-t3)]">{lt("auto.0bb18dcfd6", "还没有播放记录，听首歌就会显示在这里")}</p>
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
                                    <span className="shrink-0 rounded-md bg-[var(--st-fill)] px-1.5 py-0.5 text-[10px] text-[color:var(--st-t3)]">{lt("auto.8c73d90eca", "最近")}</span>
                                )}
                                {app.package === fixedPackage && <Check size={15} className="shrink-0" />}
                            </button>
                        ))}
                    </div>
                </LiteCollapse>
            </SettingsSection>

            <SettingsSection title={lt("auto.b0c4b91e68", "性能与歌词")}>
                <PanelRow
                    label={t('lite.settings.lyricApi')}
                    hint={t('lite.settings.lyricApiHint')}
                >
                    <Toggle checked={lyricApiEnabled} onChange={applyLyricApi} />
                </PanelRow>
                <PanelRow label={t('lite.settings.lyricApiMode')}>
                    <Segmented
                        value={lyricApiMode}
                        options={[
                            { value: 'send_lyricon', label: t('lite.settings.lyricApiSendLyricon') },
                            { value: 'send_superlyric', label: t('lite.settings.lyricApiSendSuperLyric') },
                            { value: 'recv_lyricon', label: t('lite.settings.lyricApiRecvLyricon') },
                            { value: 'recv_superlyric', label: t('lite.settings.lyricApiRecvSuperLyric') },
                            { value: 'recv_lyricinfo', label: t('lite.settings.lyricApiRecvLyricInfo') },
                        ]}
                        onChange={applyLyricApiMode}
                    />
                </PanelRow>
                {!batteryIgnored && (
                    <div className="mb-1 flex items-center justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                        <span>{t('lite.settings.batteryWhitelist')}</span>
                        <button
                            type="button"
                            onClick={requestIgnoreBatteryOptimization}
                            className="shrink-0 rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]"
                        >
                            {t('lite.settings.batteryWhitelistAction')}
                        </button>
                    </div>
                )}
                <PanelRow
                    label={t('lite.settings.lyricFilter')}
                    hint={t('lite.settings.lyricFilterHint')}
                >
                    <PanelIconButton label={t('lite.settings.lyricFilter')} onClick={() => openLiteLyricFilter()}>
                        <SlidersHorizontal size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow
                    label={lt("auto.75c6d62b5d", "频谱")}
                    hint={spectrum.linked
                        ? lt("auto.1b06bfc29c", "Folia 实时 · 12 段")
                        : spectrum.settings.enabled
                            ? `${spectrum.settings.source === 'file' ? lt("auto.1ccf2e3ef0", "音频文件") : spectrum.settings.source === 'mic' ? lt("auto.bbefc72e6f", "麦克风") : spectrum.settings.source === 'system' ? lt("auto.d77225a504", "系统音频") : lt("auto.d8f1d6b3a0", "内置模拟")} · ${spectrum.state === 'running' ? lt("auto.5942497005", "运行中") : spectrum.state === 'error' ? spectrum.message : lt("auto.7e0798ca52", "正在启动")}`
                            : lt("auto.6c14bd7f6f", "关闭")}
                >
                    <PanelIconButton label={lt("auto.a750bf75a7", "频谱设置")} onClick={() => setSpectrumOpen(true)}>
                        <Activity size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label={lt("auto.0eec16c845", "限帧")} hint={lt("auto.e26e0704fd", "整套界面一起降帧，更省电、少发热")}>
                    <Toggle
                        checked={frameRateLimited}
                        onChange={enabled => setFrameRate(enabled ? 60 : 'off')}
                    />
                </PanelRow>
                <LiteCollapse open={frameRateLimited}>
                    <PanelRow label={lt("auto.dc812f3998", "帧率上限")} hint={`${frameRate} FPS`}>
                        <Segmented
                            value={String(frameRate)}
                            options={frameRateChoices}
                            onChange={value => {
                                const next = VISUALIZER_FRAME_RATE_OPTIONS.find(rate => String(rate) === value);
                                if (next) setFrameRate(next);
                            }}
                        />
                    </PanelRow>
                </LiteCollapse>
                <PanelRow
                    label={lt("auto.c84dabe1f2", "歌词缓存")}
                    hint={`${formatCacheSize(model.state.cacheSize ?? 0)} · ${model.state.cacheCount ?? 0} 首`}
                >
                    <PanelIconButton label={lt("auto.dc91fd3024", "清掉歌词缓存")} onClick={clearLyricCache}>
                        <Trash2 size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label={lt("auto.21b2f078f8", "歌词字体")} hint={lyricsCustomFont?.label || lyricsCustomFont?.family || (lyricsFontStyle === 'serif' ? lt("auto.ccf2a47918", "衬线") : lyricsFontStyle === 'mono' ? lt("auto.c49fc647ae", "等宽") : lt("auto.bb5a848bbe", "无衬线"))}>
                    <PanelIconButton label={lt("auto.8a8828d41e", "选歌词字体")} onClick={() => setFontOpen(true)}>
                        <Type size={15} />
                    </PanelIconButton>
                </PanelRow>
                <PanelRow label={lt("auto.6638e3e98c", "歌词大小")}>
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
            </div>
            </div>
            {appFilterKind && createPortal(
                <LiteAppFilter kind={appFilterKind} title={appFilterKind === 'overlay' ? lt("auto.1727a144e2", "悬浮窗") : lt("auto.4acf1a0a47", "妙控窗")} onClose={() => {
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
                            <div className="text-[14px] font-semibold">{lt("auto.d319af5a70", "播放队列")}</div>
                            <button type="button" onClick={() => setQueueOpen(false)} className="text-white/55">{lt("auto.6c14bd7f6f", "关闭")}</button>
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
                                            <span className="block truncate text-[12px]">{entry.title || lt('settings.unknownSong', '未知歌曲')}</span>
                                            <span className="block truncate text-[10px] text-white/45">{entry.artist}</span>
                                        </span>
                                        {active && <span className="text-[10px] text-white/55">{lt("auto.99854c7cb9", "正在播放")}</span>}
                                    </button>
                                );
                            })}
                            {(model.state.queue?.entries ?? []).length === 0 && (
                                <div className="px-3 py-6 text-center text-[12px] text-white/45">{lt("auto.1afb4f8666", "播放队列里还没有歌")}</div>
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

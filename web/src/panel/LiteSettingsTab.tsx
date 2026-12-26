import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlignJustify, Captions, Check, ChevronRight, Languages, Projector, RotateCcw, Search, SlidersHorizontal, Trash2, Type, Volume2, VolumeX, WholeWord, Activity, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { VisualizerBackgroundMode, VisualizerMode } from '@/types';
import { Segmented } from '@/components/modal/settings/kit';
import { VISUALIZER_FRAME_RATE_OPTIONS } from '@/utils/frameRateLimiter';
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
import { clearLyricCache, hasLanHostBridge, hasNativeCappellaAssets, hasRoot, hasUsageAccess, lanConnect, lanDisconnect, lanPushLyrics, lanPushTheme, lanScan, lanSelectPeer, openFolia, openLiveUpdateSettings, openPermission, openUsageAccessSettings, requestIgnoreBatteryOptimization, resetLanStyle, scanQrImage, setFixedWakePlatform, setForceLandscape, setKeepScreenOn, setLanBackground, setLanIntensity, setLanMuted, setLanStyle, setLanTuning, setLanVolume, setLiveUpdateLyricsEnabled, setLockScreenVisualizer, setLyricApiEnabled, setLyricApiMode, setOverlay, setOverlayOpacity, setStatusBarLyricsEnabled, setStatusBarLyricsOptions, setPlaybackGestures, setPref, setRemoteWindow, setRemoteWindowLocked, setRemoteWindowOptions, setSystemBarsVisible, setUiScale, setAutoWakeOnStart, setWallpaperDisplay, setWallpaperTouch, setWallpaperBarHeight, setWallpaperBackgroundMode, setWidgetBackgroundMode, setWallpaperHideSubtitle, setWidgetHideSubtitle, setWidgetSlotStyle, setWallpaperBackgroundEnabled, setWallpaperBackgroundKind, pickWallpaperBackground, clearWallpaperBackground, type LanAccept, type LanPeer, type LanPermissions, type LanTheme } from '../bridge';
import { resolveLiteUiScale, previewLiteUiScale, clearLiteUiScalePreview } from '../app/useLiteUiScale';
import { requestLiteUiScalePreview } from '../app/LiteUiScalePreview';
import LiteFontSettings from './LiteFontSettings';
import LiteAppFilter from './LiteAppFilter';
import LiteAppIconPanel from './LiteAppIconPanel';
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
import LanHostSection from './LanHostSection';
import { useOptimisticSetting } from '../app/useOptimisticSetting';
import { flatThemeFromLocal, lanPlatformLabel, resolveLanAccept, resolveLanPermissions, resolveLanRole } from '../app/lanSync';
import { openSetting, searchSettings, type LiteSettingEntry } from './liteSettingsIndex';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt, ltp } from '../i18n/liteT';
import { localizeLanError } from '../i18n/lanErrorI18n';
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
                        <div className="lite-settings-section-body min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                            {children}
                        </div>
                    </div>
                </div>,
                host(),
            )}
        </>
    );
};

type LiteSwitchRowProps = {
    label: React.ReactNode;
    hint?: React.ReactNode;
    checked: boolean;
    onChange: (next: boolean) => void;
    disabled?: boolean;
    pending?: boolean;
    /** 测试/自动化定位用（写到 data-lite-switch）。 */
    switchKey?: string;
};

// 设置页的滑条开关行：和全站其它设置一样用 Toggle。Toggle 的 aria-labelledby 要自己给，
// PanelRow 不是 settings kit 的 Row，读不到它的 RowNamingContext。
const LiteSwitchRow = ({ label, hint, checked, onChange, disabled = false, pending = false, switchKey }: LiteSwitchRowProps) => {
    const labelId = useId();
    return (
        <PanelRow label={<span id={labelId}>{label}</span>} hint={hint}>
            <span data-lite-switch={switchKey} aria-busy={pending || undefined} className="inline-flex shrink-0">
                <Toggle checked={checked} onChange={onChange} disabled={disabled} labelledBy={labelId} />
            </span>
        </PanelRow>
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
    /*
     * 多端同步（v2）：角色（被控端 / 控制端 / KT 版）、扫描结果、权限、接受开关、配对码都来自 state().lan。
     * 被控端的二维码 / 6 位码 / 客户端由 LanHostSection 在配对区打开时单独轮询 lanHostStatus；
     * 扫描是后台跑的，界面靠 state().lan 刷新——不要自己另存一份「找到了几台」。
     *
     * 可改的设置统一走 useOptimisticSetting：点击即回显，原生回读确认；在途旧轮询不弹回；超时回滚并短提示。
     */
    const lan = model.state.lan;
    const lanRoleConfirmed = resolveLanRole(lan);
    const lanTarget = lanRoleConfirmed === 'host' ? 'host' : lanRoleConfirmed === 'control' ? 'control' : 'device';
    const lanConnected = lanTarget === 'control' && Boolean(lan?.connected);
    const peers: LanPeer[] = lan?.peers ?? [];
    // 旧原生没有 lanHostStatus（= 没有 v2 被控端 / 接受开关 / 设备名）：对应开关禁用，保留旧 target='lan' 路径。
    const hostSupported = hasLanHostBridge();
    const notifyNotApplied = (text: string) => setStatusMessage({ type: 'error', text });

    // 总开关：新原生里 folia.switchOn 与 lan.enabled 同源；旧原生两者都有或只有 folia.switchOn，依次兜底。
    const confirmedSwitch = typeof lan?.enabled === 'boolean' ? lan.enabled : Boolean(model.state.folia?.switchOn);
    const switchOpt = useOptimisticSetting(confirmedSwitch, {
        timeoutMs: 2600,
        onTimeout: () => { notifyNotApplied(lt('link.notApplied', '设置没有生效，已恢复原值')); model.refresh(); },
    });
    const foliaLink = switchOpt.value;

    // 角色（Segmented）：点选后先切到目标角色；原生回读角色后确认；超时回到原角色并提示。
    const targetOpt = useOptimisticSetting(lanTarget, {
        timeoutMs: 4200,
        onTimeout: () => { notifyNotApplied(lt('link.roleNotApplied', '角色没有切换成功，已恢复')); model.refresh(); },
    });
    const roleTarget = targetOpt.value;
    // 控制端控制别人时不能选「每首随机」：随机结果会经样式同步来回覆盖，导致样式一直乱跳。
    const randomVisualizerAllowed = roleTarget !== 'control';

    const [lanCode, setLanCode] = useState('');
    const [lanVolumeDraft, setLanVolumeDraft] = useState(0.6);
    const lanVolumeTouchedAt = useRef(0);
    const lanVolumeTimer = useRef<number | null>(null);
    useEffect(() => {
        if (Date.now() - lanVolumeTouchedAt.current > 1200) setLanVolumeDraft(lan?.volume ?? 0.6);
    }, [lan?.volume]);

    // 控制端：接受开关（默认歌词开 / 主题开 / 样式关）。旧原生不支持这三项，禁用并保留默认值。
    const confirmedAccept = resolveLanAccept(lan);
    const acceptTimeout = () => notifyNotApplied(lt('link.notApplied', '设置没有生效，已恢复原值'));
    const acceptLyricsOpt = useOptimisticSetting(confirmedAccept.lyrics, { timeoutMs: 2600, onTimeout: acceptTimeout });
    const acceptThemeOpt = useOptimisticSetting(confirmedAccept.theme, { timeoutMs: 2600, onTimeout: acceptTimeout });
    const acceptStyleOpt = useOptimisticSetting(confirmedAccept.style, { timeoutMs: 2600, onTimeout: acceptTimeout });
    const acceptDraft: LanAccept = {
        lyrics: acceptLyricsOpt.value,
        theme: acceptThemeOpt.value,
        style: acceptStyleOpt.value,
    };
    const updateAccept = (key: keyof LanAccept, value: boolean) => {
        if (!hostSupported) return;
        const opt = key === 'lyrics' ? acceptLyricsOpt : key === 'theme' ? acceptThemeOpt : acceptStyleOpt;
        opt.set(value);
        setPref(`lan_accept_${key}`, value);
    };

    // 控制端：被控端当前权限（旧原生缺 permissions 时按全开兜底）。
    const controlPermissions = resolveLanPermissions(lan);
    const allowTransport = controlPermissions?.allowTransport !== false;
    const allowVolume = controlPermissions?.allowVolume !== false;
    const allowQueue = controlPermissions?.allowQueue !== false;
    const allowLyrics = controlPermissions?.allowLyrics !== false;
    const allowTheme = controlPermissions?.allowTheme !== false;
    const allowStyle = controlPermissions?.allowStyle !== false;
    const allowPair = controlPermissions?.allowPair !== false;

    // 选中的设备：v2 用 selectedPeerId（乐观选中）；旧原生没有 id / 选择，回到「第一台」的旧行为。
    const hasPeerIds = peers.some(peer => Boolean(peer.id));
    const peerOpt = useOptimisticSetting(hostSupported ? (lan?.selectedPeerId ?? '') : '', {
        timeoutMs: 2400,
        onTimeout: () => { notifyNotApplied(lt('link.peerSelectFailed', '设备没有选中，已恢复')); model.refresh(); },
    });
    const selectedPeerId = hasPeerIds ? peerOpt.value : '';
    const selectedPeer = useMemo<LanPeer | null>(() => {
        if (!peers.length) return null;
        if (hasPeerIds) return peers.find(peer => Boolean(peer.id) && peer.id === selectedPeerId) ?? null;
        return peers[0];
    }, [peers, hasPeerIds, selectedPeerId]);

    // 连接中 / 回写 / 主题覆盖：不是持久设置项，用 pending + 超时收尾，失败/断开/切角色/关总开关时清掉。
    const [connectPending, setConnectPending] = useState(false);
    const connectTimerRef = useRef<number | null>(null);
    const connectErrorBaselineRef = useRef('');
    const [lyricsPushPending, setLyricsPushPending] = useState(false);
    const [themePushPending, setThemePushPending] = useState(false);
    const [themeOverrideLocal, setThemeOverrideLocal] = useState(false);
    const writebackTokenRef = useRef(0);
    const themePushTimerRef = useRef<number | null>(null);
    const themePushTargetRef = useRef<LanTheme | null>(null);
    const themePushErrorBaselineRef = useRef('');
    const lastThemeOverrideRef = useRef<LanTheme | null>(null);
    const lanErrorRef = useRef(lan?.error ?? '');
    lanErrorRef.current = lan?.error ?? '';
    const lanThemeRef = useRef(model.state.lanTheme);
    lanThemeRef.current = model.state.lanTheme;
    /*
     * 被控端样式的参数（动画参数）：拖动时只改本地草稿，松手才发给被控端。
     *
     * 以前滑杆每动一像素就发一条 tuning，对方改完再广播回来，界面又按回传值重画，
     * 两边互相打架，滑杆就「拖不动」。现在拖动期间只更新草稿（面板立刻跟手），
     * 松手（pointerup / keyup）才把攒下的这几次改动一次发出去；回传值对上了就把草稿清掉。
     * 没有 allowStyle 权限时只读：不改草稿、不发命令。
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
        // 换样式/断开/切角色/失去样式权限：草稿作废，免得把上一种样式的参数带到新样式上或越权发送。
        setLanTuningDraft({});
        lanTuningPending.current = {};
        setLanTuningDirty(false);
    }, [lan?.styles?.mode, lanConnected, roleTarget, allowStyle]);
    const flushLanTuning = () => {
        const pending = lanTuningPending.current;
        lanTuningPending.current = {};
        setLanTuningDirty(false);
        if (Object.keys(pending).length === 0) return;
        if (roleTarget !== 'control' || !lanConnected || !allowStyle) return;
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
    }, [lanTuningDirty, lan?.styles?.mode, roleTarget, lanConnected, allowStyle]);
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
        if (lan?.error) return localizeLanError(lan.error);
        if (peers.length > 0) return t('lite.link.peersFound', { count: peers.length });
        return t('lite.link.scanHint');
    })();
    const lanTargetHint = roleTarget === 'host'
        ? t('lite.link.targetHostHint')
        : roleTarget === 'control'
            ? t('lite.link.targetControlHint')
            : t('lite.link.deviceHint');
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
    const [forceLandscapeWallpaper, setForceLandscapeWallpaper] = useState(Boolean(model.state.forceLandscapeWallpaper));

    const applyForceLandscape = (
        enabled: boolean,
        main: boolean,
        overlay: boolean,
        lock: boolean,
        remote: boolean,
        wallpaper: boolean,
    ) => {
        setForceLandscapeState(enabled);
        setForceLandscapeMain(main);
        setForceLandscapeOverlay(overlay);
        setForceLandscapeLock(lock);
        setForceLandscapeRemote(remote);
        setForceLandscapeWallpaper(wallpaper);
        setForceLandscape(enabled, main, overlay, lock, remote, wallpaper);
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
    const [wallpaperEnabled, setWallpaperEnabled] = useState(Boolean(model.state.wallpaperDisplayEnabled));
    const [wallpaperActive, setWallpaperActive] = useState(Boolean(model.state.wallpaperActive));
    const [wallpaperTouch, setWallpaperTouchState] = useState(Boolean(model.state.wallpaperTouchEnabled));
    const [wallpaperBarHeight, setWallpaperBarHeightState] = useState(Number(model.state.wallpaperBarHeight ?? 96));
    const [wallpaperOwnBackgroundEnabled, setWallpaperOwnBackgroundEnabledState] = useState(Boolean(model.state.wallpaperBackgroundEnabled));
    const [wallpaperOwnBackgroundKind, setWallpaperOwnBackgroundKindState] = useState<'image' | 'video'>(model.state.wallpaperBackgroundKind === 'video' ? 'video' : 'image');
    const [wallpaperOwnBackgroundFile, setWallpaperOwnBackgroundFileState] = useState(String(model.state.wallpaperBackgroundFile ?? ''));
    const [wallpaperOwnBackgroundBusy, setWallpaperOwnBackgroundBusy] = useState(false);
    const [wallpaperOwnBackgroundError, setWallpaperOwnBackgroundError] = useState('');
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
    const [liveUpdateEnabled, setLiveUpdateEnabledState] = useState(Boolean(model.state.liveUpdateLyricsEnabled));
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
    const frameRateMemoryKey = 'lite_visualizer_frame_rate_last';
    const rememberFrameRate = (rate: typeof frameRate) => {
        if (rate === 'off') return;
        try {
            window.localStorage.setItem(frameRateMemoryKey, String(rate));
        } catch {
            // 存储不可用时仍然可以正常切换，只是记不住上一档。
        }
    };
    const toggleFrameRateLimit = (enabled: boolean) => {
        if (!enabled) {
            // 关掉限帧前先记住当前档位，下次打开回到这一档，而不是被重置回 60。
            rememberFrameRate(frameRate);
            setFrameRate('off');
            return;
        }
        let restored: typeof frameRate = 60;
        try {
            const saved = Number(window.localStorage.getItem(frameRateMemoryKey));
            const match = VISUALIZER_FRAME_RATE_OPTIONS.find(rate => rate === saved);
            if (match) restored = match;
        } catch {
            // ignore
        }
        setFrameRate(restored);
    };
    const frameRateChoices = useMemo(
        () => VISUALIZER_FRAME_RATE_OPTIONS.map(rate => ({ value: String(rate), label: `${rate} FPS` })),
        [],
    );

    // 原生每次轮询会把它读回来；本地先翻转，开关不等 700ms。
    useEffect(() => setKeepAwake(model.state.keepScreenOn), [model.state.keepScreenOn]);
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
        setForceLandscapeWallpaper(Boolean(model.state.forceLandscapeWallpaper));
    }, [
        model.state.forceLandscape,
        model.state.forceLandscapeMain,
        model.state.forceLandscapeOverlay,
        model.state.forceLandscapeLock,
        model.state.forceLandscapeRemote,
        model.state.forceLandscapeWallpaper,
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
        setWallpaperEnabled(Boolean(model.state.wallpaperDisplayEnabled));
        setWallpaperActive(Boolean(model.state.wallpaperActive));
        setWallpaperTouchState(Boolean(model.state.wallpaperTouchEnabled));
        setWallpaperBarHeightState(Number(model.state.wallpaperBarHeight ?? 96));
        setWallpaperOwnBackgroundEnabledState(Boolean(model.state.wallpaperBackgroundEnabled));
        setWallpaperOwnBackgroundKindState(model.state.wallpaperBackgroundKind === 'video' ? 'video' : 'image');
        setWallpaperOwnBackgroundFileState(String(model.state.wallpaperBackgroundFile ?? ''));
    }, [
        model.state.wallpaperDisplayEnabled,
        model.state.wallpaperActive,
        model.state.wallpaperTouchEnabled,
        model.state.wallpaperBarHeight,
        model.state.wallpaperBackgroundEnabled,
        model.state.wallpaperBackgroundKind,
        model.state.wallpaperBackgroundFile,
    ]);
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
        setLiveUpdateEnabledState(Boolean(model.state.liveUpdateLyricsEnabled));
    }, [model.state.liveUpdateLyricsEnabled]);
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

    // 壁纸显示：打开时若还不是动态壁纸，原生直接拉起系统的动态壁纸预览（点「设为壁纸」即替换）。
    const applyWallpaperDisplay = (enabled: boolean) => {
        setWallpaperEnabled(enabled);
        const ok = setWallpaperDisplay(enabled);
        if (enabled && !ok) setWallpaperActive(false);
    };

    // 壁纸层触摸支持 / 播放条高度：都写进原生 Prefs（SettingsStore 之外的 lite 偏好），
    // 壁纸页轮询 state 时拿到；高度只给壁纸层用，不影响主界面播放条。
    const applyWallpaperTouch = (enabled: boolean) => {
        setWallpaperTouchState(enabled);
        setWallpaperTouch(enabled);
    };
    const applyWallpaperBarHeight = (height: number) => {
        // 和主界面底部胶囊的偏移量同一个取值范围（基线 32px，最高 300px）。
        const next = Math.max(32, Math.min(300, Math.round(height)));
        setWallpaperBarHeightState(next);
        setWallpaperBarHeight(next);
    };

    // 壁纸独立背景：只写壁纸层用的原生 Prefs / 私有文件，不动全局的 background store。
    const applyWallpaperOwnBackground = (enabled: boolean) => {
        if (enabled) setWallpaperBackgroundMode('');
        setWallpaperOwnBackgroundEnabledState(enabled);
        setWallpaperOwnBackgroundError('');
        setWallpaperBackgroundEnabled(enabled);
    };
    const applyWallpaperOwnBackgroundKind = (kind: 'image' | 'video') => {
        setWallpaperOwnBackgroundKindState(kind);
        setWallpaperOwnBackgroundError('');
        setWallpaperBackgroundKind(kind);
        // 换类型时原生会把不匹配的旧文件清掉；本地也先隐藏旧文件名，等重新上传。
        if (wallpaperOwnBackgroundFile && !wallpaperOwnBackgroundFile.startsWith(`${kind}-`)) {
            setWallpaperOwnBackgroundFileState('');
        }
    };
    const uploadWallpaperOwnBackground = async () => {
        if (wallpaperOwnBackgroundBusy) return;
        setWallpaperOwnBackgroundBusy(true);
        setWallpaperOwnBackgroundError('');
        try {
            const asset = await pickWallpaperBackground(wallpaperOwnBackgroundKind);
            if (asset.name) setWallpaperOwnBackgroundFileState(asset.name);
            model.refresh();
        } catch (error) {
            setWallpaperOwnBackgroundError(error instanceof Error ? error.message : '导入失败');
        } finally {
            setWallpaperOwnBackgroundBusy(false);
        }
    };
    const clearWallpaperOwnBackgroundAsset = () => {
        clearWallpaperBackground();
        setWallpaperOwnBackgroundFileState('');
        setWallpaperOwnBackgroundError('');
        model.refresh();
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

    const applyLiveUpdateLyrics = (enabled: boolean) => {
        const ok = setLiveUpdateLyricsEnabled(enabled);
        setLiveUpdateEnabledState(ok ? enabled : Boolean(model.state.liveUpdateLyricsEnabled));
    };

    const requireRootForLyricApi = (): boolean => {
        if (hasRoot()) return true;
        setStatusMessage({
            type: 'error',
            text: lt('root.required', '需要 root 权限才能打开歌词 API'),
            durationMs: 3000,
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
    useEffect(() => {
        if (randomVisualizerAllowed || !randomVisualizerEnabled) return;
        toggleRandomVisualizer(false, { notify: false });
    }, [randomVisualizerAllowed, randomVisualizerEnabled, toggleRandomVisualizer]);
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
            ...(randomVisualizerAllowed ? [{ value: RANDOM_VISUALIZER_CHOICE, label: lt("auto.834fd63c81", "随机") }] : []),
        ],
        [t, modVisualizers, randomVisualizerAllowed],
    );
    const styleModes = useMemo(() => [
        ...VISUALIZER_REGISTRY.map(entry => entry.mode),
        ...(randomVisualizerAllowed ? [RANDOM_VISUALIZER_CHOICE] : []),
    ], [modVisualizers, randomVisualizerAllowed]);
    const stepStyle = (direction: -1 | 1) => {
        const current = randomVisualizerAllowed && randomVisualizerEnabled ? RANDOM_VISUALIZER_CHOICE : visualizerMode;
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

    // 壁纸 / 小部件：可以共用一套和锁屏相同的背景选择，并各自 / 同时隐藏底部字幕层。
    const wallpaperSurfaceBgMode = String(model.state.wallpaperBackgroundMode ?? '');
    const widgetSurfaceBgMode = String(model.state.widgetBackgroundMode ?? '');
    const surfaceBgChoice = wallpaperSurfaceBgMode || widgetSurfaceBgMode;
    const surfaceBgScope = wallpaperSurfaceBgMode && widgetSurfaceBgMode
        ? 'both'
        : wallpaperSurfaceBgMode ? 'wallpaper' : widgetSurfaceBgMode ? 'widget' : 'off';
    const wallpaperHideSubtitle = Boolean(model.state.wallpaperHideSubtitle);
    const widgetHideSubtitle = Boolean(model.state.widgetHideSubtitle);
    const hideSubtitleScope = wallpaperHideSubtitle && widgetHideSubtitle
        ? 'both'
        : wallpaperHideSubtitle ? 'wallpaper' : widgetHideSubtitle ? 'widget' : 'off';

    const applySurfaceBgScope = (scope: string) => {
        const useWallpaper = scope === 'wallpaper' || scope === 'both';
        const useWidget = scope === 'widget' || scope === 'both';
        // 第一次打开时默认选当前锁屏 / 主界面正在用的背景，之后可以再点别的。
        const chosen = surfaceBgChoice || resolvedBackgroundMode;
        setWallpaperBackgroundMode(useWallpaper ? chosen : '');
        setWidgetBackgroundMode(useWidget ? chosen : '');
        if (useWallpaper && wallpaperOwnBackgroundEnabled) {
            setWallpaperBackgroundEnabled(false);
            setWallpaperOwnBackgroundEnabledState(false);
        }
        model.refresh();
    };
    const applySurfaceBgMode = (mode: string) => {
        if (surfaceBgScope === 'wallpaper' || surfaceBgScope === 'both') setWallpaperBackgroundMode(mode);
        if (surfaceBgScope === 'widget' || surfaceBgScope === 'both') setWidgetBackgroundMode(mode);
        if ((surfaceBgScope === 'wallpaper' || surfaceBgScope === 'both') && wallpaperOwnBackgroundEnabled) {
            setWallpaperBackgroundEnabled(false);
            setWallpaperOwnBackgroundEnabledState(false);
        }
        model.refresh();
    };
    const applyHideSubtitleScope = (scope: string) => {
        setWallpaperHideSubtitle(scope === 'wallpaper' || scope === 'both');
        setWidgetHideSubtitle(scope === 'widget' || scope === 'both');
        model.refresh();
    };
    const widgetSlotStyleOptions = useMemo(
        () => styleOptions.filter(option => option.value !== RANDOM_VISUALIZER_CHOICE),
        [styleOptions],
    );
    const applyWidgetSlotStyle = (slot: 1 | 2 | 3, mode: string) => {
        setWidgetSlotStyle(slot, mode);
        model.refresh();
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
    const styleParamsAvailable = (randomVisualizerAllowed && randomVisualizerEnabled)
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
     * 控制端：把「被控端样式」这套外观行直接当成被控端的控制面板——数据换成被控端的，
     * 选/步进/动画强度/更多设置全部发命令回去。UI 沿用本地样式同一套组件；
     * 没有 allowStyle 权限时整块只读（不打开选择器、不发命令），本机样式也不跟着变。
     */
    const remoteStyles = roleTarget === 'control' && lanConnected && lan?.styles ? lan.styles : null;
    const remoteMode = (remoteStyles?.mode ?? '') as VisualizerMode;
    const remoteStyleBackground = (remoteStyles?.background ?? '') as VisualizerBackgroundMode;
    const remoteModeItems = (remoteStyles?.modes ?? []).filter(item => item.id !== RANDOM_VISUALIZER_CHOICE);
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
     * 参数面板要的是「整套」参数：被控端给的是它当前的完整 tuning，但老模组/新加键可能少项，
     * 所以先铺一层本机的默认值（同一次 read 归一化），再把被控端的值盖上去，面板不会因为缺键崩掉。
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
            if (!allowStyle || !lanConnected) return;
            const values = patch as Record<string, number | boolean | string>;
            if (!Object.keys(values).length) return;
            lanTuningPending.current = { ...lanTuningPending.current, ...values };
            setLanTuningDraft(draft => ({ ...draft, ...values }));
            setLanTuningDirty(true);
        },
        settings: settingsWithAvatarApply,
    } : null;
    const stepRemoteMode = (direction: -1 | 1) => {
        if (!allowStyle || remoteModeItems.length < 2) return;
        const index = remoteModeItems.findIndex(item => item.id === remoteMode);
        const next = remoteModeItems[(index + direction + remoteModeItems.length) % remoteModeItems.length];
        if (next) setLanStyle(next.id);
    };
    const stepRemoteBackground = (direction: -1 | 1) => {
        if (!allowStyle || remoteBackgroundItems.length < 2) return;
        const index = remoteBackgroundItems.findIndex(item => item.id === remoteStyleBackground);
        const next = remoteBackgroundItems[(index + direction + remoteBackgroundItems.length) % remoteBackgroundItems.length];
        if (next) setLanBackground(next.id);
    };
    const cycleRemoteIntensity = () => {
        if (!allowStyle) return;
        const order = ['calm', 'normal', 'chaotic'];
        const next = order[(order.indexOf(remoteIntensity) + 1) % order.length];
        setLanIntensity(next);
    };
    /* ---------------------------------------------------------- 多端同步：乐观动作 / 失败回滚 / pending 清理 */

    const themeFlatMatches = (flat: LanTheme | null | undefined, target: LanTheme): boolean => {
        if (!flat || typeof flat !== 'object') return false;
        const norm = (value: unknown) => String(value ?? '').trim().toLowerCase();
        return norm(flat.accentColor) === norm(target.accentColor)
            && norm(flat.primaryColor) === norm(target.primaryColor)
            && norm(flat.backgroundColor) === norm(target.backgroundColor);
    };
    const clearConnectPending = () => {
        if (connectTimerRef.current !== null) {
            window.clearTimeout(connectTimerRef.current);
            connectTimerRef.current = null;
        }
        setConnectPending(false);
    };
    const clearThemePush = () => {
        if (themePushTimerRef.current !== null) {
            window.clearTimeout(themePushTimerRef.current);
            themePushTimerRef.current = null;
        }
        themePushTargetRef.current = null;
        themePushErrorBaselineRef.current = '';
        setThemePushPending(false);
    };
    const clearWriteback = () => {
        // 令牌 +1：已排队但还没返回的歌词回写回调直接失效（断连/切角色后不再弹提示）。
        writebackTokenRef.current += 1;
        clearThemePush();
        setLyricsPushPending(false);
        setThemeOverrideLocal(false);
        lastThemeOverrideRef.current = null;
    };
    const clearAcceptPending = () => {
        acceptLyricsOpt.clear();
        acceptThemeOpt.clear();
        acceptStyleOpt.clear();
    };

    const selectPeer = (peer: LanPeer) => {
        if (!peer.id || lanConnected) return;
        if (peerOpt.pending && peerOpt.value === peer.id) return;
        peerOpt.set(peer.id);
        lanSelectPeer(peer.id);
        window.setTimeout(() => model.refresh(), 140);
    };
    const startConnect = () => {
        if (!canConnect || connectPending || lanConnected) return;
        connectErrorBaselineRef.current = lan?.error ?? '';
        if (connectTimerRef.current !== null) window.clearTimeout(connectTimerRef.current);
        setConnectPending(true);
        lanConnect(lanCode);
        connectTimerRef.current = window.setTimeout(() => {
            connectTimerRef.current = null;
            setConnectPending(false);
            setStatusMessage({ type: 'error', text: lt('link.connectTimeout', '连接超时，请检查两台设备是否在同一局域网') });
        }, 5000);
    };
    const disconnectLan = () => {
        clearConnectPending();
        clearAcceptPending();
        peerOpt.clear();
        clearWriteback();
        setLanCode('');
        lanDisconnect();
    };
    const confirmThemePush = (target: LanTheme) => {
        if (themePushTimerRef.current !== null) {
            window.clearTimeout(themePushTimerRef.current);
            themePushTimerRef.current = null;
        }
        themePushTargetRef.current = null;
        setThemePushPending(false);
        setThemeOverrideLocal(true);
        lastThemeOverrideRef.current = target;
        setStatusMessage({ type: 'success', text: lt('link.writeThemeDone', '本机主题已覆盖到被控端') });
    };
    const pushLocalLyrics = () => {
        if (roleTarget !== 'control' || !lanConnected || lyricsPushPending) return;
        const token = ++writebackTokenRef.current;
        setLyricsPushPending(true);
        // 先让按钮进入「同步中」，再调用原生（同步返回结果）。
        window.setTimeout(() => {
            if (token !== writebackTokenRef.current) return;
            const raw = lanPushLyrics();
            let ok = false;
            let error = '';
            if (raw) {
                try {
                    const parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
                    ok = parsed.ok === true;
                    error = String(parsed.error ?? '');
                } catch {
                    error = raw.slice(0, 120);
                }
            }
            if (token !== writebackTokenRef.current) return;
            setLyricsPushPending(false);
            if (ok) {
                setStatusMessage({ type: 'success', text: lt('link.writeLyricsDone', '本机歌词已同步到被控端') });
                model.refresh();
                return;
            }
            setStatusMessage({
                type: 'error',
                text: error
                    ? ltp('link.writeLyricsFailed', '同步歌词失败：{{error}}', { error: localizeLanError(error) })
                    : lt('link.writeLyricsUnsupported', '当前原生版本不支持歌词回写'),
            });
        }, 0);
    };
    const pushLocalTheme = () => {
        if (roleTarget !== 'control' || !lanConnected || !allowTheme || themePushPending) return;
        const target = flatThemeFromLocal(model.themeController.localTheme);
        // 被控端当前主题已经等于本机主题：直接确认，不用等回传。
        if (themeFlatMatches(lanThemeRef.current, target)) {
            lanPushTheme(target);
            confirmThemePush(target);
            return;
        }
        themePushTargetRef.current = target;
        themePushErrorBaselineRef.current = lan?.error ?? '';
        setThemePushPending(true);
        lanPushTheme(target);
        if (themePushTimerRef.current !== null) window.clearTimeout(themePushTimerRef.current);
        themePushTimerRef.current = window.setTimeout(() => {
            themePushTimerRef.current = null;
            const sent = themePushTargetRef.current;
            if (!sent) return;
            themePushTargetRef.current = null;
            setThemePushPending(false);
            if (themeFlatMatches(lanThemeRef.current, sent)) {
                setThemeOverrideLocal(true);
                lastThemeOverrideRef.current = sent;
                setStatusMessage({ type: 'success', text: lt('link.writeThemeDone', '本机主题已覆盖到被控端') });
                return;
            }
            setThemeOverrideLocal(false);
            setStatusMessage({ type: 'error', text: lt('link.writeThemeFailed', '主题覆盖没有生效，已恢复') });
        }, 3200);
    };

    // 切角色 / 连接状态变化 / 总开关变化：清掉旧角色与连接相关的 pending，避免过期回滚或误提示。
    const linkStateRef = useRef({ connected: lanConnected, role: roleTarget, folia: foliaLink });
    useEffect(() => {
        const previous = linkStateRef.current;
        const roleChanged = previous.role !== roleTarget;
        const disconnected = previous.connected && !lanConnected;
        const connectedNow = !previous.connected && lanConnected;
        const switchChanged = previous.folia !== foliaLink;
        linkStateRef.current = { connected: lanConnected, role: roleTarget, folia: foliaLink };
        if (!roleChanged && !disconnected && !connectedNow && !switchChanged) return;
        clearAcceptPending();
        peerOpt.clear();
        clearConnectPending();
        clearWriteback();
        setLanCode('');
        if (!foliaLink) targetOpt.clear();
        if (roleChanged || disconnected || switchChanged) {
            setRemoteStylePickerOpen(false);
            setRemoteBackgroundPickerOpen(false);
            setRemoteStyleParamsOpen(false);
        }
        // 仅依赖这 3 个状态；清理函数每次渲染重建但只操作 ref/稳定 setter。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lanConnected, roleTarget, foliaLink]);

    // 连接失败：原生把错误写进 lan.error；和发起时的错误不同才当作这次连接的失败。
    useEffect(() => {
        if (!connectPending) return;
        const error = lan?.error ?? '';
        if (error && error !== connectErrorBaselineRef.current) {
            clearConnectPending();
            setStatusMessage({ type: 'error', text: lt('link.connectFailed', '连接失败'), subtitle: localizeLanError(error) });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lan?.error, connectPending]);

    // 主题回写：被控端回传的主题等于刚推的本机主题 → 确认；被控端恢复/换成别的主题 → 「已覆盖」失效。
    useEffect(() => {
        const target = themePushTargetRef.current;
        const remote = model.state.lanTheme;
        if (target && themeFlatMatches(remote, target)) {
            confirmThemePush(target);
            return;
        }
        if (!target && themeOverrideLocal && lastThemeOverrideRef.current && !themeFlatMatches(remote, lastThemeOverrideRef.current)) {
            setThemeOverrideLocal(false);
            lastThemeOverrideRef.current = null;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [model.state.lanTheme]);

    // 主题覆盖失败：原生写 lan.error（和发起时不同）→ 清 pending、回滚并提示。
    useEffect(() => {
        if (!themePushPending) return;
        const error = lan?.error ?? '';
        if (error && error !== themePushErrorBaselineRef.current) {
            clearThemePush();
            setThemeOverrideLocal(false);
            lastThemeOverrideRef.current = null;
            setStatusMessage({ type: 'error', text: lt('link.writeThemeFailed', '主题覆盖没有生效，已恢复'), subtitle: localizeLanError(error) });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lan?.error, themePushPending]);

    // 权限被关 / 接受主题打开 / 断连 / 切角色：收起主题回写状态。
    useEffect(() => {
        if (allowTheme && !acceptDraft.theme && lanConnected && roleTarget === 'control') return;
        clearThemePush();
        if (themeOverrideLocal || lastThemeOverrideRef.current) {
            setThemeOverrideLocal(false);
            lastThemeOverrideRef.current = null;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allowTheme, acceptDraft.theme, lanConnected, roleTarget]);

    const changeRole = (next: 'host' | 'control' | 'device') => {
        if (next === roleTarget || next === 'host' && !hostSupported) return;
        clearAcceptPending();
        peerOpt.clear();
        clearConnectPending();
        clearWriteback();
        setLanCode('');
        setRemoteStylePickerOpen(false);
        setRemoteBackgroundPickerOpen(false);
        setRemoteStyleParamsOpen(false);
        targetOpt.set(next);
        // 旧原生只认 'lan' / 'device'：控制端发旧值 'lan'；新原生也会把 'lan' 归一成 control。
        setPref('lan_target', next === 'control' && !hostSupported ? 'lan' : next);
    };
    const changeSwitch = (value: boolean) => {
        if (value === foliaLink) return;
        switchOpt.set(value);
        setPref('folia_link', value);
        if (value) return;
        // 关总开关：清掉其它 pending 与临时状态，过期的超时回滚不再提示。
        clearAcceptPending();
        peerOpt.clear();
        clearConnectPending();
        clearWriteback();
        targetOpt.clear();
        setLanCode('');
        setRemoteStylePickerOpen(false);
        setRemoteBackgroundPickerOpen(false);
        setRemoteStyleParamsOpen(false);
    };
    /*
     * 连接按钮门控：有 6 位码就能连；选中的设备已配对（存过 token）可免码直连；
     * 旧原生没有 peer.id / paired，沿用旧行为：扫描出设备后允许直接点连接（由原生决定用 token 还是报缺码）。
     */
    const canConnect = Boolean(lanCode.length === 6 || selectedPeer?.paired || (!hasPeerIds && peers.length > 0));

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
                        value={randomVisualizerAllowed && randomVisualizerEnabled ? RANDOM_VISUALIZER_CHOICE : visualizerMode}
                        options={styleOptions}
                        onSelect={next => {
                            if (next === RANDOM_VISUALIZER_CHOICE && !randomVisualizerAllowed) return;
                            selectLyricStyleChoice(next, mode => changeStyle(mode));
                        }}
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
                    <LiteCollapse open={randomVisualizerAllowed && randomVisualizerEnabled}>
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

            <SettingsSection title={lt('appIcon.title', '桌面图标')}>
                <LiteAppIconPanel model={model} />
            </SettingsSection>

            {/* 多端同步（v2）：默认关；角色决定数据来源与控制方向。
                「被控端」= 本机提供播放/队列/歌词/主题/样式，显示二维码和 6 位配对码；
                「控制端」= 连接另一台设备（电脑或手机），可选接受哪些内容，并按权限改被控端；
                「KT 版」= 同一台手机上的 Folia（妙控窗、专属遥控器原来的用法，保持不动）。 */}
            <SettingsSection title={t('lite.link.title')}>
                <PanelRow label={t('lite.link.switch')} hint={t('lite.link.switchHint')}>
                    {/* 总开关用和其它设置同款的滑动 Toggle，放在 PanelRow 右槽里与下面控件右对齐；乐观回显/回滚仍由 switchOpt 管。 */}
                    <span data-lite-switch="master" aria-busy={switchOpt.pending || undefined} className="inline-flex shrink-0">
                        <Toggle checked={foliaLink} onChange={changeSwitch} />
                    </span>
                </PanelRow>
                <PanelRow
                    label={t('lite.link.target')}
                    hint={!hostSupported ? lt('link.hostNeedsUpdate', '当前原生版本不支持被控端，请更新 Lite') : lanTargetHint}
                >
                    <Segmented
                        value={roleTarget}
                        options={[
                            { value: 'host', label: t('lite.link.host'), disabled: !hostSupported },
                            { value: 'control', label: t('lite.link.control') },
                            { value: 'device', label: t('lite.link.device') },
                        ]}
                        onChange={value => changeRole(value === 'host' ? 'host' : value === 'control' ? 'control' : 'device')}
                    />
                </PanelRow>

                {/* 被控端：配对区打开时挂载 LanHostSection（自动开配对窗 + 轮询 lanHostStatus），
                    离开 / 切角色 / 关弹层时卸载并关配对窗；已配对的控制端不受影响。 */}
                <LiteCollapse open={foliaLink && roleTarget === 'host'}>
                    <LanHostSection model={model} />
                </LiteCollapse>

                {/* 控制端：扫描 / 选设备 / 二维码 / 6 位码兜底、接受开关、权限状态、被控端样式/音量、显式回写。 */}
                <LiteCollapse open={foliaLink && roleTarget === 'control'}>
                    <>
                        <PanelRow label={t('lite.link.network')} hint={lanHint}>
                            <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                {lanConnected ? (lan?.name || lan?.host) : (lan?.scanning ? t('lite.link.scanning') : t('lite.link.unpaired'))}
                            </span>
                            <button
                                type="button"
                                onClick={() => lanScan()}
                                disabled={Boolean(lan?.scanning)}
                                className="ml-2 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] disabled:opacity-50"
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
                        {!lanConnected && (
                            <div className="mx-1 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                {t('lite.link.controlPairHint')}
                            </div>
                        )}
                        {lan?.error && (
                            <div className="mx-1 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-amber-500/90">
                                {localizeLanError(lan.error)}
                            </div>
                        )}
                        {peers.length > 0 && !lanConnected && (
                            <>
                                <PanelRow
                                    label={t('lite.link.devices')}
                                    hint={t('lite.link.peersFound', { count: peers.length })}
                                >
                                    <span className="max-w-[180px] truncate rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                        {selectedPeer ? (selectedPeer.name || selectedPeer.host) : t('lite.link.noDeviceSelected')}
                                    </span>
                                </PanelRow>
                                <div className="mx-1 mb-1 overflow-hidden rounded-xl bg-[var(--st-fill)]">
                                    {peers.map((peer, index) => {
                                        const peerKey = peer.id || (peer.host + ':' + peer.port + ':' + index);
                                        const selected = selectedPeer
                                            ? (peer.id
                                                ? peer.id === selectedPeer.id
                                                : peer.host === selectedPeer.host && peer.port === selectedPeer.port)
                                            : false;
                                        return (
                                            <button
                                                key={peerKey}
                                                type="button"
                                                onClick={() => selectPeer(peer)}
                                                className={'flex w-full items-center gap-2 border-b border-[var(--st-line)] px-3 py-2 text-left last:border-b-0 ' + (selected ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill2)]')}
                                            >
                                                <span className={'grid h-4 w-4 shrink-0 place-items-center rounded-full border ' + (selected ? 'border-[var(--st-accent)] bg-[var(--st-accent)] text-[var(--st-on-accent)]' : 'border-[var(--st-track)] text-transparent')}>
                                                    <Check size={10} />
                                                </span>
                                                <span className="min-w-0 flex-1">
                                                    <span className="block truncate text-[12px] text-[color:var(--st-t1)]">
                                                        {peer.name || peer.host}
                                                    </span>
                                                    <span className="mt-0.5 flex items-center gap-1.5 text-[9px] text-[color:var(--st-t3)]">
                                                        <span>{lanPlatformLabel(peer.platform) || '—'}</span>
                                                        <span>·</span>
                                                        <span>{peer.host + (peer.port ? ':' + peer.port : '')}</span>
                                                    </span>
                                                </span>
                                                <span className={'shrink-0 rounded-md px-1.5 py-0.5 text-[9px] ' + (peer.paired ? 'bg-[var(--st-fill2)] text-[color:var(--st-t1)]' : 'text-[color:var(--st-t3)]')}>
                                                    {peer.paired ? t('lite.link.devicePaired') : t('lite.link.deviceUnpaired')}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                        {!lanConnected && (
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
                                    disabled={!canConnect || connectPending}
                                    onClick={startConnect}
                                    className="ml-2 inline-flex min-w-[64px] items-center justify-center gap-1 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] disabled:opacity-40"
                                >
                                    {connectPending ? lt('link.connecting', '连接中…') : t('lite.link.connect')}
                                </button>
                            </PanelRow>
                        )}
                        {lanConnected && (
                            <PanelRow label={t('lite.link.connected')} hint={t('lite.link.connectedAt', { host: (lan?.host || '') + ':' + (lan?.port || '') })}>
                                <button
                                    type="button"
                                    onClick={disconnectLan}
                                    className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                                >
                                    {t('lite.link.disconnect')}
                                </button>
                            </PanelRow>
                        )}

                        {/* 接受开关：和其它设置同款的滑条 Toggle；原生回读确认，超时回滚并短提示。 */}
                        <PanelRow
                            label={lt('link.acceptTitle', '接受内容')}
                            hint={!hostSupported
                                ? lt('link.acceptNeedsUpdate', '当前原生版本不支持接受开关，请更新 Lite')
                                : lanConnected
                                    ? lt('link.acceptHint', '选择跟随被控端的内容；关闭后使用本机内容')
                                    : lt('link.acceptDisconnected', '连接后可调整接受项')}
                        >
                            <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                {[acceptDraft.lyrics, acceptDraft.theme, acceptDraft.style].filter(Boolean).length}/3
                            </span>
                        </PanelRow>
                        <LiteSwitchRow
                            label={lt('link.acceptLyrics', '接受歌词')}
                            hint={lt('link.acceptLyricsHint', '用被控端当前歌词；关闭后本机自行匹配')}
                            checked={acceptDraft.lyrics}
                            pending={acceptLyricsOpt.pending}
                            disabled={!lanConnected || !hostSupported}
                            onChange={value => updateAccept('lyrics', value)}
                            switchKey="lan-accept-lyrics"
                        />
                        <LiteSwitchRow
                            label={lt('link.acceptTheme', '接受主题')}
                            hint={lt('link.acceptThemeHint', '跟随被控端主题；关闭后使用本机主题')}
                            checked={acceptDraft.theme}
                            pending={acceptThemeOpt.pending}
                            disabled={!lanConnected || !hostSupported}
                            onChange={value => updateAccept('theme', value)}
                            switchKey="lan-accept-theme"
                        />
                        <LiteSwitchRow
                            label={lt('link.acceptStyle', '同步两端样式')}
                            hint={lt('link.acceptStyleHint', '开：两端样式保持一致，本机修改会回写被控端；关：本机样式独立')}
                            checked={acceptDraft.style}
                            pending={acceptStyleOpt.pending}
                            disabled={!lanConnected || !hostSupported}
                            onChange={value => updateAccept('style', value)}
                            switchKey="lan-accept-style"
                        />

                        {/* 被控端权限状态：只读展示远程 permissions，未开启的项在控制端只读。 */}
                        {lanConnected && (
                            <>
                                <PanelRow
                                    label={lt('link.permissionsTitle', '被控端权限')}
                                    hint={lt('link.permissionsControlHint', '被控端当前允许的操作；未开启的项目在这里只读')}
                                >
                                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                                        {[allowTransport, allowVolume, allowQueue, allowLyrics, allowTheme, allowStyle, allowPair].filter(Boolean).length}/7
                                    </span>
                                </PanelRow>
                                {/* 被控端权限只读回显：同款紧凑勾选块（允许=主题色，关闭=灰），不可点击。 */}
                                <div className="mx-1 mb-2 flex flex-wrap gap-1.5 px-2" data-lite-perm-group="readonly" data-lite-perm-view="readonly">
                                    {([
                                        ['allowTransport', lt('link.permTransport', '播放控制'), allowTransport],
                                        ['allowVolume', lt('link.permVolume', '音量'), allowVolume],
                                        ['allowQueue', lt('link.permQueue', '队列'), allowQueue],
                                        ['allowLyrics', lt('link.permLyrics', '歌词回写'), allowLyrics],
                                        ['allowTheme', lt('link.permTheme', '主题覆盖'), allowTheme],
                                        ['allowStyle', lt('link.permStyle', '样式修改'), allowStyle],
                                        ['allowPair', lt('link.permPair', '允许新配对'), allowPair],
                                    ] as Array<[string, string, boolean]>).map(([key, label, allowed]) => (
                                        <span
                                            key={key}
                                            role="checkbox"
                                            aria-checked={allowed}
                                            aria-disabled="true"
                                            data-lite-perm={key}
                                            className={
                                                'rounded-lg px-2.5 py-1.5 text-[11px] '
                                                + (allowed
                                                    ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                    : 'bg-[var(--st-fill)] text-[color:var(--st-t3)] opacity-60')
                                            }
                                        >
                                            {label}
                                        </span>
                                    ))}
                                </div>
                            </>
                        )}

                        {/* 被控端样式：沿用本地样式那一套 ModeStepperRow / 预览 / 参数面板；allowStyle=false 时只读。 */}
                        {lanConnected && remoteStyles && (
                            <>
                                <div className="mx-1 mt-2 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                    {!allowStyle
                                        ? lt('link.styleReadonly', '没有修改被控端样式的权限，当前为只读')
                                        : acceptDraft.style
                                            ? lt('link.styleHintFollow', '修改会同步到被控端；开启「同步两端样式」后两端保持一致')
                                            : lt('link.styleHint', '只改被控端的样式和背景，本机仍用自己的设置')}
                                </div>
                                <LyricPreviewProvider
                                    clock={previewClock}
                                    theme={theme}
                                    isDaylight={false}
                                    look={pictureLook}
                                    background={backgroundConfig}
                                    making={making}
                                >
                                    <div data-ponder="lan-lyric-style" className={allowStyle ? '' : 'pointer-events-none select-none opacity-60'}>
                                        <ModeStepperRow<VisualizerMode>
                                            value={remoteMode}
                                            options={remoteStyleOptions}
                                            onSelect={next => { if (allowStyle) setLanStyle(next); }}
                                            onStep={stepRemoteMode}
                                            renderGlyph={drawLyricStyleChoiceGlyph}
                                            renderPicture={drawLyricStyleChoice}
                                            caption={t('ui.animationMode')}
                                            moreLabel={t('ui.moreSettings')}
                                            onOpenMore={() => { if (allowStyle) setRemoteStyleParamsOpen(open => !open); }}
                                            open={remoteStylePickerOpen}
                                            onOpenChange={next => { if (allowStyle) setRemoteStylePickerOpen(next); }}
                                            aside={(
                                                <QuickControlChip
                                                    label={t(remoteIntensityKey)}
                                                    title={t('ui.animationIntensity') + ': ' + t(remoteIntensityKey)}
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
                                            onSelect={next => { if (allowStyle) setLanBackground(next); }}
                                            onStep={stepRemoteBackground}
                                            renderGlyph={mode => <BackgroundModeGlyph mode={mode} size={18} />}
                                            renderPicture={(mode, state) => <BackgroundPicture mode={mode} {...state} />}
                                            caption={t('options.visualizerBackgroundMode')}
                                            moreLabel={t('ui.moreSettings')}
                                            onOpenMore={() => undefined}
                                            open={remoteBackgroundPickerOpen}
                                            onOpenChange={next => { if (allowStyle) setRemoteBackgroundPickerOpen(next); }}
                                            params={null}
                                        />
                                    </div>
                                </LyricPreviewProvider>
                                <LiteCollapse open={remoteStyleParamsOpen && allowStyle}>
                                    <div className="st-card mt-2 px-3 pb-2">
                                        <div className="flex items-center gap-2 py-2 text-[13px] text-[color:var(--st-t2)]">
                                            <AlignJustify size={14} />
                                            {t('ui.moreSettings')}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (!allowStyle) return;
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
                                            <div className="py-2 text-[11px] leading-4 text-[color:var(--st-t2)]">{lt('link.styleModHint', '模组样式参数要在被控端上调，这里只能换样式和强度')}</div>
                                        ) : remoteStyleEntry?.renderSettingsPanel && remoteStyleParamsProps ? (
                                            remoteStyleEntry.renderSettingsPanel(remoteStyleParamsProps)
                                        ) : (
                                            <div className="py-2 text-[11px] text-[color:var(--st-t2)]">{lt('auto.2f28db05a0', '这个样式没有可调参数')}</div>
                                        )}
                                    </div>
                                </LiteCollapse>
                            </>
                        )}

                        {/* 被控端音量：allowVolume=false 时只读回显。 */}
                        {lanConnected && (
                            <PanelRow
                                label={t('lite.link.volume')}
                                hint={!allowVolume
                                    ? lt('link.volumeNoPermission', '没有调节被控端音量的权限')
                                    : lan?.muted ? t('lite.link.muted') : t('lite.link.volumeValue', { percent: Math.round(lanVolumeDraft * 100) })}
                            >
                                <button
                                    type="button"
                                    disabled={!allowVolume}
                                    aria-label={lan?.muted ? t('lite.link.unmute') : t('lite.link.mute')}
                                    onClick={() => { if (allowVolume) setLanMuted(!lan?.muted); }}
                                    className="mr-1 rounded-lg p-1.5 text-[color:var(--st-t2)] hover:bg-[var(--st-fill)] disabled:opacity-40"
                                >
                                    {lan?.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                                </button>
                                <div className="w-[120px]">
                                    <Slider
                                        value={lanVolumeDraft}
                                        min={0}
                                        max={1}
                                        step={0.01}
                                        disabled={!allowVolume}
                                        onChange={value => {
                                            if (!allowVolume) return;
                                            lanVolumeTouchedAt.current = Date.now();
                                            setLanVolumeDraft(value);
                                            if (lanVolumeTimer.current !== null) window.clearTimeout(lanVolumeTimer.current);
                                            lanVolumeTimer.current = window.setTimeout(() => setLanVolume(value), 220);
                                        }}
                                        format={value => Math.round(value * 100) + '%'}
                                    />
                                </div>
                            </PanelRow>
                        )}

                        {/* 显式回写：只在对应权限开着、且没有接受被控端对应内容时出现，避免自动/显式互相打架。 */}
                        {lanConnected && allowLyrics && !acceptDraft.lyrics && (
                            <PanelRow
                                label={lt('link.writeLyrics', '把本机歌词同步到被控端')}
                                hint={lyricsPushPending
                                    ? lt('link.writeLyricsPending', '同步中…')
                                    : lt('link.writeLyricsHint', '被控端临时显示本机当前歌词')}
                            >
                                <button
                                    type="button"
                                    disabled={lyricsPushPending}
                                    onClick={pushLocalLyrics}
                                    className="min-w-[68px] rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill)] disabled:opacity-50"
                                >
                                    {lyricsPushPending ? lt('link.writeLyricsPending', '同步中…') : lt('link.writeLyricsBtn', '同步歌词')}
                                </button>
                            </PanelRow>
                        )}
                        {lanConnected && allowTheme && !acceptDraft.theme && (
                            <PanelRow
                                label={lt('link.writeTheme', '用本机主题覆盖被控端')}
                                hint={themePushPending
                                    ? lt('link.writeThemePending', '正在覆盖…')
                                    : themeOverrideLocal
                                        ? lt('link.writeThemeOverridden', '本机主题已覆盖到被控端')
                                        : lt('link.writeThemeHint', '被控端以覆盖层显示本机主题，直到恢复本机主题或切换角色')}
                            >
                                <button
                                    type="button"
                                    disabled={themePushPending}
                                    onClick={pushLocalTheme}
                                    className="min-w-[68px] rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)] hover:bg-[var(--st-fill)] disabled:opacity-50"
                                >
                                    {themePushPending ? lt('link.writeThemePendingBtn', '覆盖中…') : lt('link.writeThemeBtn', '覆盖主题')}
                                </button>
                            </PanelRow>
                        )}

                        {!lanConnected && (
                            <div className="mx-1 mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                {t('lite.link.guide')}
                            </div>
                        )}
                    </>
                </LiteCollapse>
                {/* 以下是 KT 版（同一台手机上的 Folia）专属：选被控端/控制端时全部收起；KT 逻辑与文案保持原样。 */}
                <LiteCollapse open={foliaLink && roleTarget === 'device'}>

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
                <LiteCollapse open={remoteWindowEnabled}>
                    <>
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
                                    || (!forceLandscapeOverlay && !forceLandscapeLock && !forceLandscapeRemote && !forceLandscapeWallpaper))
                                : forceLandscapeMain,
                            forceLandscapeOverlay,
                            forceLandscapeLock,
                            forceLandscapeRemote,
                            forceLandscapeWallpaper,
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
                                { key: 'wallpaper', label: lt("auto.88173e68bf", "壁纸"), selected: forceLandscapeWallpaper },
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
                                        item.key === 'wallpaper' ? !item.selected : forceLandscapeWallpaper,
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
                <LiteCollapse open={overlayEnabled}>
                    <>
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
                    label={lt('settings.wallpaperDisplay', '壁纸显示')}
                    hint={wallpaperEnabled
                        ? (wallpaperActive
                            ? lt('settings.wallpaperOnHint', '已把舞台设为动态壁纸：隐藏界面，保留背景与场景')
                            : lt('settings.wallpaperNeedPermission', '需要授予动态壁纸权限'))
                        : (wallpaperActive
                            ? lt('settings.wallpaperDisabledStillActive', '壁纸显示已关；系统壁纸仍是 Folia，可在系统壁纸里换回')
                            : lt('settings.wallpaperOffHint', '把歌词舞台放到桌面，隐藏界面，支持背景与场景'))}
                >
                    <Toggle
                        checked={wallpaperEnabled}
                        onChange={value => applyWallpaperDisplay(value)}
                    />
                </PanelRow>
                <div className={wallpaperEnabled ? 'lite-subsettings' : 'hidden'}>
                {wallpaperEnabled && (
                    wallpaperActive ? (
                        <div className="mb-1 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] leading-4 text-[color:var(--st-t2)]">
                            {lt('settings.wallpaperActiveHint', '已是当前动态壁纸：歌词、主题、背景与场景会跟随设置实时更新。')}
                        </div>
                    ) : (
                        <div className="mb-1 flex items-center justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] leading-4 text-[color:var(--st-t2)]">
                            <span>{lt('settings.wallpaperPermissionHint', '点「去授权」打开系统动态壁纸预览，在预览里点「设为壁纸」即可直接替换当前壁纸。')}</span>
                            <button
                                type="button"
                                onClick={() => openPermission('wallpaper')}
                                className="shrink-0 rounded-lg bg-[var(--st-accent)] px-2 py-1 text-[10px] text-[color:var(--st-on-accent)]"
                            >
                                {lt('settings.wallpaperGrant', '去授权')}
                            </button>
                        </div>
                    )
                )}
                {wallpaperEnabled && (
                    <>
                        <PanelRow
                            label={lt('settings.wallpaperTouch', '触摸支持')}
                            hint={wallpaperTouch
                                ? lt('settings.wallpaperTouchHintOn', '已开启：只响应点击，可在桌面上直接点壁纸里的控件')
                                : lt('settings.wallpaperTouchHintOff', '打开后可点壁纸上的控件：暂停 / 播放、上一首、下一首、切换动画')}
                        >
                            <Toggle
                                checked={wallpaperTouch}
                                onChange={value => applyWallpaperTouch(value)}
                            />
                        </PanelRow>
                        <LiteCollapse open={wallpaperTouch}>
                            <PanelRow
                                label={lt('settings.wallpaperBarHeight', '播放条高度')}
                                hint={ltp('settings.wallpaperBarHeightHint', '距屏幕底部 {{n}} dp，只对壁纸层生效', { n: wallpaperBarHeight })}
                            >
                                <div className="w-[150px]">
                                    <Slider
                                        value={wallpaperBarHeight}
                                        min={32}
                                        max={300}
                                        step={1}
                                        onChange={value => applyWallpaperBarHeight(value)}
                                        format={value => `${Math.round(value)} dp`}
                                    />
                                </div>
                            </PanelRow>
                        </LiteCollapse>
                    </>
                )}
                {wallpaperEnabled && (
                    <>
                        <PanelRow
                            label={lt('settings.wallpaperOwnBackground', '独立壁纸背景')}
                            hint={wallpaperOwnBackgroundEnabled
                                ? lt('settings.wallpaperOwnBackgroundHintOn', '壁纸单独用下面的图片 / 视频作背景，不改全局背景；没有歌词时也保留')
                                : lt('settings.wallpaperOwnBackgroundHintOff', '关闭：壁纸跟随全局的背景设置')}
                        >
                            <Toggle
                                checked={wallpaperOwnBackgroundEnabled}
                                onChange={value => applyWallpaperOwnBackground(value)}
                            />
                        </PanelRow>
                        <LiteCollapse open={wallpaperOwnBackgroundEnabled}>
                            <div className="mb-2 rounded-xl bg-[var(--st-fill)] px-3 py-2.5">
                                <div className="flex items-center justify-between gap-3">
                                    <span className="text-[11px] text-[color:var(--st-t2)]">{lt('settings.wallpaperOwnBackgroundKind', '背景类型')}</span>
                                    <Segmented
                                        value={wallpaperOwnBackgroundKind}
                                        options={[
                                            { value: 'image', label: lt('settings.wallpaperOwnBackgroundImage', '图片') },
                                            { value: 'video', label: lt('settings.wallpaperOwnBackgroundVideo', '视频') },
                                        ]}
                                        onChange={value => applyWallpaperOwnBackgroundKind(value === 'video' ? 'video' : 'image')}
                                    />
                                </div>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        disabled={wallpaperOwnBackgroundBusy}
                                        onClick={() => void uploadWallpaperOwnBackground()}
                                        className="rounded-lg bg-[var(--st-accent)] px-3 py-1.5 text-[11px] text-[color:var(--st-on-accent)] disabled:opacity-50"
                                    >
                                        {wallpaperOwnBackgroundBusy
                                            ? lt('settings.wallpaperOwnBackgroundImporting', '正在导入…')
                                            : wallpaperOwnBackgroundKind === 'video'
                                                ? lt('settings.wallpaperOwnBackgroundUploadVideo', '上传视频')
                                                : lt('settings.wallpaperOwnBackgroundUploadImage', '上传图片')}
                                    </button>
                                    {wallpaperOwnBackgroundFile ? (
                                        <>
                                            <span className="min-w-0 flex-1 truncate text-[10px] text-[color:var(--st-t2)]" title={wallpaperOwnBackgroundFile}>{wallpaperOwnBackgroundFile}</span>
                                            <button
                                                type="button"
                                                onClick={() => clearWallpaperOwnBackgroundAsset()}
                                                className="rounded-lg px-2 py-1.5 text-[11px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill2)]"
                                            >{lt('auto.7b15e5e8e7', '清除')}</button>
                                        </>
                                    ) : (
                                        <span className="text-[10px] text-[color:var(--st-t3)]">{lt('settings.wallpaperOwnBackgroundEmpty', '还没上传：选一张图片 / 一段视频')}</span>
                                    )}
                                </div>
                                {wallpaperOwnBackgroundError && (
                                    <div className="mt-1.5 text-[10px] text-[color:var(--st-t2)]">{wallpaperOwnBackgroundError}</div>
                                )}
                                <div className="mt-2 text-[10px] leading-4 text-[color:var(--st-t3)]">{lt('settings.wallpaperOwnBackgroundOnlyWallpaper', '只作用于壁纸层。图片按铺满裁切；视频静音循环播放。')}</div>
                            </div>
                        </LiteCollapse>
                    </>
                )}
                </div>
                <PanelRow
                    label={lt('settings.widgetFixedSlots', '固定样式小部件（1 / 2 / 3 号）')}
                    hint={lt('settings.widgetFixedSlotsHint', '先在这里给 1、2、3 号小部件选好各自锁定的歌词样式，再到桌面添加对应编号的小部件；「跟随」小部件保持跟随当前样式')}
                >
                    <div className="flex flex-col gap-2">
                        {([1, 2, 3] as const).map(slot => {
                            const current = String((
                                slot === 1
                                    ? model.state.widgetSlot1Style
                                    : slot === 2
                                        ? model.state.widgetSlot2Style
                                        : model.state.widgetSlot3Style
                            ) || 'classic');
                            return (
                                <div key={slot} className="flex items-center gap-2">
                                    <span className="w-8 shrink-0 text-[11px] text-[color:var(--st-t2)]">{slot} 号</span>
                                    <div className="w-[170px]">
                                        <Select
                                            value={current}
                                            options={widgetSlotStyleOptions}
                                            onChange={value => applyWidgetSlotStyle(slot, value)}
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </PanelRow>
                <PanelRow
                    label={lt('settings.surfaceBackground', '壁纸 / 小部件背景')}
                    hint={surfaceBgScope === 'off'
                        ? lt('settings.surfaceBackgroundHintOff', '跟随全局背景（锁屏用的也是这一套）。可单独给壁纸、小部件或两者选一个背景')
                        : lt('settings.surfaceBackgroundHintOn', '单独应用于所选表面，不改全局和锁屏的背景')}
                >
                    <Segmented
                        value={surfaceBgScope}
                        options={[
                            { value: 'off', label: lt('settings.surfaceBackgroundFollow', '跟随全局') },
                            { value: 'wallpaper', label: lt('settings.surfaceBackgroundWallpaper', '壁纸') },
                            { value: 'widget', label: lt('settings.surfaceBackgroundWidget', '小部件') },
                            { value: 'both', label: lt('settings.surfaceBackgroundBoth', '两者') },
                        ]}
                        onChange={value => applySurfaceBgScope(value)}
                    />
                </PanelRow>
                {surfaceBgScope !== 'off' && (
                    <div className="mb-2 rounded-xl bg-[var(--st-fill)] px-3 py-2.5">
                        <div className="mb-2 text-[11px] text-[color:var(--st-t2)]">
                            {lt('settings.surfaceBackgroundChoose', '选择背景（和锁屏同一套）')}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {backgroundOptions.map(option => {
                                const selected = option.value === surfaceBgChoice;
                                return (
                                    <button
                                        key={option.value}
                                        type="button"
                                        onClick={() => applySurfaceBgMode(option.value)}
                                        className={`rounded-lg px-2.5 py-1.5 text-[11px] transition-colors ${
                                            selected
                                                ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                : 'bg-[var(--st-fill2)] text-[color:var(--st-t2)]'
                                        }`}
                                    >
                                        {option.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
                <PanelRow
                    label={lt('settings.surfaceHideSubtitle', '隐藏字幕层')}
                    hint={lt('settings.surfaceHideSubtitleHint', '选择在壁纸 / 小部件上隐藏底部字幕（翻译）层；两者可都选')}
                >
                    <Segmented
                        value={hideSubtitleScope}
                        options={[
                            { value: 'off', label: lt('settings.surfaceHideSubtitleOff', '不隐藏') },
                            { value: 'wallpaper', label: lt('settings.surfaceBackgroundWallpaper2', '壁纸') },
                            { value: 'widget', label: lt('settings.surfaceBackgroundWidget2', '小部件') },
                            { value: 'both', label: lt('settings.surfaceBackgroundBoth2', '两者') },
                        ]}
                        onChange={value => applyHideSubtitleScope(value)}
                    />
                </PanelRow>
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
                    label={lt('settings.liveUpdateLyrics', 'Live Update 歌词通知')}
                    hint={liveUpdateEnabled
                        ? lt('settings.liveUpdateLyricsOnHint', '正在通知栏/锁屏实时更新当前分词')
                        : lt('settings.liveUpdateLyricsHint', '在通知栏和锁屏实时显示当前分词，推送更快；Android 16+ 可显示为实况更新')}
                >
                    <Toggle
                        checked={liveUpdateEnabled}
                        onChange={applyLiveUpdateLyrics}
                    />
                </PanelRow>
                <LiteCollapse open={liveUpdateEnabled}>
                    <div className="mb-1 flex items-center justify-between gap-3 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
                        <span>{lt('settings.liveUpdateLyricsSettingsHint', 'Android 16+ 可在系统设置里允许实况更新提升；低版本显示普通常驻通知')}</span>
                        <button
                            type="button"
                            className="shrink-0 rounded-lg px-2 py-1 text-[color:var(--st-t1)] hover:bg-black/10"
                            onClick={() => openLiveUpdateSettings()}
                        >
                            {lt('settings.liveUpdateLyricsSettingsAction', '去设置')}
                        </button>
                    </div>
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
                <LiteCollapse open={lyricApiEnabled}>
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
                </LiteCollapse>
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
                <LiteSwitchRow
                    label={lt("auto.0eec16c845", "限帧")}
                    hint={lt("auto.e26e0704fd", "整套界面一起降帧，更省电、少发热")}
                    checked={frameRateLimited}
                    onChange={toggleFrameRateLimit}
                    switchKey="fps-limit"
                />
                <LiteCollapse open={frameRateLimited}>
                    <PanelRow label={lt("auto.dc812f3998", "帧率上限")} hint={`${frameRate} FPS`}>
                        <Segmented
                            value={String(frameRate)}
                            options={frameRateChoices}
                            onChange={value => {
                                const next = VISUALIZER_FRAME_RATE_OPTIONS.find(rate => String(rate) === value);
                                if (next) {
                                    rememberFrameRate(next);
                                    setFrameRate(next);
                                }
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

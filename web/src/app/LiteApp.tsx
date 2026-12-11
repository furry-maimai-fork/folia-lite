import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBottomLayoutTracking } from '@/hooks/useBottomLayoutTracking';
import { useSleepTimer } from '@/hooks/useSleepTimer';
import { resolveTextOnAccent } from '@/components/app/presentation/buildAppStyle';
import { selectSleepTimerSnapshot, useSleepTimerStore } from '@/stores/useSleepTimerStore';
import { control, checkForUpdate, exitLockScreen, ignoreUpdate, notifySettingsChanged, reloadOverlay, setFrameRate } from '../bridge';
import { subscribeLiteModSettings } from './liteModSettings';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { useVideoLayerSettingsStore } from '@/stores/useVideoLayerSettingsStore';
import { useLiteModel } from './useLiteModel';
import { publishLiteModLive, clearLiteModLive } from './liteMods';
import { useLiteRandomVisualizerMode } from './useLiteRandomVisualizerMode';
import { useLiteUiScale } from './useLiteUiScale';
import { useFoliaSync } from './useFoliaSync';
import { useLiteBeatFx } from './useLiteBeatFx';
import { installAndroidBack, useAndroidBack } from './androidBack';
import { setSpectrumLink } from './spectrum';
import { usePlayerBottomBarPositioningEntry } from '@/hooks/usePlayerBottomBarPositioningEntry';
import { useLiteAssets } from './useLiteAssets';
import { useLiteVideoBackground } from './liteVideoBackground';
import LitePermissionGate from './LitePermissionGate';
import LiteStatusToast from './LiteStatusToast';
import LiteUpdateDialog from './LiteUpdateDialog';
import LiteRemotePage from '../pages/LiteRemotePage';
import ThemeQuickEditorHost from '@/components/panelTab/ThemeQuickEditor';
import LiteWallPage from '../pages/LiteWallPage';
import LitePlayerPage from '../pages/LitePlayerPage';
import LiteLyricMatch from '../panel/LiteLyricMatch';

// src/app/LiteApp.tsx
// 精简版的整页外壳：只有原版的两页——电台墙（lattice）和播放页（player）。
// 页面里的东西全部来自 folia-major，这里只负责：轮询原生桥、把视图写回原版 store、在墙上打开播放页。

type Page = 'wall' | 'player';

const START_PAGE: Page = new URLSearchParams(window.location.search).get('page') === 'stage' ? 'player' : 'wall';
const LOCK_MODE = new URLSearchParams(window.location.search).get('lock') === '1';
const REMOTE_MODE = new URLSearchParams(window.location.search).get('page') === 'remote';
const MATCH_ONLY = new URLSearchParams(window.location.search).get('match') === '1';

const readPageFromUrl = (): Page => (
    new URLSearchParams(window.location.search).get('page') === 'stage' ? 'player' : 'wall'
);

export default function LiteApp() {
    const model = useLiteModel();
    // 模组「操作台」开在设置面板那一层，那里没有舞台 props；这里从应用外壳发布一份
    // 「当前这首歌」的活数据，模组调 folium.playback.getState() / folium.lyrics.getLines()
    // 才能拿到正在播放的歌曲、进度和歌词（以前只挂在舞台上，打开面板时舞台不在就拿到空）。
    const liveModelRef = useRef(model);
    liveModelRef.current = model;
    useEffect(() => {
        const songOf = () => {
            const song = liveModelRef.current.song;
            if (!song) return null;
            return {
                id: song.id ?? null,
                title: (song as unknown as { name?: string }).name ?? '',
                artist: ((song as unknown as { artists?: Array<{ name?: string }> }).artists ?? [])
                    .map(item => item?.name ?? '')
                    .filter(Boolean)
                    .join(' / '),
                album: (song as unknown as { album?: { name?: string } }).album?.name ?? '',
            };
        };
        const live = {
            get lines() { return liveModelRef.current.lines; },
            get song() { return songOf(); },
            get lyricTime() { return { get: () => liveModelRef.current.lyricTime.get() }; },
            getDuration: () => liveModelRef.current.duration ?? 0,
            isPaused: () => liveModelRef.current.playerState !== 'PLAYING',
        };
        publishLiteModLive(live as never);
        return () => clearLiteModLive(live as never);
    }, []);
    const [page, setPage] = useState<Page>(START_PAGE);
    installAndroidBack();
    useAndroidBack(page === 'player', () => setPage('wall'));
    const promptedUpdateRef = useRef('');
    const [updateDialog, setUpdateDialog] = useState<string | null>(null);

    // 原生启动时已经查过一次；这里再触发一次是为了页面先画出来、状态桥就绪。
    useEffect(() => {
        checkForUpdate(false);
    }, []);

    // 启动时有新版本就自动弹一次；同一版本点「稍后」后本次运行不再弹。
    useEffect(() => {
        const version = model.state.latestVersion;
        if (!model.state.updateAvailable || !version) return;
        if (model.state.ignoredUpdateVersion === version) return;
        if (promptedUpdateRef.current === version) return;
        promptedUpdateRef.current = version;
        setUpdateDialog(version);
    }, [model.state.updateAvailable, model.state.latestVersion, model.state.ignoredUpdateVersion]);

    const dismissUpdate = () => setUpdateDialog(null);
    const ignoreCurrentUpdate = () => {
        const version = updateDialog;
        if (version) ignoreUpdate(version);
        setUpdateDialog(null);
        model.refresh();
    };

    // 主界面改歌词样式/参数后，悬浮窗 WebView 重新加载一次，保证新效果和参数生效。
    useEffect(() => {
        let timer: number | undefined;
        const trigger = () => {
            if (!model.state.overlayEnabled) return;
            if (timer !== undefined) window.clearTimeout(timer);
            timer = window.setTimeout(() => reloadOverlay(), 350);
        };
        const unsubscribe = [
            useVisualizerSettingsStore.subscribe(trigger),
            useTypographySettingsStore.subscribe(trigger),
            useVisualizerAssetStore.subscribe(trigger),
            useThemeSettingsStore.subscribe(trigger),
            useVideoLayerSettingsStore.subscribe(trigger),
        ];
        return () => {
            if (timer !== undefined) window.clearTimeout(timer);
            unsubscribe.forEach(fn => fn());
        };
    }, [model.state.overlayEnabled]);

    // 原版这些图片资源由 useAppPreferences 恢复；Lite 补一份最小版本，否则上传按钮永远灰着。
    useLiteAssets();
    useLiteVideoBackground();
    useLiteUiScale(REMOTE_MODE ? 1 : model.state.uiScale);

    useEffect(() => {
        if (LOCK_MODE) {
            usePlayerChromeSettingsStore.setState({ playerCapsuleIsland: [] });
        }
    }, []);
    const randomEnabled = useVisualizerSettingsStore(state => state.randomVisualizerModePerSong);
    const randomModes = useVisualizerSettingsStore(state => state.randomVisualizerModes);
    const visualizerMode = useVisualizerSettingsStore(state => state.visualizerMode);
    const frameRate = useVisualizerSettingsStore(state => state.visualizerFrameRate);
    const setVisualizerMode = useVisualizerSettingsStore(state => state.handleSetVisualizerMode);
    // 帧率上限对每个 WebView 都生效：主界面改完广播给悬浮窗/妙控窗/锁屏。
    useEffect(() => {
        setFrameRate(String(frameRate));
    }, [frameRate]);
    // 模组设置：本页已挂载的模组由 subscribeLiteModSettings 就地重建；其它 WebView 收不到
    // Android WebView 的 storage 事件，保存后让原生广播一次，它们重读 localStorage。
    useEffect(() => {
        let timer: number | undefined;
        const stop = subscribeLiteModSettings(() => {
            if (timer !== undefined) window.clearTimeout(timer);
            timer = window.setTimeout(() => notifySettingsChanged(), 200);
        });
        return () => {
            stop();
            if (timer !== undefined) window.clearTimeout(timer);
        };
    }, []);
    useLiteRandomVisualizerMode({
        currentSong: model.song,
        enabled: randomEnabled,
        visualizerMode,
        modes: randomModes,
        setVisualizerMode,
    });

    // 睡眠定时：到点让原生暂停当前播放（外部播放器不能退出 App，只能暂停）。
    const sleepTimer = useSleepTimerStore(useShallow(selectSleepTimerSnapshot));
    useSleepTimer({
        enabled: sleepTimer.sleepTimerEnabled,
        hours: sleepTimer.sleepTimerHours,
        minutes: sleepTimer.sleepTimerMinutes,
        onExpireFallback: () => control('pause'),
    });

    // 底部胶囊/面板按窗口宽度在紧凑档和桌面档之间切，原版靠这个 hook 写进 store。
    useBottomLayoutTracking();
    // 原版组件读自己的 store：这里把桥的数据同步进去，并把当前视图写对。
    useFoliaSync(model, page === 'player' ? 'player' : 'lattice', LOCK_MODE);
    // 智能动感：每帧向原生要两个包络值（时钟与数据都在 Kotlin，见 media/BeatClock.kt）。
    useLiteBeatFx(model);

    // 频谱源跟随 Folia 联动：专属模式一开就把假的本地频谱停掉、改读 Folia DSP 旁路，
    // 断开后恢复用户原来保存的本地源。只在 exclusive 翻转时触发，setSpectrumLink 内部自带去重。
    const foliaExclusive = model.state.folia?.exclusive ?? false;
    useEffect(() => {
        setSpectrumLink(foliaExclusive);
    }, [foliaExclusive]);

    // 原版歌词匹配窗口的预览读这个全局时钟；Lite 也要挂上，预览才会停在当前播放位置。
    useEffect(() => {
        (window as any).__folia_current_time = model.currentTime;
    }, [model.currentTime]);

    // 进播放页压一条历史记录，播放页的返回和 Android 返回键都能回到电台墙。
    const navigate = (next: Page, replace = false) => {
        setPage(next);
        const query = new URLSearchParams(window.location.search);
        query.set('page', next === 'player' ? 'stage' : 'wall');
        const url = `${window.location.pathname}?${query.toString()}`;
        if (replace) window.history.replaceState({ foliaPage: next }, '', url);
        else window.history.pushState({ foliaPage: next }, '', url);
    };
    usePlayerBottomBarPositioningEntry(() => navigate('player'));

    const backToWall = () => {
        if (LOCK_MODE) {
            exitLockScreen();
            return;
        }
        const state = window.history.state as { foliaPage?: Page } | null;
        if (state?.foliaPage === 'player') window.history.back();
        else navigate('wall', true);
    };

    useEffect(() => {
        const onPop = () => setPage(readPageFromUrl());
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    // 设置里选了「启动直接进入歌词动画」：原生打开的是 ?page=stage。给 WebView 补一条电台墙的
    // 历史记录，播放页的返回和 Android 返回键都能回到墙，不会一按就退到后台。
    useEffect(() => {
        if (START_PAGE !== 'player' || LOCK_MODE) return;
        const query = new URLSearchParams(window.location.search);
        const playerUrl = `${window.location.pathname}?${query.toString()}`;
        query.set('page', 'wall');
        const wallUrl = `${window.location.pathname}?${query.toString()}`;
        window.history.replaceState({ foliaPage: 'wall' }, '', wallUrl);
        window.history.pushState({ foliaPage: 'player' }, '', playerUrl);
    }, []);

    // 原生 onResume 会调它：从系统授权页回来时立刻重读状态，不等下一次 700ms 轮询。
    useEffect(() => {
        const refresh = () => model.refresh();
        (window as unknown as { __foliaResume?: () => void }).__foliaResume = refresh;
        return () => {
            delete (window as unknown as { __foliaResume?: () => void }).__foliaResume;
        };
    }, [model.refresh]);

    const themeStyle = useMemo<CSSProperties>(() => ({
        '--bg-color': model.theme.backgroundColor,
        '--text-primary': model.theme.primaryColor,
        '--text-secondary': model.theme.secondaryColor,
        '--text-accent': model.theme.accentColor,
        '--text-on-accent': resolveTextOnAccent(model.theme.accentColor, model.theme.backgroundColor, model.theme.primaryColor),
    }) as CSSProperties, [model.theme]);

    // 胶囊槽位不再支持长按/右键换按钮：在根节点截住 pointerdown 和 contextmenu，
    // 原版槽位按钮收不到按下就不会起 500ms 的长按计时器；click 是另一个事件，仍然照常切歌。
    const blockSlotLongPress = (event: ReactPointerEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest?.('[data-ponder-slot]')) {
            event.stopPropagation();
        }
    };
    const blockSlotContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
        const target = event.target as HTMLElement | null;
        if (target?.closest?.('[data-ponder-slot]')) {
            event.preventDefault();
            event.stopPropagation();
        }
    };

    if (REMOTE_MODE) {
        return <LiteRemotePage model={model} />;
    }

    if (MATCH_ONLY) {
        return <LiteLyricMatch model={model} onClose={() => {}} />;
    }

    return (
        <div
            className={`lite-app fixed inset-0 overflow-hidden font-sans${LOCK_MODE ? ' lite-lock-app' : ''}`}
            style={{
                ...themeStyle,
                backgroundColor: 'var(--bg-color)',
                color: 'var(--text-primary)',
            }}
            onPointerDownCapture={blockSlotLongPress}
            onContextMenuCapture={blockSlotContextMenu}
        >
            {!model.state.notificationAccess ? (
                <LitePermissionGate theme={model.theme} onRecheck={model.refresh} />
            ) : page === 'wall' ? (
                <LiteWallPage model={model} onOpenPlayer={() => navigate('player')} />
            ) : (
                <LitePlayerPage model={model} onBackToWall={backToWall} lockMode={LOCK_MODE} />
            )}
            {updateDialog && (
                <LiteUpdateDialog
                    version={updateDialog}
                    url={model.state.updateUrl ?? ''}
                    onLater={dismissUpdate}
                    onIgnore={ignoreCurrentUpdate}
                />
            )}
            <ThemeQuickEditorHost
                onSaveAiTheme={model.themeController.saveAiTheme}
                onSaveCustomTheme={model.themeController.saveCustomTheme}
            />
            <LiteStatusToast />
        </div>
    );
}

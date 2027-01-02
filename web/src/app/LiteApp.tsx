import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { useBottomLayoutTracking } from '@/hooks/useBottomLayoutTracking';
import { useSleepTimer } from '@/hooks/useSleepTimer';
import { resolveTextOnAccent } from '@/components/app/presentation/buildAppStyle';
import { selectSleepTimerSnapshot, useSleepTimerStore } from '@/stores/useSleepTimerStore';
import { control, checkForUpdate, exitApp, exitLockScreen, ignoreUpdate, notifySettingsChanged, reloadOverlay, setFrameRate } from '../bridge';
import { subscribeLiteModSettings } from './liteModSettings';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { usePlayerChromeSettingsStore } from '@/stores/usePlayerChromeSettingsStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { useVideoLayerSettingsStore } from '@/stores/useVideoLayerSettingsStore';
import { useLiteModel } from './useLiteModel';
import { resolveLanRole } from './lanSync';
import { publishLiteModLive, clearLiteModLive } from './liteMods';
import { useLiteRandomVisualizerMode } from './useLiteRandomVisualizerMode';
import { useLiteUiScale } from './useLiteUiScale';
import { useFoliaSync } from './useFoliaSync';
import { useLiteFx } from './useLiteFx';
import { installAndroidBack, useAndroidBack } from './androidBack';
import { setSpectrumLink } from './spectrum';
import { usePlayerBottomBarPositioningEntry } from '@/hooks/usePlayerBottomBarPositioningEntry';
import { useLiteAssets } from './useLiteAssets';
import { useLiteVideoBackground } from './liteVideoBackground';
import LitePermissionGate from './LitePermissionGate';
import LiteStatusToast from './LiteStatusToast';
import { LiteAiLyricStartupWarning } from './LiteAiLyricWarning';
import { useLiteNoTrackBanner } from './useLiteNoTrackBanner';
import LiteLyricFilterHost from '../panel/LiteLyricFilterHost';
import { useLiteLyricFilterSync } from './useLiteLyricFilterSync';
import LiteUpdateDialog from './LiteUpdateDialog';
import LiteRemotePage from '../pages/LiteRemotePage';
import LiteThemeEditorHost from '../panel/LiteThemeEditorHost';
import LitePlayerPage from '../pages/LitePlayerPage';
import LiteLyricMatch from '../panel/LiteLyricMatch';
import LiteFiaEditorHost from './LiteFiaEditorHost';

// src/app/LiteApp.tsx
// 精简版的整页外壳：只有原版的两页——电台墙（lattice）和播放页（player）。
// 页面里的东西全部来自 folia-major，这里只负责：轮询原生桥、把视图写回原版 store、在墙上打开播放页。

const LOCK_MODE = new URLSearchParams(window.location.search).get('lock') === '1';
const REMOTE_MODE = new URLSearchParams(window.location.search).get('page') === 'remote';
const MATCH_ONLY = new URLSearchParams(window.location.search).get('match') === '1';


export default function LiteApp() {
    // 必须在 useLiteModel 之前：StyleSync 的挂载同步会立刻应用 cappella tuning，
    // 它的「自定义表情包」守卫要求 storedCappellaEmojiPack 已由原生资产填上占位。
    useLiteAssets();
    const model = useLiteModel();
    // lt() 是普通函数，不订阅 i18n；语言一变就整棵树重画一次，所有扫出来的文案也跟着换。
    const { i18n } = useTranslation();
    const [, forceLanguageRender] = useState(0);
    useEffect(() => {
        const handler = () => forceLanguageRender(value => value + 1);
        i18n.on('languageChanged', handler);
        return () => i18n.off('languageChanged', handler);
    }, [i18n]);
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
    installAndroidBack();
    // 没有电台墙了：返回键就是退出（锁屏模式下退出锁屏）。
    useAndroidBack(true, () => {
        if (LOCK_MODE) {
            exitLockScreen();
            return;
        }
        exitApp();
    });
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
            // reloadOverlay 的原生实现会按开关分别重载悬浮窗和壁纸页（同一个舞台参数来源）。
            if (!model.state.overlayEnabled && !model.state.wallpaperDisplayEnabled) return;
            if (timer !== undefined) window.clearTimeout(timer);
            timer = window.setTimeout(() => reloadOverlay(), 350);
        };
        const unsubscribe = [
            // 只换歌词样式不需要重载悬浮窗：原生会广播 __foliaVisualizerModeChanged，
            // 各处就地切换。其它参数（调谐、背景、透明度等）变了才重载。
            useVisualizerSettingsStore.subscribe((state, previous) => {
                const otherChanged = (Object.keys(state) as Array<keyof typeof state>)
                    .some(key => key !== 'visualizerMode' && state[key] !== previous[key]);
                if (!otherChanged) return;
                trigger();
            }),
            useTypographySettingsStore.subscribe(trigger),
            useVisualizerAssetStore.subscribe(trigger),
            useThemeSettingsStore.subscribe(trigger),
            useVideoLayerSettingsStore.subscribe(trigger),
        ];
        return () => {
            if (timer !== undefined) window.clearTimeout(timer);
            unsubscribe.forEach(fn => fn());
        };
    }, [model.state.overlayEnabled, model.state.wallpaperDisplayEnabled]);

    // 原版这些图片资源由 useAppPreferences 恢复；Lite 补一份最小版本，否则上传按钮永远灰着。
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
        controlMode: resolveLanRole(model.state.lan) === 'control',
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
    useFoliaSync(model, 'player', LOCK_MODE);
    // 联动副作用（智能动感 / 频谱源 / 预览时钟）收拢在 useLiteFx，每块显示歌词的 App 都要接。
    useLiteFx(model);

    // 没有接到任何正在播放的音乐时，顶部挂提示卡：10 秒倒计时后自动唤起播放器；点取消只停止自动拉起、
    // 之后不再倒计时，提示卡不能关掉，必须留到读到一首歌为止。
    const hasTrack = Boolean(model.song);
    // SuperLyric / Lyricon 接收模式自己带曲目和播放进度，不再需要通知使用权去读 MediaSession。
    const apiReceiveMode = Boolean(model.state.lyricApiEnabled)
        && (model.state.lyricApiMode === 'recv_superlyric'
            || model.state.lyricApiMode === 'recv_lyricon'
            || model.state.lyricApiMode === 'recv_lyricinfo');
    const apiProvidesSongInfo = apiReceiveMode
        && (model.state.lyricApiMode === 'recv_superlyric' || model.state.lyricApiMode === 'recv_lyricon');
    const permissionBlocked = !model.state.notificationAccess && !apiProvidesSongInfo;
    useLiteNoTrackBanner(
        hasTrack,
        model.playerState === 'PLAYING',
        Boolean(model.state.autoWakeOnStart),
        Boolean(model.state.notificationAccess),
        apiReceiveMode,
    );
    // 歌词过滤规则推给原生：所有界面共用原生过滤后的那一份。
    useLiteLyricFilterSync();

    // 原生 onResume 会调它：从系统授权页回来时立刻重读状态，不等下一次 700ms 轮询。
    // 本页在后台时如果别的页面（壁纸层等）改过设置，原生设置时间轴的 rev 会比本页看到的新：
    // 这时整页重载，让所有 zustand store 都从同一个 SettingsStore 重新读（新的那份时间轴说了算）。
    useEffect(() => {
        const refresh = () => {
            try {
                const native = (window as unknown as { FoliaNative?: { settingsRevision?: () => unknown } }).FoliaNative;
                const current = Number(native?.settingsRevision?.() ?? 0);
                const host = window as unknown as { __foliaSeenSettingsRev?: number };
                const seen = Number(host.__foliaSeenSettingsRev ?? 0);
                if (current > seen) {
                    window.location.reload();
                    return;
                }
                host.__foliaSeenSettingsRev = current;
            } catch (_) {
                // 旧原生没有 settingsRevision 也照常刷新。
            }
            model.refresh();
        };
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
            <LiteFiaEditorHost playable={!permissionBlocked && Boolean(model.state.track)}>
                {permissionBlocked ? (
                    <LitePermissionGate
                        theme={model.theme}
                        onRecheck={model.refresh}
                        packageName={model.state.packageName}
                        notificationAccess={Boolean(model.state.notificationAccess)}
                    />
                ) : (
                    // 电台墙 ↔ 播放页也走淡入淡出：以前两个页面直接互换，点开播放页像闪一下。
                    <AnimatePresence mode="wait" initial={false}>
                        <motion.div
                            key="player"
                            className="absolute inset-0"
                            initial={{ opacity: 0, scale: 0.995 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.995 }}
                            transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                        >
                            <LitePlayerPage model={model} lockMode={LOCK_MODE} />
                        </motion.div>
                    </AnimatePresence>
                )}
            </LiteFiaEditorHost>
            <LiteAiLyricStartupWarning
                enabled={Boolean(model.state.aiLyricMatchEnabled)}
                hidden={permissionBlocked || LOCK_MODE}
            />
            {updateDialog && (
                <LiteUpdateDialog
                    version={updateDialog}
                    url={model.state.updateUrl ?? ''}
                    notes={model.state.updateNotes ?? ''}
                    onLater={dismissUpdate}
                    onIgnore={ignoreCurrentUpdate}
                />
            )}
            <LiteThemeEditorHost
                onSaveAiTheme={model.themeController.saveAiTheme}
                onSaveCustomTheme={model.themeController.saveCustomTheme}
            />
            <LiteStatusToast />
            <LiteLyricFilterHost lyrics={model.sourceLyrics} songTitle={model.song?.name ?? null} />
        </div>
    );
}

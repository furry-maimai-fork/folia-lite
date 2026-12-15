export type TrackData = {
    key: string;
    title: string;
    artist: string;
    album: string;
    duration: number;
    cover?: string;
};

export type KnownMusicApp = { package: string; label: string };

export type QueueData = {
    entries?: Array<{
        key: string;
        title: string;
        artist: string;
        album: string;
        duration: number;
        packageName?: string;
        cover?: string;
    }>;
    cursor?: number;
    error?: string;
};

export type LanPeer = { host: string; port: number; name: string };

/** 电脑上的一个歌词样式/背景选项。 */
export type LanStyleItem = {
    id: string;
    label: string;
    kind: 'builtin' | 'mod';
    /** 内置样式有没有可调参数（模组样式没有，参数在它自己的面板里）。 */
    tunable?: boolean;
    tuningCount?: number;
};

/** 电脑上全部可选的歌词样式/背景，以及当前选中项（模组从 folium.visualizer 读出）。 */
export type LanStyles = {
    mode: string;
    modes: LanStyleItem[];
    background: string;
    backgrounds: LanStyleItem[];
    /** 动画强度：calm / normal / chaotic；老模组没有就是空串。 */
    intensity?: 'calm' | 'normal' | 'chaotic' | '';
    /** 当前样式此刻的参数值（内置样式才有），和电脑「更多设置」里的滑杆一一对应。 */
    tuningValues?: Record<string, number | boolean | string>;
};

/** 局域网联动状态，原生 `StateJson.lanJson()` 原样给过来。 */
export type LanState = {
    /** 联动总开关（关掉后完全不碰局域网）。 */
    enabled: boolean;
    /** `device` = 本机 Folia 妙控窗；`lan` = 同一 Wi-Fi 上的桌面版 Folia。 */
    target: 'device' | 'lan';
    connected: boolean;
    scanning: boolean;
    host: string;
    port: number;
    name: string;
    error: string;
    peers: LanPeer[];
    /** 电脑端能改的样式；老模组/没连上是 null。 */
    styles?: LanStyles | null;
    /** 电脑音量 0..1 和静音（联动设置里的音量条回显）。 */
    volume?: number;
    muted?: boolean;
};

export type StateData = {
    track: TrackData | null;
    previous: TrackData | null;
    queue?: QueueData;
    /**
     * Folia 联动状态。
     *
     * 四个布尔拆开是有意的：界面要能说清「为什么不是专属模式」——
     * 没装 / 自己关了 / 对方关了 / 签名不对，对应四种不同提示。
     */
    folia?: {
        installed: boolean;
        switchOn: boolean;
        foliaSwitchOn: boolean;
        signatureOk: boolean;
        exclusive: boolean;
        version: string;
        label: string;
        error: string;
    };
    playing: boolean;
    buffering?: boolean;
    /**
     * 局域网联动状态：目标（device = 本机妙控窗 / lan = 同一 Wi-Fi 上的电脑）、
     * 连接情况，以及上次扫描到的电脑。
     */
    lan?: LanState;
    position: number;
    speed?: number;
    /**
     * 电脑正在用的主题（电脑版下强制套用）：强调色、关键词高亮色。
     * 老版本模组/没连上时是 null。
     */
    lanTheme?: {
        name?: string;
        accentColor?: string;
        primaryColor?: string;
        secondaryColor?: string;
        backgroundColor?: string;
        isDaylight?: boolean;
        wordColors?: Array<{ word: string; color: string }>;
    } | null;
    /** 队列/播放态的变更序号（原生 `FoliaClient.revision()`）。
     *
     * 轮询里用它判断「队列那一坨要不要重新取」：队列条目带封面 base64，体量很大，
     * 每次都比一遍内容会让手机发烫；序号没变就直接复用上一份对象。
     */
    foliaRev?: number;
    /**
     * 智能动感：开关与「数据是否就绪」在原生；强度由这里读出去交给原版表现层。
     * 开关关着时原生不提供数据，画面完全保持原样。
     */
    smartBeatEnabled?: boolean;
    beatStrength?: number;
    downbeatStrength?: number;
    beatReady?: boolean;
    beatLoading?: boolean;
    /** 没有拍点/鼓点时的可读原因，设置页直接显示。 */
    beatReason?: string;
    notificationAccess: boolean;
    /** 当前安装包名，用来拼通知使用权的 adb 授权命令。 */
    packageName?: string;
    offset: number;
    keepScreenOn: boolean;
    /** 启动直接进播放页（设置项；下一次冷启动由原生读）。 */
    startInPlayer?: boolean;
    /** 进入 App 后自动拉起上一次的播放。 */
    autoWakeOnStart?: boolean;
    systemBarsAlwaysVisible?: boolean;
    lockScreenVisualizer?: boolean;
    uiScale?: number;
    forceLandscape?: boolean;
    forceLandscapeMain?: boolean;
    forceLandscapeOverlay?: boolean;
    forceLandscapeLock?: boolean;
    forceLandscapeRemote?: boolean;
    aiLyricMatchEnabled?: boolean;
    aiLyricPackages?: string;
    remoteWindowEnabled?: boolean;
    remoteWindowOpacity?: number;
    remoteWindowColor?: string;
    remoteWindowScale?: number;
    remoteWindowScalePortrait?: number;
    remoteWindowScaleLandscape?: number;
    remoteWindowBackground?: string;
    remoteExpandCover?: boolean;
    remoteTextShade?: boolean;
    remoteLyricPairs?: number;
    remoteWindowLocked?: boolean;
    remoteLyricRows?: string;
    remoteNextLineMode?: string;
    knownMusicApps?: KnownMusicApp[];
    lastMusicPackage?: string;
    fixedWakeEnabled?: boolean;
    fixedWakePackage?: string;
    updateChecking?: boolean;
    updateAvailable?: boolean;
    latestVersion?: string;
    updateUrl?: string;
    updateError?: string;
    ignoredUpdateVersion?: string;
    overlayEnabled?: boolean;
    overlayAllApps?: boolean;
    overlayOpacity?: number;
    statusBarLyricsEnabled?: boolean;
    statusBarLyricsBackgroundOpacity?: number;
    statusBarLyricsWidth?: number;
    statusBarLyricsOffsetX?: number;
    statusBarLyricsFill?: boolean;
    statusBarLyricsAvoidWidth?: number;
    statusBarLyricsAvoidOffsetX?: number;
    statusBarLyricsFontSize?: number;
    statusBarLyricsMode?: 'statusbar' | 'floating';
    statusBarLyricsLocked?: boolean;
    overlayRunning?: boolean;
    overlayPermission?: boolean;
    overlayUsageAccess?: boolean;
    batteryOptimizationIgnored?: boolean;
    lyricApiEnabled?: boolean;
    lyricApiMode?: string;
    cacheSize?: number;
    cacheCount?: number;
    version: string;
    lyricRev: number;
    lyricStatus: string;
    manual: boolean;
};

export type WordData = { t: string; s: number; e: number };
export type LineData = { s: number; e: number; t: string; tr?: string; ro?: string; w?: WordData[] };
export type LyricData = {
    rev: number;
    /** 这份歌词对应哪首歌（原生给的曲目 key）；对不上说明是上一首的迟到结果。 */
    trackKey?: string;
    source: string;
    manual: boolean;
    matching: boolean;
    /** API 接收模式下没等到数据，正在走正常匹配兜底。 */
    apiFallback?: boolean;
    offset: number;
    wordLevel: boolean;
    lines: LineData[];
};

type NativeBridge = {
    /** 轻量状态（不带队列），高频轮询用。 */
    state?: () => string;
    /** 完整状态（带队列），只在 `foliaRev` 变化时调。 */
    stateFull?: () => string;
    lyric?: () => string;
    control?: (action: string, position: number) => void;
    selectQueueItem?: (key: string) => void;
    /** 打乱 Folia 的队列（仅专属遥控器模式有效）。 */
    shuffleFoliaQueue?: () => void;
    /** Folia DSP 旁路算出的真实频谱帧（0..1000 整数）；联动断开时回 null。 */
    foliaSpectrum?: () => string | null;
    getQueue?: () => string;
    setPref?: (key: string, value: string) => void;
    /** 把当前实际使用的界面语言同步给原生，用于推送出去的占位歌词等原生文案。 */
    setLanguage?: (language: string) => void;
    /** 全局帧率上限：主界面把值广播给悬浮窗/妙控窗/锁屏的 WebView。 */
    setFrameRate?: (frameRate: string) => void;
    /** 设置改了：让其它 WebView 重读配置（目前是模组设置）。 */
    notifySettingsChanged?: () => void;
    /** 系统音频（MediaProjection）开始/停止。 */
    startSystemAudio?: () => void;
    stopSystemAudio?: () => void;
    /** 原生麦克风频谱。 */
    startMicrophoneSpectrum?: () => void;
    stopMicrophoneSpectrum?: () => void;
    /** 麦克风权限（Android 运行时权限）。 */
    requestMicrophonePermission?: () => void;
    /** 频谱设置与音频文件由原生保存和广播。 */
    getSpectrumSettings?: () => string;
    setSpectrumSettings?: (json: string) => void;
    pickSpectrumAudio?: () => void;
    /** 主界面把频谱推给其它 WebView。 */
    setSpectrum?: (payload: string) => void;
    setKeepScreenOn?: (enabled: boolean) => void;
    setStartInPlayer?: (enabled: boolean) => void;
    setAutoWakeOnStart?: (enabled: boolean) => void;
    setSystemBarsVisible?: (visible: boolean) => void;
    setLockScreenVisualizer?: (enabled: boolean) => void;
    setPlaybackGestures?: (doubleTapPause: boolean, swipeSwitch: boolean) => void;
    setUiScale?: (scale: number) => void;
    setForceLandscape?: (enabled: boolean, main: boolean, overlay: boolean, lock: boolean, remote: boolean) => void;
    setAiLyricMatch?: (enabled: boolean, packagesJson: string) => void;
    setRemoteWindow?: (enabled: boolean) => void;
    setRemoteWindowStyle?: (opacity: number, color: string) => void;
    setRemoteWindowOptions?: (json: string) => void;
    setRemoteWindowLocked?: (locked: boolean) => void;
    setRemoteDragBlocked?: (blocked: boolean) => void;
    setRemoteWindowContentWidth?: (designWidth: number, designHeight: number) => void;
    exitLockScreen?: () => void;
    closeRemoteWindow?: () => void;
    setLockScreenChromeVisible?: (visible: boolean) => void;
    setLockScreenSwipeExitEnabled?: (enabled: boolean) => void;
    getFoliaStatus?: () => string;
    openFolia?: () => void;
    lanScan?: () => string;
    lanConnect?: (code: string) => void;
    lanDisconnect?: () => string;
    lanStatus?: () => string;
    lanSetStyle?: (id: string) => void;
    lanSetBackground?: (id: string) => void;
    lanSetIntensity?: (value: string) => void;
    lanSetTuning?: (mode: string, patchJson: string) => void;
    lanResetStyle?: () => void;
    lanSetVolume?: (value: number) => void;
    lanSetMuted?: (muted: boolean) => void;
    scanQrImage?: () => void;
    getFoliaFeatures?: (trackId: string) => string | null;
    getFoliaBeats?: (title: string, artist: string, album: string, durationMs: number) => string | null;
    chooseRandomVisualizerMode?: (songKey: string, modesJson: string, current: string) => string;
    cachedAiTheme?: (songKey: string) => string;
    saveAiTheme?: (songKey: string, json: string) => void;
    pushTheme?: (json: string) => void;
    consumeCallback?: (id: string) => string;
    pickFont?: (callbackId: string) => void;
    fontAsset?: () => string;
    clearFontAsset?: () => void;
    setFixedWake?: (enabled: boolean, packageName: string) => void;
    checkUpdate?: (force: boolean) => boolean;
    ignoreUpdate?: (version: string) => void;
    reloadOverlay?: () => void;
    aiSettings?: () => string;
    setAiSettings?: (baseUrl: string, apiKey: string, model: string) => void;
    aiGenerate?: (prompt: string, callbackId: string) => void;
    aiCloudLookup?: (songTitle: string, songArtist: string, lyricText: string, callbackId: string) => void;
    aiCloudUpload?: (songTitle: string, songArtist: string, payloadJson: string) => void;
    aiCloudPing?: (callbackId: string) => void;
    setThemeCache?: (json: string) => void;
    themeCache?: () => string;
    pickCappellaImages?: (kind: string, callbackId: string) => void;
    cappellaAssets?: (kind: string) => string;
    clearCappellaAssets?: (kind: string) => void;
    pickVideo?: (callbackId: string) => void;
    videoAsset?: () => string;
    clearVideoAsset?: () => void;
    setOverlay?: (enabled: boolean, allApps: boolean, opacity: number) => boolean;
    setOverlayOpacity?: (opacity: number) => void;
    setStatusBarLyricsEnabled?: (enabled: boolean) => boolean;
    setStatusBarLyricsOptions?: (json: string) => void;
    /** 实时验证 uid=0；歌词 API 和悬浮窗 root 保活的前置检查。 */
    hasRoot?: () => boolean;
    setLyricApiEnabled?: (enabled: boolean) => boolean;
    setLyricApiMode?: (mode: string) => boolean;
    requestIgnoreBatteryOptimization?: () => void;
    clearLyricCache?: () => void;
    copyText?: (text: string) => void;
    /** 系统级 Toast：贴在别的 App 上的窗口出错时用来提示，不画自己的错误页。 */
    toast?: (text: string) => void;
    resumeSystemPlayback?: () => boolean;
    retryLyric?: () => void;
    setLyricFilter?: (json: string) => void;
    lyricRaw?: () => string;
    setHudMode?: (enabled: boolean) => void;
    openPermission?: (kind: string) => void;
    startSearch?: (query: string) => number;
    pollSearch?: (token: number) => string;
    startPreview?: (candidateId: string) => number;
    pollPreview?: (token: number) => string;
    applyLyric?: (id: string) => void;
    clearMatch?: () => void;
    modMarketCatalog?: () => string;
    modMarketReadme?: (url: string) => string;
    listMods?: () => string;
    pickModZip?: (callbackId: string) => void;
    removeMod?: (id: string) => void;
    isGeckoBuild?: () => boolean;
    installMarketMod?: (url: string, sha256: string, callbackId: string) => void;
    installMarketModAsync?: (url: string, sha256: string, callbackId: string) => void;
    setModEnabled?: (id: string, enabled: boolean) => void;
    listApps?: () => string;
    getAppFilter?: (kind: string) => string;
    setAppFilter?: (kind: string, enabled: boolean, packages: string, mode: 'allow' | 'deny') => void;
    hasUsageAccess?: () => boolean;
    openUsageAccessSettings?: () => void;
    modsPath?: () => string;
    fsList?: (path: string) => string;
    fsCopy?: (src: string, dst: string, move: boolean) => string;
    fsExtractMod?: (zipPath: string) => string;
    fsInspectModZip?: (zipPath: string) => string;
    fsZipMod?: (src: string, dst: string) => string;
    fsDelete?: (path: string) => string;
    fsHasAllFilesAccess?: () => boolean;
    fsRequestAllFilesAccess?: () => void;
    openUrl?: (url: string) => void;
    openDownloadPage?: () => void;
    /** 全量模式：把 WebView 交给 B 站 Toy 上的完整版 Folia（单向，只能重启回来）。 */
    openFullMode?: () => void;
    exitApp?: () => void;
};

const bridge = (window as any).FoliaNative as NativeBridge | undefined;

export const hasNative = !!bridge?.state;

/**
 * GeckoView has no addJavascriptInterface / evaluateJS. File and AI results
 * are therefore kept in a native map and polled through the prompt bridge.
 */
function pollNativeCallback(id: string, hook: string) {
    let attempts = 0;
    const tick = () => {
        const raw = bridge?.consumeCallback?.(id);
        if (raw) {
            const fn = (window as unknown as Record<string, ((id: string, raw: string) => void) | undefined>)[hook];
            fn?.(id, raw);
            return;
        }
        if (++attempts > 600) return;
        window.setTimeout(tick, 300);
    };
    window.setTimeout(tick, 150);
}

function pollSpectrumCallback() {
    let attempts = 0;
    const tick = () => {
        const raw = bridge?.consumeCallback?.('__spectrum__');
        if (raw) {
            const fn = (window as unknown as { __foliaSpectrumSettings?: (raw: string) => void }).__foliaSpectrumSettings;
            fn?.(raw);
            return;
        }
        if (++attempts > 600) return;
        window.setTimeout(tick, 300);
    };
    window.setTimeout(tick, 150);
}

const demoLines: LineData[] = [
    { s: 0, e: 4200, t: '夜色漫过城市的天台', tr: 'Night spills over the rooftops' },
    { s: 4200, e: 8600, t: '风把旧磁带吹得很响' },
    { s: 8600, e: 13200, t: '我们还在等同一首歌' },
    { s: 13200, e: 17800, t: '等它把这一刻留住' },
    { s: 17800, e: 22000, t: 'Folia — 让歌词重新长出光' },
];

const demoState: StateData = {
    track: {
        key: 'demo',
        title: '霓虹电台',
        artist: 'Folia-Lite 演示',
        album: 'Lite Sessions',
        duration: 220000,
    },
    previous: {
        key: 'demo-prev',
        title: '晚风与旧信',
        artist: 'Folia-Lite 演示',
        album: 'Lite Sessions',
        duration: 200000,
    },
    playing: true,
    buffering: false,
    position: 0,
    speed: 1,
    notificationAccess: false,
    packageName: 'folia.maimai.cn',
    offset: 0,
    keepScreenOn: false,
    startInPlayer: false,
    autoWakeOnStart: false,
    systemBarsAlwaysVisible: false,
    lockScreenVisualizer: false,
    uiScale: 0,
    forceLandscape: false,
    forceLandscapeMain: false,
    forceLandscapeOverlay: false,
    forceLandscapeLock: false,
    forceLandscapeRemote: false,
    aiLyricMatchEnabled: false,
    aiLyricPackages: '[]',
    remoteWindowEnabled: false,
    remoteWindowOpacity: 0.95,
    remoteWindowColor: '#111114',
    remoteWindowScale: 1,
    remoteWindowScalePortrait: 1,
    remoteWindowScaleLandscape: 1,
    remoteWindowBackground: 'default',
    remoteExpandCover: true,
    remoteTextShade: false,
    remoteLyricPairs: 2,
    remoteWindowLocked: false,
    remoteLyricRows: '["original","auto","original","none"]',
    remoteNextLineMode: 'next',
    knownMusicApps: [],
    lastMusicPackage: '',
    fixedWakeEnabled: false,
    fixedWakePackage: '',
    updateChecking: false,
    updateAvailable: false,
    latestVersion: '',
    updateUrl: '',
    updateError: '',
    ignoredUpdateVersion: '',
    overlayEnabled: false,
    overlayAllApps: false,
    overlayOpacity: 1,
    statusBarLyricsEnabled: false,
    statusBarLyricsBackgroundOpacity: 0.62,
    statusBarLyricsWidth: 0.8,
    statusBarLyricsOffsetX: 0.5,
    statusBarLyricsFill: false,
    statusBarLyricsAvoidWidth: 0.12,
    statusBarLyricsAvoidOffsetX: 0.5,
    statusBarLyricsFontSize: 14,
    statusBarLyricsMode: 'statusbar',
    statusBarLyricsLocked: false,
    overlayRunning: false,
    overlayPermission: false,
    overlayUsageAccess: false,
    batteryOptimizationIgnored: false,
    lyricApiEnabled: false,
    lyricApiMode: 'send_lyricon',
    version: '1.0.7',
    lyricRev: 1,
    lyricStatus: '演示歌词',
    manual: false,
};

let demoTick = 0;

/**
 * 读一份状态。
 *
 * `includeQueue=true` 走完整版（带队列与封面 base64），只在 `foliaRev` 变化时调；
 * 平日的 700ms 轮询走轻量版，省掉几百 KB 的序列化与解析。
 */
export function readState(includeQueue = false): StateData {
    if (!bridge?.state) {
        demoTick += 1;
        return {
            ...demoState,
            notificationAccess: location.protocol === 'resource:' ? true : demoState.notificationAccess,
            position: (demoTick * 700) % 22000,
        };
    }
    try {
        const raw = includeQueue ? (bridge.stateFull?.() ?? bridge.state?.() ?? '{}') : bridge.state();
        return JSON.parse(raw) as StateData;
    } catch (_) {
        return { ...demoState, notificationAccess: true };
    }
}

export function readLyric(): LyricData {
    if (!bridge?.lyric) {
        return {
            rev: 1,
            source: '演示',
            manual: false,
            matching: false,
            offset: 0,
            wordLevel: false,
            lines: demoLines,
        };
    }
    try {
        return JSON.parse(bridge.lyric()) as LyricData;
    } catch (_) {
        return { rev: 0, source: '', manual: false, matching: false, offset: 0, wordLevel: false, lines: [] };
    }
}

export function control(action: string, positionMs = -1) {
    if (bridge?.control) bridge.control(action, positionMs);
}

/** 队列选择交给原生：连续 prev/next 和落点校验都在 Kotlin 侧跑。 */
export function selectQueueItem(key: string) {
    if (bridge?.selectQueueItem) bridge.selectQueueItem(key);
}

/** 打乱 Folia 的队列（专属遥控器模式）；结果由原生派 `liteQueueResult` 事件回来。 */
export function shuffleFoliaQueue() {
    try {
        bridge?.shuffleFoliaQueue?.();
    } catch (_) {
        // ignore
    }
}

/** 取一帧 Folia 的真实频谱；未联动 / 对方版本旧 / 没权限时回 null。 */
export function readFoliaSpectrum(): string | null {
    try {
        return bridge?.foliaSpectrum?.() ?? null;
    } catch (_) {
        return null;
    }
}

export function setPref(key: string, value: string | number | boolean) {
    if (bridge?.setPref) bridge.setPref(key, String(value));
}

export function setLanguage(language: string) {
    try {
        bridge?.setLanguage?.(language);
    } catch (_) {
        // 旧版本原生没有这个接口时保持静默。
    }
}

export function setFrameRate(frameRate: string) {
    try {
        bridge?.setFrameRate?.(frameRate);
    } catch (_) {
        // ignore
    }
}

export function notifySettingsChanged() {
    try {
        bridge?.notifySettingsChanged?.();
    } catch (_) {
        // ignore
    }
}

export function startSystemAudio() {
    try {
        bridge?.startSystemAudio?.();
    } catch (_) {
        // ignore
    }
}

export function stopSystemAudio() {
    try {
        bridge?.stopSystemAudio?.();
    } catch (_) {
        // ignore
    }
}

export function startMicrophoneSpectrum() {
    try {
        bridge?.startMicrophoneSpectrum?.();
    } catch (_) {
        // ignore
    }
}

export function stopMicrophoneSpectrum() {
    try {
        bridge?.stopMicrophoneSpectrum?.();
    } catch (_) {
        // ignore
    }
}

export function requestMicrophonePermission() {
    try {
        bridge?.requestMicrophonePermission?.();
    } catch (_) {
        // ignore
    }
}

export function getSpectrumSettings(): string | null {
    try {
        return bridge?.getSpectrumSettings?.() ?? null;
    } catch (_) {
        return null;
    }
}

/**
 * Folia 的智能动感静态特征（BPM / 拍网格 / 鼓点 / 人声 / 段落）。
 * 只有专属模式下才有值；其它情况返回 null，调用方保留原来的 FFT 兜底。
 */
export function getFoliaFeatures(trackId: string): string | null {
    try {
        return bridge?.getFoliaFeatures?.(trackId) ?? null;
    } catch (_) {
        return null;
    }
}

/** 节拍表的形状（Folia Provider 的 `profile?title=…`）。时间都是毫秒。 */
export type FoliaBeatsData = {
    trackId?: string;
    title?: string;
    artist?: string;
    bpm?: number;
    beats?: number[];
    downbeats?: number[];
    drumHits?: Array<{ t: number; strength: number }>;
    sections?: Array<{ start: number; end: number; level: number; tag: string }>;
    beatSource?: string;
    beatMeter?: number;
    beatConfidence?: number;
};

/**
 * 当前曲目的节拍表，向同一台手机上的 Folia 反查。
 *
 * 拿不到（没装 / 没开联动 / 这首歌还没分析 / 没有拍点）就回 null：
 * 智能动感的时钟不启动，画面保持原样，不退回任何「估算的」拍点。
 */
export function getFoliaBeats(
    title: string,
    artist: string,
    album: string,
    durationMs: number,
): FoliaBeatsData | null {
    try {
        const raw = bridge?.getFoliaBeats?.(title, artist, album, durationMs);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as FoliaBeatsData;
        if (!Array.isArray(parsed.beats) || parsed.beats.length < 2) return null;
        return parsed;
    } catch (_) {
        return null;
    }
}

export function setSpectrumSettingsNative(json: string) {
    try {
        bridge?.setSpectrumSettings?.(json);
    } catch (_) {
        // ignore
    }
}

export function pickSpectrumAudio() {
    try {
        bridge?.pickSpectrumAudio?.();
        pollSpectrumCallback();
    } catch (_) {
        // ignore
    }
}

export function setSpectrum(payload: string) {
    try {
        bridge?.setSpectrum?.(payload);
    } catch (_) {
        // ignore
    }
}

export function setKeepScreenOn(enabled: boolean) {
    if (bridge?.setKeepScreenOn) bridge.setKeepScreenOn(enabled);
}

/** 启动直接进播放页：原生存下来，下一次冷启动读。 */
export function setStartInPlayer(enabled: boolean) {
    try {
        bridge?.setStartInPlayer?.(enabled);
    } catch (_) {
        // ignore
    }
}

/** 进入后自动拉起播放（上一次的播放）。 */
export function setAutoWakeOnStart(enabled: boolean) {
    try {
        bridge?.setAutoWakeOnStart?.(enabled);
    } catch (_) {
        // ignore
    }
}

export function setSystemBarsVisible(visible: boolean) {
    try {
        bridge?.setSystemBarsVisible?.(visible);
    } catch (_) {
        // ignore
    }
}

export function setLockScreenVisualizer(enabled: boolean) {
    try {
        bridge?.setLockScreenVisualizer?.(enabled);
    } catch (_) {
        // ignore
    }
}

export function setPlaybackGestures(doubleTapPause: boolean, swipeSwitch: boolean) {
    try {
        bridge?.setPlaybackGestures?.(doubleTapPause, swipeSwitch);
    } catch (_) {
        // ignore
    }
}

export function setUiScale(scale: number) {
    try {
        bridge?.setUiScale?.(scale);
    } catch (_) {
        // ignore
    }
}

export function setForceLandscape(
    enabled: boolean,
    main: boolean,
    overlay: boolean,
    lock: boolean,
    remote: boolean,
) {
    try {
        bridge?.setForceLandscape?.(enabled, main, overlay, lock, remote);
    } catch (_) {
        // ignore
    }
}

export function setAiLyricMatch(enabled: boolean, packages: string[]) {
    try {
        bridge?.setAiLyricMatch?.(enabled, JSON.stringify(packages));
    } catch (_) {
        // ignore
    }
}

export function setRemoteWindow(enabled: boolean) {
    try {
        bridge?.setRemoteWindow?.(enabled);
    } catch (_) {
        // ignore
    }
}

export function setRemoteWindowStyle(opacity: number, color: string) {
    try {
        bridge?.setRemoteWindowStyle?.(opacity, color);
    } catch (_) {
        // ignore
    }
}

export function setRemoteWindowOptions(options: {
    opacity: number;
    color: string;
    scalePortrait: number;
    scaleLandscape: number;
    background: string;
    expandCover: boolean;
    textShade: boolean;
    pairs: number;
    rows?: string[];
    nextLine?: string;
}) {
    try {
        bridge?.setRemoteWindowOptions?.(JSON.stringify(options));
    } catch (_) {
        // ignore
    }
}

export function setRemoteWindowLocked(locked: boolean) {
    try {
        bridge?.setRemoteWindowLocked?.(locked);
    } catch (_) {
        // ignore
    }
}

export function setRemoteDragBlocked(blocked: boolean) {
    try {
        bridge?.setRemoteDragBlocked?.(blocked);
    } catch (_) {
        // ignore
    }
}

export function setRemoteWindowContentWidth(designWidth: number, designHeight: number) {
    try {
        bridge?.setRemoteWindowContentWidth?.(designWidth, designHeight);
    } catch (_) {
        // ignore
    }
}

export function closeRemoteWindow() {
    try {
        bridge?.closeRemoteWindow?.();
    } catch (_) {
        // ignore
    }
}

export function exitLockScreen() {
    try {
        bridge?.exitLockScreen?.();
    } catch (_) {
        // ignore
    }
}

export function setLockScreenChromeVisible(visible: boolean) {
    try {
        bridge?.setLockScreenChromeVisible?.(visible);
    } catch (_) {
        // ignore
    }
}

/** The lock screen's swipe-up exit must not fight Monet/Diorama lyrics. */
export function setLockScreenSwipeExitEnabled(enabled: boolean) {
    try {
        bridge?.setLockScreenSwipeExitEnabled?.(enabled);
    } catch (_) {
        // ignore
    }
}

export function chooseRandomVisualizerMode(
    songKey: string,
    modes: readonly string[],
    current: string,
): string | null {
    try {
        const picked = bridge?.chooseRandomVisualizerMode?.(songKey, JSON.stringify(modes), current);
        return picked && modes.includes(picked) ? picked : null;
    } catch (_) {
        return null;
    }
}

export function cachedAiTheme(songKey: string): string {
    try {
        return bridge?.cachedAiTheme?.(songKey) ?? '';
    } catch (_) {
        return '';
    }
}

export function saveAiThemeNative(songKey: string, json: string) {
    try {
        bridge?.saveAiTheme?.(songKey, json);
    } catch (_) {
        // ignore
    }
}

export function pushThemeNative(json: string) {
    try {
        bridge?.pushTheme?.(json);
    } catch (_) {
        // ignore
    }
}

export type NativeFontAsset = { name?: string; path?: string; size?: number; ok?: boolean; error?: string };

export function fontAssetUrl(path: string): string {
    return `${window.location.origin}/font/${encodeURIComponent(path)}`;
}

export function nativeFontAsset(): NativeFontAsset | null {
    try {
        const raw = bridge?.fontAsset?.();
        if (!raw) return null;
        const parsed = JSON.parse(raw) as NativeFontAsset;
        return parsed.path ? parsed : null;
    } catch (_) {
        return null;
    }
}

export function clearNativeFont() {
    try {
        bridge?.clearFontAsset?.();
    } catch (_) {
        // ignore
    }
}

let fontCallback: ((asset: NativeFontAsset) => void) | null = null;
let fontCallbackId = '';
let fontHookInstalled = false;

export function pickNativeFont(): Promise<NativeFontAsset> {
    return new Promise((resolve, reject) => {
        if (!bridge?.pickFont) {
            reject(new Error('当前环境不支持原生字体选择'));
            return;
        }
        if (!fontHookInstalled) {
            fontHookInstalled = true;
            (window as unknown as {
                __foliaFontPicked?: (id: string, raw: string) => void;
            }).__foliaFontPicked = (id, raw) => {
                if (id !== fontCallbackId || !fontCallback) return;
                const callback = fontCallback;
                fontCallback = null;
                fontCallbackId = '';
                try {
                    callback(JSON.parse(raw) as NativeFontAsset);
                } catch {
                    callback({ ok: false, error: '字体返回格式错误' });
                }
            };
        }
        fontCallbackId = `lite-font-${Date.now()}`;
        fontCallback = asset => {
            if (asset.ok && asset.path) resolve(asset);
            else reject(new Error(asset.error || '未选择字体'));
        };
        bridge.pickFont(fontCallbackId);
        pollNativeCallback(fontCallbackId, '__foliaFontPicked');
    });
}

/** 固定唤醒：开启后只拉这个平台；空 package 让原生沿用最近播放。 */
export function setFixedWakePlatform(enabled: boolean, packageName: string) {
    if (bridge?.setFixedWake) bridge.setFixedWake(enabled, packageName);
}

/** 让原生检查 GitHub Release（或配置的 version.json）；返回是否真的发起了检查。 */
export function checkForUpdate(force = false): boolean {
    try {
        return Boolean(bridge?.checkUpdate?.(force));
    } catch (_) {
        return false;
    }
}

/** 「此版本不再提示」：只忽略这个版本，下个版本还会提示。 */
export function ignoreUpdate(version: string) {
    try {
        bridge?.ignoreUpdate?.(version);
    } catch (_) {
        // ignore
    }
}

/** 让悬浮窗重新加载自己的设置/舞台（主界面改歌词效果参数后调用）。 */
export function reloadOverlay() {
    try {
        bridge?.reloadOverlay?.();
    } catch (_) {
        // ignore
    }
}

export type NativeAiSettings = {
    baseUrl: string;
    model: string;
    hasKey: boolean;
    apiKey?: string;
};

export function aiSettings(): NativeAiSettings | null {
    try {
        const raw = bridge?.aiSettings?.();
        return raw ? JSON.parse(raw) as NativeAiSettings : null;
    } catch (_) {
        return null;
    }
}

export function setAiSettings(baseUrl: string, apiKey: string, model: string) {
    try {
        bridge?.setAiSettings?.(baseUrl, apiKey, model);
    } catch (_) {
        // ignore
    }
}

export function readNativeThemeCache(): string {
    try {
        return bridge?.themeCache?.() ?? '';
    } catch (_) {
        return '';
    }
}

export function writeNativeThemeCache(json: string) {
    try {
        bridge?.setThemeCache?.(json);
    } catch (_) {
        // ignore
    }
}

export type CappellaAsset = { name: string; path: string };

const cappellaCallbacks = new Map<string, (items: CappellaAsset[]) => void>();
let cappellaCallbackSeq = 1;
let cappellaHookInstalled = false;

export function hasNativeCappellaAssets(): boolean {
    return typeof bridge?.cappellaAssets === 'function';
}

export function cappellaAssetUrl(path: string): string {
    const encoded = path.split('/').map(encodeURIComponent).join('/');
    return `${window.location.origin}/user/${encoded}`;
}

export function cappellaAssets(kind: 'avatars' | 'emoji'): CappellaAsset[] | null {
    try {
        const raw = bridge?.cappellaAssets?.(kind);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CappellaAsset[];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return null;
    }
}

export function clearCappellaAssets(kind: 'avatars' | 'emoji') {
    try {
        bridge?.clearCappellaAssets?.(kind);
    } catch (_) {
        // ignore
    }
}

export function pickCappellaImages(kind: 'avatars' | 'emoji'): Promise<CappellaAsset[]> {    return new Promise((resolve, reject) => {
        if (!bridge?.pickCappellaImages) {
            reject(new Error('当前环境不支持原生图片选择'));
            return;
        }
        if (!cappellaHookInstalled) {
            cappellaHookInstalled = true;
            (window as unknown as {
                __foliaCappellaPicked?: (id: string, raw: string) => void;
            }).__foliaCappellaPicked = (id, raw) => {
                const callback = cappellaCallbacks.get(id);
                if (!callback) return;
                cappellaCallbacks.delete(id);
                try {
                    const parsed = JSON.parse(raw) as CappellaAsset[];
                    callback(Array.isArray(parsed) ? parsed : []);
                } catch {
                    callback([]);
                }
            };
        }
        const id = `lite-cappella-${Date.now()}-${cappellaCallbackSeq++}`;
        const timer = window.setTimeout(() => {
            cappellaCallbacks.delete(id);
            reject(new Error('选择图片超时'));
        }, 120_000);
        cappellaCallbacks.set(id, items => {
            window.clearTimeout(timer);
            resolve(items);
        });
        bridge.pickCappellaImages(kind, id);
        pollNativeCallback(id, '__foliaCappellaPicked');
    });
}

type AiResultPayload = { ok: boolean; content?: string; error?: string; cached?: boolean };

const aiCallbacks = new Map<string, (payload: AiResultPayload) => void>();
const aiRequests = new Map<string, Promise<string>>();
let aiCallbackSeq = 1;
let aiResultHookInstalled = false;

function installAiResultHook() {
    if (aiResultHookInstalled) return;
    aiResultHookInstalled = true;
    (window as unknown as {
        __foliaAiResult?: (id: string, raw: string) => void;
    }).__foliaAiResult = (id, raw) => {
        const callback = aiCallbacks.get(id);
        if (!callback) return;
        aiCallbacks.delete(id);
        try {
            callback(JSON.parse(raw) as AiResultPayload);
        } catch {
            callback({ ok: false, error: 'AI 返回格式错误' });
        }
    };
}

/**
 * Native AI request. The JS promise is de-duplicated per prompt, and the Kotlin side also
 * de-duplicates in-flight/completed requests, so player + overlay never post the same prompt twice.
 */
export function generateAiThemeNative(prompt: string, timeoutMs = 600_000): Promise<string> {
    const existing = aiRequests.get(prompt);
    if (existing) return existing;
    const promise = new Promise<string>((resolve, reject) => {
        installAiResultHook();
        if (!bridge?.aiGenerate) {
            reject(new Error('当前版本没有 AI 请求桥'));
            return;
        }
        const id = `lite-ai-${Date.now()}-${aiCallbackSeq++}`;
        const timer = window.setTimeout(() => {
            aiCallbacks.delete(id);
            reject(new Error('AI 生成超时（剩余不足 10 秒）'));
        }, Math.max(5_000, timeoutMs));
        aiCallbacks.set(id, payload => {
            window.clearTimeout(timer);
            if (payload.ok && payload.content) resolve(payload.content);
            else reject(new Error(payload.error || 'AI 请求失败'));
        });
        bridge.aiGenerate(prompt, id);
        pollNativeCallback(id, '__foliaAiResult');
    }).finally(() => {
        aiRequests.delete(prompt);
    });
    aiRequests.set(prompt, promise);
    return promise;
}

// src/bridge.ts（云缓存部分）
// 云缓存的结果由原生查完回投过来：命中、没命中、连不上都回一次，前端只等这一个回调。
export type LiteCloudEntry = { key: string; payload: string };

export type LiteCloudLookupResult =
    | {
        status: 'hit';
        /** exact = 按「歌名 + 歌手」算出的键直接命中；words = 靠高亮词认出来的。 */
        matched: 'exact' | 'words';
        key: string;
        payload: string;
        /** 同时匹配上的候选条数，原生已经把全部候选放在 entries 里。 */
        candidates: number;
        entries: LiteCloudEntry[];
    }
    | { status: 'miss' }
    | { status: 'unavailable' };

const cloudCallbacks = new Map<string, (result: LiteCloudLookupResult) => void>();
let cloudCallbackSeq = 1;
let cloudHookInstalled = false;

function installCloudHook() {
    if (cloudHookInstalled) return;
    cloudHookInstalled = true;
    (window as unknown as {
        __liteAiCloud?: (id: string, raw: string) => void;
    }).__liteAiCloud = (id, raw) => {
        const callback = cloudCallbacks.get(id);
        if (!callback) return;
        cloudCallbacks.delete(id);
        try {
            callback(JSON.parse(raw) as LiteCloudLookupResult);
        } catch {
            callback({ status: 'unavailable' });
        }
    };
}

/** 查一首歌的云缓存；超时或没有桥一律当成「云端没有」，调用方照常生成。 */
export function aiCloudLookupNative(
    songTitle: string,
    songArtist: string,
    lyricText: string,
    timeoutMs = 12_000,
): Promise<LiteCloudLookupResult> {
    return new Promise<LiteCloudLookupResult>((resolve) => {
        installCloudHook();
        if (!bridge?.aiCloudLookup) {
            resolve({ status: 'unavailable' });
            return;
        }
        const id = `lite-cloud-${Date.now()}-${cloudCallbackSeq++}`;
        const timer = window.setTimeout(() => {
            cloudCallbacks.delete(id);
            resolve({ status: 'unavailable' });
        }, Math.max(3_000, timeoutMs));
        cloudCallbacks.set(id, result => {
            window.clearTimeout(timer);
            resolve(result);
        });
        try {
            bridge.aiCloudLookup(songTitle, songArtist, lyricText, id);
        } catch {
            window.clearTimeout(timer);
            cloudCallbacks.delete(id);
            resolve({ status: 'unavailable' });
            return;
        }
        /* Gecko 内核版没有 addJavascriptInterface：结果存在原生 map 里，靠轮询取。 */
        if (bridge?.consumeCallback) pollNativeCallback(id, '__liteAiCloud');
    });
}

/** 把生成好的主题推到云端。失败静默 —— 主题已经生效，同步不该打断它。 */
export function aiCloudUploadNative(songTitle: string, songArtist: string, payloadJson: string): void {
    try {
        bridge?.aiCloudUpload?.(songTitle, songArtist, payloadJson);
    } catch {
        // ignore
    }
}

export type LiteCloudPing = { ok: boolean; status: number; ms: number };

let pingHookInstalled = false;
const pingCallbacks = new Map<string, (result: LiteCloudPing) => void>();
let pingSeq = 1;

/** 探一次云端延迟（面板上的「检测」）。没有桥或超时都算失败，不抛。 */
export function aiCloudPingNative(timeoutMs = 8_000): Promise<LiteCloudPing> {
    return new Promise<LiteCloudPing>((resolve) => {
        if (!bridge?.aiCloudPing) {
            resolve({ ok: false, status: 0, ms: 0 });
            return;
        }
        if (!pingHookInstalled) {
            pingHookInstalled = true;
            (window as unknown as {
                __liteAiCloudPing?: (id: string, raw: string) => void;
            }).__liteAiCloudPing = (id, raw) => {
                const callback = pingCallbacks.get(id);
                if (!callback) return;
                pingCallbacks.delete(id);
                try {
                    callback(JSON.parse(raw) as LiteCloudPing);
                } catch {
                    callback({ ok: false, status: 0, ms: 0 });
                }
            };
        }
        const id = `lite-ping-${Date.now()}-${pingSeq++}`;
        const timer = window.setTimeout(() => {
            pingCallbacks.delete(id);
            resolve({ ok: false, status: 0, ms: 0 });
        }, Math.max(3_000, timeoutMs));
        pingCallbacks.set(id, result => {
            window.clearTimeout(timer);
            resolve(result);
        });
        try {
            bridge.aiCloudPing(id);
        } catch {
            window.clearTimeout(timer);
            pingCallbacks.delete(id);
            resolve({ ok: false, status: 0, ms: 0 });
            return;
        }
        if (bridge?.consumeCallback) pollNativeCallback(id, '__liteAiCloudPing');
    });
}

/** 悬浮窗：只显示可视化舞台。返回 false 表示还缺悬浮窗权限。 */export function setOverlay(enabled: boolean, allApps: boolean, opacity: number): boolean {
    try {
        return Boolean(bridge?.setOverlay?.(enabled, allApps, opacity));
    } catch (_) {
        return false;
    }
}

export function setOverlayOpacity(opacity: number) {
    try {
        bridge?.setOverlayOpacity?.(opacity);
    } catch (_) {
        // ignore
    }
}

/** 状态栏歌词总开关；返回 false 表示还缺悬浮窗权限。 */
export function setStatusBarLyricsEnabled(enabled: boolean): boolean {
    try {
        return Boolean(bridge?.setStatusBarLyricsEnabled?.(enabled));
    } catch (_) {
        return false;
    }
}

export function setStatusBarLyricsOptions(options: {
    backgroundOpacity: number;
    width: number;
    offsetX: number;
    fill: boolean;
    avoidWidth: number;
    avoidOffsetX: number;
    fontSize: number;
    mode: 'statusbar' | 'floating';
    locked: boolean;
}) {
    try {
        bridge?.setStatusBarLyricsOptions?.(JSON.stringify(options));
    } catch (_) {
        // ignore
    }
}

/** 是否为真实的 root 身份（uid=0）；没有 root 时返回 false。 */
export function hasRoot(): boolean {
    try {
        return Boolean(bridge?.hasRoot?.());
    } catch (_) {
        return false;
    }
}

/** 歌词 API 总开关。返回 false 表示没有 root 或发送模式还需要先加入后台电池优化白名单。 */
export function setLyricApiEnabled(enabled: boolean): boolean {
    try {
        return Boolean(bridge?.setLyricApiEnabled?.(enabled));
    } catch (_) {
        return false;
    }
}

/** 五选一的歌词 API 模式；没有 root 或切到发送模式且缺白名单时返回 false。 */
export function setLyricApiMode(mode: string): boolean {
    try {
        return Boolean(bridge?.setLyricApiMode?.(mode));
    } catch (_) {
        return false;
    }
}

export function requestIgnoreBatteryOptimization() {
    try {
        bridge?.requestIgnoreBatteryOptimization?.();
    } catch (_) {
        // ignore
    }
}

/** 清除磁盘上的歌词缓存；手动匹配写进去的那份也一起清。 */
export function clearLyricCache() {
    try {
        bridge?.clearLyricCache?.();
    } catch (_) {
        // ignore
    }
}

export function copyText(text: string) {
    if (bridge?.copyText) {
        bridge.copyText(text);
        return;
    }
    navigator.clipboard?.writeText(text).catch(() => {});
}

/** 没有歌曲时让系统恢复上次播放；返回是否找到了可恢复的会话 / 发出了播放键。 */
/** 让原生重新匹配当前这首歌的歌词。 */
/** 把歌词过滤规则推给原生（原生统一过滤，所有界面共用一份）。 */
export function setLyricFilter(json: string) {
    try {
        bridge?.setLyricFilter?.(json);
    } catch (_) {
        // ignore
    }
}

/** 过滤之前的歌词（歌词过滤窗口预览用）。 */
export function readLyricRaw(): LyricData {
    try {
        const raw = bridge?.lyricRaw?.();
        if (!raw) return { rev: 0, source: '', manual: false, matching: false, offset: 0, wordLevel: false, lines: [] };
        return JSON.parse(raw) as LyricData;
    } catch (_) {
        return { rev: 0, source: '', manual: false, matching: false, offset: 0, wordLevel: false, lines: [] };
    }
}

export function retryLyric() {
    try {
        bridge?.retryLyric?.();
    } catch (_) {
        // ignore
    }
}

export function resumeSystemPlayback(): boolean {
    if (!bridge?.resumeSystemPlayback) return false;
    try {
        return Boolean(bridge.resumeSystemPlayback());
    } catch (_) {
        return false;
    }
}

/** HUD 投影的窗口状态：开时亮度拉满并保持常亮，关时恢复。 */
export function setHudMode(enabled: boolean) {
    if (bridge?.setHudMode) bridge.setHudMode(enabled);
}

/** 匹配窗口右侧预览：让原生按候选 id 取一份歌词，返回原生歌词 JSON；取不到给空串。 */
export async function fetchLyricPreview(candidateId: string): Promise<string> {
    if (!bridge?.startPreview || !bridge?.pollPreview) return '';
    const token = bridge.startPreview(candidateId);
    for (let attempt = 0; attempt < 80; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 100));
        const raw = bridge.pollPreview?.(token) ?? '';
        if (raw) return raw;
    }
    return '';
}

export function openPermission(kind: 'notification') {
    if (bridge?.openPermission) bridge.openPermission(kind);
}

export function openUrl(url: string) {
    if (bridge?.openUrl) bridge.openUrl(url);
    else window.open(url, '_blank');
}

/**
 * 内置下载页：Lite 里打开内嵌的下载站，选线路后由原生下载并拉起安装器。
 * 普通浏览器预览时退回外链。
 */
export function openDownloadPage() {
    if (bridge?.openDownloadPage) bridge.openDownloadPage();
    else window.open('https://dl.folia-ce.cn/?download=lite', '_blank');
}

/**
 * 全量模式：原生把主 WebView 切到 B 站 Toy 上的完整版 Folia。
 * 单向入口——不写偏好、不进启动页，进入后只能重启应用回到 Lite。
 */
export function openFullMode() {
    try {
        bridge?.openFullMode?.();
    } catch (_) {
        // ignore
    }
}

/** 互跳：Lite → Folia。没装时原生静默忽略，这里也不做任何提示。 */
export function openFolia() {
    try {
        bridge?.openFolia?.();
    } catch (_) {
        // ignore
    }
}

/** 把精简版自己拉回前台（唤起系统播放器、接上歌之后用）。 */
export function bringToFront() {
    try {
        bridge?.bringToFront?.();
    } catch (_) {
        // ignore
    }
}

/* ---------------------------------------------------------------- 局域网联动 */

/** 扫同一 Wi-Fi 上的电脑；扫描在原生后台跑，结果从 state().lan 里读。 */
export function lanScan(): string {
    try {
        return bridge?.lanScan?.() ?? '';
    } catch (_) {
        return '';
    }
}

/** 用上次扫描到的电脑 + 6 位配对码连接。连没连上看 state().lan.connected。 */
export function lanConnect(code: string) {
    try {
        bridge?.lanConnect?.(code);
    } catch (_) {
        // ignore
    }
}

/** 断开并清掉配对。 */
export function lanDisconnect(): string {
    try {
        return bridge?.lanDisconnect?.() ?? '';
    } catch (_) {
        return '';
    }
}

export function lanStatus(): string {
    try {
        return bridge?.lanStatus?.() ?? '';
    } catch (_) {
        return '';
    }
}

/** 从相册挑一张二维码图配对；连上与否看 state().lan.connected。 */
export function scanQrImage() {
    try {
        bridge?.scanQrImage?.();
    } catch (_) {
        // ignore
    }
}

/** 让电脑切歌词样式（id 来自 state().lan.styles.modes）。 */
export function setLanStyle(id: string) {
    try {
        bridge?.lanSetStyle?.(id);
    } catch (_) {
        // ignore
    }
}

/** 让电脑切背景（id 来自 state().lan.styles.backgrounds）。 */
export function setLanBackground(id: string) {
    try {
        bridge?.lanSetBackground?.(id);
    } catch (_) {
        // ignore
    }
}

/** 让电脑改动画强度（calm / normal / chaotic）。 */
export function setLanIntensity(value: string) {
    try {
        bridge?.lanSetIntensity?.(value);
    } catch (_) {
        // ignore
    }
}

/** 改电脑当前样式参数；patch 只带变了的键。 */
export function setLanTuning(mode: string, patch: Record<string, number | boolean | string>) {
    try {
        if (!mode || Object.keys(patch).length === 0) return;
        bridge?.lanSetTuning?.(mode, JSON.stringify(patch));
    } catch (_) {
        // ignore
    }
}

/** 让电脑把当前样式参数恢复默认、动画强度回到「标准」。 */
export function resetLanStyle() {
    try {
        bridge?.lanResetStyle?.();
    } catch (_) {
        // ignore
    }
}

/** 调电脑音量（0..1）；拖完松手再发，别每一帧都打一次局域网。 */
export function setLanVolume(value: number) {
    try {
        bridge?.lanSetVolume?.(Math.min(1, Math.max(0, value)));
    } catch (_) {
        // ignore
    }
}

/** 电脑静音开关。 */
export function setLanMuted(muted: boolean) {
    try {
        bridge?.lanSetMuted?.(muted);
    } catch (_) {
        // ignore
    }
}

/** 墙面的返回：Lite 的墙面就是首页，再返回就是退出应用（Android 上退到后台）。 */
export function exitApp() {
    if (bridge?.exitApp) bridge.exitApp();
}

export function startSearch(query: string): number {
    return bridge?.startSearch ? bridge.startSearch(query) : -1;
}

export type SearchItem = {
    /** 封面（真图或本地占位图）。 */
    cover?: string;
    id: string;
    source: string;
    title: string;
    artist: string;
    album: string;
    duration: number;
    wordLevel: boolean;
};

export function pollSearch(token: number): { done: boolean; items: SearchItem[] } {
    if (!bridge?.pollSearch || token < 0) {
        return {
            done: true,
            items: demoLines.slice(0, 3).map((line, index) => ({
                id: 'demo:' + index,
                source: ['LyricInfo', 'SuperLyric', 'Lyricon'][index] ?? '演示',
                title: demoState.track!.title,
                artist: demoState.track!.artist,
                album: demoState.track!.album,
                duration: demoState.track!.duration,
                wordLevel: false,
            })),
        };
    }
    try {
        return JSON.parse(bridge.pollSearch(token));
    } catch (_) {
        return { done: true, items: [] };
    }
}

export function applyLyric(id: string) {
    bridge?.applyLyric?.(id);
}

export function clearMatch() {
    bridge?.clearMatch?.();
}

export type ModMarketAnswer = { ok: boolean; body: string; error?: string };

export function fetchModMarketCatalog(): ModMarketAnswer {
    try {
        const raw = bridge?.modMarketCatalog?.() ?? '';
        return raw ? JSON.parse(raw) as ModMarketAnswer : { ok: false, body: '', error: 'bridge-unavailable' };
    } catch (_) {
        return { ok: false, body: '', error: 'bridge-error' };
    }
}

export function fetchModMarketReadme(url: string): ModMarketAnswer {
    try {
        const raw = bridge?.modMarketReadme?.(url) ?? '';
        return raw ? JSON.parse(raw) as ModMarketAnswer : { ok: false, body: '', error: 'bridge-unavailable' };
    } catch (_) {
        return { ok: false, body: '', error: 'bridge-error' };
    }
}

export type InstalledMod = {
    dir: string;
    id: string;
    name: string;
    version: string;
    author?: string;
    description?: string;
    client?: string;
    main?: string;
    hasMain?: boolean;
    enabled?: boolean;
};

export function listMods(): InstalledMod[] {
    try {
        const raw = bridge?.listMods?.() ?? '[]';
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed as InstalledMod[] : [];
    } catch (_) {
        return [];
    }
}

export type AppFilter = { enabled: boolean; packages: string; mode?: 'allow' | 'deny' };

export function listInstalledApps(): Array<{ package: string; label: string }> {
    try {
        const parsed = JSON.parse(bridge?.listApps?.() ?? '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function getAppFilter(kind: string): AppFilter {
    try {
        const parsed = JSON.parse(bridge?.getAppFilter?.(kind) ?? '{"enabled":false,"packages":"","mode":"allow"}') as AppFilter;
        return { ...parsed, mode: parsed.mode === 'deny' ? 'deny' : 'allow' };
    } catch {
        return { enabled: false, packages: '', mode: 'allow' };
    }
}

export function setAppFilter(kind: string, enabled: boolean, packages: string, mode: 'allow' | 'deny' = 'allow') {
    bridge?.setAppFilter?.(kind, enabled, packages, mode);
}

export function hasUsageAccess(): boolean {
    try {
        return bridge?.hasUsageAccess?.() === true;
    } catch {
        return false;
    }
}

export function openUsageAccessSettings() {
    try {
        bridge?.openUsageAccessSettings?.();
    } catch {
        // ignore
    }
}

export function setModEnabled(id: string, enabled: boolean) {
    try {
        bridge?.setModEnabled?.(id, enabled);
    } catch {
        // ignore
    }
}

export function removeMod(id: string) {
    try {
        bridge?.removeMod?.(id);
    } catch (_) {
        // ignore
    }
}

export function modsPath(): string {
    try {
        return bridge?.modsPath?.() ?? '';
    } catch {
        return '';
    }
}

export type FsFailure = {
    ok: false;
    /** 原生给的错误码（fs.error.* 的键），界面据此翻译；老包没有这个字段。 */
    code?: string;
    /** 原生中文兜底，code 缺失或没翻译时用。 */
    error?: string;
    /** 需要名字的错误（例如「目标已存在：X」）。 */
    name?: string;
};

export type FsEntry = {
    name: string;
    path: string;
    dir: boolean;
    size: number;
    mod: boolean;
    zip: boolean;
};

export type FsListing = {
    ok: boolean;
    path: string;
    parent: string;
    entries: FsEntry[];
    code?: string;
    error?: string;
};

export function fsList(path: string): FsListing {
    try {
        const raw = bridge?.fsList?.(path) ?? '';
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || !parsed.ok) {
            return { ok: false, path, parent: path, entries: [], code: parsed?.code, error: parsed?.error || '读取失败' };
        }
        return parsed as FsListing;
    } catch {
        return { ok: false, path, parent: path, entries: [], code: 'read_failed', error: '读取失败' };
    }
}

export function fsCopy(src: string, dst: string, move: boolean): { ok: boolean; code?: string; error?: string; name?: string; target?: string } {
    try {
        return JSON.parse(bridge?.fsCopy?.(src, dst, move) ?? '{"ok":false,"code":"copy_failed","error":"复制失败"}');
    } catch {
        return { ok: false, code: 'copy_failed', error: '复制失败' };
    }
}

export function fsExtractMod(zipPath: string): { ok: boolean; id?: string; code?: string; error?: string } {
    try {
        return JSON.parse(bridge?.fsExtractMod?.(zipPath) ?? '{"ok":false,"code":"extract_failed","error":"解压失败"}');
    } catch {
        return { ok: false, code: 'extract_failed', error: '解压失败' };
    }
}

export function fsInspectModZip(zipPath: string): { ok: boolean; id?: string; code?: string; error?: string } {
    try {
        return JSON.parse(bridge?.fsInspectModZip?.(zipPath) ?? '{"ok":false,"code":"invalid_zip","error":"不是有效模组"}');
    } catch {
        return { ok: false, code: 'invalid_zip', error: '不是有效模组' };
    }
}

export function fsZipMod(src: string, dst: string): { ok: boolean; target?: string; code?: string; error?: string; name?: string } {
    try {
        return JSON.parse(bridge?.fsZipMod?.(src, dst) ?? '{"ok":false,"code":"export_failed","error":"导出失败"}');
    } catch {
        return { ok: false, code: 'export_failed', error: '导出失败' };
    }
}

export function fsDelete(path: string): { ok: boolean; code?: string; error?: string } {
    try {
        return JSON.parse(bridge?.fsDelete?.(path) ?? '{"ok":false,"code":"delete_failed","error":"删除失败"}');
    } catch {
        return { ok: false, code: 'delete_failed', error: '删除失败' };
    }
}

export function fsHasAllFilesAccess(): boolean {
    try {
        return Boolean(bridge?.fsHasAllFilesAccess?.());
    } catch {
        return false;
    }
}

export function fsRequestAllFilesAccess() {
    try {
        bridge?.fsRequestAllFilesAccess?.();
    } catch {
        // ignore
    }
}

function waitNativeResult(id: string): Promise<string> {
    return new Promise(resolve => {
        let attempts = 0;
        const tick = () => {
            const raw = bridge?.consumeCallback?.(id);
            if (raw) {
                resolve(raw);
                return;
            }
            if (++attempts > 2400) {
                resolve('');
                return;
            }
            window.setTimeout(tick, 250);
        };
        window.setTimeout(tick, 150);
    });
}

export async function installMarketMod(url: string, sha256: string): Promise<{ ok: boolean; id?: string; error?: string }> {
    const nativeInstall = bridge?.installMarketMod;
    if (!nativeInstall) return { ok: false, error: '当前环境不支持安装' };
    const id = `market-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (bridge?.installMarketModAsync) {
        try {
            bridge.installMarketModAsync(url, sha256, id);
            const raw = await waitNativeResult(id);
            return raw ? JSON.parse(raw) as { ok: boolean; id?: string; error?: string } : { ok: false, error: '安装超时' };
        } catch {
            return { ok: false, error: '安装返回格式错误' };
        }
    }
    const gecko = (() => {
        try {
            return bridge?.isGeckoBuild?.() === true;
        } catch {
            return false;
        }
    })();
    try {
        // The system-WebView build keeps its original synchronous bridge.
        if (!gecko) {
            return await new Promise(resolve => {
                window.setTimeout(() => {
                    try {
                        const raw = (nativeInstall as unknown as (url: string, sha256: string) => string)(url, sha256);
                        resolve(raw
                            ? JSON.parse(raw) as { ok: boolean; id?: string; error?: string }
                            : { ok: false, error: '安装失败' });
                    } catch {
                        resolve({ ok: false, error: '安装返回格式错误' });
                    }
                }, 0);
            });
        }
        nativeInstall(url, sha256, id);
        const raw = await waitNativeResult(id);
        return raw ? JSON.parse(raw) as { ok: boolean; id?: string; error?: string } : { ok: false, error: '安装超时' };
    } catch {
        return { ok: false, error: '安装返回格式错误' };
    }
}

let modPickCallback: ((result: { ok: boolean; id?: string; error?: string }) => void) | null = null;
let modPickId = '';
let modPickHook = false;

export function pickModZip(): Promise<{ ok: boolean; id?: string; error?: string }> {
    return new Promise((resolve, reject) => {
        if (!bridge?.pickModZip) {
            reject(new Error('当前环境不支持导入模组'));
            return;
        }
        if (!modPickHook) {
            modPickHook = true;
            (window as unknown as {
                __foliaModPicked?: (id: string, raw: string) => void;
            }).__foliaModPicked = (id, raw) => {
                if (id !== modPickId || !modPickCallback) return;
                const callback = modPickCallback;
                modPickCallback = null;
                try {
                    callback(JSON.parse(raw));
                } catch {
                    callback({ ok: false, error: '模组返回格式错误' });
                }
            };
        }
        modPickId = `lite-mod-${Date.now()}`;
        modPickCallback = result => result.ok ? resolve(result) : reject(new Error(result.error || '导入失败'));
        bridge.pickModZip(modPickId);
        pollNativeCallback(modPickId, '__foliaModPicked');
    });
}

export function clearLogs() {
    try {
        bridge?.clearLogs?.();
    } catch (_) {
        // ignore
    }
}

/** 原生只提供「当前状态」，一切数据由页面自己定时来拉。 */
export function startBridgePolling() {
    if (bridge?.state) return;
    // 浏览器里预览用：原生不在时没有任何副作用。
}

export type NativeVideoAsset = { name?: string; path?: string; size?: number; ok?: boolean; error?: string };

let videoCallback: ((asset: NativeVideoAsset) => void) | null = null;
let videoCallbackId = '';
let videoHookInstalled = false;

export function nativeVideoAsset(): NativeVideoAsset | null {
    try {
        const raw = bridge?.videoAsset?.();
        if (!raw) return null;
        const parsed = JSON.parse(raw) as NativeVideoAsset;
        return parsed.path ? parsed : null;
    } catch (_) {
        return null;
    }
}

export function videoAssetUrl(path: string): string {
    return `${window.location.origin}/video/${encodeURIComponent(path)}`;
}

export function clearNativeVideo() {
    try {
        bridge?.clearVideoAsset?.();
    } catch (_) {
        // ignore
    }
}

export function pickNativeVideo(): Promise<NativeVideoAsset | null> {
    return new Promise((resolve, reject) => {
        if (!bridge?.pickVideo) {
            reject(new Error('当前环境不支持原生视频选择'));
            return;
        }
        if (!videoHookInstalled) {
            videoHookInstalled = true;
            (window as unknown as {
                __foliaVideoPicked?: (id: string, raw: string) => void;
            }).__foliaVideoPicked = (id, raw) => {
                if (id !== videoCallbackId || !videoCallback) return;
                const callback = videoCallback;
                videoCallback = null;
                videoCallbackId = '';
                try {
                    callback(JSON.parse(raw) as NativeVideoAsset);
                } catch {
                    callback({ ok: false, error: '视频返回格式错误' });
                }
            };
        }
        videoCallbackId = `lite-video-${Date.now()}`;
        videoCallback = asset => {
            if (asset.ok && asset.path) resolve(asset);
            else reject(new Error(asset.error || '未选择视频'));
        };
        bridge.pickVideo(videoCallbackId);
        pollNativeCallback(videoCallbackId, '__foliaVideoPicked');
    });
}


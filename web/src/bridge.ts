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

/** 同一局域网里发现的一台设备（控制端扫描结果；老模组只有 host/port/name）。 */
export type LanPeer = {
    /** 设备身份（v2）；老模组没有。 */
    id?: string;
    host: string;
    port: number;
    name: string;
    /** android | win32 | darwin | linux；老模组没有。 */
    platform?: string;
    /** 本机是否已存了这台设备的 token；老模组没有。 */
    paired?: boolean;
};

/** 被控端允许控制端做的操作（默认全开）。 */
export type LanPermissions = {
    allowTransport: boolean;
    allowVolume: boolean;
    allowQueue: boolean;
    allowLyrics: boolean;
    allowTheme: boolean;
    allowStyle: boolean;
    allowPair: boolean;
};

/** 被控端对各项写操作的能力；控制端按它禁用控件。 */
export type LanCapabilities = {
    transport: boolean;
    seek: boolean;
    volume: boolean;
    loop: boolean;
    like: boolean;
    queuePlayIndex: boolean;
    queueShuffle: boolean;
    styleWrite: boolean;
    themeWrite: boolean;
    lyricsWrite: boolean;
};

/** 控制端选择接受哪些被控端内容；播放/进度/队列/音量始终镜像，不在这里。 */
export type LanAccept = {
    lyrics: boolean;
    theme: boolean;
    style: boolean;
};

/** 联动角色：被控端 / 控制端 / KT 版（同一台手机上的 Folia）。 */
export type LanRole = 'host' | 'control' | 'device';
export type LanTarget = LanRole;

export type LanWordColor = { word: string; color: string };

/** 主题的扁平形状：state.lanTheme / lanPushTheme / hostService.themeOverride 同形。 */
export type LanTheme = {
    name?: string;
    accentColor?: string;
    primaryColor?: string;
    secondaryColor?: string;
    backgroundColor?: string;
    isDaylight?: boolean;
    wordColors?: LanWordColor[];
};

/** 被控端上已配对的控制端（lanHostStatus.clients）。 */
export type LanHostClient = {
    id: string;
    name?: string;
    platform?: string;
    online?: boolean;
    lastSeen?: number;
};

/** `lanHostStatus()` 的返回：被控端自己的运行状态；二维码/6 位码按需生成。 */
export type LanHostStatusData = {
    running: boolean;
    port: number;
    id: string;
    name: string;
    code: string;
    codeExpiresInMs: number;
    linkUrl: string;
    qrDataUrl: string;
    addresses: string[];
    pairWindowOpen: boolean;
    pairBlockedUntil: number;
    clients: LanHostClient[];
    permissions: LanPermissions;
    themeOverride: LanTheme | null;
};

/** state.lan.hostService：被控端的轻量镜像（不带宽高二维码）。 */
export type LanHostServiceState = {
    running: boolean;
    port: number;
    id: string;
    name: string;
    pairWindowOpen: boolean;
    clientsOnline: number;
    permissions?: LanPermissions | null;
    themeOverride?: LanTheme | null;
};

/** 控制端回传给被控端的样式补丁（applyStyle 的 value；与 PC 协议同形）。 */
export type LanStylePatch = {
    mode?: string;
    background?: string;
    intensity?: string;
    tuning?: Record<string, unknown>;
};

/** 被控端命令队列里的一条；cmd/value 形状与 PC 协议一致（setTuning 的 value 是 {mode,patch}）。 */
export type LanHostCommand = {
    seq: number;
    cmd: 'setStyle' | 'setBackground' | 'setIntensity' | 'setTuning' | 'resetStyle' | 'applyStyle' | string;
    value?: unknown;
    at?: number;
};

/** 被控端/控制端上的一个歌词样式/背景选项。 */
export type LanStyleItem = {
    id: string;
    label: string;
    kind: 'builtin' | 'mod';
    /** 内置样式有没有可调参数（模组样式没有，参数在它自己的面板里）。 */
    tunable?: boolean;
    tuningCount?: number;
};

/** 被控端全部可选的歌词样式/背景，以及当前选中项。 */
export type LanStyles = {
    mode: string;
    modes: LanStyleItem[];
    background: string;
    backgrounds: LanStyleItem[];
    /** 动画强度：calm / normal / chaotic；老模组没有就是空串。 */
    intensity?: 'calm' | 'normal' | 'chaotic' | '';
    /** 当前样式此刻的参数值（内置样式才有），和被控端「更多设置」里的滑杆一一对应。 */
    tuningValues?: Record<string, unknown>;
};

/** 局域网联动状态，原生 `StateJson.lanJson()` 原样给过来。 */
export type LanState = {
    /** 联动总开关（关掉后完全不碰局域网）。 */
    enabled: boolean;
    /** 联动角色：host=被控端，control=控制端，device=KT 版（旧原生只有 'lan'，读取时归一化成 control）。 */
    target: LanRole;
    role?: LanRole;
    connected: boolean;
    scanning: boolean;
    host: string;
    port: number;
    /** 当前连接/本机被控端的设备名。 */
    name: string;
    /** 当前连接的控制端所连被控端 id；旧原生没有。 */
    hostId?: string;
    error: string;
    peers: LanPeer[];
    /** 控制端选中的设备 id（lanSelectPeer 写入）。 */
    selectedPeerId?: string;
    /** 被控端权限：控制端读远程权限；被控端读本机权限。旧原生可能没有。 */
    permissions?: LanPermissions | null;
    /** 被控端能力（控制端读）；旧原生可能没有。 */
    capabilities?: LanCapabilities | null;
    /** 控制端接受开关；缺省按 true/true/false 处理。 */
    accept?: LanAccept;
    /** 被控端的样式（目录 + 当前值）；老模组/没连上是 null。 */
    styles?: LanStyles | null;
    styleRev?: number;
    themeRev?: number;
    /** 被控端音量 0..1 和静音（联动设置里的音量条回显）。 */
    volume?: number;
    muted?: boolean;
    /** 被控端服务状态（角色 host 时有效）；旧原生没有。 */
    hostService?: LanHostServiceState | null;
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
     * 多端同步状态：角色（被控端 / 控制端 / KT 版）、连接情况、扫描到的设备，
     * 以及被控端/控制端的权限、接受开关与样式目录。
     */
    lan?: LanState;
    position: number;
    speed?: number;
    /**
     * 远端正在用的主题（控制端接受主题时套用；被控端有覆盖时是覆盖后的主题）：
     * 强调色、关键词高亮色。老版本模组/没连上时是 null。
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
    /** 本机推断队列（非 Folia/LAN 联动）的版本号；变了网页才拉带队列的完整状态。 */
    queueRev?: number;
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
    /** 强制横屏：壁纸层（只转壁纸里的 WebView，不动系统方向）。 */
    forceLandscapeWallpaper?: boolean;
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
    updateNotes?: string;
    updateError?: string;
    ignoredUpdateVersion?: string;
    overlayEnabled?: boolean;
    overlayAllApps?: boolean;
    overlayOpacity?: number;
    /** 壁纸显示：把歌词舞台（保留背景与场景）画成动态壁纸。 */
    wallpaperDisplayEnabled?: boolean;
    /** 系统当前动态壁纸就是本应用的壁纸服务。 */
    wallpaperActive?: boolean;
    /** 壁纸服务正在渲染舞台（开关打开且系统壁纸是本应用）。 */
    wallpaperRunning?: boolean;
    /** 壁纸层触摸支持：只转发点击给壁纸页上的播放控件，不吃手势。 */
    wallpaperTouchEnabled?: boolean;
    /** 壁纸层播放条距底部的高度（dp），只作用于壁纸层。 */
    wallpaperBarHeight?: number;
    /** 壁纸独立背景：只给壁纸层用的图片 / 视频，不跟全局的背景设置。 */
    wallpaperBackgroundEnabled?: boolean;
    wallpaperBackgroundKind?: 'image' | 'video' | string;
    /** 已上传的壁纸背景文件名（空 = 还没上传）；路径是 /wallpaper-bg/<name>。 */
    wallpaperBackgroundFile?: string;
    /** 「独立背景」用到：壁纸 / 小部件。 */
    wallpaperOwnBackgroundOnWallpaper?: boolean;
    wallpaperOwnBackgroundOnWidget?: boolean;
    /** 壁纸 / 小部件选用的背景模式（和锁屏一样来自背景注册表）；空 = 跟随全局。 */
    wallpaperBackgroundMode?: string;
    widgetBackgroundMode?: string;
    /** 是否在壁纸 / 小部件层隐藏底部字幕（翻译）层。 */
    wallpaperHideSubtitle?: boolean;
    widgetHideSubtitle?: boolean;
    /** 1/2/3 号固定样式小部件各自锁定的样式 id。 */
    widgetSlot1Style?: string;
    widgetSlot2Style?: string;
    widgetSlot3Style?: string;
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
    /** Live Update 歌词通知：实时显示当前分词。 */
    liveUpdateLyricsEnabled?: boolean;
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
    nativeSegRev?: number;
    lyricStatus: string;
    manual: boolean;
};

export type WordData = { t: string; s: number; e: number };
export type LineData = {
    s: number; e: number; t: string; tr?: string; ro?: string; w?: WordData[];
    /** 原生拆好的 autoWordSegments（切分后逐段拼回去必须等于 t）。 */
    autoWordSegments?: string[];
};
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
    setForceLandscape?: (enabled: boolean, main: boolean, overlay: boolean, lock: boolean, remote: boolean, wallpaper: boolean) => void;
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
    /** v2：控制端选中扫描到的设备（之后 lanConnect(code) 连它）。 */
    lanSelectPeer?: (id: string) => string;
    /** v2：被控端自己的状态（含二维码 data URL、6 位码、客户端）；旧原生没有。 */
    lanHostStatus?: () => string;
    /** v2：开关被控端配对窗口。 */
    lanHostPairWindow?: (open: boolean) => void;
    lanHostRotate?: () => void;
    lanHostRevokeAll?: () => void;
    lanHostRevokeClient?: (id: string) => void;
    lanHostClearThemeOverride?: () => void;
    /** v2：被控端 Web 宿主代理推送本机样式/主题。 */
    lanHostPush?: (json: string) => void;
    /** v2：取被控端待执行的样式命令（since 之后未 ack 的），返回 JSON 数组。 */
    lanHostCommands?: (since: number) => string;
    lanHostAck?: (seq: number) => void;
    /** v2：控制端把样式补丁回传给被控端。 */
    lanApplyStyle?: (json: string) => void;
    /** v2：控制端用本机主题覆盖被控端。 */
    lanPushTheme?: (json: string) => void;
    /** v2：控制端把本机当前歌词推到被控端，返回 {"ok":...} JSON。 */
    lanPushLyrics?: () => string;
    /** task-10：原生 StyleSync 握手（同步返回 hello JSON）；旧原生没有。 */
    styleSyncHello?: () => string;
    /** task-10：页面把本页样式快照 / 应用结果上报给原生 StyleSync。 */
    styleSyncReport?: (json: string) => void;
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
    /** 桌面图标：预设走 activity-alias，自定义图片走桌面快捷方式（回调 id 由前端生成）。 */
    appIconState?: () => string;
    setAppIconPreset?: (id: string) => string;
    pickAppIcon?: (callbackId: string) => void;
    setAppIconFromCover?: (coverUrl: string, callbackId: string) => void;
    setFixedWake?: (enabled: boolean, packageName: string) => void;
    checkUpdate?: (force: boolean) => boolean;
    ignoreUpdate?: (version: string) => void;
    reloadOverlay?: () => void;
    /** 壁纸显示开关；返回 false 表示还没把本应用设为动态壁纸（原生已打开系统预览）。 */
    setWallpaperDisplay?: (enabled: boolean) => boolean;
    /** 壁纸层触摸支持（只吃点击）；原生按它决定是否向系统要桌面触摸事件。 */
    setWallpaperTouch?: (enabled: boolean) => boolean;
    /** 壁纸层播放条距底部的高度（dp），只影响壁纸层。 */
    setWallpaperBarHeight?: (heightDp: number) => void;
    setWallpaperBackgroundEnabled?: (enabled: boolean) => boolean;
    setWallpaperBackgroundKind?: (kind: string) => void;
    clearWallpaperBackground?: () => void;
    pickWallpaperBackground?: (kind: string, callbackId: string) => void;
    setWallpaperBackgroundMode?: (mode: string) => void;
    setWidgetBackgroundMode?: (mode: string) => void;
    setWallpaperHideSubtitle?: (enabled: boolean) => void;
    setWidgetHideSubtitle?: (enabled: boolean) => void;
    setWidgetSlotStyle?: (slot: number, mode: string) => void;
    setSurfaceBackground?: (mode: string, wallpaper: boolean, widget: boolean) => void;
    setSurfaceHideSubtitle?: (wallpaper: boolean, widget: boolean) => void;
    setOwnBackgroundTargets?: (wallpaper: boolean, widget: boolean) => void;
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
    setLiveUpdateLyricsEnabled?: (enabled: boolean) => boolean;
    setLiveUpdateLyricsTimeline?: (json: string) => void;
    openLiveUpdateSettings?: () => void;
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
    applyEditedLyric?: (trackKey: string, payload: string) => boolean;
    clearMatch?: () => void;
    modMarketCatalog?: () => string;
    /** 后台拉模组市场目录；结果经 consumeCallback(callbackId) 轮询取走，不阻塞页面。 */
    modMarketCatalogAsync?: (callbackId: string) => void;
    modMarketReadme?: (url: string) => string;
    /** 模组市场安装任务的下载进度（按 installMarketModAsync 的 callbackId 查询）。 */
    modMarketInstallStatus?: (callbackId: string) => string;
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
    forceLandscapeWallpaper: false,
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
    updateNotes: '',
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
    liveUpdateLyricsEnabled: false,
    overlayRunning: false,
    overlayPermission: false,
    overlayUsageAccess: false,
    batteryOptimizationIgnored: false,
    lyricApiEnabled: false,
    lyricApiMode: 'send_lyricon',
    version: '1.0.7',
    lyricRev: 1,
    nativeSegRev: 0,
    lyricStatus: '演示歌词',
    manual: false,
};

let demoTick = 0;

const LAN_ROLE_VALUES: readonly LanRole[] = ['host', 'control', 'device'];

/** 原生/旧版字段归一化成角色：旧 "lan" 视作控制端；缺省回退 device（KT）。 */
export const normalizeLanRole = (value: unknown, fallback: LanRole = 'device'): LanRole => {
    if (value === 'host' || value === 'control' || value === 'device') return value;
    if (value === 'lan') return 'control';
    return fallback;
};

/** 把可能来自旧原生或半截 JSON 的权限对象补全：缺的键用 fallback。 */
export const normalizeLanPermissions = (value: unknown, fallback = true): LanPermissions => {
    const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const pick = (key: string) => (typeof raw[key] === 'boolean' ? raw[key] as boolean : fallback);
    return {
        allowTransport: pick('allowTransport'),
        allowVolume: pick('allowVolume'),
        allowQueue: pick('allowQueue'),
        allowLyrics: pick('allowLyrics'),
        allowTheme: pick('allowTheme'),
        allowStyle: pick('allowStyle'),
        allowPair: pick('allowPair'),
    };
};

/** 扁平主题：接受对象或 JSON 字符串；一个颜色/名字都没有就当作没有。 */
export const normalizeLanTheme = (value: unknown): LanTheme | null => {
    let raw: unknown = value;
    if (typeof raw === 'string') {
        try {
            raw = JSON.parse(raw);
        } catch {
            return null;
        }
    }
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as Record<string, unknown>;
    const text = (key: string) => (typeof record[key] === 'string' ? record[key] as string : undefined);
    const theme: LanTheme = {
        name: text('name'),
        accentColor: text('accentColor'),
        primaryColor: text('primaryColor'),
        secondaryColor: text('secondaryColor'),
        backgroundColor: text('backgroundColor'),
        isDaylight: typeof record.isDaylight === 'boolean' ? record.isDaylight : undefined,
        wordColors: Array.isArray(record.wordColors)
            ? record.wordColors
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                .map(item => ({ word: String(item.word ?? ''), color: String(item.color ?? '') }))
                .filter(item => item.word && item.color)
            : undefined,
    };
    if (!theme.name && !theme.accentColor && !theme.primaryColor && !theme.backgroundColor) return null;
    return theme;
};

/** 旧 StateJson 没有 role/accept：在这里统一补成 v2 形状，旧字段尽量保留。 */
const normalizeLanState = (lan: LanState | undefined): LanState | undefined => {
    if (!lan || typeof lan !== 'object') return lan;
    const role = normalizeLanRole(lan.role, normalizeLanRole(lan.target, 'device'));
    const acceptRaw = lan.accept && typeof lan.accept === 'object' ? lan.accept : null;
    const accept: LanAccept = {
        lyrics: acceptRaw?.lyrics !== false,
        theme: acceptRaw?.theme !== false,
        style: acceptRaw?.style === true,
    };
    return {
        ...lan,
        target: role,
        role,
        peers: Array.isArray(lan.peers) ? lan.peers : [],
        accept,
    };
};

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
        const parsed = JSON.parse(raw) as StateData;
        if (parsed && parsed.lan) parsed.lan = normalizeLanState(parsed.lan);
        return parsed;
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
    wallpaper = false,
) {
    try {
        bridge?.setForceLandscape?.(enabled, main, overlay, lock, remote, wallpaper);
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

export type NativeAppIconState = {
    ok?: boolean;
    current?: string;
    presets?: string[];
    shortcutSupported?: boolean;
    customShortcutPinned?: boolean;
    legacyShortcutPinned?: boolean;
    customMode?: string;
};

export type NativeAppIconResult = {
    ok: boolean;
    current?: string;
    requested?: boolean;
    updated?: boolean;
    pinned?: boolean;
    customMode?: string;
    error?: string;
    warning?: string;
};

export function nativeAppIconState(): NativeAppIconState | null {
    try {
        const raw = bridge?.appIconState?.();
        return raw ? JSON.parse(raw) as NativeAppIconState : null;
    } catch (_) {
        return null;
    }
}

export function setNativeAppIconPreset(id: string): NativeAppIconResult {
    if (!bridge?.setAppIconPreset) return { ok: false, error: '当前环境不支持切换桌面图标' };
    try {
        const raw = bridge.setAppIconPreset(id);
        return raw ? JSON.parse(raw) as NativeAppIconResult : { ok: false, error: '切换图标无返回' };
    } catch (_) {
        return { ok: false, error: '切换图标失败' };
    }
}

const appIconCallbacks = new Map<string, (result: NativeAppIconResult) => void>();
let appIconHookInstalled = false;

function requestNativeAppIcon(invoke: (callbackId: string) => void): Promise<NativeAppIconResult> {
    return new Promise(resolve => {
        if (!appIconHookInstalled) {
            appIconHookInstalled = true;
            (window as unknown as {
                __foliaAppIconResult?: (id: string, raw: string) => void;
            }).__foliaAppIconResult = (id, raw) => {
                const callback = appIconCallbacks.get(id);
                if (!callback) return;
                appIconCallbacks.delete(id);
                try {
                    callback(JSON.parse(raw) as NativeAppIconResult);
                } catch (_) {
                    callback({ ok: false, error: '图标返回格式错误' });
                }
            };
        }
        const callbackId = `lite-app-icon-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        appIconCallbacks.set(callbackId, resolve);
        try {
            invoke(callbackId);
        } catch (_) {
            appIconCallbacks.delete(callbackId);
            resolve({ ok: false, error: '调用原生图标功能失败' });
            return;
        }
        // Gecko 走 consumeCallback 轮询；普通 WebView 原生会直接调上面的全局回调。
        pollNativeCallback(callbackId, '__foliaAppIconResult');
    });
}

export function pickNativeAppIcon(): Promise<NativeAppIconResult> {
    if (!bridge?.pickAppIcon) return Promise.resolve({ ok: false, error: '当前环境不支持上传图片' });
    return requestNativeAppIcon(id => bridge?.pickAppIcon?.(id));
}

export function setNativeAppIconFromCover(coverUrl: string): Promise<NativeAppIconResult> {
    if (!bridge?.setAppIconFromCover) {
        return Promise.resolve({ ok: false, error: '当前环境不支持歌曲封面图标' });
    }
    if (!coverUrl) return Promise.resolve({ ok: false, error: '当前歌曲没有可用封面' });
    return requestNativeAppIcon(id => bridge?.setAppIconFromCover?.(coverUrl, id));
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

/**
 * 壁纸显示开关。返回 false 表示还缺动态壁纸权限：原生已经打开了系统给本应用动态壁纸的
 * 预览页，用户点「设为壁纸」后当前壁纸就被替换成 Folia 的舞台。
 */
export function setWallpaperDisplay(enabled: boolean): boolean {
    try {
        return Boolean(bridge?.setWallpaperDisplay?.(enabled));
    } catch (_) {
        return false;
    }
}

/** 壁纸层触摸支持：打开后桌面上的点击会转发到壁纸里的播放控件（只吃点击，不吃手势）。 */
export function setWallpaperTouch(enabled: boolean): boolean {
    try {
        return Boolean(bridge?.setWallpaperTouch?.(enabled));
    } catch (_) {
        return false;
    }
}

/** 壁纸层播放条距屏幕底部的高度（dp），只写原生设置、只对壁纸层生效。 */
export function setWallpaperBarHeight(heightDp: number) {
    try {
        bridge?.setWallpaperBarHeight?.(Math.round(heightDp));
    } catch (_) {
        // ignore
    }
}

/** 壁纸 / 小部件独立选背景（和锁屏同一套背景模式）；空字符串 = 跟随全局背景。 */
export function setWallpaperBackgroundMode(mode: string) {
    try {
        bridge?.setWallpaperBackgroundMode?.(mode);
    } catch (_) {
        // ignore
    }
}

export function setWidgetBackgroundMode(mode: string) {
    try {
        bridge?.setWidgetBackgroundMode?.(mode);
    } catch (_) {
        // ignore
    }
}

/** 只在对应表面隐藏底部字幕（翻译）层。 */
export function setWallpaperHideSubtitle(enabled: boolean) {
    try {
        bridge?.setWallpaperHideSubtitle?.(enabled);
    } catch (_) {
        // ignore
    }
}

export function setWidgetHideSubtitle(enabled: boolean) {
    try {
        bridge?.setWidgetHideSubtitle?.(enabled);
    } catch (_) {
        // ignore
    }
}

/** 1/2/3 号固定样式小部件：先在设置里选好样式，再到系统桌面添加对应编号的小部件。 */
export function setWidgetSlotStyle(slot: 1 | 2 | 3, mode: string) {
    try {
        bridge?.setWidgetSlotStyle?.(slot, mode);
    } catch (_) {
        // ignore
    }
}

/** 一次原子更新「独立背景」的选择和两个应用复选框，避免中间状态让壁纸/小部件闪回全局背景。 */
export function setSurfaceBackground(mode: string, wallpaper: boolean, widget: boolean) {
    try {
        bridge?.setSurfaceBackground?.(mode, wallpaper, widget);
    } catch (_) {
        // ignore
    }
}

/** 一次原子更新「隐藏字幕层」在壁纸 / 小部件上的复选框。 */
export function setSurfaceHideSubtitle(wallpaper: boolean, widget: boolean) {
    try {
        bridge?.setSurfaceHideSubtitle?.(wallpaper, widget);
    } catch (_) {
        // ignore
    }
}

/** 「独立背景」的用到复选框：壁纸 / 小部件。 */
export function setOwnBackgroundTargets(wallpaper: boolean, widget: boolean) {
    try {
        bridge?.setOwnBackgroundTargets?.(wallpaper, widget);
    } catch (_) {
        // ignore
    }
}

/** 壁纸独立背景：开关、类型、上传 / 清除。只影响壁纸层，不写全局背景 store。 */
export function setWallpaperBackgroundEnabled(enabled: boolean): boolean {
    try {
        return Boolean(bridge?.setWallpaperBackgroundEnabled?.(enabled));
    } catch (_) {
        return false;
    }
}

export function setWallpaperBackgroundKind(kind: 'image' | 'video') {
    try {
        bridge?.setWallpaperBackgroundKind?.(kind);
    } catch (_) {
        // ignore
    }
}

export function clearWallpaperBackground() {
    try {
        bridge?.clearWallpaperBackground?.();
    } catch (_) {
        // ignore
    }
}

export type NativeWallpaperBackgroundAsset = {
    ok?: boolean;
    name?: string;
    kind?: string;
    size?: number;
    error?: string;
};

let wallpaperBgCallback: ((asset: NativeWallpaperBackgroundAsset) => void) | null = null;
let wallpaperBgCallbackId = '';
let wallpaperBgHookInstalled = false;

export function pickWallpaperBackground(kind: 'image' | 'video'): Promise<NativeWallpaperBackgroundAsset> {
    return new Promise((resolve, reject) => {
        if (!bridge?.pickWallpaperBackground) {
            reject(new Error('当前环境不支持选择壁纸背景'));
            return;
        }
        if (!wallpaperBgHookInstalled) {
            wallpaperBgHookInstalled = true;
            (window as unknown as {
                __foliaWallpaperBackgroundPicked?: (id: string, raw: string) => void;
            }).__foliaWallpaperBackgroundPicked = (id, raw) => {
                if (id !== wallpaperBgCallbackId || !wallpaperBgCallback) return;
                const callback = wallpaperBgCallback;
                wallpaperBgCallback = null;
                wallpaperBgCallbackId = '';
                try {
                    callback(JSON.parse(raw) as NativeWallpaperBackgroundAsset);
                } catch {
                    callback({ ok: false, error: '返回格式错误' });
                }
            };
        }
        wallpaperBgCallbackId = `lite-wallpaper-bg-${Date.now()}`;
        wallpaperBgCallback = asset => {
            if (asset.ok && asset.name) resolve(asset);
            else reject(new Error(asset.error || '未选择文件'));
        };
        bridge.pickWallpaperBackground(kind, wallpaperBgCallbackId);
        pollNativeCallback(wallpaperBgCallbackId, '__foliaWallpaperBackgroundPicked');
    });
}

export function wallpaperBackgroundAssetUrl(name: string): string {
    return `${window.location.origin}/wallpaper-bg/${encodeURIComponent(name)}`;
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

/** Live Update 歌词通知开关；原生负责通知权限与 Android 16+ 的实况更新提升设置。 */
export function setLiveUpdateLyricsEnabled(enabled: boolean): boolean {
    try {
        return Boolean(bridge?.setLiveUpdateLyricsEnabled?.(enabled));
    } catch (_) {
        return false;
    }
}

/** 把 icu-folia / 用户分词生成的逐词时间轴推给原生，由原生通知服务按播放位置更新分词。 */
export function setLiveUpdateLyricsTimeline(json: string) {
    try {
        bridge?.setLiveUpdateLyricsTimeline?.(json);
    } catch (_) {
        // ignore
    }
}

/** 打开系统实况更新提升设置（Android 16+）或应用通知设置。 */
export function openLiveUpdateSettings() {
    try {
        bridge?.openLiveUpdateSettings?.();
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

export function openPermission(kind: 'notification' | 'overlay' | 'usage' | 'appIcon' | 'wallpaper') {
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

/* ---------------------------------------------------------------- 多端同步（LAN 联动） */

/** 扫同一局域网里的设备；扫描在原生后台跑，结果从 state().lan 里读。 */
export function lanScan(): string {
    try {
        return bridge?.lanScan?.() ?? '';
    } catch (_) {
        return '';
    }
}

/** 选中扫描到的设备（v2）；之后用 6 位配对码或已存 token 连接。 */
export function lanSelectPeer(id: string): string {
    try {
        return bridge?.lanSelectPeer?.(id) ?? '';
    } catch (_) {
        return '';
    }
}

/** 连接选中的设备（v2）；旧原生只认 6 位码并连第一台。连没连上看 state().lan.connected。 */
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

/** 旧版原生是否带被控端状态接口（缺了就在设置页显示「需要更新」并退回 state 里的轻量信息）。 */
export function hasLanHostBridge(): boolean {
    return typeof bridge?.lanHostStatus === 'function';
}

/** 旧版原生是否带被控端宿主代理接口（推送 + 命令队列）；缺失时宿主代理静默停用。 */
export function hasLanHostProxy(): boolean {
    return typeof bridge?.lanHostCommands === 'function' && typeof bridge?.lanHostPush === 'function';
}

/* ---------------------------------------------------------------- 原生 StyleSync（task-10） */

export type StyleSyncHello = {
    active?: boolean;
    ready?: boolean;
    rev?: number;
    role?: 'host' | 'control' | 'device' | string;
    acceptStyle?: boolean;
    connected?: boolean;
    source?: string;
    styles?: {
        mode?: string;
        background?: string;
        intensity?: string;
        tuningValues?: Record<string, unknown>;
    } | null;
    theme?: unknown;
};

/** 新原生是否带 StyleSync 握手（有则样式同步交给原生；旧原生继续走 useLanSync 的旧逻辑）。 */
export function hasStyleSync(): boolean {
    return typeof bridge?.styleSyncHello === 'function';
}

/** 取原生 StyleSync 当前状态（hello）；缺失/解析失败返回 null。 */
export function styleSyncHello(): StyleSyncHello | null {
    try {
        const raw = bridge?.styleSyncHello?.();
        if (!raw) return null;
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' ? parsed as StyleSyncHello : null;
    } catch (_) {
        return null;
    }
}

/** 上报本页样式快照（origin='local' 用户改动 / origin='applied' 应用原生样式后的实际值）。 */
export function styleSyncReport(report: Record<string, unknown>): void {
    try {
        bridge?.styleSyncReport?.(JSON.stringify(report));
    } catch (_) {
        // ignore
    }
}

/** 被控端自己的运行状态（含二维码 data URL、6 位码、已配对客户端）；缺失/解析失败返回 null。 */
export function lanHostStatus(): LanHostStatusData | null {
    try {
        const raw = bridge?.lanHostStatus?.();
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== 'object') return null;
        const clients = Array.isArray(parsed.clients)
            ? parsed.clients
                .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
                .map(item => ({
                    id: String(item.id ?? ''),
                    name: String(item.name ?? ''),
                    platform: String(item.platform ?? ''),
                    online: Boolean(item.online),
                    lastSeen: Number(item.lastSeen) || 0,
                }))
                .filter(item => item.id)
            : [];
        return {
            running: Boolean(parsed.running),
            port: Number(parsed.port) || 0,
            id: String(parsed.id ?? ''),
            name: String(parsed.name ?? ''),
            code: String(parsed.code ?? ''),
            codeExpiresInMs: Number(parsed.codeExpiresInMs) || 0,
            linkUrl: String(parsed.linkUrl ?? ''),
            qrDataUrl: String(parsed.qrDataUrl ?? ''),
            addresses: Array.isArray(parsed.addresses) ? parsed.addresses.map(item => String(item)) : [],
            pairWindowOpen: Boolean(parsed.pairWindowOpen),
            pairBlockedUntil: Number(parsed.pairBlockedUntil) || 0,
            clients,
            permissions: normalizeLanPermissions(parsed.permissions, true),
            themeOverride: normalizeLanTheme(parsed.themeOverride),
        };
    } catch (_) {
        return null;
    }
}

/** 开/关被控端配对窗口（只在被控端配对页打开时放行 /api/pair）。 */
export function lanHostPairWindow(open: boolean) {
    try {
        bridge?.lanHostPairWindow?.(open);
    } catch (_) {
        // ignore
    }
}

/** 换一个 6 位配对码；5 分钟有效、配对成功也会自动换。 */
export function lanHostRotate() {
    try {
        bridge?.lanHostRotate?.();
    } catch (_) {
        // ignore
    }
}

/** 清空全部已配对的控制端（token 全部作废）。 */
export function lanHostRevokeAll() {
    try {
        bridge?.lanHostRevokeAll?.();
    } catch (_) {
        // ignore
    }
}

/** 单独移除一个已配对的控制端。 */
export function lanHostRevokeClient(id: string) {
    try {
        if (id) bridge?.lanHostRevokeClient?.(id);
    } catch (_) {
        // ignore
    }
}

/** 被控端恢复本机主题（清掉控制端推来的主题覆盖）。 */
export function lanHostClearThemeOverride() {
    try {
        bridge?.lanHostClearThemeOverride?.();
    } catch (_) {
        // ignore
    }
}

/** 被控端宿主代理推送：payload = { styles?: LanStyles; theme?: LanTheme | null }。 */
export function lanHostPush(payload: { styles?: LanStyles; theme?: LanTheme | null }) {
    try {
        if (typeof bridge?.lanHostPush !== 'function') return;
        bridge.lanHostPush(JSON.stringify(payload));
    } catch (_) {
        // ignore
    }
}

/** 取被控端待执行的样式命令；返回 {seq,cmd,value} 数组，应用后必须 lanHostAck(seq)。 */
export function lanHostCommands(since = 0): LanHostCommand[] {
    try {
        const raw = bridge?.lanHostCommands?.(since);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        return parsed
            .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
            .map(item => ({
                seq: Number(item.seq),
                cmd: String(item.cmd ?? ''),
                value: item.value,
                at: Number(item.at) || 0,
            }))
            .filter(item => Number.isFinite(item.seq) && item.cmd);
    } catch (_) {
        return [];
    }
}

/** 确认某条被控端命令已处理（无论应用成功还是忽略，都要 ack，避免队列卡死）。 */
export function lanHostAck(seq: number) {
    try {
        if (Number.isFinite(seq)) bridge?.lanHostAck?.(seq);
    } catch (_) {
        // ignore
    }
}

/** 控制端把本机样式改动回传给被控端：patch = {mode?,background?,intensity?,tuning?}。 */
export function lanApplyStyle(patch: LanStylePatch) {
    try {
        if (!patch || !Object.keys(patch).length) return;
        bridge?.lanApplyStyle?.(JSON.stringify(patch));
    } catch (_) {
        // ignore
    }
}

/** 控制端用本机主题覆盖被控端（被控端以覆盖层显示，直到恢复本机主题/切角色/关闭）。 */
export function lanPushTheme(theme: LanTheme) {
    try {
        bridge?.lanPushTheme?.(JSON.stringify(theme));
    } catch (_) {
        // ignore
    }
}

/** 控制端把本机当前歌词推到被控端；返回原生给的 {"ok":...} JSON（旧原生返回空串）。 */
export function lanPushLyrics(): string {
    try {
        return bridge?.lanPushLyrics?.() ?? '';
    } catch (_) {
        return '';
    }
}

/** 让被控端切歌词样式（id 来自 state().lan.styles.modes）。 */
export function setLanStyle(id: string) {
    try {
        bridge?.lanSetStyle?.(id);
    } catch (_) {
        // ignore
    }
}

/** 让被控端切背景（id 来自 state().lan.styles.backgrounds）。 */
export function setLanBackground(id: string) {
    try {
        bridge?.lanSetBackground?.(id);
    } catch (_) {
        // ignore
    }
}

/** 让被控端改动画强度（calm / normal / chaotic）。 */
export function setLanIntensity(value: string) {
    try {
        bridge?.lanSetIntensity?.(value);
    } catch (_) {
        // ignore
    }
}

/** 改被控端当前样式参数；patch 只带变了的键。 */
export function setLanTuning(mode: string, patch: Record<string, number | boolean | string>) {
    try {
        if (!mode || Object.keys(patch).length === 0) return;
        bridge?.lanSetTuning?.(mode, JSON.stringify(patch));
    } catch (_) {
        // ignore
    }
}

/** 让被控端把当前样式参数恢复默认、动画强度回到「标准」。 */
export function resetLanStyle() {
    try {
        bridge?.lanResetStyle?.();
    } catch (_) {
        // ignore
    }
}

/** 调被控端音量（0..1）；拖完松手再发，别每一帧都打一次局域网。 */
export function setLanVolume(value: number) {
    try {
        bridge?.lanSetVolume?.(Math.min(1, Math.max(0, value)));
    } catch (_) {
        // ignore
    }
}

/** 被控端静音开关。 */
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

export function pollSearch(token: number): { done: boolean; coversPending?: boolean; items: SearchItem[] } {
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

/** 把 FIA 编辑器保存的当前曲目歌词写回原生，渲染、悬浮窗和重启恢复都走同一份。 */
export function applyEditedLyric(trackKey: string, payload: string): boolean {
    try {
        return Boolean(bridge?.applyEditedLyric?.(trackKey, payload));
    } catch (_) {
        return false;
    }
}

export function clearMatch() {
    bridge?.clearMatch?.();
}

export type ModMarketAnswer = {
    ok: boolean;
    body: string;
    error?: string;
    /** 实际响应的市场站点（镜像探测后选择的那一个）。 */
    origin?: string;
    /** 相对资源（预览图等）应拼接的地址前缀；中继源时可能是转发地址而非 origin 本身。 */
    assetBase?: string;
    /** 胜出的源标识（official / vercel-legacy / mirror:... / relay-...），便于诊断。 */
    source?: string;
    relay?: boolean;
    mirror?: boolean;
    probeMs?: number;
};

export type ModInstallProgress = {
    phase: 'download' | 'verify' | 'install' | 'done' | 'error';
    received?: number;
    total?: number;
    origin?: string;
    error?: string;
};

export function fetchModMarketCatalog(): ModMarketAnswer {
    try {
        const raw = bridge?.modMarketCatalog?.() ?? '';
        return raw ? JSON.parse(raw) as ModMarketAnswer : { ok: false, body: '', error: 'bridge-unavailable' };
    } catch (_) {
        return { ok: false, body: '', error: 'bridge-error' };
    }
}

/**
 * 不阻塞 WebView 的模组市场目录请求：原生后台线程去探测线路，页面轮询结果。
 * 旧包没有 modMarketCatalogAsync 时退回不联网的同步缓存读取。
 */
export async function fetchModMarketCatalogAsync(): Promise<ModMarketAnswer> {
    if (!bridge?.modMarketCatalogAsync) return fetchModMarketCatalog();
    const id = `mod-catalog-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
        bridge.modMarketCatalogAsync(id);
    } catch (_) {
        return { ok: false, body: '', error: 'bridge-error' };
    }
    const raw = await waitNativeResult(id);
    if (!raw) return { ok: false, body: '', error: '市场读取超时' };
    try {
        return JSON.parse(raw) as ModMarketAnswer;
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

function waitNativeResult(id: string, onProgress?: (progress: ModInstallProgress) => void): Promise<string> {
    return new Promise(resolve => {
        let attempts = 0;
        let lastProgress = '';
        const tick = () => {
            const progressRaw = bridge?.modMarketInstallStatus?.(id) ?? '';
            if (progressRaw && progressRaw !== lastProgress) {
                lastProgress = progressRaw;
                try {
                    onProgress?.(JSON.parse(progressRaw) as ModInstallProgress);
                } catch {
                    // ignore malformed progress
                }
            }
            const raw = bridge?.consumeCallback?.(id);
            if (raw) {
                resolve(raw);
                return;
            }
            if (++attempts > 2400) {
                resolve('');
                return;
            }
            window.setTimeout(tick, 150);
        };
        window.setTimeout(tick, 150);
    });
}

export async function installMarketMod(url: string, sha256: string, onProgress?: (progress: ModInstallProgress) => void): Promise<{ ok: boolean; id?: string; error?: string }> {
    const nativeInstall = bridge?.installMarketMod;
    if (!nativeInstall) return { ok: false, error: '当前环境不支持安装' };
    const id = `market-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (bridge?.installMarketModAsync) {
        try {
            bridge.installMarketModAsync(url, sha256, id);
            const raw = await waitNativeResult(id, onProgress);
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
        const raw = await waitNativeResult(id, onProgress);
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

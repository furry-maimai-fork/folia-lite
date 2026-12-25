// 设置搜索用的静态索引：每一项都带「怎么走到它」的点击路径，不在运行时扫页面。
// 新增设置时按下表加一条（见 SETTINGS_INDEX.md）。
//
// path 每一步：
//   · { row }         点这一行右侧的「打开 / 查看 / 调整 / 时长」按钮（弹层/面板类入口）
//   · { row, action } 点这一行里文字（或 aria-label）等于 action 的按钮
//   · { trigger }     点 aria-label 等于它的步进行（歌词样式 / 背景类型），展开选择器
//   · { more: true }  点选择器里的「更多设置」，展开参数块
//   · { tab }         切到面板顶部的页签（AI / 歌词 / …）
// `gate` 是「这一项当前不显示时，退而高亮哪个开关」；kind === 'modal' 的项点下去就是把入口本身打开。

export type SettingStep = {
    tab?: string;
    row?: string;
    action?: string;
    trigger?: string;
    more?: boolean;
};

export type StaticSettingEntry = {
    id: string;
    labelKey: string;
    label: string;
    path: SettingStep[];
    /** 目标不是一整行，而是某一行里的按钮（按钮文字默认等于 label，见 action）。 */
    inRow?: string;
    /** 行内按钮的文案 / aria-label；省略时用 label。 */
    action?: string;
    kind: 'row' | 'toggle' | 'select' | 'slider' | 'choice' | 'stepper' | 'modal' | 'button';
    gate?: string;
    gateKey?: string;
};

const PLAYBACK: SettingStep[] = [{ row: '播放与屏幕' }];
const FOLIA_LINK: SettingStep[] = [{ row: 'Folia 多端同步' }];
const REMOTE: SettingStep[] = [{ row: '妙控窗与显示' }];
const OVERLAY: SettingStep[] = [{ row: '悬浮窗与唤醒' }];
const PERFORMANCE: SettingStep[] = [{ row: '性能与歌词' }];
const FONT: SettingStep[] = [{ row: '性能与歌词' }, { row: '歌词字体', action: '选择歌词字体' }];
const SPECTRUM: SettingStep[] = [{ row: '性能与歌词' }, { row: '频谱', action: '频谱设置' }];
const SUBTITLE: SettingStep[] = [{ row: '字幕设置' }];
const STYLE_PARAMS: SettingStep[] = [{ trigger: '歌词样式' }, { more: true }];
const AI_TAB: SettingStep[] = [{ tab: 'AI' }];
const LYRICS_TAB: SettingStep[] = [{ tab: '歌词' }];

export const LITE_SETTINGS: StaticSettingEntry[] = [
    // ── 设置页顶层 ────────────────────────────────────────────────
    { id: 'language', labelKey: 'lite.language.title', label: '界面语言', path: [], kind: 'select' },
    { id: 'scene', labelKey: 'ui.scene', label: '场景', path: [], kind: 'stepper' },
    { id: 'lyric-style', labelKey: 'ui.animationMode', label: '歌词样式', path: [], kind: 'stepper' },
    { id: 'background-type', labelKey: 'options.visualizerBackgroundMode', label: '背景类型', path: [], kind: 'stepper' },
    { id: 'subtitle', labelKey: 'lite.settings.subtitles', label: '字幕设置', path: [], kind: 'modal' },
    { id: 'section-playback', labelKey: 'lite.settings.playbackSection', label: '播放与屏幕', path: [], kind: 'modal' },
    { id: 'section-app-icon', labelKey: 'lite.appIcon.title', label: '桌面图标', path: [], kind: 'modal' },
    { id: 'section-folia-link', labelKey: 'lite.link.title', label: 'Folia 多端同步', path: [], kind: 'modal' },
    { id: 'section-remote-window', labelKey: 'auto.fe9567beee', label: '妙控窗与显示', path: [], kind: 'modal' },
    { id: 'section-overlay', labelKey: 'auto.192d9f2d9a', label: '悬浮窗与唤醒', path: [], kind: 'modal' },
    { id: 'section-performance', labelKey: 'auto.b0c4b91e68', label: '性能与歌词', path: [], kind: 'modal' },

    // ── 播放与屏幕 ────────────────────────────────────────────────
    { id: 'auto-wake-on-start', labelKey: 'lite.settings.autoWakeOnStart', label: '进入后自动拉起播放', path: PLAYBACK, kind: 'toggle' },
    { id: 'keep-awake', labelKey: 'lite.settings.keepAwake', label: '保持屏幕常亮', path: PLAYBACK, kind: 'toggle' },
    { id: 'lock-screen-visualizer', labelKey: 'lite.settings.lockVisualizer', label: '锁屏显示可视化', path: PLAYBACK, kind: 'toggle' },
    { id: 'double-tap-pause', labelKey: 'lite.settings.doubleTap', label: '双击暂停/播放', path: PLAYBACK, kind: 'toggle' },
    { id: 'swipe-to-skip', labelKey: 'lite.settings.swipe', label: '左右滑动切歌', path: PLAYBACK, kind: 'toggle' },

    // ── Folia 多端同步（被控端 / 控制端 / KT 版） ──────────────────
    { id: 'folia-link-switch', labelKey: 'lite.link.switch', label: '启用多端同步', path: FOLIA_LINK, kind: 'toggle' },
    { id: 'folia-link-target', labelKey: 'lite.link.target', label: '同步角色', path: FOLIA_LINK, kind: 'choice', gate: '启用多端同步', gateKey: 'lite.link.switch' },
    // 被控端：状态 / 设备名 / 二维码与配对码 / 配对窗 / 客户端 / 权限 / 主题覆盖 / 提示
    { id: 'lan-host-status', labelKey: 'lite.link.hostStatus', label: '被控端状态', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-device-name', labelKey: 'lite.link.deviceName', label: '设备名称', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-qr', labelKey: 'lite.link.qrTitle', label: '配对二维码', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-code', labelKey: 'lite.link.pairCode', label: '配对码', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-rotate', labelKey: 'lite.link.rotate', label: '刷新', path: FOLIA_LINK, inRow: '配对码', kind: 'button', gate: '配对码', gateKey: 'lite.link.pairCode' },
    { id: 'lan-host-pair-window', labelKey: 'lite.link.pairWindow', label: '允许新设备配对', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-clients', labelKey: 'lite.link.clients', label: '已配对的控制端', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-clear-pair', labelKey: 'lite.link.clearPair', label: '清空配对', path: FOLIA_LINK, inRow: '已配对的控制端', kind: 'button', gate: '已配对的控制端', gateKey: 'lite.link.clients' },
    { id: 'lan-host-allow-transport', labelKey: 'lite.link.permTransport', label: '播放控制', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-allow-volume', labelKey: 'lite.link.permVolume', label: '音量', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-allow-queue', labelKey: 'lite.link.permQueue', label: '队列', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-allow-lyrics', labelKey: 'lite.link.permLyrics', label: '歌词回写', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-allow-theme', labelKey: 'lite.link.permTheme', label: '主题覆盖', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-allow-style', labelKey: 'lite.link.permStyle', label: '样式修改', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-allow-pair', labelKey: 'lite.link.permPair', label: '允许新配对', path: FOLIA_LINK, kind: 'toggle', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-theme-override', labelKey: 'lite.link.themeOverride', label: '控制端主题覆盖', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    { id: 'lan-host-restore-theme', labelKey: 'lite.link.restoreTheme', label: '恢复本机主题', path: FOLIA_LINK, inRow: '控制端主题覆盖', kind: 'button', gate: '控制端主题覆盖', gateKey: 'lite.link.themeOverride' },
    { id: 'lan-host-tips', labelKey: 'lite.link.tips', label: '使用提示', path: FOLIA_LINK, kind: 'row', gate: '被控端', gateKey: 'lite.link.host' },
    // 控制端：局域网 / 扫描 / 二维码 / 设备 / 配对码 / 连接 / 接受开关 / 权限 / 样式 / 音量 / 回写
    { id: 'lan-control-network', labelKey: 'lite.link.network', label: '局域网', path: FOLIA_LINK, kind: 'row', gate: '控制端', gateKey: 'lite.link.control' },
    { id: 'lan-control-scan', labelKey: 'lite.link.scan', label: '扫描', path: FOLIA_LINK, inRow: '局域网', kind: 'button', gate: '局域网', gateKey: 'lite.link.network' },
    { id: 'lan-control-scan-qr', labelKey: 'lite.link.scanQr', label: '从相册选二维码', path: FOLIA_LINK, inRow: '局域网', kind: 'button', gate: '局域网', gateKey: 'lite.link.network' },
    { id: 'lan-control-devices', labelKey: 'lite.link.devices', label: '发现设备', path: FOLIA_LINK, kind: 'row', gate: '局域网', gateKey: 'lite.link.network' },
    { id: 'lan-control-pair-code', labelKey: 'lite.link.pairCode', label: '配对码', path: FOLIA_LINK, kind: 'row', gate: '控制端', gateKey: 'lite.link.control' },
    { id: 'lan-control-connect', labelKey: 'lite.link.connect', label: '连接', path: FOLIA_LINK, inRow: '配对码', kind: 'button', gate: '配对码', gateKey: 'lite.link.pairCode' },
    { id: 'lan-control-connected', labelKey: 'lite.link.connected', label: '已连接', path: FOLIA_LINK, kind: 'row', gate: '配对码', gateKey: 'lite.link.pairCode' },
    { id: 'lan-control-disconnect', labelKey: 'lite.link.disconnect', label: '断开', path: FOLIA_LINK, inRow: '已连接', kind: 'button', gate: '已连接', gateKey: 'lite.link.connected' },
    { id: 'lan-control-accept-lyrics', labelKey: 'lite.link.acceptLyrics', label: '接受歌词', path: FOLIA_LINK, kind: 'toggle', gate: '控制端', gateKey: 'lite.link.control' },
    { id: 'lan-control-accept-theme', labelKey: 'lite.link.acceptTheme', label: '接受主题', path: FOLIA_LINK, kind: 'toggle', gate: '控制端', gateKey: 'lite.link.control' },
    { id: 'lan-control-accept-style', labelKey: 'lite.link.acceptStyle', label: '同步两端样式', path: FOLIA_LINK, kind: 'toggle', gate: '控制端', gateKey: 'lite.link.control' },
    { id: 'lan-control-permissions', labelKey: 'lite.link.permissionsTitle', label: '被控端权限', path: FOLIA_LINK, kind: 'row', gate: '控制端', gateKey: 'lite.link.control' },
    { id: 'lan-control-volume', labelKey: 'lite.link.volume', label: '被控端音量', path: FOLIA_LINK, kind: 'slider', gate: '已连接', gateKey: 'lite.link.connected' },
    { id: 'lan-control-mute', labelKey: 'lite.link.mute', label: '静音', path: FOLIA_LINK, inRow: '被控端音量', kind: 'button', gate: '被控端音量', gateKey: 'lite.link.volume' },
    { id: 'lan-control-write-lyrics', labelKey: 'lite.link.writeLyrics', label: '本机歌词同步到被控端', path: FOLIA_LINK, kind: 'button', gate: '接受歌词', gateKey: 'lite.link.acceptLyrics' },
    { id: 'lan-control-write-theme', labelKey: 'lite.link.writeTheme', label: '用本机主题覆盖被控端', path: FOLIA_LINK, kind: 'button', gate: '接受主题', gateKey: 'lite.link.acceptTheme' },
    { id: 'lan-control-style-intensity', labelKey: 'ui.animationIntensity', label: '动画强度', path: FOLIA_LINK, kind: 'button', gate: '控制端', gateKey: 'lite.link.control' },
    // KT 版（同一台手机上的 Folia）：保持原有逻辑
    { id: 'folia-link-open', labelKey: 'auto.7a68345a03', label: '打开 Folia', path: FOLIA_LINK, kind: 'button', gate: 'KT 版', gateKey: 'lite.link.device' },
    { id: 'folia-link-smart-beat', labelKey: 'auto.5334113a6b', label: '随拍律动', path: FOLIA_LINK, kind: 'toggle', gate: 'KT 版', gateKey: 'lite.link.device' },
    { id: 'folia-link-beat-strength', labelKey: 'auto.dae713bc7d', label: '轻拍强度', path: FOLIA_LINK, kind: 'slider', gate: 'KT 版', gateKey: 'lite.link.device' },
    { id: 'folia-link-downbeat-strength', labelKey: 'auto.f0335307a0', label: '重拍强度', path: FOLIA_LINK, kind: 'slider', gate: 'KT 版', gateKey: 'lite.link.device' },

    // ── 妙控窗与显示 ──────────────────────────────────────────────
    { id: 'remote-window', labelKey: 'auto.4acf1a0a47', label: '妙控窗', path: REMOTE, kind: 'toggle' },
    { id: 'remote-filter', labelKey: 'auto.954c5db889', label: '仅在指定应用显示', path: REMOTE, kind: 'toggle', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-filter-mode', labelKey: 'auto.8f74cd015b', label: '白名单', path: REMOTE, inRow: '仅在指定应用显示', kind: 'button', gate: '仅在指定应用显示', gateKey: 'auto.954c5db889' },
    { id: 'remote-app-picker', labelKey: 'auto.9ec480c1e4', label: '选择应用', path: REMOTE, inRow: '仅在指定应用显示', kind: 'button', gate: '仅在指定应用显示', gateKey: 'auto.954c5db889' },
    { id: 'remote-opacity', labelKey: 'auto.a99520dcf0', label: '妙控窗透明度', path: REMOTE, kind: 'slider', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-color', labelKey: 'auto.5ee9e65833', label: '妙控窗颜色', path: REMOTE, kind: 'row', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-scale-portrait', labelKey: 'lite.settings.remoteScalePortrait', label: '妙控窗竖屏缩放', path: REMOTE, kind: 'slider', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-scale-landscape', labelKey: 'lite.settings.remoteScaleLandscape', label: '妙控窗横屏缩放', path: REMOTE, kind: 'slider', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-background', labelKey: 'auto.32c6aac05f', label: '妙控窗背景', path: REMOTE, kind: 'choice', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-next-line', labelKey: 'auto.b8f6f88f90', label: '下一行内容', path: REMOTE, kind: 'choice', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-lock', labelKey: 'auto.371aff3576', label: '锁定妙控窗', path: REMOTE, kind: 'toggle', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-expand-cover', labelKey: 'auto.30a241f800', label: '展开封面', path: REMOTE, kind: 'toggle', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'remote-text-shade', labelKey: 'auto.cdee449a5d', label: '文字底衬', path: REMOTE, kind: 'toggle', gate: '妙控窗', gateKey: 'auto.4acf1a0a47' },
    { id: 'system-bars', labelKey: 'auto.4082810b96', label: '始终显示状态栏和导航栏', path: REMOTE, kind: 'toggle' },
    { id: 'ui-scale', labelKey: 'auto.7fec9db5d2', label: '界面缩放', path: REMOTE, kind: 'slider' },
    { id: 'bottom-bar-position', labelKey: 'auto.bd0f957da9', label: '播放条位置', path: REMOTE, kind: 'button' },
    { id: 'force-landscape', labelKey: 'auto.61b70867d6', label: '强制横屏', path: REMOTE, kind: 'toggle' },
    { id: 'force-landscape-targets', labelKey: 'auto.ae43d3746a', label: '应用到', path: REMOTE, kind: 'choice', gate: '强制横屏', gateKey: 'auto.61b70867d6' },
    { id: 'sleep-timer', labelKey: 'auto.d0530780e5', label: '睡眠定时', path: REMOTE, kind: 'toggle' },

    // ── 悬浮窗与唤醒 ──────────────────────────────────────────────
    { id: 'overlay', labelKey: 'auto.1727a144e2', label: '悬浮窗', path: OVERLAY, kind: 'toggle' },
    { id: 'overlay-filter', labelKey: 'auto.954c5db889', label: '仅在指定应用显示', path: OVERLAY, kind: 'toggle', gate: '悬浮窗', gateKey: 'auto.1727a144e2' },
    { id: 'overlay-filter-mode', labelKey: 'auto.8f74cd015b', label: '白名单', path: OVERLAY, inRow: '仅在指定应用显示', kind: 'button', gate: '仅在指定应用显示', gateKey: 'auto.954c5db889' },
    { id: 'overlay-app-picker', labelKey: 'auto.9ec480c1e4', label: '选择应用', path: OVERLAY, inRow: '仅在指定应用显示', kind: 'button', gate: '仅在指定应用显示', gateKey: 'auto.954c5db889' },
    { id: 'overlay-all-apps', labelKey: 'auto.90d030871f', label: '在所有应用上显示', path: OVERLAY, kind: 'toggle', gate: '悬浮窗', gateKey: 'auto.1727a144e2' },
    { id: 'overlay-opacity', labelKey: 'auto.ee57a11285', label: '悬浮窗透明度', path: OVERLAY, kind: 'slider', gate: '悬浮窗', gateKey: 'auto.1727a144e2' },
    { id: 'status-bar-lyrics', labelKey: 'lite.settings.statusBarLyrics', label: '状态栏歌词', path: OVERLAY, kind: 'toggle' },
    { id: 'status-bar-lyrics-opacity', labelKey: 'lite.settings.statusBarLyricsBackgroundOpacity', label: '底色不透明度', path: OVERLAY, kind: 'slider', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-mode', labelKey: 'lite.settings.statusBarLyricsMode', label: '模式', path: OVERLAY, kind: 'choice', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-lock', labelKey: 'lite.settings.statusBarLyricsLocked', label: '锁定位置', path: OVERLAY, kind: 'toggle', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-fill', labelKey: 'lite.settings.statusBarLyricsFill', label: '占满整条', path: OVERLAY, kind: 'toggle', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-width', labelKey: 'lite.settings.statusBarLyricsWidth', label: '宽度', path: OVERLAY, kind: 'slider', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-offset', labelKey: 'lite.settings.statusBarLyricsOffsetX', label: '左右位置', path: OVERLAY, kind: 'slider', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-avoid-width', labelKey: 'lite.settings.statusBarLyricsAvoidWidth', label: '避开区域宽度', path: OVERLAY, kind: 'slider', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-avoid-offset', labelKey: 'lite.settings.statusBarLyricsAvoidOffsetX', label: '避开区域位置', path: OVERLAY, kind: 'slider', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'status-bar-lyrics-font', labelKey: 'lite.settings.statusBarLyricsFontSize', label: '字号', path: OVERLAY, kind: 'slider', gate: '状态栏歌词', gateKey: 'lite.settings.statusBarLyrics' },
    { id: 'wallpaper-display', labelKey: 'lite.settings.wallpaperDisplay', label: '壁纸显示', path: OVERLAY, kind: 'toggle' },
    { id: 'wallpaper-grant', labelKey: 'lite.settings.wallpaperGrant', label: '去授权', path: OVERLAY, inRow: '壁纸显示', kind: 'button', gate: '壁纸显示', gateKey: 'lite.settings.wallpaperDisplay' },
    { id: 'wallpaper-touch', labelKey: 'lite.settings.wallpaperTouch', label: '触摸支持', path: OVERLAY, kind: 'toggle', gate: '壁纸显示', gateKey: 'lite.settings.wallpaperDisplay' },
    { id: 'wallpaper-bar-height', labelKey: 'lite.settings.wallpaperBarHeight', label: '播放条高度', path: OVERLAY, kind: 'slider', gate: '触摸支持', gateKey: 'lite.settings.wallpaperTouch' },
    { id: 'fixed-wake', labelKey: 'auto.48f51d41cf', label: '固定唤醒平台', path: OVERLAY, kind: 'toggle', gate: '悬浮窗', gateKey: 'auto.1727a144e2' },

    // ── 性能与歌词 ────────────────────────────────────────────────
    { id: 'lyric-api', labelKey: 'lite.settings.lyricApi', label: '歌词API开关', path: PERFORMANCE, kind: 'toggle' },
    { id: 'lyric-filter', labelKey: 'lite.settings.lyricFilter', label: '歌词过滤', path: PERFORMANCE, kind: 'modal', gate: '歌词API开关', gateKey: 'lite.settings.lyricApi' },
    { id: 'spectrum', labelKey: 'auto.75c6d62b5d', label: '频谱', path: PERFORMANCE, inRow: '频谱', action: '频谱设置', kind: 'button', gate: '频谱', gateKey: 'auto.75c6d62b5d' },
    { id: 'frame-rate-limit', labelKey: 'auto.0eec16c845', label: '限制帧率', path: PERFORMANCE, kind: 'toggle' },
    { id: 'frame-rate-cap', labelKey: 'auto.dc812f3998', label: '帧率上限', path: PERFORMANCE, kind: 'choice', gate: '限制帧率', gateKey: 'auto.0eec16c845' },
    { id: 'lyric-cache', labelKey: 'auto.c84dabe1f2', label: '歌词缓存', path: PERFORMANCE, kind: 'button' },
    { id: 'lyric-font', labelKey: 'auto.21b2f078f8', label: '歌词字体', path: PERFORMANCE, inRow: '歌词字体', action: '选择歌词字体', kind: 'button' },
    { id: 'lyric-font-size', labelKey: 'auto.6638e3e98c', label: '歌词字号', path: PERFORMANCE, kind: 'slider' },
    { id: 'font-follow-system', labelKey: 'auto.f4bbd91f79', label: '跟随系统', path: FONT, kind: 'button' },
    { id: 'font-sans', labelKey: 'auto.bb5a848bbe', label: '无衬线', path: FONT, kind: 'button' },
    { id: 'font-serif', labelKey: 'auto.ccf2a47918', label: '衬线', path: FONT, kind: 'button' },
    { id: 'font-mono', labelKey: 'auto.c49fc647ae', label: '等宽', path: FONT, kind: 'button' },
    { id: 'font-upload', labelKey: 'auto.f8a3605668', label: '上传自定义字体', path: FONT, kind: 'button' },
    { id: 'spectrum-enabled', labelKey: 'auto.7e0a1903b2', label: '启用频谱', path: SPECTRUM, kind: 'toggle' },
    { id: 'spectrum-gain', labelKey: 'auto.b8793a3e9f', label: '频谱增益', path: SPECTRUM, kind: 'slider' },

    // ── 字幕设置 ──────────────────────────────────────────────────
    { id: 'subtitle-hide', labelKey: 'options.hidePlayerTranslationSubtitle', label: '隐藏底部字幕层', path: SUBTITLE, kind: 'toggle' },
    { id: 'subtitle-rows', labelKey: 'options.subtitleOverlayRows', label: '底部字幕行数', path: SUBTITLE, kind: 'select' },
    { id: 'subtitle-row-1', labelKey: 'options.subtitleOverlayRow1', label: '第一行', path: SUBTITLE, kind: 'select' },
    { id: 'subtitle-row-2', labelKey: 'options.subtitleOverlayRow2', label: '第二行', path: SUBTITLE, kind: 'select', gate: '底部字幕行数', gateKey: 'options.subtitleOverlayRows' },
    { id: 'subtitle-row-3', labelKey: 'options.subtitleOverlayRow3', label: '第三行', path: SUBTITLE, kind: 'select', gate: '底部字幕行数', gateKey: 'options.subtitleOverlayRows' },
    { id: 'subtitle-opacity', labelKey: 'options.subtitleOverlayOpacity', label: '字幕透明度', path: SUBTITLE, kind: 'slider' },
    { id: 'subtitle-background', labelKey: 'options.subtitleOverlayBackground', label: '字幕背景', path: SUBTITLE, kind: 'toggle' },
    { id: 'subtitle-upcoming-blur', labelKey: 'options.subtitleUpcomingLyricsBlur', label: '下一句歌词添加模糊效果', path: SUBTITLE, kind: 'toggle' },
    { id: 'subtitle-font-scale', labelKey: 'options.subtitleFontScale', label: '字幕缩放', path: SUBTITLE, kind: 'slider' },
    { id: 'subtitle-content-mode', labelKey: 'options.subtitleContentMode', label: '副字幕内容', path: SUBTITLE, kind: 'select' },

    // ── 歌词样式参数（展开「更多设置」后） ────────────────────────
    { id: 'segmentation', labelKey: 'auto.39c3d975f3', label: '拆词', path: STYLE_PARAMS, inRow: '歌词分词', action: '歌词分词', kind: 'button' },

    // ── AI / 歌词页签 ─────────────────────────────────────────────
    { id: 'ai-key', labelKey: 'auto.4b09e00091', label: 'AI 密钥', path: AI_TAB, kind: 'row' },
    { id: 'ai-auto-switch', labelKey: 'auto.f073390a24', label: '自动切换主题', path: AI_TAB, kind: 'toggle' },
    { id: 'ai-auto-generate', labelKey: 'auto.288a487ad2', label: '自动生成主题', path: AI_TAB, kind: 'toggle' },
    { id: 'ai-generation-source', labelKey: 'auto.12ad86925c', label: '生成来源', path: AI_TAB, kind: 'choice' },
    { id: 'lyrics-source', labelKey: 'localMusic.lyrics', label: '歌词', path: LYRICS_TAB, kind: 'row' },
    { id: 'lyrics-restore-auto', labelKey: 'auto.c28214a1b6', label: '恢复自动匹配', path: LYRICS_TAB, inRow: '歌词', kind: 'button' },
    { id: 'lyrics-offset', labelKey: 'localMusic.lyricTimelineOffset', label: '时间轴偏移', path: LYRICS_TAB, kind: 'stepper' },
];

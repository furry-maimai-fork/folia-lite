package com.folialite

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import com.folialite.lyrics.LyricRepo
import com.folialite.media.FoliaClient
import com.folialite.media.MediaRepo
import com.folialite.media.PlaybackQueue
import com.folialite.media.Track
import com.folialite.overlay.ForegroundApps
import com.folialite.overlay.OverlayService
import org.json.JSONArray
import org.json.JSONObject

/** 主界面拉取的一份状态 JSON（原生不往页面塞）。 */
object StateJson {
    fun track(track: Track?, cover: String? = null): Any = if (track == null) JSONObject.NULL else JSONObject().apply {
        put("key", track.key)
        put("title", track.title)
        put("artist", track.displayArtist)
        put("album", track.album)
        put("duration", track.durationMs)
        // 专属模式下优先用 Folia 队列里那张：系统媒体会话只带 artwork URI，
        // Lite 没有媒体库权限，自己解出来永远是 null（表现就是「队列有封面、正在播放没有」）。
        (cover?.takeIf { it.isNotBlank() } ?: track.coverUrl)?.let { put("cover", it) }
    }

    /**
     * 上一次算出来的「正在播放」封面。
     *
     * 队列那一坨（几百条、带 base64 封面）只在 `foliaRev` 变化时才随状态下发；
     * 其余每秒几次的轮询走「轻量状态」，但封面不能因此掉回 null——那会让画面每秒闪一下。
     */
    @Volatile private var lastCurrentCover: String? = null

    /*
     * 权限 / 歌词缓存目录这类值几秒都不会变，但原来 700ms 一次的轻量轮询每次都要
     * 走 Settings/PackageManager 的 Binder 调用、列一遍文件目录。真机上这部分是
     * 「听歌就发热」的固定开销，缓存后就只剩真正会变的位置和播放状态。
     */
    private var permissionsAt = 0L
    private var cachedNotificationAccess = false
    private var cachedOverlayPermission = false
    private var cachedUsageAccess = false
    private var cachedBatteryIgnored = false
    private var cachedWallpaperActive = false

    /** 从系统壁纸页 / 授权页回来时调用：下一次 state() 立刻重新读权限与壁纸归属。 */
    fun invalidatePermissionCache() {
        permissionsAt = 0L
    }
    private var cacheStatsAt = 0L
    private var cachedCacheSize = 0L
    private var cachedCacheCount = 0

    private fun permissions(context: Context) {
        val now = SystemClock.elapsedRealtime()
        if (now - permissionsAt < 5_000L && permissionsAt != 0L) return
        cachedNotificationAccess = MediaRepo.hasNotificationAccess(context)
        cachedOverlayPermission = Settings.canDrawOverlays(context)
        cachedUsageAccess = ForegroundApps.hasUsageAccess(context)
        cachedBatteryIgnored = BatteryOptimization.isIgnoring(context)
        cachedWallpaperActive = com.folialite.wallpaper.FoliaWallpaperService.isActiveWallpaper(context)
        permissionsAt = now
    }

    private fun cacheStats() {
        val now = SystemClock.elapsedRealtime()
        if (now - cacheStatsAt < 10_000L && cacheStatsAt != 0L) return
        cachedCacheSize = LyricRepo.cacheSizeBytes()
        cachedCacheCount = LyricRepo.cacheFileCount()
        cacheStatsAt = now
    }

    fun build(context: Context, includeQueue: Boolean = true): String {
        val current = MediaRepo.current
        // 队列版本号先于快照读取：若取快照期间队列又改了，本次只会带着旧版本号，
        // 下一次轮询看到新版本号会重新拉完整状态，而不会把旧队列标成新版本。
        val playbackQueueRev = PlaybackQueue.revision()
        // 联动状态只在这里算一次：它要发一次跨进程 query，不能每个字段各查一遍。
        val folia = FoliaClient.status(context)
        val exclusive = folia.exclusive
        permissions(context)
        cacheStats()
        // 队列也只取一次：现在播放的封面要从中复用，避免又走一次 Binder。
        val foliaQueue = if (exclusive && includeQueue) FoliaClient.queueSnapshot(context) else null
        // 局域网联动：队列来自电脑，整份只在「完整状态」里下发（手机上打开队列页才要），
        // 轻量轮询只带版本号，靠 foliaRev 变化触发一次重拉。
        val lanActive = com.folialite.lan.LanLink.connected
        val lanQueue = if (lanActive && includeQueue) com.folialite.lan.LanLink.queueSnapshot() else null
        val fromQueue = foliaQueue?.let { queue ->
            queue.optJSONArray("entries")
                ?.optJSONObject(queue.optInt("cursor", -1))
                ?.optString("cover")
        }?.takeIf { it.isNotBlank() }
        val currentCover = if (exclusive) fromQueue ?: lastCurrentCover else fromQueue
        if (fromQueue != null) lastCurrentCover = fromQueue
        runCatching { AppIconManager.updateFollowCover(context, currentCover ?: current?.coverUrl) }
        return JSONObject().apply {
            put("track", track(current, currentCover))
            put("previous", track(MediaRepo.previous))
            /*
             * 轻量轮询不带队列：条目里挂着封面 base64，几百 KB 的对象每秒重序列化几次，
             * 网页再 JSON.parse 回来，纯属白烧 CPU——表现就是手机发烫、操作反馈慢半拍。
             * 网页发现 `foliaRev` 变了才会再要一次完整状态（见 web/app/useLiteModel）。
             */
            if (lanQueue != null) {
                put("queue", lanQueue)
            } else if (includeQueue) {
                // 专属模式下用 Folia 的真实队列；其余情况保持原来的推断队列，行为不变。
                put("queue", foliaQueue ?: PlaybackQueue.snapshot())
            }
            // 自有队列（非联动）的版本号：轻量轮询只带号，变了才拉完整队列。
            // 推断队列的封面是 data URL，最多 41 张；每 700ms 序列化一次会让页面发烫、卡顿。
            put("queueRev", playbackQueueRev)
            put("folia", foliaJson(folia))
            put("lan", lanJson())
            // 电脑正在用的主题：电脑版下手机直接套用，不再自己生成。
            put("lanTheme", com.folialite.lan.LanLink.themeJson() ?: JSONObject.NULL)
            // 队列/播放态的变更序号：Provider 的 notifyChange 每次 +1，前端据此重拉队列
            // （队列本身有原生缓存，不会每次 state() 都跨进程查）。局域网联动时这个序号
            // 来自电脑那边的队列版本。
            put(
                "foliaRev",
                if (lanActive) com.folialite.lan.LanLink.revision() else FoliaClient.revision(),
            )
            put("playing", MediaRepo.playing)
            put("buffering", MediaRepo.buffering)
            put("position", MediaRepo.livePositionMs())
            put("speed", MediaRepo.playbackSpeed)
            // 直接查系统开关：页面第一帧、从授权页回来都用这个值，不等轮询。
            put("notificationAccess", cachedNotificationAccess)
            put("packageName", context.packageName)
            put("offset", Prefs.lyricOffsetMs)
            // 智能动感：开关与强度都在原生（节拍时钟也在原生跑），这里只回读给设置页。
            put("smartBeatEnabled", Prefs.smartBeatEnabled)
            put("beatStrength", Prefs.beatStrength)
            put("downbeatStrength", Prefs.downbeatStrength)
            put("beatReady", com.folialite.media.BeatClock.hasMotion())
            put("beatLoading", com.folialite.media.BeatClock.isLoading())
            put("beatReason", com.folialite.media.BeatClock.reason())
            put("keepScreenOn", Prefs.keepScreenOn)
            put("startInPlayer", Prefs.startInPlayer)
        put("autoWakeOnStart", Prefs.autoWakeOnStart)
            put("systemBarsAlwaysVisible", Prefs.alwaysShowSystemBars)
            put("lockScreenVisualizer", Prefs.lockScreenVisualizer)
            put("gestureDoubleTapPause", Prefs.gestureDoubleTapPause)
            put("gestureSwipeSwitch", Prefs.gestureSwipeSwitch)
            put("uiScale", Prefs.uiScale)
            put("forceLandscape", Prefs.forceLandscape)
            put("forceLandscapeMain", Prefs.forceLandscapeMain)
            put("forceLandscapeOverlay", Prefs.forceLandscapeOverlay)
            put("forceLandscapeLock", Prefs.forceLandscapeLock)
            put("forceLandscapeRemote", Prefs.forceLandscapeRemote)
            put("forceLandscapeWallpaper", Prefs.forceLandscapeWallpaper)
            put("aiLyricMatchEnabled", Prefs.aiLyricMatchEnabled)
            put("aiLyricPackages", Prefs.aiLyricPackages)
            put("remoteWindowEnabled", Prefs.remoteWindowEnabled)
            put("remoteWindowOpacity", Prefs.remoteWindowOpacity)
            put("remoteWindowColor", Prefs.remoteWindowColor)
            put("remoteWindowScale", Prefs.remoteWindowScale)
            put("remoteWindowScalePortrait", Prefs.remoteWindowScalePortrait)
            put("remoteWindowScaleLandscape", Prefs.remoteWindowScaleLandscape)
            put("remoteWindowBackground", Prefs.remoteWindowBackground)
            put("remoteExpandCover", Prefs.remoteExpandCover)
            put("remoteTextShade", Prefs.remoteTextShade)
            put("remoteLyricPairs", Prefs.remoteLyricPairs)
            put("remoteWindowLocked", Prefs.remoteWindowLocked)
            put("remoteLyricRows", Prefs.remoteLyricRows)
            put("remoteNextLineMode", Prefs.remoteNextLineMode)
            put("knownMusicApps", Prefs.knownMusicApps())
            put("lastMusicPackage", Prefs.lastMusicPackage ?: "")
            put("fixedWakeEnabled", Prefs.fixedWakeEnabled)
            put("fixedWakePackage", Prefs.fixedWakePackage ?: "")
            put("overlayEnabled", Prefs.overlayEnabled)
            put("overlayAllApps", Prefs.overlayAllApps)
            put("overlayOpacity", Prefs.overlayOpacity)
            put("wallpaperDisplayEnabled", Prefs.wallpaperDisplayEnabled)
            put("wallpaperActive", cachedWallpaperActive)
            put("wallpaperRunning", com.folialite.wallpaper.FoliaWallpaperService.running)
            put("wallpaperTouchEnabled", Prefs.wallpaperTouchEnabled)
            put("wallpaperBarHeight", Prefs.wallpaperBarHeightDp)
            // 壁纸独立背景（只作用于壁纸层，和全局的 visualizerBackgroundMode / 视频背景互不影响）。
            put("wallpaperBackgroundEnabled", Prefs.wallpaperBackgroundEnabled)
            put("wallpaperBackgroundKind", Prefs.wallpaperBackgroundKind)
            put("wallpaperBackgroundFile", WallpaperBackgroundStore.stateName(context))
            put("wallpaperOwnBackgroundOnWallpaper", Prefs.wallpaperOwnBackgroundOnWallpaper)
            put("wallpaperOwnBackgroundOnWidget", Prefs.wallpaperOwnBackgroundOnWidget)
            put("wallpaperBackgroundMode", Prefs.wallpaperBackgroundMode)
            put("widgetBackgroundMode", Prefs.widgetBackgroundMode)
            put("wallpaperHideSubtitle", Prefs.wallpaperHideSubtitle)
            put("widgetHideSubtitle", Prefs.widgetHideSubtitle)
            put("widgetSlot1Style", Prefs.widgetSlot1Style)
            put("widgetSlot2Style", Prefs.widgetSlot2Style)
            put("widgetSlot3Style", Prefs.widgetSlot3Style)
            put("statusBarLyricsEnabled", Prefs.statusBarLyricsEnabled)
            put("statusBarLyricsBackgroundOpacity", Prefs.statusBarLyricsBackgroundOpacity)
            put("statusBarLyricsWidth", Prefs.statusBarLyricsWidth)
            put("statusBarLyricsOffsetX", Prefs.statusBarLyricsOffsetX)
            put("statusBarLyricsFill", Prefs.statusBarLyricsFill)
            put("statusBarLyricsAvoidWidth", Prefs.statusBarLyricsAvoidWidth)
            put("statusBarLyricsAvoidOffsetX", Prefs.statusBarLyricsAvoidOffsetX)
            put("statusBarLyricsFontSize", Prefs.statusBarLyricsFontSize)
            put("statusBarLyricsMode", Prefs.statusBarLyricsMode)
            put("statusBarLyricsLocked", Prefs.statusBarLyricsLocked)
            put("liveUpdateLyricsEnabled", Prefs.liveUpdateLyricsEnabled)
            put("overlayRunning", OverlayService.running)
            put("overlayPermission", cachedOverlayPermission)
            put("overlayUsageAccess", cachedUsageAccess)
            put("batteryOptimizationIgnored", cachedBatteryIgnored)
            put("lyricApiEnabled", Prefs.lyricApiEnabled)
            put("lyricApiMode", LyricApi.currentMode())
            put("version", BuildConfig.VERSION_NAME)
            put("geckoBuild", BuildConfig.GECKO_BUILD)
            put("updateChecking", UpdateChecker.checking)
            put("updateAvailable", UpdateChecker.updateAvailable())
            put("latestVersion", UpdateChecker.latestVersion)
            put("updateUrl", UpdateChecker.updateUrl)
            put("updateNotes", UpdateChecker.updateNotes)
            put("updateError", UpdateChecker.error)
            put("ignoredUpdateVersion", Prefs.ignoredUpdateVersion ?: "")
            put("lyricRev", LyricRepo.revision)
            put("nativeSegRev", com.folialite.lyrics.NativeLyricSegmentation.revision)
            put("lyricStatus", LyricRepo.status)
            put("manual", LyricRepo.manual)
            put("cacheSize", cachedCacheSize)
            put("cacheCount", cachedCacheCount)
        }.toString()
    }

    /**
     * 联动状态给界面用。
     *
     * 字段是「能解释为什么不是专属模式」的拆分，而不是一个布尔：
     * 没装 / 自己关了 / 对方关了 / 签名不对，四种情况在设置页要给不同提示。
     */
    private fun foliaJson(status: FoliaClient.Status): JSONObject = JSONObject().apply {
        put("installed", status.installed)
        put("switchOn", status.switchOn)
        put("foliaSwitchOn", status.foliaSwitchOn)
        put("signatureOk", status.signatureOk)
        put("exclusive", status.exclusive)
        put("version", status.version)
        put("label", status.label)
        put("error", status.error)
    }

    /**
     * 多端同步状态（SYNC_V2_SPEC 5.4）：直接复用 LanLink.statusJson()，字段与设置页/lanStatus 同形。
     *
     * target/role = host（被控端）/ control（控制端）/ device（本机 KT 版）；
     * host 仍是当前连接被控端 IP；peers 带 id/name/platform/paired；
     * permissions/capabilities/accept/styles/styleRev/themeRev/volume/muted 都是远程状态缓存；
     * hostService 是本机被控端服务摘要（运行/端口/配对窗/在线控制端数/权限/主题覆盖）。
     * 旧字段（enabled/target/connected/scanning/host/port/name/error/styles/volume/muted/peers）全部保留。
     */
    private fun lanJson(): JSONObject = try {
        JSONObject(com.folialite.lan.LanLink.statusJson())
    } catch (_: Exception) {
        JSONObject().apply {
            put("enabled", Prefs.foliaLinkEnabled)
            put("target", Prefs.lanTarget)
            put("role", Prefs.lanTarget)
            put("connected", false)
            put("scanning", false)
            put("error", "")
            put("peers", JSONArray())
        }
    }
}

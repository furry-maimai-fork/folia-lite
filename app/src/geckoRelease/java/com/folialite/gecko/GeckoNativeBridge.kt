package com.folialite.gecko

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.app.Activity
import android.view.WindowManager
import com.folialite.AiClient
import com.folialite.AiThemeStore
import com.folialite.AppVisibility
import com.folialite.BatteryOptimization
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.LiteDownloadActivity
import com.folialite.LockScreenService
import com.folialite.ModMarketClient
import com.folialite.ModStore
import com.folialite.Prefs
import com.folialite.Root
import com.folialite.RootKeepAlive
import com.folialite.RandomVisualizerStore
import com.folialite.SpectrumStore
import com.folialite.StateJson
import com.folialite.UpdateChecker
import com.folialite.VideoStore
import com.folialite.lan.LanHost
import com.folialite.lan.LanLink
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricSearchJobs
import com.folialite.media.MediaRepo
import com.folialite.media.PlaybackQueue
import com.folialite.overlay.AppFilterWatchService
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.json.JSONArray
import org.json.JSONObject

/**
 * The synchronous half of the Gecko PoC bridge.
 *
 * The WebUI calls window.FoliaNative.* synchronously. In GeckoView there is no
 * addJavascriptInterface, so the page shim turns each call into window.prompt()
 * with a JSON envelope; PromptDelegate handles it on the native side and
 * confirms with the return value. This keeps the existing bridge.ts unchanged.
 */
class GeckoNativeBridge(private val context: Context) {
    fun handle(payload: String): String {
        val request = runCatching { JSONObject(payload) }.getOrNull() ?: return ""
        val method = request.optString("method")
        val args = request.optJSONArray("args") ?: JSONArray()
        return runCatching {
            when (method) {
                "state" -> StateJson.build(context, includeQueue = false)
                "stateFull" -> StateJson.build(context, includeQueue = true)
                "lyric" -> LyricRepo.docJson()
                "hasRoot" -> {
                    val rooted = Root.isRooted(force = true)
                    if (rooted) RootKeepAlive.sync(context)
                    if (rooted) "__FOLIA_TRUE__" else "__FOLIA_FALSE__"
                }
                "control" -> {
                    MediaRepo.control(args.optString(0), args.optLong(1, -1))
                    ""
                }
                "selectQueueItem" -> {
                    PlaybackQueue.select(args.optString(0)) { _, _ -> }
                    ""
                }
                "setPref" -> {
                    when (args.optString(0)) {
                        "offset" -> Prefs.lyricOffsetMs = args.optInt(1)
                        "keepScreenOn" -> setKeepScreenOn(args.optBoolean(1))
                        "smart_beat" -> {
                            Prefs.smartBeatEnabled = args.optBoolean(1)
                            com.folialite.media.BeatClock.setEnabled(Prefs.smartBeatEnabled)
                            com.folialite.media.BeatClock.onMediaStateChanged(context)
                        }
                        "beat_strength" -> Prefs.beatStrength = args.optDouble(1, Prefs.beatStrength.toDouble()).toFloat()
                        "downbeat_strength" -> Prefs.downbeatStrength = args.optDouble(1, Prefs.downbeatStrength.toDouble()).toFloat()
                        "folia_link" -> {
                            val enabled = args.optBoolean(1)
                            Prefs.foliaLinkEnabled = enabled
                            com.folialite.media.FoliaClient.invalidateStatus()
                            com.folialite.media.FoliaClient.syncObserver(context, enabled)
                            LanLink.refresh()
                        }
                        "lan_enabled" -> {
                            Prefs.lanEnabled = args.optBoolean(1)
                            LanLink.restart()
                        }
                        "lan_target" -> {
                            Prefs.lanTarget = args.optString(1)
                            LanLink.refresh()
                        }
                        "lan_accept_lyrics" -> LanLink.setAcceptLyrics(args.optBoolean(1))
                        "lan_accept_theme" -> LanLink.setAcceptTheme(args.optBoolean(1))
                        "lan_accept_style" -> LanLink.setAcceptStyle(args.optBoolean(1))
                        "lan_allow_transport" -> Prefs.lanAllowTransport = args.optBoolean(1)
                        "lan_allow_volume" -> Prefs.lanAllowVolume = args.optBoolean(1)
                        "lan_allow_queue" -> Prefs.lanAllowQueue = args.optBoolean(1)
                        "lan_allow_lyrics" -> Prefs.lanAllowLyrics = args.optBoolean(1)
                        "lan_allow_theme" -> Prefs.lanAllowTheme = args.optBoolean(1)
                        "lan_allow_style" -> Prefs.lanAllowStyle = args.optBoolean(1)
                        "lan_allow_pair" -> Prefs.lanAllowPair = args.optBoolean(1)
                        "lan_device_name" -> Prefs.lanDeviceName = args.optString(1)
                    }
                    ""
                }
                "setLanguage" -> {
                    Prefs.uiLanguageCode = args.optString(0)
                    com.folialite.lyricon.LyriconLink.refreshPlaceholder()
                    com.folialite.lyricon.LyriconReceiveLink.refreshPlaceholder()
                    com.folialite.superlyric.SuperLyricLink.refreshReceivedPlaceholder()
                    com.folialite.lyricinfo.LyricInfoLink.refreshPlaceholder()
                    com.folialite.NativeTexts.refreshNativeNotifications(context)
                    ""
                }
                "setKeepScreenOn" -> {
                    setKeepScreenOn(args.optBoolean(0))
                    ""
                }
                "setStartInPlayer" -> {
                    Prefs.startInPlayer = args.optBoolean(0)
                    ""
                }
                "getQueue" -> PlaybackQueue.snapshot().toString()
                "getSpectrumSettings" -> SpectrumStore.settingsJson(context)
                "setSpectrumSettings" -> SpectrumStore.applyJson(context, args.optString(0))
                "startSystemAudio" -> {
                    (context as? GeckoWebUiActivity)?.startSystemAudio()
                    ""
                }
                "startMicrophoneSpectrum" -> {
                    (context as? GeckoWebUiActivity)?.startMicrophoneSpectrum()
                    ""
                }
                "stopMicrophoneSpectrum", "stopSystemAudio" -> {
                    (context as? GeckoWebUiActivity)?.stopSpectrum()
                    ""
                }
                "setSpectrum" -> ""
                "setPlaybackGestures" -> {
                    Prefs.gestureDoubleTapPause = args.optBoolean(0)
                    Prefs.gestureSwipeSwitch = args.optBoolean(1)
                    ""
                }
                "setLockScreenVisualizer" -> {
                    val enabled = args.optBoolean(0)
                    Prefs.lockScreenVisualizer = enabled
                    if (enabled) LockScreenService.start(context) else LockScreenService.stop(context)
                    ""
                }
                "setOverlay" -> {
                    val enabled = args.optBoolean(0)
                    Prefs.overlayEnabled = enabled
                    Prefs.overlayAllApps = args.optBoolean(1)
                    Prefs.overlayOpacity = args.optDouble(2, 1.0).toFloat()
                    if (!enabled) {
                        OverlayService.stop(context)
                        AppFilterWatchService.sync(context)
                        "__FOLIA_TRUE__"
                    } else if (!android.provider.Settings.canDrawOverlays(context)) {
                        openPermission("overlay")
                        "__FOLIA_FALSE__"
                    } else {
                        OverlayService.start(context)
                        AppFilterWatchService.sync(context)
                        "__FOLIA_TRUE__"
                    }
                }
                "setOverlayOpacity" -> {
                    Prefs.overlayOpacity = args.optDouble(0, 1.0).toFloat()
                    OverlayService.refreshOpacity()
                    ""
                }
                "setWallpaperDisplay" -> {
                    val enabled = args.optBoolean(0)
                    Prefs.wallpaperDisplayEnabled = enabled
                    com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
                    if (!enabled) {
                        "__FOLIA_TRUE__"
                    } else if (com.folialite.wallpaper.FoliaWallpaperService.isActiveWallpaper(context)) {
                        "__FOLIA_TRUE__"
                    } else {
                        (context as? Activity)?.runOnUiThread {
                            com.folialite.wallpaper.WallpaperGuide.open(context)
                        } ?: com.folialite.wallpaper.WallpaperGuide.open(context)
                        "__FOLIA_FALSE__"
                    }
                }
                "reloadOverlay" -> {
                    if (Prefs.overlayEnabled) runCatching { OverlayService.evaluateJs("location.reload()") }
                    if (Prefs.wallpaperDisplayEnabled) {
                        com.folialite.wallpaper.FoliaWallpaperService.reload(context)
                    }
                    ""
                }
                "setWallpaperTouch" -> {
                    Prefs.wallpaperTouchEnabled = args.optBoolean(0)
                    com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
                    "__FOLIA_TRUE__"
                }
                "setWallpaperBarHeight" -> {
                    Prefs.wallpaperBarHeightDp = args.optInt(0, 96)
                    ""
                }
                "setWallpaperBackgroundEnabled" -> {
                    Prefs.wallpaperBackgroundEnabled = args.optBoolean(0)
                    com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
                    "__FOLIA_TRUE__"
                }
                "setWallpaperBackgroundKind" -> {
                    val next = if (args.optString(0) == "video") "video" else "image"
                    if (Prefs.wallpaperBackgroundKind != next) {
                        val current = com.folialite.WallpaperBackgroundStore.current(context)
                        if (current != null && !current.name.startsWith("$next-")) {
                            com.folialite.WallpaperBackgroundStore.clear(context)
                        }
                        Prefs.wallpaperBackgroundKind = next
                    }
                    com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
                    ""
                }
                "clearWallpaperBackground" -> {
                    com.folialite.WallpaperBackgroundStore.clear(context)
                    com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
                    ""
                }
                "pickWallpaperBackground" -> {
                    (context as? GeckoWebUiActivity)?.pickWallpaperBackground(args.optString(0), args.optString(1))
                    ""
                }
                "setStatusBarLyricsEnabled" -> {
                    val enabled = args.optBoolean(0)
                    if (enabled && !Settings.canDrawOverlays(context)) {
                        (context as? Activity)?.runOnUiThread { openPermission("overlay") }
                        "__FOLIA_FALSE__"
                    } else {
                        Prefs.statusBarLyricsEnabled = enabled
                        com.folialite.statusbar.StatusBarLyricsService.sync(context)
                        "__FOLIA_TRUE__"
                    }
                }
                "setStatusBarLyricsOptions" -> {
                    runCatching {
                        val value = JSONObject(args.optString(0))
                        if (value.has("backgroundOpacity")) Prefs.statusBarLyricsBackgroundOpacity = value.optDouble("backgroundOpacity", 0.62).toFloat()
                        if (value.has("width")) Prefs.statusBarLyricsWidth = value.optDouble("width", 0.8).toFloat()
                        if (value.has("offsetX")) Prefs.statusBarLyricsOffsetX = value.optDouble("offsetX", 0.5).toFloat()
                        if (value.has("fill")) Prefs.statusBarLyricsFill = value.optBoolean("fill", false)
                        if (value.has("avoidWidth")) Prefs.statusBarLyricsAvoidWidth = value.optDouble("avoidWidth", 0.12).toFloat()
                        if (value.has("avoidOffsetX")) Prefs.statusBarLyricsAvoidOffsetX = value.optDouble("avoidOffsetX", 0.5).toFloat()
                        if (value.has("fontSize")) Prefs.statusBarLyricsFontSize = value.optDouble("fontSize", 14.0).toFloat()
                        if (value.has("mode")) Prefs.statusBarLyricsMode = value.optString("mode", "statusbar")
                        if (value.has("locked")) Prefs.statusBarLyricsLocked = value.optBoolean("locked", false)
                    }
                    com.folialite.statusbar.StatusBarLyricsService.refresh(context)
                    ""
                }
                "setLiveUpdateLyricsEnabled" -> {
                    val enabled = args.optBoolean(0)
                    Prefs.liveUpdateLyricsEnabled = enabled
                    if (enabled) {
                        val activity = context as? Activity
                        activity?.runOnUiThread {
                            if (android.os.Build.VERSION.SDK_INT >= 33 &&
                                androidx.core.content.ContextCompat.checkSelfPermission(
                                    activity,
                                    android.Manifest.permission.POST_NOTIFICATIONS,
                                ) != android.content.pm.PackageManager.PERMISSION_GRANTED
                            ) {
                                androidx.core.app.ActivityCompat.requestPermissions(
                                    activity,
                                    arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                                    com.folialite.liveupdate.LiveUpdateLyricsService.NOTIFICATION_PERMISSION_REQUEST,
                                )
                            }
                            if (android.os.Build.VERSION.SDK_INT >= 36 &&
                                !com.folialite.liveupdate.LiveUpdateLyricsService.canPostPromoted(activity)
                            ) {
                                com.folialite.liveupdate.LiveUpdateLyricsService.openPromotionSettings(activity)
                            }
                        }
                    }
                    com.folialite.liveupdate.LiveUpdateLyricsService.sync(context)
                    "__FOLIA_TRUE__"
                }
                "setLiveUpdateLyricsTimeline" -> {
                    com.folialite.liveupdate.LiveUpdateTimelineStore.update(args.optString(0))
                    com.folialite.liveupdate.LiveUpdateLyricsService.refreshNow()
                    ""
                }
                "openLiveUpdateSettings" -> {
                    com.folialite.liveupdate.LiveUpdateLyricsService.openPromotionSettings(context)
                    ""
                }
                "setLyricApiEnabled" -> {
                    val enabled = args.optBoolean(0)
                    val mode = com.folialite.LyricApi.currentMode()
                    if (enabled && !Root.isRooted()) {
                        "__FOLIA_FALSE__"
                    } else if (enabled && com.folialite.LyricApi.requiresBattery(mode) &&
                        !BatteryOptimization.isIgnoring(context)
                    ) {
                        (context as? Activity)?.runOnUiThread { BatteryOptimization.openRequest(context) }
                        "__FOLIA_FALSE__"
                    } else {
                        Prefs.lyricApiEnabled = enabled
                        com.folialite.lyricapi.LyricApiLink.refresh(context)
                        if (enabled) RootKeepAlive.sync(context)
                        "__FOLIA_TRUE__"
                    }
                }
                "setLyricApiMode" -> {
                    val normalized = com.folialite.LyricApi.normalizeMode(args.optString(0))
                    if (!Root.isRooted()) {
                        "__FOLIA_FALSE__"
                    } else if (Prefs.lyricApiEnabled && com.folialite.LyricApi.requiresBattery(normalized) &&
                        !BatteryOptimization.isIgnoring(context)
                    ) {
                        (context as? Activity)?.runOnUiThread { BatteryOptimization.openRequest(context) }
                        "__FOLIA_FALSE__"
                    } else {
                        Prefs.lyricApiMode = normalized
                        com.folialite.lyricapi.LyricApiLink.refresh(context)
                        RootKeepAlive.sync(context)
                        "__FOLIA_TRUE__"
                    }
                }
                "requestIgnoreBatteryOptimization" -> {
                    (context as? Activity)?.runOnUiThread { BatteryOptimization.openRequest(context) }
                    ""
                }
                "setRemoteWindow" -> {
                    val enabled = args.optBoolean(0)
                    Prefs.remoteWindowEnabled = enabled
                    if (enabled) {
                        if (!android.provider.Settings.canDrawOverlays(context)) openPermission("overlay")
                        else RemoteWindowService.start(context)
                    } else {
                        RemoteWindowService.stop(context)
                    }
                    AppFilterWatchService.sync(context)
                    ""
                }
                "setRemoteWindowStyle" -> {
                    Prefs.remoteWindowOpacity = args.optDouble(0, 1.0).toFloat()
                    val color = args.optString(1)
                    if (color.matches(Regex("#[0-9a-fA-F]{6}"))) Prefs.remoteWindowColor = color
                    RemoteWindowService.refreshStyle(context)
                    ""
                }
                "setRemoteWindowOptions" -> {
                    applyRemoteOptions(args.optString(0))
                    RemoteWindowService.refreshStyle(context)
                    ""
                }
                "setRemoteWindowLocked" -> {
                    Prefs.remoteWindowLocked = args.optBoolean(0)
                    RemoteWindowService.applyLockState(context)
                    ""
                }
                "setHudMode" -> {
                    setHudMode(args.optBoolean(0))
                    ""
                }
                "setSystemBarsVisible" -> {
                    Prefs.alwaysShowSystemBars = args.optBoolean(0)
                    setSystemBarsVisible(args.optBoolean(0))
                    ""
                }
                "setUiScale" -> {
                    Prefs.uiScale = args.optDouble(0, Prefs.uiScale.toDouble()).toFloat()
                    ""
                }
                "setForceLandscape" -> {
                    val enabled = args.optBoolean(0)
                    val main = args.optBoolean(1)
                    val overlay = args.optBoolean(2)
                    val lock = args.optBoolean(3)
                    val remote = args.optBoolean(4)
                    val wallpaper = args.optBoolean(5)
                    Prefs.forceLandscape = enabled
                    Prefs.forceLandscapeMain = main
                    Prefs.forceLandscapeOverlay = overlay
                    Prefs.forceLandscapeLock = lock
                    Prefs.forceLandscapeRemote = remote
                    Prefs.forceLandscapeWallpaper = wallpaper
                    val activity = context as? Activity
                    activity?.runOnUiThread {
                        activity.requestedOrientation = if (enabled && main) {
                            android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
                        } else {
                            android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        }
                    }
                    com.folialite.overlay.OverlayService.refreshOrientation(context)
                    com.folialite.remote.RemoteWindowService.refreshOrientation(context)
                    com.folialite.wallpaper.FoliaWallpaperService.refreshOrientation(context)
                    ""
                }
                /* ---------------------------------------------------------- 多端同步（与 NativeBridge 对齐） */
                "lanScan" -> {
                    LanLink.scan()
                    LanLink.statusJson()
                }
                "lanConnect" -> {
                    val code = args.optString(0)
                    Thread {
                        val message = LanLink.connect(code)
                        LanLink.reportError(message)
                    }.start()
                    ""
                }
                "lanDisconnect" -> {
                    LanLink.disconnect()
                    LanLink.statusJson()
                }
                "lanStatus" -> LanLink.statusJson()
                "scanQrImage" -> {
                    (context as? GeckoWebUiActivity)?.pickQrImage()
                    ""
                }
                "lanSelectPeer" -> LanLink.selectPeer(args.optString(0))
                "lanSetStyle" -> {
                    LanLink.setStyle(args.optString(0))
                    ""
                }
                "lanSetBackground" -> {
                    LanLink.setBackground(args.optString(0))
                    ""
                }
                "lanSetIntensity" -> {
                    LanLink.setIntensity(args.optString(0))
                    ""
                }
                "lanSetTuning" -> {
                    LanLink.setTuning(args.optString(0), args.optString(1))
                    ""
                }
                "lanResetStyle" -> {
                    LanLink.resetStyle()
                    ""
                }
                "lanSetVolume" -> {
                    LanLink.setVolume(args.optDouble(0, 0.0).toFloat())
                    ""
                }
                "lanSetMuted" -> {
                    LanLink.setMuted(args.optBoolean(0))
                    ""
                }
                "lanHostStatus" -> LanHost.statusJson()
                "lanHostPairWindow" -> {
                    LanHost.setPairWindow(args.optBoolean(0))
                    ""
                }
                "lanHostRotate" -> {
                    LanHost.rotateCode()
                    ""
                }
                "lanHostRevokeAll" -> {
                    LanHost.revokeAll()
                    ""
                }
                "lanHostRevokeClient" -> {
                    LanHost.revokeClient(args.optString(0))
                    ""
                }
                "lanHostClearThemeOverride" -> {
                    LanHost.clearThemeOverride()
                    ""
                }
                "lanHostPush" -> {
                    LanHost.push(args.optString(0))
                    ""
                }
                "lanHostCommands" -> LanHost.commandsSince(args.optInt(0))
                "lanHostAck" -> {
                    LanHost.ack(args.optInt(0))
                    ""
                }
                "lanApplyStyle" -> {
                    LanLink.applyStyle(args.optString(0))
                    ""
                }
                "lanPushTheme" -> {
                    LanLink.pushTheme(args.optString(0))
                    ""
                }
                "lanPushLyrics" -> LanLink.pushLyrics()
                /* 原生 StyleSync（task-10）：Gecko 没有 evaluateJavascript 广播，页面靠 styleSyncHello 轮询兜底。 */
                "styleSyncHello" -> com.folialite.lan.StyleSync.helloJson()
                "styleSyncReport" -> {
                    com.folialite.lan.StyleSync.onLocalReport(args.optString(0))
                    ""
                }
                "setAiLyricMatch" -> {
                    Prefs.aiLyricMatchEnabled = args.optBoolean(0)
                    Prefs.aiLyricPackages = args.optString(1)
                    ""
                }
                "setFixedWake" -> {
                    Prefs.fixedWakeEnabled = args.optBoolean(0)
                    if (args.optBoolean(0)) Prefs.fixedWakePackage = args.optString(1)
                    ""
                }
                "setFrameRate" -> ""
                "notifySettingsChanged" -> ""
                "checkUpdate" -> if (UpdateChecker.check(args.optBoolean(0, false))) "__FOLIA_TRUE__" else "__FOLIA_FALSE__"
                "ignoreUpdate" -> {
                    UpdateChecker.ignore(args.optString(0))
                    ""
                }
                "aiGenerate" -> {
                    (context as? GeckoWebUiActivity)?.generateAi(args.optString(0), args.optString(1))
                    ""
                }
                /*
                 * 云缓存（与 Lite 完全对齐）：查 → 命中就应用，没命中才生成，生成完再推。
                 * Gecko 没有 addJavascriptInterface，结果统一走 consumeCallback 轮询回去，
                 * 所以这里只负责起线程算、算完 deliverCallback，页面自己来取。
                 */
                "aiCloudLookup" -> {
                    val activity = context as? GeckoWebUiActivity
                    val id = args.optString(3)
                    val songTitle = args.optString(0)
                    val songArtist = args.optString(1)
                    val lyricText = args.optString(2)
                    Thread {
                        val payload = runCatching { com.folialite.AiCloudCache.lookup(songTitle, songArtist, lyricText) }
                            .getOrElse { "{\"status\":\"unavailable\"}" }
                        activity?.deliverCallback(id, payload)
                    }.start()
                    ""
                }
                "aiCloudUpload" -> {
                    val songTitle = args.optString(0)
                    val songArtist = args.optString(1)
                    val payloadJson = args.optString(2)
                    Thread {
                        runCatching { com.folialite.AiCloudCache.upload(songTitle, songArtist, payloadJson) }
                    }.start()
                    ""
                }
                "aiCloudPing" -> {
                    val activity = context as? GeckoWebUiActivity
                    val id = args.optString(0)
                    Thread {
                        val payload = runCatching { com.folialite.AiCloudCache.ping() }
                            .getOrElse { "{\"ok\":false,\"status\":0,\"ms\":0}" }
                        activity?.deliverCallback(id, payload)
                    }.start()
                    ""
                }
                "aiSettings" -> AiClient.settingsJson()
                "setAiSettings" -> {
                    AiClient.saveSettings(args.optString(0), args.optString(1), args.optString(2))
                    ""
                }
                "isGeckoBuild" -> "__FOLIA_TRUE__"
                "settingsRevision" -> com.folialite.SettingsStore.revision().toString()
                "settingsTimeline" -> com.folialite.SettingsStore.timelineJson()
                "storageAll" -> com.folialite.SettingsStore.all()
                "storageGet" -> com.folialite.SettingsStore.get(args.optString(0))
                "storageSet" -> {
                    val key = args.optString(0)
                    val previous = com.folialite.SettingsStore.get(key)
                    com.folialite.SettingsStore.set(key, args.optString(1), "main")
                    if (key == "scene_id" || key == "scene_options") {
                        if (Prefs.wallpaperDisplayEnabled) {
                            com.folialite.wallpaper.FoliaWallpaperService.reload(context)
                        }
                    }
                    if (key == "visualizer_mode" && previous != args.optString(1)) {
                        val script = "window.__foliaVisualizerModeChanged&&window.__foliaVisualizerModeChanged(${JSONObject.quote(args.optString(1))})"
                        runCatching { OverlayService.evaluateJs(script) }
                        runCatching { RemoteWindowService.evaluateJs(script) }
                        runCatching { com.folialite.LockScreenActivity.evaluateJs(script) }
                        runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
                    }
                    ""
                }
                "storageRemove" -> {
                    val key = args.optString(0)
                    com.folialite.SettingsStore.remove(key, "main")
                    if ((key == "scene_id" || key == "scene_options") && Prefs.wallpaperDisplayEnabled) {
                        com.folialite.wallpaper.FoliaWallpaperService.reload(context)
                    }
                    ""
                }
                "storageKeys" -> com.folialite.SettingsStore.keys()
                "storageClear" -> {
                    com.folialite.SettingsStore.clear()
                    ""
                }
                "storageImport" -> {
                    com.folialite.SettingsStore.importAll(args.optString(0))
                    ""
                }
                "uiStorage" -> com.folialite.SettingsStore.all()
                "saveUiStorage" -> {
                    val json = args.optString(0)
                    val changed = json.isNotBlank() && json != Prefs.uiStorageJson
                    Prefs.uiStorageJson = json
                    if (changed) {
                        runCatching { OverlayService.evaluateJs("location.reload()") }
                        runCatching { com.folialite.LockScreenActivity.evaluateJs("location.reload()") }
                        runCatching { RemoteWindowService.evaluateJs("location.reload()") }
                    }
                    ""
                }
                "themeCache" -> Prefs.activeThemeJson.orEmpty()
                "setThemeCache" -> {
                    Prefs.activeThemeJson = args.optString(0)
                    com.folialite.lan.StyleSync.onLocalThemeSerialized(args.optString(0))
                    ""
                }
                "pushTheme" -> {
                    com.folialite.ThemePush.push(context, args.optString(0))
                    ""
                }
                "cappellaAssets" -> CappellaStore.list(context, args.optString(0)).toString()
                "videoAsset" -> VideoStore.currentJson(context)
                "fontAsset" -> FontStore.currentJson(context)
                "chooseRandomVisualizerMode" -> RandomVisualizerStore.choose(args.optString(0), args.optString(1), args.optString(2))
                "cachedAiTheme" -> AiThemeStore.get(args.optString(0))
                "saveAiTheme" -> {
                    AiThemeStore.save(args.optString(0), args.optString(1))
                    ""
                }
                "listMods" -> ModStore.listJson(context)
                "modMarketCatalog" -> {
                    ModMarketClient.prefetch(context)
                    ModMarketClient.cachedCatalog(context)
                }
                "modMarketCatalogAsync" -> {
                    val callbackId = args.optString(0)
                    val appContext = context.applicationContext
                    Thread {
                        val result = runCatching { ModMarketClient.catalog(appContext) }.getOrElse { error ->
                            JSONObject().put("ok", false).put("body", "").put("error", error.message ?: com.folialite.NativeTexts.marketReadFailed()).toString()
                        }
                        (context as? GeckoWebUiActivity)?.deliverCallback(callbackId, result)
                    }.start()
                    ""
                }
                "modMarketInstallStatus" -> ModMarketClient.progressOf(args.optString(0))
                "modMarketReadme" -> ModMarketClient.readme(context, args.optString(0))
                "installMarketMod" -> {
                    (context as? GeckoWebUiActivity)?.installMarketMod(
                        args.optString(0),
                        args.optString(1),
                        args.optString(2),
                    )
                    ""
                }
                "removeMod" -> {
                    ModStore.remove(context, args.optString(0))
                    ""
                }
                "listApps" -> AppVisibility.listJson(context)
                "getAppFilter" -> AppVisibility.get(context, args.optString(0))
                "setAppFilter" -> {
                    AppVisibility.set(context, args.optString(0), args.optBoolean(1), args.optString(2), args.optString(3, "allow"))
                    ""
                }
                "hasUsageAccess" -> if (AppVisibility.hasUsageAccess(context)) "__FOLIA_TRUE__" else ""
                "openUsageAccessSettings" -> {
                    AppVisibility.openUsageAccessSettings(context)
                    ""
                }
                "setModEnabled" -> {
                    ModStore.setEnabled(context, args.optString(0), args.optBoolean(1))
                    ""
                }
                "modsPath" -> ModStore.displayPath(context)
                "resumeSystemPlayback" -> if (MediaRepo.resumeSystemPlayback()) "__FOLIA_TRUE__" else "__FOLIA_FALSE__"
                "startPreview" -> LyricRepo.startPreview(args.optString(0)).toString()
                "pollPreview" -> LyricRepo.pollPreview(args.optInt(0))
                "startSearch" -> LyricSearchJobs.start(context, args.optString(0)).toString()
                "pollSearch" -> LyricSearchJobs.poll(args.optInt(0))
                "applyLyric" -> {
                    LyricRepo.applyCandidate(context, args.optString(0))
                    ""
                }
                "clearMatch" -> {
                    LyricRepo.clearManual(context)
                    ""
                }
                "consumeCallback" -> (context as? GeckoWebUiActivity)?.consumeCallback(args.optString(0)) ?: ""
                "pickFont" -> {
                    (context as? GeckoWebUiActivity)?.pickFont(args.optString(0))
                    ""
                }
                "appIconState" -> com.folialite.AppIconManager.stateJson(context)
                "setAppIconPreset" -> com.folialite.AppIconManager.applyPreset(context, args.optString(0))
                "pickAppIcon" -> {
                    (context as? GeckoWebUiActivity)?.pickAppIcon(args.optString(0))
                    ""
                }
                "setAppIconFromCover" -> {
                    val activity = context as? GeckoWebUiActivity
                    val coverUrl = args.optString(0)
                    val callbackId = args.optString(1)
                    if (activity == null) return@runCatching ""
                    if (coverUrl.isBlank()) {
                        activity.deliverCallback(
                            callbackId,
                            JSONObject().put("ok", false).put("error", com.folialite.NativeTexts.noCover()).toString(),
                        )
                    } else {
                        Thread {
                            val result = com.folialite.AppIconManager.applyCustomFromCover(
                                activity.applicationContext,
                                coverUrl,
                            )
                            activity.deliverCallback(callbackId, result)
                        }.start()
                    }
                    ""
                }
                "pickVideo" -> {
                    (context as? GeckoWebUiActivity)?.pickVideo(args.optString(0))
                    ""
                }
                "pickModZip" -> {
                    (context as? GeckoWebUiActivity)?.pickModZip(args.optString(0))
                    ""
                }
                "pickCappellaImages" -> {
                    (context as? GeckoWebUiActivity)?.pickCappellaImages(args.optString(0), args.optString(1))
                    ""
                }
                "pickSpectrumAudio" -> {
                    (context as? GeckoWebUiActivity)?.pickSpectrumAudio()
                    ""
                }
                "copyText" -> {
                    copyText(args.optString(0))
                    ""
                }
                "openUrl" -> {
                    openUrl(args.optString(0))
                    ""
                }
                "openPermission" -> {
                    openPermission(args.optString(0))
                    ""
                }
                "openFullMode" -> {
                    (context as? GeckoWebUiActivity)?.enterFullMode()
                    ""
                }
                "openDownloadPage" -> {
                    context.startActivity(
                        Intent(context, LiteDownloadActivity::class.java)
                            .putExtra("branch", "gecko"),
                    )
                    ""
                }
                "openModsFolder" -> {
                    openModsFolder()
                    ""
                }
                "exitApp" -> {
                    (context as? Activity)?.moveTaskToBack(true)
                    ""
                }
                else -> ""
            }
        }.getOrDefault("")
    }

    private fun applyRemoteOptions(raw: String) {
        runCatching {
            val value = JSONObject(raw)
            Prefs.remoteWindowOpacity = value.optDouble("opacity", Prefs.remoteWindowOpacity.toDouble()).toFloat()
            value.optString("color").takeIf { it.matches(Regex("#[0-9a-fA-F]{6}")) }?.let { Prefs.remoteWindowColor = it }
            if (value.has("scale")) {
                val scale = value.optDouble("scale", Prefs.remoteWindowScale.toDouble()).toFloat()
                Prefs.remoteWindowScale = scale
                if (!value.has("scalePortrait")) Prefs.remoteWindowScalePortrait = scale
                if (!value.has("scaleLandscape")) Prefs.remoteWindowScaleLandscape = scale
            }
            if (value.has("scalePortrait")) {
                Prefs.remoteWindowScalePortrait = value.optDouble(
                    "scalePortrait",
                    Prefs.remoteWindowScalePortrait.toDouble(),
                ).toFloat()
            }
            if (value.has("scaleLandscape")) {
                Prefs.remoteWindowScaleLandscape = value.optDouble(
                    "scaleLandscape",
                    Prefs.remoteWindowScaleLandscape.toDouble(),
                ).toFloat()
            }
            value.optString("background").takeIf { it in setOf("default", "cover", "transparent") }
                ?.let { Prefs.remoteWindowBackground = it }
            if (value.has("expandCover")) Prefs.remoteExpandCover = value.optBoolean("expandCover")
            if (value.has("textShade")) Prefs.remoteTextShade = value.optBoolean("textShade")
            if (value.has("pairs")) Prefs.remoteLyricPairs = value.optInt("pairs", Prefs.remoteLyricPairs)
            value.optJSONArray("rows")?.let { Prefs.remoteLyricRows = it.toString() }
            value.optString("nextLine").takeIf { it in setOf("next", "translation", "romanization", "none") }
                ?.let { Prefs.remoteNextLineMode = it }
        }
    }

    private fun setHudMode(enabled: Boolean) {
        val activity = context as? Activity ?: return
        activity.runOnUiThread {
            val attrs = activity.window.attributes
            attrs.screenBrightness = if (enabled) 1f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
            activity.window.attributes = attrs
            if (enabled) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else if (!Prefs.keepScreenOn) activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun setSystemBarsVisible(visible: Boolean) {
        val activity = context as? Activity ?: return
        activity.runOnUiThread {
            if (visible) {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
                activity.window.decorView.systemUiVisibility = 0
            } else {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
            }
        }
    }

    private fun setKeepScreenOn(enabled: Boolean) {
        Prefs.keepScreenOn = enabled
        val activity = context as? Activity ?: return
        activity.runOnUiThread {
            if (enabled) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun openModsFolder() {
        val document = "primary:Android/data/${context.packageName}/files/mods"
        val tree = android.provider.DocumentsContract.buildTreeDocumentUri(
            "com.android.externalstorage.documents",
            document,
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(tree, "vnd.android.document/directory")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        runCatching { context.startActivity(intent) }
    }

    private fun copyText(text: String) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText("Folia", text))
    }

    private fun openUrl(url: String) {
        if (url.isBlank()) return
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    private fun openPermission(kind: String) {
        val intent = when (kind) {
            "notification" -> Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)
            "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
            "usage" -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
            "appIcon" -> Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${context.packageName}"),
            )
            "wallpaper" -> {
                com.folialite.wallpaper.WallpaperGuide.open(context)
                return
            }
            else -> return
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { context.startActivity(intent) }
    }
}

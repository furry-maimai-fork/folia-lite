package com.folialite

import android.content.Context
import android.provider.Settings
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.media.PlaybackQueue
import com.folialite.media.Track
import com.folialite.overlay.ForegroundApps
import com.folialite.overlay.OverlayService
import org.json.JSONObject

/** 主界面拉取的一份状态 JSON（原生不往页面塞）。 */
object StateJson {
    fun track(track: Track?): Any = if (track == null) JSONObject.NULL else JSONObject().apply {
        put("key", track.key)
        put("title", track.title)
        put("artist", track.displayArtist)
        put("album", track.album)
        put("duration", track.durationMs)
        track.coverUrl?.let { put("cover", it) }
    }

    fun build(context: Context): String {
        val current = MediaRepo.current
        return JSONObject().apply {
            put("track", track(current))
            put("previous", track(MediaRepo.previous))
            put("queue", PlaybackQueue.snapshot())
            put("playing", MediaRepo.playing)
            put("buffering", MediaRepo.buffering)
            put("position", MediaRepo.positionMs)
            put("speed", MediaRepo.playbackSpeed)
            // 直接查系统开关：页面第一帧、从授权页回来都用这个值，不等轮询。
            put("notificationAccess", MediaRepo.hasNotificationAccess(context))
            put("offset", Prefs.lyricOffsetMs)
            put("keepScreenOn", Prefs.keepScreenOn)
            put("startInPlayer", Prefs.startInPlayer)
            put("systemBarsAlwaysVisible", Prefs.alwaysShowSystemBars)
            put("lockScreenVisualizer", Prefs.lockScreenVisualizer)
            put("gestureDoubleTapPause", Prefs.gestureDoubleTapPause)
            put("gestureSwipeSwitch", Prefs.gestureSwipeSwitch)
            put("uiScale", Prefs.uiScale)
            put("forceLandscape", Prefs.forceLandscape)
            put("forceLandscapeMain", Prefs.forceLandscapeMain)
            put("forceLandscapeOverlay", Prefs.forceLandscapeOverlay)
            put("forceLandscapeLock", Prefs.forceLandscapeLock)
            put("aiLyricMatchEnabled", Prefs.aiLyricMatchEnabled)
            put("aiLyricPackages", Prefs.aiLyricPackages)
            put("remoteWindowEnabled", Prefs.remoteWindowEnabled)
            put("remoteWindowOpacity", Prefs.remoteWindowOpacity)
            put("remoteWindowColor", Prefs.remoteWindowColor)
            put("remoteWindowScale", Prefs.remoteWindowScale)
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
            put("overlayRunning", OverlayService.running)
            put("overlayPermission", Settings.canDrawOverlays(context))
            put("overlayUsageAccess", ForegroundApps.hasUsageAccess(context))
            put("version", BuildConfig.VERSION_NAME)
            put("geckoBuild", BuildConfig.GECKO_BUILD)
            put("updateChecking", UpdateChecker.checking)
            put("updateAvailable", UpdateChecker.updateAvailable())
            put("latestVersion", UpdateChecker.latestVersion)
            put("updateUrl", UpdateChecker.updateUrl)
            put("updateError", UpdateChecker.error)
            put("ignoredUpdateVersion", Prefs.ignoredUpdateVersion ?: "")
            put("lyricRev", LyricRepo.revision)
            put("lyricStatus", LyricRepo.status)
            put("manual", LyricRepo.manual)
            put("cacheSize", LyricRepo.cacheSizeBytes())
            put("cacheCount", LyricRepo.cacheFileCount())
        }.toString()
    }
}

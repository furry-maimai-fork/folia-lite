package com.folialite.overlay

import android.content.Context
import android.webkit.JavascriptInterface
import com.folialite.AiClient
import com.folialite.Prefs
import com.folialite.SpectrumStore
import com.folialite.StateJson
import com.folialite.audio.SystemAudioService
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import org.json.JSONObject

/**
 * 悬浮窗 / 锁屏 / 妙控窗 WebView 的桥：读状态、歌词，以及智能动感与实时频谱数据。
 * 不挂 Activity，也不做面板/权限操作——动感/频谱方法与主界面的 NativeBridge 一样，
 * 都转发到进程级出口 [com.folialite.media.BeatBridge]，保证每块画面读到同一份数据。
 */
class OverlayBridge(
    private val context: Context,
    private val onExitLockScreen: (() -> Unit)? = null,
    private val onLockScreenChromeVisible: ((Boolean) -> Unit)? = null,
    private val onCloseRemoteWindow: (() -> Unit)? = null,
    private val onLockScreenSwipeExitEnabled: ((Boolean) -> Unit)? = null,
    /** 舞台首帧画好时的回调；不传就沿用悬浮窗（OverlayService）那一份。 */
    private val onStageReady: (() -> Unit)? = null,
    /**
     * 把一段 JS 送回「这块桥所属的舞台页面」。壁纸页传自己的容器；
     * 不传（悬浮窗 / 锁屏 / 妙控窗）就沿用 OverlayService.evaluateJs。
     */
    private val stageEvaluateJs: ((String) -> Unit)? = null,
) {
    @JavascriptInterface
    fun state(): String = StateJson.build(context, includeQueue = false)

    /** 完整状态（带队列与封面），只在队列版本号变化时由网页请求。 */
    @JavascriptInterface
    fun stateFull(): String = StateJson.build(context, includeQueue = true)

    @JavascriptInterface
    fun lyric(): String = LyricRepo.docJson()

    /** 系统级 Toast：悬浮窗/妙控窗里出错时用这个提示，别在别人的 App 上画自己的错误页。 */
    @JavascriptInterface
    fun toast(text: String) {
        val message = text.take(120)
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            android.widget.Toast.makeText(context, message, android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    // ── 智能动感 / 实时频谱 ──────────────────────────────────────────────
    // 和主界面 NativeBridge 完全相同的出口；数据都在进程级单例里，桥只是转发。

    /** 诊断：当前曲目的节拍表是否就绪。 */
    @JavascriptInterface
    fun beatStatus(): String = com.folialite.media.BeatBridge.status()

    /** 合并好的拍点事件表；没加载好回 null，网页按节奏重试。 */
    @JavascriptInterface
    fun beatEvents(): String? = com.folialite.media.BeatBridge.events()

    /** 分类鼓点表（kick / snare / hat）。 */
    @JavascriptInterface
    fun beatDrums(): String? = com.folialite.media.BeatBridge.drums()

    /** 十八条语义包络（0..1000 整数）。 */
    @JavascriptInterface
    fun beatEnvelopes(): String? = com.folialite.media.BeatBridge.envelopes()

    /** 此刻播放位置（毫秒，-1 表示没在放）。 */
    @JavascriptInterface
    fun beatPosition(): Long = com.folialite.media.BeatBridge.positionMs()

    /** Folia 实时频谱的一帧；没联动或没数据回 null。 */
    @JavascriptInterface
    fun foliaSpectrum(): String? = com.folialite.media.BeatBridge.foliaSpectrum(context)

    @JavascriptInterface
    fun control(action: String, position: Long) {
        MediaRepo.control(action, position)
    }

    /** 舞台页面首帧已经画好，原生这时才淡入，避免先闪一下空舞台。 */
    @JavascriptInterface
    fun notifyOverlayReady() {
        if (onStageReady != null) onStageReady.invoke() else OverlayService.markContentReady()
    }


    @JavascriptInterface
    fun listApps(): String = com.folialite.AppVisibility.listJson(context)

    @JavascriptInterface
    fun getAppFilter(kind: String): String = com.folialite.AppVisibility.get(context, kind)

    @JavascriptInterface
    fun listMods(): String = com.folialite.ModStore.listJson(context)

    @JavascriptInterface
    fun setModEnabled(id: String, enabled: Boolean) {
        com.folialite.ModStore.setEnabled(context, id, enabled)
    }

    @JavascriptInterface
    fun themeCache(): String = Prefs.activeThemeJson.orEmpty()

    @JavascriptInterface
    fun uiStorage(): String = com.folialite.SettingsStore.all()

    @JavascriptInterface
    fun storageAll(): String = com.folialite.SettingsStore.all()

    @JavascriptInterface
    fun storageGet(key: String): String = com.folialite.SettingsStore.get(key)

    @JavascriptInterface
    fun storageSet(key: String, value: String) {
        val previous = com.folialite.SettingsStore.get(key)
        com.folialite.SettingsStore.set(key, value, "stage")
        if (key == "scene_id") OverlayService.refreshVisibility()
        // 壁纸 / 悬浮窗 / 锁屏里手动换歌词动画：和主界面一样广播给所有页面（各页只改 store，不再写回）。
        if (key == "visualizer_mode" && previous != value) {
            val script = "window.__foliaVisualizerModeChanged&&window.__foliaVisualizerModeChanged(${JSONObject.quote(value)})"
            runCatching { com.folialite.MainActivity.evaluateJsGlobal(script) }
            runCatching { OverlayService.evaluateJs(script) }
            runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(script) }
            runCatching { com.folialite.LockScreenActivity.evaluateJs(script) }
            runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
        }
        if ((key == "scene_id" || key == "scene_options") &&
            (Prefs.wallpaperDisplayEnabled || com.folialite.widget.FoliaWidgetStageService.isRunning)
        ) {
            com.folialite.wallpaper.FoliaWallpaperService.reload(context)
        }
    }

    @JavascriptInterface
    fun storageRemove(key: String) {
        com.folialite.SettingsStore.remove(key, "stage")
        if (key == "scene_id") OverlayService.refreshVisibility()
        if ((key == "scene_id" || key == "scene_options") &&
            (Prefs.wallpaperDisplayEnabled || com.folialite.widget.FoliaWidgetStageService.isRunning)
        ) {
            com.folialite.wallpaper.FoliaWallpaperService.reload(context)
        }
    }

    @JavascriptInterface
    fun storageKeys(): String = com.folialite.SettingsStore.keys()

    @JavascriptInterface
    fun storageClear() = com.folialite.SettingsStore.clear("stage")

    @JavascriptInterface
    fun storageImport(raw: String) = com.folialite.SettingsStore.importAll(raw, "stage")

    /** 设置时间轴版本号 / 内容：壁纸 / 悬浮窗等舞台页也能看到原生时间轴。 */
    @JavascriptInterface
    fun settingsRevision(): Long = com.folialite.SettingsStore.revision()

    @JavascriptInterface
    fun settingsTimeline(): String = com.folialite.SettingsStore.timelineJson()

    /**
     * 壁纸里的设置面板（走 OverlayBridge，不是主界面的 NativeBridge）也能改壁纸层设置。
     * 图片 / 视频的「上传」需要 Activity 的选文件器，只能在主界面设置里用；这里只做开关 / 类型 / 清除。
     */
    @JavascriptInterface
    fun setWallpaperTouch(enabled: Boolean): Boolean {
        Prefs.wallpaperTouchEnabled = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
        return true
    }

    @JavascriptInterface
    fun setWallpaperBarHeight(heightDp: Int) {
        Prefs.wallpaperBarHeightDp = heightDp
    }

    @JavascriptInterface
    fun setWallpaperBackgroundEnabled(enabled: Boolean): Boolean {
        Prefs.wallpaperBackgroundEnabled = enabled
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
        return true
    }

    @JavascriptInterface
    fun setWallpaperBackgroundKind(kind: String) {
        val next = if (kind == "video") "video" else "image"
        if (Prefs.wallpaperBackgroundKind != next) {
            val current = com.folialite.WallpaperBackgroundStore.current(context)
            if (current != null && !current.name.startsWith("$next-")) {
                com.folialite.WallpaperBackgroundStore.clear(context)
            }
            Prefs.wallpaperBackgroundKind = next
        }
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
    }

    @JavascriptInterface
    fun clearWallpaperBackground() {
        com.folialite.WallpaperBackgroundStore.clear(context)
        com.folialite.wallpaper.FoliaWallpaperService.syncConfig(context)
    }

    /** 悬浮窗自己要能读到频谱设置（主界面不在前台时由它本地分析文件/模拟/麦克风）。 */
    @JavascriptInterface
    fun getSpectrumSettings(): String = SpectrumStore.settingsJson(context)

    @JavascriptInterface
    fun setSpectrumSettings(json: String): String = SpectrumStore.applyJson(context, json)

    @JavascriptInterface
    fun startMicrophoneSpectrum() {
        SystemAudioService.startMicrophone(context)
    }

    @JavascriptInterface
    fun stopMicrophoneSpectrum() {
        SystemAudioService.stop(context)
    }

    @JavascriptInterface
    fun cappellaAssets(kind: String): String =
        com.folialite.CappellaStore.list(context, kind).toString()

    @JavascriptInterface
    fun videoAsset(): String = com.folialite.VideoStore.currentJson(context)

    @JavascriptInterface
    fun fontAsset(): String = com.folialite.FontStore.currentJson(context)

    @JavascriptInterface
    fun chooseRandomVisualizerMode(songKey: String, modesJson: String, current: String): String =
        com.folialite.RandomVisualizerStore.choose(songKey, modesJson, current)

    @JavascriptInterface
    fun cachedAiTheme(songKey: String): String = com.folialite.AiThemeStore.get(songKey)

    @JavascriptInterface
    fun saveAiTheme(songKey: String, json: String) {
        com.folialite.AiThemeStore.save(songKey, json)
    }

    @JavascriptInterface
    fun pushTheme(json: String) {
        com.folialite.ThemePush.push(context, json)
    }

    @JavascriptInterface
    fun exitLockScreen() {
        onExitLockScreen?.invoke()
    }

    @JavascriptInterface
    fun setLockScreenChromeVisible(visible: Boolean) {
        onLockScreenChromeVisible?.invoke(visible)
    }

    @JavascriptInterface
    fun setLockScreenSwipeExitEnabled(enabled: Boolean) {
        onLockScreenSwipeExitEnabled?.invoke(enabled)
    }

    @JavascriptInterface
    fun setRemoteWindowLocked(locked: Boolean) {
        com.folialite.Prefs.remoteWindowLocked = locked
        com.folialite.remote.RemoteWindowService.applyLockState(context)
    }

    @JavascriptInterface
    fun setRemoteDragBlocked(blocked: Boolean) {
        com.folialite.remote.RemoteWindowService.setDragBlocked(context, blocked)
    }

    @JavascriptInterface
    fun setRemoteWindowContentWidth(designWidth: Float, designHeight: Float) {
        com.folialite.remote.RemoteWindowService.setContentWidth(context, designWidth, designHeight)
    }

    @JavascriptInterface
    fun closeRemoteWindow() {
        onCloseRemoteWindow?.invoke()
    }

    @JavascriptInterface
    fun setThemeCache(json: String) {
        Prefs.activeThemeJson = json
        runCatching { com.folialite.lan.StyleSync.onLocalThemeSerialized(json) }
    }

    /* ---------------------------------------------------------- 原生 StyleSync（task-10） */

    // 悬浮窗/妙控窗/锁屏与主界面共用同一份权威样式：上报本地改动、拉取权威状态、接收原生广播。
    @JavascriptInterface
    fun styleSyncHello(): String = com.folialite.lan.StyleSync.helloJson()

    @JavascriptInterface
    fun styleSyncReport(json: String) = com.folialite.lan.StyleSync.onLocalReport(json)

    /* ---------------------------------------------------------- LAN 写回（旧 web bundle / 设置面板兜底） */

    // 以前只有主界面 NativeBridge 有这些方法，悬浮窗/妙控窗里改样式时写回静默失败再回弹；
    // 现在这里也转发到同一套 LanLink（原生 StyleSync 就绪时由原生统一做，不走这些）。
    @JavascriptInterface
    fun lanApplyStyle(json: String) = com.folialite.lan.LanLink.applyStyle(json)

    @JavascriptInterface
    fun lanPushTheme(json: String) = com.folialite.lan.LanLink.pushTheme(json)

    @JavascriptInterface
    fun lanPushLyrics(): String = com.folialite.lan.LanLink.pushLyrics()

    @JavascriptInterface
    fun aiSettings(): String = AiClient.settingsJson()

    /** 悬浮窗自己也能请求 AI；原生按 prompt 去重，主界面同时请求时只会发一条。 */
    @JavascriptInterface
    fun aiGenerate(prompt: String, callbackId: String) {
        AiClient.generate(prompt) { result ->
            val payload = JSONObject().apply {
                put("ok", result.ok)
                put("content", result.content)
                put("error", result.error)
                put("cached", result.cached)
            }.toString()
            val script = "window.__foliaAiResult && window.__foliaAiResult(" +
                "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})"
            val evaluate = stageEvaluateJs
            if (evaluate != null) evaluate(script) else OverlayService.evaluateJs(script)
        }
    }
}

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

/** 悬浮窗 WebView 只需要读状态和歌词；不挂 Activity，也不做面板/权限操作。 */
class OverlayBridge(
    private val context: Context,
    private val onExitLockScreen: (() -> Unit)? = null,
    private val onLockScreenChromeVisible: ((Boolean) -> Unit)? = null,
    private val onCloseRemoteWindow: (() -> Unit)? = null,
    private val onLockScreenSwipeExitEnabled: ((Boolean) -> Unit)? = null,
) {
    @JavascriptInterface
    fun state(): String = StateJson.build(context)

    @JavascriptInterface
    fun lyric(): String = LyricRepo.docJson()

    @JavascriptInterface
    fun control(action: String, position: Long) {
        MediaRepo.control(action, position)
    }

    /** 舞台页面首帧已经画好，原生这时才淡入，避免先闪一下空舞台。 */
    @JavascriptInterface
    fun notifyOverlayReady() {
        OverlayService.markContentReady()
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
        com.folialite.SettingsStore.set(key, value)
        if (key == "scene_id") OverlayService.refreshVisibility()
    }

    @JavascriptInterface
    fun storageRemove(key: String) {
        com.folialite.SettingsStore.remove(key)
        if (key == "scene_id") OverlayService.refreshVisibility()
    }

    @JavascriptInterface
    fun storageKeys(): String = com.folialite.SettingsStore.keys()

    @JavascriptInterface
    fun storageClear() = com.folialite.SettingsStore.clear()

    @JavascriptInterface
    fun storageImport(raw: String) = com.folialite.SettingsStore.importAll(raw)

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
    }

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
            OverlayService.evaluateJs(
                "window.__foliaAiResult && window.__foliaAiResult(" +
                    "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
            )
        }
    }
}

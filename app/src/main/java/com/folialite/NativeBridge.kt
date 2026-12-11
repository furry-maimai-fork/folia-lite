package com.folialite

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import android.webkit.JavascriptInterface
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.overlay.OverlayService
import com.folialite.audio.SystemAudioService
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * 主界面的桥：页面需要什么就调什么，原生不主动往页面塞数据。
 * 手动搜索是「发起 + 轮询」，避免在桥线程上阻塞。
 */
class NativeBridge(private val activity: MainActivity) {
    private val tokenSeq = AtomicInteger(1)
    private val searchResults = ConcurrentHashMap<Int, String>()

    @JavascriptInterface
    fun state(): String = StateJson.build(activity)

    @JavascriptInterface
    fun lyric(): String = LyricRepo.docJson()

    @JavascriptInterface
    fun control(action: String, position: Long) {
        MediaRepo.control(action, position)
    }

    @JavascriptInterface
    fun setPref(key: String, value: String) {
        when (key) {
            "offset" -> Prefs.lyricOffsetMs = value.toIntOrNull() ?: Prefs.lyricOffsetMs
        }
    }

    @JavascriptInterface
    fun setKeepScreenOn(enabled: Boolean) {
        activity.setKeepScreenOn(enabled)
    }

    /** 启动进入哪一页：只存在本地，下一次冷启动由 MainActivity 读。 */
    @JavascriptInterface
    fun setStartInPlayer(enabled: Boolean) {
        Prefs.startInPlayer = enabled
    }

    @JavascriptInterface
    fun requestMicrophonePermission() {
        // JavascriptInterface 跑在 JavaBridge 线程，弹权限/开 Activity 必须回主线程。
        activity.runOnUiThread { activity.requestMicrophonePermission() }
    }

    @JavascriptInterface
    fun getSpectrumSettings(): String = SpectrumStore.settingsJson(activity)

    @JavascriptInterface
    fun setSpectrumSettings(json: String): String = SpectrumStore.applyJson(activity, json)

    @JavascriptInterface
    fun pickSpectrumAudio() {
        activity.runOnUiThread { activity.pickSpectrumAudio() }
    }

    @JavascriptInterface
    fun startSystemAudio() {
        activity.runOnUiThread { activity.requestSystemAudioCapture() }
    }

    @JavascriptInterface
    fun startMicrophoneSpectrum() {
        activity.runOnUiThread { activity.startMicrophoneSpectrum() }
    }

    @JavascriptInterface
    fun stopMicrophoneSpectrum() {
        SystemAudioService.stop(activity)
    }

    @JavascriptInterface
    fun stopSystemAudio() {
        SystemAudioService.stop(activity)
    }

    /** 主界面算出的频谱，推给悬浮窗/妙控窗/锁屏（主界面自己已经写进 motionSignals）。 */
    @JavascriptInterface
    fun setSpectrum(payload: String) {
        val code = "window.__foliaSpectrum&&window.__foliaSpectrum(${JSONObject.quote(payload)})"
        runCatching { OverlayService.evaluateJs(code) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(code) }
        runCatching { LockScreenActivity.evaluateJs(code) }
    }

    @JavascriptInterface
    fun setSystemBarsVisible(visible: Boolean) {
        Prefs.alwaysShowSystemBars = visible
        activity.runOnUiThread { activity.applySystemBars(visible) }
    }

    @JavascriptInterface
    fun setLockScreenVisualizer(enabled: Boolean) {
        Prefs.lockScreenVisualizer = enabled
        if (enabled) LockScreenService.start(activity) else LockScreenService.stop(activity)
    }

    @JavascriptInterface
    fun setPlaybackGestures(doubleTapPause: Boolean, swipeSwitch: Boolean) {
        Prefs.gestureDoubleTapPause = doubleTapPause
        Prefs.gestureSwipeSwitch = swipeSwitch
    }

    @JavascriptInterface
    fun setUiScale(scale: Float) {
        Prefs.uiScale = scale
    }

    @JavascriptInterface
    fun getQueue(): String = com.folialite.media.PlaybackQueue.snapshot().toString()

    @JavascriptInterface
    fun selectQueueItem(key: String) {
        com.folialite.media.PlaybackQueue.select(key) { ok, message ->
            val detail = if (ok) "{\"ok\":true}" else "{\"ok\":false,\"message\":${org.json.JSONObject.quote(message)}}"
            activity.runOnUiThread {
                activity.evaluateJs(
                    "window.dispatchEvent(new CustomEvent('liteQueueResult',{detail:$detail}))",
                )
            }
        }
    }

    @JavascriptInterface
    fun setForceLandscape(enabled: Boolean, main: Boolean, overlay: Boolean, lock: Boolean) {
        Prefs.forceLandscape = enabled
        Prefs.forceLandscapeMain = main
        Prefs.forceLandscapeOverlay = overlay
        Prefs.forceLandscapeLock = lock
        activity.applyForceLandscape()
        OverlayService.refreshOrientation(activity)
    }

    @JavascriptInterface
    fun setAiLyricMatch(enabled: Boolean, packagesJson: String) {
        Prefs.aiLyricMatchEnabled = enabled
        Prefs.aiLyricPackages = packagesJson
    }

    @JavascriptInterface
    fun setRemoteWindow(enabled: Boolean) {
        Prefs.remoteWindowEnabled = enabled
        activity.runOnUiThread {
            if (enabled) {
                if (!android.provider.Settings.canDrawOverlays(activity)) {
                    activity.openOverlayPermission()
                } else {
                    com.folialite.remote.RemoteWindowService.start(activity)
                }
            } else {
                com.folialite.remote.RemoteWindowService.stop(activity)
            }
            com.folialite.overlay.AppFilterWatchService.sync(activity)
        }
    }

    @JavascriptInterface
    fun setRemoteWindowStyle(opacity: Float, color: String) {
        Prefs.remoteWindowOpacity = opacity
        if (color.matches(Regex("#[0-9a-fA-F]{6}"))) Prefs.remoteWindowColor = color
    }

    @JavascriptInterface
    fun setRemoteWindowOptions(json: String) {
        runCatching {
            val value = org.json.JSONObject(json)
            Prefs.remoteWindowOpacity = value.optDouble("opacity", Prefs.remoteWindowOpacity.toDouble()).toFloat()
            value.optString("color").takeIf { it.matches(Regex("#[0-9a-fA-F]{6}")) }?.let { Prefs.remoteWindowColor = it }
            Prefs.remoteWindowScale = value.optDouble("scale", Prefs.remoteWindowScale.toDouble()).toFloat()
            value.optString("background").takeIf { it in setOf("default", "cover", "transparent") }
                ?.let { Prefs.remoteWindowBackground = it }
            if (value.has("expandCover")) Prefs.remoteExpandCover = value.optBoolean("expandCover")
            if (value.has("textShade")) Prefs.remoteTextShade = value.optBoolean("textShade")
            if (value.has("pairs")) Prefs.remoteLyricPairs = value.optInt("pairs", Prefs.remoteLyricPairs)
            value.optJSONArray("rows")?.let { Prefs.remoteLyricRows = it.toString() }
            value.optString("nextLine").takeIf { it in setOf("next", "translation", "romanization", "none") }
                ?.let { Prefs.remoteNextLineMode = it }
        }
        com.folialite.remote.RemoteWindowService.refreshStyle(activity)
    }

    @JavascriptInterface
    fun setRemoteWindowLocked(locked: Boolean) {
        Prefs.remoteWindowLocked = locked
        com.folialite.remote.RemoteWindowService.applyLockState(activity)
    }

    @JavascriptInterface
    fun setFixedWake(enabled: Boolean, packageName: String) {
        Prefs.fixedWakeEnabled = enabled
        if (enabled) {
            val pkg = packageName.ifBlank { Prefs.lastMusicPackage.orEmpty() }
            if (pkg.isNotBlank()) Prefs.fixedWakePackage = pkg
        }
    }

    @JavascriptInterface
    fun checkUpdate(force: Boolean): Boolean = UpdateChecker.check(force)

    @JavascriptInterface
    fun ignoreUpdate(version: String) {
        UpdateChecker.ignore(version)
    }

    @JavascriptInterface
    fun reloadOverlay() {
        if (Prefs.overlayEnabled) OverlayService.reload(activity)
    }

    /** 全局帧率上限：把新值广播给其它 WebView（悬浮窗、妙控窗、锁屏）。 */
    @JavascriptInterface
    fun setFrameRate(frameRate: String) {
        val script = "window.__foliaFrameRateChanged&&window.__foliaFrameRateChanged(${JSONObject.quote(frameRate)})"
        runCatching { OverlayService.evaluateJs(script) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(script) }
        runCatching { LockScreenActivity.evaluateJs(script) }
    }

    /** 设置变更：让其它 WebView 重读模组设置等配置（主界面写入 localStorage 后调用）。 */
    @JavascriptInterface
    fun notifySettingsChanged() {
        val script = "window.__foliaSettingsChanged&&window.__foliaSettingsChanged()"
        runCatching { OverlayService.evaluateJs(script) }
        runCatching { com.folialite.remote.RemoteWindowService.evaluateJs(script) }
        runCatching { LockScreenActivity.evaluateJs(script) }
    }

    @JavascriptInterface
    fun aiSettings(): String = AiClient.settingsJson()

    @JavascriptInterface
    fun setAiSettings(baseUrl: String, apiKey: String, model: String) {
        AiClient.saveSettings(baseUrl, apiKey, model)
    }

    /** AI 请求；相同 prompt 正在请求/已完成时由 AiClient 合并，不会发第二条。 */
    @JavascriptInterface
    fun aiGenerate(prompt: String, callbackId: String) {
        AiClient.generate(prompt) { result ->
            val payload = JSONObject().apply {
                put("ok", result.ok)
                put("content", result.content)
                put("error", result.error)
                put("cached", result.cached)
            }.toString()
            activity.evaluateJs(
                "window.__foliaAiResult && window.__foliaAiResult(" +
                    "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
            )
        }
    }

    /**
     * 云缓存查询（api.folia-ce.cn 的公开接口）。
     *
     * 网络请求不能占 JS 线程：这里开一条线程去查，结果经 UI 线程回投给 WebView。
     * 命中、没命中、连不上都会回一次 —— 前端只等这一个回调，不猜。
     */
    @JavascriptInterface
    fun aiCloudLookup(songTitle: String, songArtist: String, lyricText: String, callbackId: String) {
        Thread {
            val payload = runCatching { AiCloudCache.lookup(songTitle, songArtist, lyricText) }
                .getOrElse { "{\"status\":\"unavailable\"}" }
            activity.runOnUiThread {
                runCatching {
                    activity.evaluateJs(
                        "window.__liteAiCloud && window.__liteAiCloud(" +
                            "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
                    )
                }
            }
        }.start()
    }

    /** 云缓存延迟探测：往返毫秒 + 状态码，面板上那行「延迟检测」用。 */
    @JavascriptInterface
    fun aiCloudPing(callbackId: String) {
        Thread {
            val payload = runCatching { AiCloudCache.ping() }
                .getOrElse { "{\"ok\":false,\"status\":0,\"ms\":0}" }
            activity.runOnUiThread {
                runCatching {
                    activity.evaluateJs(
                        "window.__liteAiCloudPing && window.__liteAiCloudPing(" +
                            "${JSONObject.quote(callbackId)}, ${JSONObject.quote(payload)})",
                    )
                }
            }
        }.start()
    }

    /** 生成成功后把这一份推到云端。失败静默 —— 主题已经在本地生效，同步不该打断它。 */
    @JavascriptInterface
    fun aiCloudUpload(songTitle: String, songArtist: String, payloadJson: String) {
        Thread {
            runCatching { AiCloudCache.upload(songTitle, songArtist, payloadJson) }
        }.start()
    }

    @JavascriptInterface
    fun setThemeCache(json: String) {
        Prefs.activeThemeJson = json
    }

    @JavascriptInterface
    fun themeCache(): String = Prefs.activeThemeJson.orEmpty()

    @JavascriptInterface
    fun isGeckoBuild(): Boolean = false

    @JavascriptInterface
    fun storageAll(): String = SettingsStore.all()

    @JavascriptInterface
    fun storageGet(key: String): String = SettingsStore.get(key)

    @JavascriptInterface
    fun storageSet(key: String, value: String) {
        SettingsStore.set(key, value)
        if (key == "scene_id") OverlayService.refreshVisibility()
    }

    @JavascriptInterface
    fun storageRemove(key: String) {
        SettingsStore.remove(key)
        if (key == "scene_id") OverlayService.refreshVisibility()
    }

    @JavascriptInterface
    fun storageKeys(): String = SettingsStore.keys()

    @JavascriptInterface
    fun storageClear() = SettingsStore.clear()

    @JavascriptInterface
    fun storageImport(raw: String) = SettingsStore.importAll(raw)

    @JavascriptInterface
    fun uiStorage(): String = SettingsStore.all()

    @JavascriptInterface
    fun saveUiStorage(json: String) {
        Prefs.uiStorageJson = json
    }

    @JavascriptInterface
    fun pickCappellaImages(kind: String, callbackId: String) {
        activity.pickCappellaImages(kind, callbackId)
    }

    @JavascriptInterface
    fun cappellaAssets(kind: String): String = CappellaStore.list(activity, kind).toString()

    @JavascriptInterface
    fun clearCappellaAssets(kind: String) {
        CappellaStore.clear(activity, kind)
        AssetPush.push(activity, "cappella", "{}")
    }

    @JavascriptInterface
    fun pickVideo(callbackId: String) {
        activity.pickVideo(callbackId)
    }

    @JavascriptInterface
    fun videoAsset(): String = VideoStore.currentJson(activity)

    @JavascriptInterface
    fun clearVideoAsset() {
        VideoStore.clear(activity)
        AssetPush.push(activity, "video", "{}")
    }

    @JavascriptInterface
    fun pickFont(callbackId: String) {
        activity.pickFont(callbackId)
    }

    @JavascriptInterface
    fun fontAsset(): String = FontStore.currentJson(activity)

    @JavascriptInterface
    fun clearFontAsset() {
        FontStore.clear(activity)
        AssetPush.push(activity, "font", "{}")
    }

    @JavascriptInterface
    fun chooseRandomVisualizerMode(songKey: String, modesJson: String, current: String): String =
        RandomVisualizerStore.choose(songKey, modesJson, current)

    @JavascriptInterface
    fun cachedAiTheme(songKey: String): String = AiThemeStore.get(songKey)

    @JavascriptInterface
    fun saveAiTheme(songKey: String, json: String) {
        AiThemeStore.save(songKey, json)
    }

    @JavascriptInterface
    fun pushTheme(json: String) {
        ThemePush.push(activity, json)
    }

    @JavascriptInterface
    fun clearLyricCache() {
        LyricRepo.clearCache()
    }

    @JavascriptInterface
    fun setOverlay(enabled: Boolean, allApps: Boolean, opacity: Float): Boolean {
        Prefs.overlayEnabled = enabled
        Prefs.overlayAllApps = allApps
        Prefs.overlayOpacity = opacity
        if (!enabled) {
            OverlayService.stop(activity)
            com.folialite.overlay.AppFilterWatchService.sync(activity)
            return true
        }
        if (!Settings.canDrawOverlays(activity)) {
            activity.openOverlayPermission()
            return false
        }
        OverlayService.start(activity)
        com.folialite.overlay.AppFilterWatchService.sync(activity)
        return true
    }

    @JavascriptInterface
    fun setOverlayOpacity(opacity: Float) {
        Prefs.overlayOpacity = opacity
        OverlayService.refreshOpacity()
    }

    @JavascriptInterface
    fun copyText(text: String) {
        val clipboard = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        clipboard.setPrimaryClip(ClipData.newPlainText("Folia-Lite", text))
    }

    /** 电台墙空卡：让系统恢复上次播放，返回是否真的找到了可恢复的会话 / 发出了播放键。 */
    @JavascriptInterface
    fun resumeSystemPlayback(): Boolean = MediaRepo.resumeSystemPlayback()

    @JavascriptInterface
    fun setHudMode(enabled: Boolean) {
        activity.setHudMode(enabled)
    }

    @JavascriptInterface
    fun openPermission(kind: String) {
        if (kind == "notification") activity.openNotificationAccess()
        if (kind == "overlay") activity.openOverlayPermission()
        if (kind == "usage") activity.openUsageAccess()
    }

    @JavascriptInterface
    fun startPreview(candidateId: String): Int = LyricRepo.startPreview(candidateId)

    @JavascriptInterface
    fun pollPreview(token: Int): String = LyricRepo.pollPreview(token)

    @JavascriptInterface
    fun startSearch(query: String): Int {
        val token = tokenSeq.getAndIncrement()
        searchResults[token] = "{\"done\":false,\"items\":[]}"
        Thread {
            val candidates = LyricRepo.search(activity, query)
            val array = JSONArray()
            candidates.forEach { candidate ->
                array.put(
                    JSONObject().apply {
                        put("id", candidate.id)
                        put("source", candidate.source)
                        put("title", candidate.title)
                        put("artist", candidate.artist)
                        put("album", candidate.album)
                        put("duration", candidate.durationMs)
                        put("wordLevel", candidate.wordLevel)
                    },
                )
            }
            searchResults[token] = JSONObject().apply {
                put("done", true)
                put("items", array)
            }.toString()
        }.start()
        return token
    }

    @JavascriptInterface
    fun pollSearch(token: Int): String = searchResults[token] ?: "{\"done\":true,\"items\":[]}"

    @JavascriptInterface
    fun applyLyric(id: String) {
        LyricRepo.applyCandidate(activity, id)
    }

    @JavascriptInterface
    fun clearMatch() {
        LyricRepo.clearManual(activity)
    }

    @JavascriptInterface
    fun modMarketCatalog(): String = ModMarketClient.catalog(activity)

    @JavascriptInterface
    fun modMarketReadme(url: String): String = ModMarketClient.readme(activity, url)

    @JavascriptInterface
    fun listMods(): String = ModStore.listJson(activity)

    @JavascriptInterface
    fun pickModZip(callbackId: String) {
        activity.pickModZip(callbackId)
    }

    @JavascriptInterface
    fun removeMod(id: String) {
        ModStore.remove(activity, id)
    }

    @JavascriptInterface
    fun listApps(): String = AppVisibility.listJson(activity)

    @JavascriptInterface
    fun getAppFilter(kind: String): String = AppVisibility.get(activity, kind)

    @JavascriptInterface
    fun setAppFilter(kind: String, enabled: Boolean, packages: String, mode: String) {
        AppVisibility.set(activity, kind, enabled, packages, mode)
    }

    @JavascriptInterface
    fun hasUsageAccess(): Boolean = AppVisibility.hasUsageAccess(activity)

    @JavascriptInterface
    fun openUsageAccessSettings() {
        AppVisibility.openUsageAccessSettings(activity)
    }

    @JavascriptInterface
    fun installMarketMod(url: String, sha256: String): String = ModMarketClient.install(activity, url, sha256)

    private val installResults = java.util.concurrent.ConcurrentHashMap<String, String>()

    @JavascriptInterface
    fun consumeCallback(id: String): String = installResults.remove(id).orEmpty()

    @JavascriptInterface
    fun installMarketModAsync(url: String, sha256: String, callbackId: String) {
        Thread {
            val result = runCatching { ModMarketClient.install(activity, url, sha256) }
                .getOrElse {
                    org.json.JSONObject().put("ok", false).put("error", it.message ?: "安装失败").toString()
                }
            installResults[callbackId] = result
        }.start()
    }

    @JavascriptInterface
    fun setModEnabled(id: String, enabled: Boolean) {
        ModStore.setEnabled(activity, id, enabled)
    }

    @JavascriptInterface
    fun modsPath(): String = ModStore.displayPath(activity)

    @JavascriptInterface
    fun openModsFolder() {
        activity.runOnUiThread {
            val directory = ModStore.root(activity)
            val packageName = activity.packageName
            val tree = android.provider.DocumentsContract.buildTreeDocumentUri(
                "com.android.externalstorage.documents",
                "primary:Android/data/$packageName/files/mods",
            )
            // Sonnet uses the document-tree picker. On phones without a
            // directory viewer it still gives a visible system UI.
            val picker = android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(android.content.Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI, tree)
            }
            if (picker.resolveActivity(activity.packageManager) != null
                && runCatching { activity.startActivity(picker) }.isSuccess
            ) return@runOnUiThread

            val candidates = mutableListOf<Pair<android.net.Uri, String>>()
            runCatching {
                candidates += android.provider.DocumentsContract.buildDocumentUri(
                    "com.android.externalstorage.documents",
                    "primary:Android/data/$packageName/files/mods",
                ) to "vnd.android.document/directory"
            }
            runCatching {
                candidates += androidx.core.content.FileProvider.getUriForFile(
                    activity,
                    "$packageName.fileprovider",
                    directory,
                ) to "resource/folder"
            }
            for ((uri, type) in candidates) {
                val intent = android.content.Intent(android.content.Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, type)
                    addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                if (intent.resolveActivity(activity.packageManager) != null
                    && runCatching { activity.startActivity(intent) }.isSuccess
                ) return@runOnUiThread
            }

            // Last resort: an in-app listing, so the button always has a
            // visible result even when the system has no folder viewer.
            val files = directory.listFiles()
                ?.sortedWith(compareBy({ !it.isDirectory }, { it.name.lowercase() }))
                ?.take(40)
                ?.joinToString("\n") { file -> if (file.isDirectory) "📁 ${file.name}" else file.name }
                .orEmpty()
            val message = buildString {
                append(directory.absolutePath)
                append("\n\n")
                append(if (files.isBlank()) "（空目录）" else files)
            }
            android.app.AlertDialog.Builder(activity)
                .setTitle("模组目录")
                .setMessage(message)
                .setPositiveButton("复制路径") { _, _ ->
                    val clipboard = activity.getSystemService(android.content.ClipboardManager::class.java)
                    clipboard?.setPrimaryClip(
                        android.content.ClipData.newPlainText("Folia mods path", directory.absolutePath),
                    )
                }
                .setNegativeButton("关闭", null)
                .show()
        }
    }

    @JavascriptInterface
    fun openUrl(url: String) {
        runCatching {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }
    }

    /** 内置下载页：在应用内嵌下载站，选线路、下载 APK 并拉起系统安装器。 */
    @JavascriptInterface
    fun openDownloadPage() {
        runCatching {
            activity.startActivity(Intent(activity, LiteDownloadActivity::class.java))
        }
    }

    /** 全量模式：把主 WebView 切到 B 站 Toy 上的完整版 Folia。单向入口，只能重启应用回来。 */
    @JavascriptInterface
    fun openFullMode() {
        activity.enterFullMode()
    }

    /** 墙面的「返回」：Lite 的墙就是首页，再返回就是退到后台（不杀应用，通知监听留在系统里）。 */
    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread { activity.moveTaskToBack(true) }
    }
}

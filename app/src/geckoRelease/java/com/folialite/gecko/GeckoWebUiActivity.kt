package com.folialite.gecko

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.folialite.audio.SystemAudioService
import com.folialite.AiClient
import com.folialite.AssetPush
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.LockScreenService
import com.folialite.ModStore
import com.folialite.NativeTexts
import com.folialite.Prefs
import com.folialite.SpectrumStore
import com.folialite.VideoStore
import com.folialite.lan.LanHost
import com.folialite.lan.LanLink
import com.folialite.lan.QrImage
import com.folialite.lan.SyncHostService
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.json.JSONObject
import org.mozilla.geckoview.GeckoResult
import java.util.concurrent.ConcurrentHashMap
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView

/**
 * Debug-only second step: load the real Lite WebUI inside GeckoView.
 *
 * Without FoliaNative the WebUI falls back to its built-in demo state, which is
 * enough to measure layout/rendering before writing the Gecko message bridge.
 */
class GeckoWebUiActivity : AppCompatActivity() {
    private var session: GeckoSession? = null
    private var server: LocalAssetServer? = null
    private var geckoView: GeckoView? = null
    private var hasResumed = false

    private var pendingFontCallback: String? = null
    private var pendingAppIconCallback: String? = null
    private var pendingVideoCallback: String? = null
    private var pendingWallpaperBgCallback: String? = null
    private var pendingWallpaperBgKind: String = "image"
    private var pendingModCallback: String? = null
    private var pendingCappellaCallback: String? = null
    private var pendingCappellaKind: String? = null
    private val callbackResults = ConcurrentHashMap<String, String>()

    private var pendingSystemAudioPermission = false

    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            if (pendingSystemAudioPermission) {
                pendingSystemAudioPermission = false
                openSystemAudioProjection()
            } else {
                runCatching { SystemAudioService.startMicrophone(this) }
                    .onFailure { android.util.Log.e("FoliaSpectrum", "microphone service", it) }
            }
        }
    }

    private val systemAudioCapture = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        if (result.resultCode == Activity.RESULT_OK && data != null) {
            SystemAudioService.start(this, result.resultCode, data)
        }
    }

    private val fontPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingFontCallback
        pendingFontCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", NativeTexts.notSelectedFont()).toString()
        } else {
            FontStore.importUri(this, uri).toString()
        }
        if (uri != null) AssetPush.push(this, "font", json)
        storeCallback(callbackId, json)
    }
    private val appIconPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingAppIconCallback
        pendingAppIconCallback = null
        if (callbackId == null) return@registerForActivityResult
        if (uri == null) {
            storeCallback(callbackId, JSONObject().put("ok", false).put("error", NativeTexts.notSelectedImage()).toString())
            return@registerForActivityResult
        }
        Thread {
            val json = com.folialite.AppIconManager.applyCustomFromUri(applicationContext, uri)
            storeCallback(callbackId, json)
        }.start()
    }

    private val wallpaperBackgroundPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingWallpaperBgCallback
        val kind = pendingWallpaperBgKind
        pendingWallpaperBgCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", "未选择文件").toString()
        } else {
            com.folialite.WallpaperBackgroundStore.importUri(this, uri, kind).toString()
        }
        storeCallback(callbackId, json)
    }
    private val videoPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingVideoCallback
        pendingVideoCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", NativeTexts.notSelectedVideo()).toString()
        } else {
            VideoStore.importUri(this, uri).toString()
        }
        if (uri != null) AssetPush.push(this, "video", json)
        storeCallback(callbackId, json)
    }

    private val modPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingModCallback
        pendingModCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", NativeTexts.notSelectedZip()).toString()
        } else {
            ModStore.importZip(this, uri).toString()
        }
        storeCallback(callbackId, json)
    }

    private val cappellaPicker = registerForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
        val callbackId = pendingCappellaCallback
        val kind = pendingCappellaKind
        pendingCappellaCallback = null
        pendingCappellaKind = null
        if (callbackId == null || kind == null) return@registerForActivityResult
        val json = CappellaStore.importUris(this, kind, uris.orEmpty())
        if (uris.isNotEmpty()) AssetPush.push(this, "cappella", json.toString())
        storeCallback(callbackId, json.toString())
    }

    private val spectrumPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@registerForActivityResult
        Thread {
            val json = SpectrumStore.savePickedAudio(applicationContext, uri)
            runOnUiThread {
                storeCallback("__spectrum__", json)
            }
        }.start()
    }

    /** 相册选二维码配对（与 WebView 版 MainActivity 一致）：解码后交给 LanLink 切控制端并连接。 */
    private val qrPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@registerForActivityResult
        Thread {
            val text = QrImage.decode(applicationContext, uri)
            val ok = text != null && LanLink.connectFromLinkText(text)
            if (!ok) {
                val message = NativeTexts.qrNotRecognized()
                LanLink.reportError(message)
                runOnUiThread {
                    runCatching {
                        android.widget.Toast.makeText(this@GeckoWebUiActivity, message, android.widget.Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }.start()
    }

    private companion object {
        const val PREFIX = "__FOLIA_GECKO__"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK

        val runtime = GeckoRuntime.create(this)
        val geckoSession = GeckoSession()
        val bridge = GeckoNativeBridge(this)
        geckoSession.promptDelegate = object : GeckoSession.PromptDelegate {
            override fun onTextPrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.TextPrompt,
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val message = prompt.message ?: ""
                if (message.startsWith(PREFIX)) {
                    return GeckoResult.fromValue(prompt.confirm(bridge.handle(message.removePrefix(PREFIX))))
                }
                return GeckoResult.fromValue(prompt.dismiss())
            }

            override fun onChoicePrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.ChoicePrompt,
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse> {
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                runOnUiThread {
                    val labels = prompt.choices.map { it.label }.toTypedArray()
                    if (prompt.type == GeckoSession.PromptDelegate.ChoicePrompt.Type.MULTIPLE) {
                        val checked = BooleanArray(prompt.choices.size) { prompt.choices[it].selected }
                        androidx.appcompat.app.AlertDialog.Builder(this@GeckoWebUiActivity)
                            .setTitle(prompt.message)
                            .setMultiChoiceItems(labels, checked) { _, index, value -> checked[index] = value }
                            .setPositiveButton(NativeTexts.ok()) { _, _ ->
                                val picked = prompt.choices.filterIndexed { index, _ -> checked[index] }
                                    .toTypedArray()
                                result.complete(prompt.confirm(picked))
                            }
                            .setNegativeButton(NativeTexts.cancel()) { _, _ -> result.complete(prompt.dismiss()) }
                            .setOnCancelListener { result.complete(prompt.dismiss()) }
                            .show()
                    } else {
                        androidx.appcompat.app.AlertDialog.Builder(this@GeckoWebUiActivity)
                            .setTitle(prompt.message)
                            .setItems(labels) { _, index ->
                                result.complete(prompt.confirm(prompt.choices[index]))
                            }
                            .setNegativeButton(NativeTexts.cancel()) { _, _ -> result.complete(prompt.dismiss()) }
                            .setOnCancelListener { result.complete(prompt.dismiss()) }
                            .show()
                    }
                }
                return result
            }
        }
        geckoSession.open(runtime)
        val view = GeckoView(this).apply {
            setSession(geckoSession)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        session = geckoSession
        geckoView = view
        setContentView(view)
        val local = LocalAssetServer.shared(this)
        server = local
        geckoSession.loadUri("http://127.0.0.1:${local.port}/webui/index.html?page=wall")

    }

    fun enterFullMode() {
        runOnUiThread {
            val current = session ?: return@runOnUiThread
            val model = android.os.Build.MODEL.replace(' ', '_')
            current.settings.userAgentOverride =
                current.settings.userAgentOverride?.takeIf { it.contains("BiliApp/") }
                    ?: (org.mozilla.geckoview.GeckoSession.getDefaultUserAgent() +
                        " BiliApp/7940200 os/android model/$model" +
                        " mobi_app/android build/7940200 channel/master innerVer/7940200" +
                        " osVer/${android.os.Build.VERSION.RELEASE} network/2")
            current.loadUri("https://www.bilibili.com/toy/foila")
        }
    }

    fun startMicrophoneSpectrum() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            micPermission.launch(Manifest.permission.RECORD_AUDIO)
        } else {
            runCatching { SystemAudioService.startMicrophone(this) }
                .onFailure { android.util.Log.e("FoliaSpectrum", "microphone service", it) }
        }
    }

    fun startSystemAudio() {
        if (android.os.Build.VERSION.SDK_INT < 29) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            pendingSystemAudioPermission = true
            micPermission.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        openSystemAudioProjection()
    }

    private fun openSystemAudioProjection() {
        val manager = getSystemService(android.media.projection.MediaProjectionManager::class.java)
        runCatching { systemAudioCapture.launch(manager.createScreenCaptureIntent()) }
            .onFailure { android.util.Log.e("FoliaSpectrum", "projection launcher", it) }
    }

    fun stopSpectrum() {
        runCatching { SystemAudioService.stop(this) }
    }

    fun installMarketMod(url: String, sha256: String, callbackId: String) {
        Thread {
            val result = runCatching {
                com.folialite.ModMarketClient.install(applicationContext, url, sha256) { progress ->
                    com.folialite.ModMarketClient.updateProgress(callbackId, progress.toString())
                }
            }.getOrElse {
                org.json.JSONObject().put("ok", false).put("error", it.message ?: NativeTexts.installFailed()).toString()
            }
            storeCallback(callbackId, result)
        }.start()
    }

    fun generateAi(prompt: String, callbackId: String) {
        AiClient.generate(prompt) { result ->
            val payload = JSONObject().apply {
                put("ok", result.ok)
                put("content", result.content)
                put("error", result.error)
                put("cached", result.cached)
            }.toString()
            runOnUiThread {
                storeCallback(callbackId, payload)
            }
        }
    }

    fun pickFont(callbackId: String) {
        if (pendingFontCallback != null) return
        pendingFontCallback = callbackId
        runCatching { fontPicker.launch("*/*") }.onFailure {
            pendingFontCallback = null
            val json = JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenFontPicker()).toString()
            storeCallback(callbackId, json)
        }
    }

    fun pickAppIcon(callbackId: String) {
        if (pendingAppIconCallback != null) return
        pendingAppIconCallback = callbackId
        runCatching { appIconPicker.launch("image/*") }.onFailure {
            pendingAppIconCallback = null
            storeCallback(
                callbackId,
                JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenImagePicker()).toString(),
            )
        }
    }

    /** 壁纸独立背景：选择图片 / 视频（只给壁纸层用，不写全局背景设置）。 */
    fun pickWallpaperBackground(kind: String, callbackId: String) {
        if (pendingWallpaperBgCallback != null) return
        pendingWallpaperBgCallback = callbackId
        pendingWallpaperBgKind = if (kind == "video") "video" else "image"
        val mime = if (pendingWallpaperBgKind == "video") "video/*" else "image/*"
        runCatching { wallpaperBackgroundPicker.launch(mime) }.onFailure {
            pendingWallpaperBgCallback = null
            storeCallback(callbackId, JSONObject().put("ok", false).put("error", "打不开文件选择器").toString())
        }
    }

    fun pickVideo(callbackId: String) {
        if (pendingVideoCallback != null) return
        pendingVideoCallback = callbackId
        runCatching { videoPicker.launch("video/*") }.onFailure {
            pendingVideoCallback = null
            val json = JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenVideoPicker()).toString()
            storeCallback(callbackId, json)
        }
    }

    fun pickModZip(callbackId: String) {
        if (pendingModCallback != null) return
        pendingModCallback = callbackId
        runCatching { modPicker.launch("application/zip") }.onFailure {
            pendingModCallback = null
            val json = JSONObject().put("ok", false).put("error", NativeTexts.cannotOpenZipPicker()).toString()
            storeCallback(callbackId, json)
        }
    }

    fun pickCappellaImages(kind: String, callbackId: String) {
        if (pendingCappellaCallback != null) return
        pendingCappellaKind = kind
        pendingCappellaCallback = callbackId
        runCatching { cappellaPicker.launch("image/*") }.onFailure {
            pendingCappellaCallback = null
            pendingCappellaKind = null
            storeCallback(callbackId, "[]")
        }
    }

    fun pickSpectrumAudio() {
        runCatching { spectrumPicker.launch("audio/*") }
    }

    /** 相册选二维码图片配对；相机扫码交给系统相机/App Link。 */
    fun pickQrImage() {
        runCatching { qrPicker.launch("image/*") }.onFailure {
            runOnUiThread {
                runCatching {
                    android.widget.Toast.makeText(this, NativeTexts.noGalleries(), android.widget.Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    fun consumeCallback(id: String): String = callbackResults.remove(id).orEmpty()

    /**
     * 通用结果投递：后台线程算完的东西（云缓存这类）靠它交回页面，
     * 页面那边用 `consumeCallback` 轮询取走。`callbackResults` 是 ConcurrentHashMap，
     * 从工作线程写是安全的。
     */
    fun deliverCallback(id: String, json: String) {
        if (id.isBlank()) return
        storeCallback(id, json)
    }

    private fun storeCallback(id: String, json: String) {
        callbackResults[id] = json
    }

    override fun onResume() {
        super.onResume()
        requestedOrientation = if (Prefs.forceLandscape && Prefs.forceLandscapeMain) {
            android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        } else {
            android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
        session?.setActive(true)
        session?.setFocused(true)
        // Returning from Recents can leave an abandoned SurfaceView surface.
        // Toggling visibility requests a fresh surface without reloading the page.
        if (hasResumed) {
            geckoView?.let { view ->
                view.visibility = View.INVISIBLE
                view.post {
                    view.visibility = View.VISIBLE
                    view.requestLayout()
                }
            }
        }
        hasResumed = true
        // 从系统壁纸预览 / 授权页回来：下次 state() 立刻看到新的壁纸归属与权限。
        com.folialite.StateJson.invalidatePermissionCache()
        OverlayService.setAppForeground(true)
        // 回到前台：补拉多端同步被控端前台服务（上次若受 Android 12+ 后台限制只起了进程内服务）。
        runCatching { SyncHostService.sync(this) }
        // 页面解冻后拉一次原生 StyleSync 权威样式（Gecko 没有 evaluateJavascript 广播）。
        runCatching { com.folialite.lan.StyleSync.broadcastPull() }
        runCatching { com.folialite.ModMarketClient.prefetch(this) }
        if (Prefs.overlayEnabled && Settings.canDrawOverlays(this)) {
            runCatching { OverlayService.start(this) }
        }
        if (Prefs.remoteWindowEnabled && Settings.canDrawOverlays(this)) {
            runCatching { RemoteWindowService.start(this) }
        }
        if (Prefs.lockScreenVisualizer) {
            runCatching { LockScreenService.start(this) }
        }
    }

    override fun onPause() {
        session?.setFocused(false)
        session?.setActive(false)
        // 离开页面/进后台：关闭被控端配对窗（已配对控制端不受影响）。
        runCatching { LanHost.closePairWindow() }
        OverlayService.setAppForeground(false)
        if (Prefs.overlayEnabled) runCatching { OverlayService.start(this) }
        if (Prefs.remoteWindowEnabled) runCatching { RemoteWindowService.start(this) }
        super.onPause()
    }

    override fun onDestroy() {
        server = null
        session?.close()
        session = null
        super.onDestroy()
    }
}

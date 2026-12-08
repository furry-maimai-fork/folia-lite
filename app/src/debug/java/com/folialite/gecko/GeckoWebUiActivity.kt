package com.folialite.gecko

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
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
import com.folialite.Prefs
import com.folialite.SpectrumStore
import com.folialite.VideoStore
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
    private var fakeSession: MediaSession? = null

    private var pendingFontCallback: String? = null
    private var pendingVideoCallback: String? = null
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
            JSONObject().put("ok", false).put("error", "未选择字体").toString()
        } else {
            FontStore.importUri(this, uri).toString()
        }
        if (uri != null) AssetPush.push(this, "font", json)
        storeCallback(callbackId, json)
    }

    private val videoPicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        val callbackId = pendingVideoCallback
        pendingVideoCallback = null
        if (callbackId == null) return@registerForActivityResult
        val json = if (uri == null) {
            JSONObject().put("ok", false).put("error", "未选择视频").toString()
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
            JSONObject().put("ok", false).put("error", "未选择 zip").toString()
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

    private companion object {
        const val PREFIX = "__FOLIA_GECKO__"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK

        // Test hook: adb ... --ez fakeMedia true
        if (intent?.getBooleanExtra("fakeMedia", false) == true) {
            fakeSession = MediaSession(this, "folia-gecko-fake").apply {
                setMetadata(
                    MediaMetadata.Builder()
                        .putString(MediaMetadata.METADATA_KEY_TITLE, "夜空中最亮的星")
                        .putString(MediaMetadata.METADATA_KEY_ARTIST, "逃跑计划")
                        .putString(MediaMetadata.METADATA_KEY_ALBUM, "世界")
                        .putLong(MediaMetadata.METADATA_KEY_DURATION, 252_000)
                        .build(),
                )
                setPlaybackState(
                    PlaybackState.Builder()
                        .setState(PlaybackState.STATE_PLAYING, 30_000, 1f)
                        .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_SEEK_TO)
                        .build(),
                )
                isActive = true
            }
        }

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
        setContentView(view)
        if (intent?.getBooleanExtra("debugOverlay", false) == true) {
            view.postDelayed({
                if (Settings.canDrawOverlays(this)) {
                    OverlayService.setAppForeground(true)
                    OverlayService.start(this)
                }
            }, 2500)
        }
        val local = LocalAssetServer.shared(this)
        server = local
        val page = if (intent?.getBooleanExtra("debugMatch", false) == true) "match=1" else "page=wall"
        geckoSession.loadUri("http://127.0.0.1:${local.port}/webui/index.html?$page")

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
                com.folialite.ModMarketClient.install(applicationContext, url, sha256)
            }.getOrElse {
                org.json.JSONObject().put("ok", false).put("error", it.message ?: "安装失败").toString()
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
            val json = JSONObject().put("ok", false).put("error", "无法打开字体选择器").toString()
            storeCallback(callbackId, json)
        }
    }

    fun pickVideo(callbackId: String) {
        if (pendingVideoCallback != null) return
        pendingVideoCallback = callbackId
        runCatching { videoPicker.launch("video/*") }.onFailure {
            pendingVideoCallback = null
            val json = JSONObject().put("ok", false).put("error", "无法打开视频选择器").toString()
            storeCallback(callbackId, json)
        }
    }

    fun pickModZip(callbackId: String) {
        if (pendingModCallback != null) return
        pendingModCallback = callbackId
        runCatching { modPicker.launch("application/zip") }.onFailure {
            pendingModCallback = null
            val json = JSONObject().put("ok", false).put("error", "无法打开 zip 选择器").toString()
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

    fun consumeCallback(id: String): String = callbackResults.remove(id).orEmpty()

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
        OverlayService.setAppForeground(true)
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
        session?.setActive(false)
        OverlayService.setAppForeground(false)
        if (Prefs.overlayEnabled) runCatching { OverlayService.start(this) }
        if (Prefs.remoteWindowEnabled) runCatching { RemoteWindowService.start(this) }
        super.onPause()
    }

    override fun onDestroy() {
        fakeSession?.isActive = false
        fakeSession?.release()
        fakeSession = null
        server = null
        session?.close()
        session = null
        super.onDestroy()
    }
}

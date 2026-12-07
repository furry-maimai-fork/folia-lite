package com.folialite.gecko

import android.graphics.Color
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
import com.folialite.LockScreenService
import com.folialite.Prefs
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.mozilla.geckoview.GeckoResult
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
        val local = LocalAssetServer(this).start()
        server = local
        val page = if (intent?.getBooleanExtra("debugMatch", false) == true) "match=1" else "page=wall"
        geckoSession.loadUri("http://127.0.0.1:${local.port}/webui/index.html?$page")
    }

    override fun onResume() {
        super.onResume()
        OverlayService.setAppForeground(true)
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
        OverlayService.setAppForeground(false)
        if (Prefs.overlayEnabled) runCatching { OverlayService.start(this) }
        if (Prefs.remoteWindowEnabled) runCatching { RemoteWindowService.start(this) }
        super.onPause()
    }

    override fun onDestroy() {
        fakeSession?.isActive = false
        fakeSession?.release()
        fakeSession = null
        server?.stop()
        server = null
        session?.close()
        session = null
        super.onDestroy()
    }
}

package com.folialite.gecko

import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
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
        geckoSession.loadUri("http://127.0.0.1:${local.port}/webui/index.html?page=wall")
    }

    override fun onDestroy() {
        server?.stop()
        server = null
        session?.close()
        session = null
        super.onDestroy()
    }
}

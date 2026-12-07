package com.folialite.gecko

import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.BLACK
        window.navigationBarColor = Color.BLACK

        val runtime = GeckoRuntime.create(this)
        val geckoSession = GeckoSession()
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
        geckoSession.loadUri("resource://android/assets/webui/index.html?page=wall")
    }

    override fun onDestroy() {
        session?.close()
        session = null
        super.onDestroy()
    }
}

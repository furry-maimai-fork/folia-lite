package com.folialite.gecko

import android.graphics.Color
import android.os.Bundle
import android.view.ViewGroup
import androidx.appcompat.app.AppCompatActivity
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView

/**
 * Debug-only GeckoView feasibility screen.
 *
 * It deliberately does not wire FoliaNative yet: the first question is whether
 * GeckoView can render the WebGL-heavy Folia surfaces and what the APK/runtime
 * cost looks like. The system-WebView app is untouched.
 */
class GeckoPocActivity : AppCompatActivity() {
    private var runtime: GeckoRuntime? = null
    private var session: GeckoSession? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(247, 247, 248)
        window.navigationBarColor = Color.rgb(247, 247, 248)

        val geckoRuntime = GeckoRuntime.create(this)
        val geckoSession = GeckoSession()
        geckoSession.open(geckoRuntime)
        val view = GeckoView(this).apply {
            setSession(geckoSession)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
        runtime = geckoRuntime
        session = geckoSession
        setContentView(view)
        geckoSession.loadUri("resource://android/assets/gecko-poc.html")
    }

    override fun onDestroy() {
        session?.close()
        session = null
        super.onDestroy()
    }
}

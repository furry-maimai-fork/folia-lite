package com.folialite.gecko

import android.graphics.Color
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.folialite.Prefs
import com.folialite.overlay.OverlayService

/**
 * Debug-only host for checking the native overlay service without Gecko.
 *
 * adb shell am start -n folia.maimai.cn.gecko/com.folialite.gecko.OverlayTestActivity
 */
class OverlayTestActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val label = TextView(this).apply {
            text = "Overlay test\n若悬浮层启动，画面上应出现频谱/歌词浮层"
            setTextColor(Color.WHITE)
            textSize = 18f
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }
        root.addView(label)
        setContentView(root)

        Prefs.overlayEnabled = true
        Prefs.overlayAllApps = true
        OverlayService.setAppForeground(false)
        if (Settings.canDrawOverlays(this)) {
            OverlayService.start(this)
        }
    }

    override fun onDestroy() {
        OverlayService.setAppForeground(false)
        super.onDestroy()
    }
}

package com.folialite

import android.app.Activity
import android.graphics.Color
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebView
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/**
 * ColorOS/OriginOS 等 ROM 会把状态栏/挖孔 inset 写成 decor 或 WebView 父容器的 padding，
 * 窗口已经全屏但内容顶上仍留一条黑边。这里清掉整条链的 padding/margin，并把 systemBars
 * inset 消费掉；同时把原生算出的安全区发给网页，供商籁等需要避让的元素使用。
 */
object FullscreenCutout {
    private const val GUARD_TAG = "folia-fullscreen-cutout"

    /** 关闭时不再强制全屏；交给 WindowCompat.setDecorFitsSystemWindows(true) 正常避让系统栏。 */
    @Volatile
    var enabled = true

    /** 最近一次系统栏 inset；页面加载完成后用它补发 CSS 安全区变量。 */
    @Volatile
    private var lastInsets: WindowInsetsCompat? = null

    fun apply(activity: Activity?, webView: WebView? = null) {
        if (!enabled) return
        val window = activity?.window ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                // Android 10 及以下没有 ALWAYS（API 30 才加），传进去会被忽略、退回默认值，
                // 窗口顶部就留出一条 79px 的黑边。低版本用 shortEdges（允许画进刘海短边），
                // API 30+ 再用 always 让四边都能画。
                layoutInDisplayCutoutMode =
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    } else {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
            }
        }
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.addFlags(
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS,
        )
        window.clearFlags(
            WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS or
                WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION,
        )
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT

        val decor = window.decorView
        decor.setPadding(0, 0, 0, 0)
        if (decor.getTag(GUARD_TAG.hashCode()) == null) {
            decor.setTag(GUARD_TAG.hashCode(), true)
            decor.viewTreeObserver.addOnGlobalLayoutListener {
                if (!enabled) return@addOnGlobalLayoutListener
                decor.setPadding(0, 0, 0, 0)
                clearChain(webView ?: findWebView(decor))
            }
        }
        ViewCompat.setOnApplyWindowInsetsListener(decor) { view, insets ->
            lastInsets = insets
            view.setPadding(0, 0, 0, 0)
            clearChain(webView ?: findWebView(view))
            publishInsets(webView ?: findWebView(view), insets)
            WindowInsetsCompat.Builder(insets)
                .setInsets(WindowInsetsCompat.Type.systemBars(), Insets.NONE)
                .build()
        }
        ViewCompat.requestApplyInsets(decor)
        clearChain(webView ?: findWebView(decor))
        val insets = ViewCompat.getRootWindowInsets(decor)
        if (insets != null) {
            lastInsets = insets
            publishInsets(webView ?: findWebView(decor), insets)
        }
    }

    /**
     * 页面加载完成后再发一次安全区变量。
     *
     * `apply()` 可能在网页还没加载时就执行，那次 evaluateJavascript 会丢；顶部按钮的
     * `--lite-safe-top` 只有补发之后才会真正按状态栏高度往下让。
     */
    fun publishCurrentInsets(webView: WebView?) {
        val target = webView ?: return
        val insets = lastInsets ?: ViewCompat.getRootWindowInsets(target) ?: return
        publishInsets(target, insets)
    }

    private fun clearChain(webView: WebView?) {
        if (webView == null) return
        var node: View? = webView
        while (node != null) {
            if (node.paddingLeft != 0 || node.paddingTop != 0 || node.paddingRight != 0 || node.paddingBottom != 0) {
                node.setPadding(0, 0, 0, 0)
            }
            node.setFitsSystemWindows(false)
            val params = node.layoutParams
            if (params is ViewGroup.MarginLayoutParams &&
                (params.leftMargin != 0 || params.topMargin != 0 || params.rightMargin != 0 || params.bottomMargin != 0)
            ) {
                params.setMargins(0, 0, 0, 0)
                node.layoutParams = params
            }
            if (node === webView) {
                params?.width = ViewGroup.LayoutParams.MATCH_PARENT
                params?.height = ViewGroup.LayoutParams.MATCH_PARENT
            }
            node = node.parent as? View
        }
        webView.requestLayout()
    }

    private fun publishInsets(webView: WebView?, insets: WindowInsetsCompat) {
        if (webView == null) return
        val bars = insets.getInsetsIgnoringVisibility(
            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
        )
        val density = webView.resources.displayMetrics.density.coerceAtLeast(1f)
        val top = Math.round(bars.top / density)
        val right = Math.round(bars.right / density)
        val bottom = Math.round(bars.bottom / density)
        val left = Math.round(bars.left / density)
        webView.post {
            webView.evaluateJavascript(
                "document.documentElement.style.setProperty('--lite-safe-top','${top}px');" +
                    "document.documentElement.style.setProperty('--lite-safe-right','${right}px');" +
                    "document.documentElement.style.setProperty('--lite-safe-bottom','${bottom}px');" +
                    "document.documentElement.style.setProperty('--lite-safe-left','${left}px');",
                null,
            )
        }
    }

    private fun findWebView(root: View): WebView? {
        if (root is WebView) return root
        if (root is ViewGroup) {
            for (index in 0 until root.childCount) {
                val found = findWebView(root.getChildAt(index))
                if (found != null) return found
            }
        }
        return null
    }
}

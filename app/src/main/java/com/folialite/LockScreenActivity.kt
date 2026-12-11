package com.folialite

import android.app.KeyguardManager
import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.PermissionRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import com.folialite.overlay.OverlayBridge
import org.json.JSONObject

/** Full-screen visualizer shown above the keyguard. Back exits to the lockscreen. */
class LockScreenActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private var exitButton: Button? = null
    @Volatile private var swipeExitEnabled = true
    private var downX = 0f
    private var downY = 0f
    private val keyguard by lazy { getSystemService(KeyguardManager::class.java) }
    private val unlockReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == Intent.ACTION_USER_PRESENT) finish()
        }
    }
    private val themeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
            if (::web.isInitialized) {
                web.evaluateJavascript(
                    "window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})",
                    null,
                )
            }
        }
    }
    private val assetReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val kind = intent?.getStringExtra(AssetPush.EXTRA_KIND) ?: return
            val json = intent.getStringExtra(AssetPush.EXTRA_JSON) ?: return
            if (::web.isInitialized) {
                web.evaluateJavascript(
                    "window.__foliaAssetPushed && window.__foliaAssetPushed(" +
                        "${JSONObject.quote(kind)}, ${JSONObject.quote(json)})",
                    null,
                )
            }
        }
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler(
                "/user/",
                WebViewAssetLoader.InternalStoragePathHandler(this, CappellaStore.root(this)),
            )
            .addPathHandler(
                "/video/",
                WebViewAssetLoader.InternalStoragePathHandler(this, VideoStore.root(this)),
            )
            .addPathHandler(
                "/font/",
                WebViewAssetLoader.InternalStoragePathHandler(this, FontStore.root(this)),
            )
            .addPathHandler(
                "/spectrum/",
                WebViewAssetLoader.InternalStoragePathHandler(this, SpectrumStore.root(this)),
            )
            .addPathHandler("/mods/", ModAssetHandler(ModStore.root(this)))
            .build()
    }

    private fun setExitButtonVisible(visible: Boolean) {
        val button = exitButton ?: return
        button.animate().cancel()
        val offset = 6f * resources.displayMetrics.density
        if (visible) {
            button.visibility = View.VISIBLE
            button.alpha = 0f
            button.translationY = -offset
            button.animate()
                .alpha(1f)
                .translationY(0f)
                .setDuration(220L)
                .start()
        } else {
            button.animate()
                .alpha(0f)
                .translationY(-offset)
                .setDuration(180L)
                .withEndAction { button.visibility = View.GONE }
                .start()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        com.folialite.lyrics.LyricRepo.start(this)
        super.onCreate(savedInstanceState)
        instance = this
        applyForceLandscape()
        registerReceiver(unlockReceiver, IntentFilter(Intent.ACTION_USER_PRESENT))
        maybeFinishIfUnlocked()
        if (isFinishing) return
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(false)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }

        web = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.loadWithOverviewMode = false
            settings.useWideViewPort = true
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            settings.mediaPlaybackRequiresUserGesture = false
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                        && ContextCompat.checkSelfPermission(this@LockScreenActivity, Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED
                    ) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        request.deny()
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: android.webkit.WebResourceRequest,
                ): android.webkit.WebResourceResponse? =
                    assetLoader.shouldInterceptRequest(request.url)
                        ?: super.shouldInterceptRequest(view, request)
            }
            addJavascriptInterface(
                OverlayBridge(
                    this@LockScreenActivity,
                    { finish() },
                    { visible ->
                        runOnUiThread { setExitButtonVisible(visible) }
                    },
                    onLockScreenSwipeExitEnabled = { enabled ->
                        swipeExitEnabled = enabled
                    },
                ),
                "FoliaNative",
            )
            loadUrl("https://appassets.androidplatform.net/assets/webui/index.html?page=stage&lock=1")
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            addView(
                web,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        val back = Button(this).apply {
            text = "退出"
            textSize = 13f
            setTextColor(Color.WHITE)
            contentDescription = "退出锁屏"
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = 20 * resources.displayMetrics.density
                setColor(0x66000000)
                setStroke(1, 0x33FFFFFF)
            }
            setOnClickListener { finish() }
        }
        exitButton = back
        val backWidth = (64 * resources.displayMetrics.density).toInt()
        val backHeight = (38 * resources.displayMetrics.density).toInt()
        val margin = (20 * resources.displayMetrics.density).toInt()
        root.addView(
            back,
            FrameLayout.LayoutParams(backWidth, backHeight, Gravity.TOP or Gravity.START).apply {
                topMargin = margin
                leftMargin = margin
            },
        )
        setContentView(root)
        FullscreenCutout.apply(this, web)
        ContextCompat.registerReceiver(
            this,
            themeReceiver,
            IntentFilter(ThemePush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        ContextCompat.registerReceiver(
            this,
            assetReceiver,
            IntentFilter(AssetPush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        when (ev.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = ev.rawX
                downY = ev.rawY
            }
            MotionEvent.ACTION_UP -> {
                val dx = ev.rawX - downX
                val dy = ev.rawY - downY
                val threshold = 110 * resources.displayMetrics.density
                if (swipeExitEnabled && dy < -threshold && kotlin.math.abs(dy) > kotlin.math.abs(dx) * 1.2f) {
                    finish()
                }
            }
        }
        return super.dispatchTouchEvent(ev)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        // 上一次锁屏实例可能还停在旧背景；重新进入时重建页面，读取当前设置。
        recreate()
    }

    override fun onResume() {
        super.onResume()
        applyForceLandscape()
        maybeFinishIfUnlocked()
        if (isFinishing) return
        if (::web.isInitialized) {
            web.onResume()
            web.resumeTimers()
        }
    }

    private fun maybeFinishIfUnlocked() {
        if (!keyguard.isKeyguardLocked) finish()
    }

    private fun applyForceLandscape() {
        requestedOrientation = if (Prefs.forceLandscape && Prefs.forceLandscapeLock) {
            ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        } else {
            ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }

    override fun onPause() {
        if (::web.isInitialized) web.onPause()
        super.onPause()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        finish()
    }

    override fun onDestroy() {
        runCatching { unregisterReceiver(unlockReceiver) }
        runCatching { unregisterReceiver(themeReceiver) }
        runCatching { unregisterReceiver(assetReceiver) }
        if (::web.isInitialized) web.destroy()
        if (instance === this) instance = null
        super.onDestroy()
    }

    companion object {
        @Volatile private var instance: LockScreenActivity? = null

        /** 全局帧率上限变化时，把新值推给锁屏页面。 */
        fun evaluateJs(script: String) {
            val target = instance ?: return
            target.runOnUiThread {
                runCatching {
                    if (target::web.isInitialized) target.web.evaluateJavascript(script, null)
                }
            }
        }
    }
}

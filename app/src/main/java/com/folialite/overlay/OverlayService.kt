package com.folialite.overlay

import android.animation.ValueAnimator
import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.app.KeyguardManager
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.PermissionRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import androidx.core.content.ContextCompat
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.R
import com.folialite.ThemePush
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import org.json.JSONObject

/**
 * 全屏透明悬浮窗：Kotlin 管窗口/生命周期/淡入淡出，里面只放一个加载「可视化舞台」的 WebView。
 * 舞台页自己不含返回键、歌名、封面、胶囊、面板；窗口触摸穿透。
 */
class OverlayService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windowManager: WindowManager
    private var webView: WebView? = null
    private var rootView: FrameLayout? = null
    private var params: WindowManager.LayoutParams? = null
    private var animator: ValueAnimator? = null
    private var visible = false
    private var hideAt = 0L
    private var wantShowAt = 0L
    private var appForeground = false
    private var pageLoaded = false
    private var contentReady = false
    private var pageReadyAt = 0L
    private var lastLyricRev = -1
    private val themeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
            handler.post {
                webView?.evaluateJavascript(
                    "window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})",
                    null,
                )
            }
        }
    }
    private val assetReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val kind = intent?.getStringExtra(com.folialite.AssetPush.EXTRA_KIND) ?: return
            val json = intent.getStringExtra(com.folialite.AssetPush.EXTRA_JSON) ?: return
            handler.post {
                webView?.evaluateJavascript(
                    "window.__foliaAssetPushed && window.__foliaAssetPushed(" +
                        "${JSONObject.quote(kind)}, ${JSONObject.quote(json)})",
                    null,
                )
            }
        }
    }
    private val tick = object : Runnable {
        override fun run() {
            updateVisibility()
            handler.postDelayed(this, 900)
        }
    }

    override fun onCreate() {
        com.folialite.lyrics.LyricRepo.start(this)
        super.onCreate()
        instance = this
        running = true
        appForeground = appForegroundState
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
        startForegroundCompat()
        // root 可用且悬浮窗歌词开着时，顺手加一层进程保活。
        com.folialite.RootKeepAlive.sync(this)
        createWebView()
        ContextCompat.registerReceiver(
            this,
            themeReceiver,
            IntentFilter(ThemePush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        ContextCompat.registerReceiver(
            this,
            assetReceiver,
            IntentFilter(com.folialite.AssetPush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        LyricRepo.addListener(trackListener)
        handler.post(tick)
        // 页面加载事件偶发不回调时的兜底，保证不会因为一次 WebView 重载就永久不显示。
        handler.postDelayed({
            if (!pageLoaded) {
                pageLoaded = true
                pageReadyAt = System.currentTimeMillis()
                updateVisibility()
            }
        }, 2500L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_RELOAD) {
            pageLoaded = false
            contentReady = false
            pageReadyAt = 0L
            setVisible(false)
            webView?.reload()
        }
        applyOrientation()
        updateVisibility()
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        applyOrientation()
    }

    /** Force the overlay to draw landscape even when the phone is held portrait. */
    private fun applyOrientation() {
        val view = webView ?: return
        val root = rootView ?: return
        val layout = params ?: return
        handler.post {
            runCatching {
                val metrics = resources.displayMetrics
                val width = metrics.widthPixels
                val height = metrics.heightPixels
                // 全屏窗口本身不旋转，只旋转里面的 WebView；已经是横屏时保持正常铺满。
                layout.width = WindowManager.LayoutParams.MATCH_PARENT
                layout.height = WindowManager.LayoutParams.MATCH_PARENT
                windowManager.updateViewLayout(root, layout)

                val child = view.layoutParams as? FrameLayout.LayoutParams
                    ?: FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT,
                    )
                val forced = Prefs.forceLandscape && Prefs.forceLandscapeOverlay && height > width
                if (forced) {
                    val longSide = maxOf(width, height)
                    val shortSide = minOf(width, height)
                    child.width = longSide
                    child.height = shortSide
                    child.gravity = Gravity.TOP or Gravity.START
                    view.layoutParams = child
                    view.rotation = 90f
                    view.translationX = -(longSide - shortSide) / 2f
                    view.translationY = (longSide - shortSide) / 2f
                } else {
                    child.width = FrameLayout.LayoutParams.MATCH_PARENT
                    child.height = FrameLayout.LayoutParams.MATCH_PARENT
                    child.gravity = Gravity.TOP or Gravity.START
                    view.layoutParams = child
                    view.rotation = 0f
                    view.translationX = 0f
                    view.translationY = 0f
                }
                view.requestLayout()
                root.postDelayed({ applyOverlayBottomInset() }, 120)
                root.postDelayed({ applyOverlayBottomInset() }, 600)
                // 舞台旋转后，合并进来的妙控窗方向/坐标也要跟着换。
                com.folialite.remote.RemoteWindowService.syncOverlayMerge(this@OverlayService, forcePayload = true)
            }
        }
    }

    /** 把系统栏实际高度交给网页：频谱贴在系统栏上沿，不再用固定 48/96px。 */
    private fun applyOverlayBottomInset() {
        val view = webView ?: return
        val root = rootView ?: return
        val insets = root.rootWindowInsets ?: return
        val bottom = if (view.rotation == 0f) {
            if (Build.VERSION.SDK_INT >= 30) {
                insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.displayCutout()).bottom
            } else {
                @Suppress("DEPRECATION")
                insets.stableInsetBottom
            }
        } else {
            // 强制横屏是旋转内容，内容底部对应手机侧边，系统栏不在底部。
            0
        }
        view.evaluateJavascript(
            "document.documentElement.style.setProperty('--lite-overlay-bottom-inset','${bottom}px')",
            null,
        )
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        runCatching { unregisterReceiver(themeReceiver) }
        runCatching { unregisterReceiver(assetReceiver) }
        LyricRepo.removeListener(trackListener)
        animator?.cancel()
        rootView?.let {
            runCatching { windowManager.removeView(it) }
            it.removeAllViews()
        }
        webView?.destroy()
        rootView = null
        webView = null
        running = false
        com.folialite.statusbar.StatusBarLyricsService.onOverlayVisibilityChanged()
        instance = null
        com.folialite.RootKeepAlive.release()
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private val trackListener: () -> Unit = {
        handler.post {
            val rev = LyricRepo.revision
            if (rev != lastLyricRev) {
                lastLyricRev = rev
                webView?.evaluateJavascript(
                    "window.__foliaOverlayRefresh && window.__foliaOverlayRefresh()",
                    null,
                )
            }
            updateVisibility()
        }
        Unit
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, com.folialite.NativeTexts.overlayChannel(), NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                },
            )
        }
    }

    private fun buildNotification(): Notification {
        val intent = Intent(this, MainActivity::class.java)
        val pending = PendingIntent.getActivity(
            this,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(com.folialite.NativeTexts.overlayTitle())
            .setContentText(com.folialite.NativeTexts.overlayText())
            .setContentIntent(pending)
            .setOngoing(true)
            .build()
    }

    private fun startForegroundCompat() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun createWebView() {
        val view = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = true
            settings.allowContentAccess = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.loadWithOverviewMode = false
            settings.useWideViewPort = true
            overScrollMode = View.OVER_SCROLL_NEVER
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    return true
                }

                override fun onPermissionRequest(request: PermissionRequest) {
                    if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                        && ContextCompat.checkSelfPermission(this@OverlayService, Manifest.permission.RECORD_AUDIO)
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
                ): android.webkit.WebResourceResponse? {
                    val response = assetLoader.shouldInterceptRequest(request.url)
                        ?: super.shouldInterceptRequest(view, request)
                    return response
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: android.webkit.WebResourceRequest?,
                    error: android.webkit.WebResourceError?,
                ) {
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    pageLoaded = true
                    pageReadyAt = System.currentTimeMillis()
                    updateVisibility()
                    view?.evaluateJavascript(
                        "(function(){return document.readyState+'|'+location.href+'|'+document.body.innerText.slice(0,240)})()",
                    ) { value ->
                    }
                }
            }
            addJavascriptInterface(OverlayBridge(this@OverlayService), "FoliaNative")
            alpha = 0f
            visibility = View.INVISIBLE
            loadUrl("https://appassets.androidplatform.net/assets/webui/index.html?page=overlay&mode=overlay")
        }
        val layout = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
                WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS or
                WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            @Suppress("DEPRECATION")
            systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            if (Build.VERSION.SDK_INT >= 30) {
                setFitInsetsTypes(0)
            }
            if (Build.VERSION.SDK_INT >= 28) {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
            }
            /*
             * Android 12 起，窗口的遮挡不透明度高于系统上限时，穿过它的触摸会被拦掉。
             * 舞台是铺满全屏的系统警报窗口，窗口 alpha 必须压到上限；视觉上的透明度仍由
             * container 的 alpha（设置里的「悬浮窗透明度」）控制。
             */
            if (Build.VERSION.SDK_INT >= 31) {
                runCatching {
                    val limit = (getSystemService(Context.INPUT_SERVICE) as android.hardware.input.InputManager)
                        .maximumObscuringOpacityForTouch
                    alpha = minOf(alpha, limit)
                }
            }
        }
        webView = view
        params = layout
        val container = FrameLayout(this).apply {
            clipChildren = false
            clipToPadding = false
            addView(
                view,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        rootView = container
        runCatching { windowManager.addView(container, layout) }
        applyOrientation()
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler(
                "/user/",
                WebViewAssetLoader.InternalStoragePathHandler(
                    this,
                    com.folialite.CappellaStore.root(this),
                ),
            )
            .addPathHandler(
                "/video/",
                WebViewAssetLoader.InternalStoragePathHandler(
                    this,
                    com.folialite.VideoStore.root(this),
                ),
            )
            .addPathHandler(
                "/font/",
                WebViewAssetLoader.InternalStoragePathHandler(
                    this,
                    com.folialite.FontStore.root(this),
                ),
            )
            .addPathHandler(
                "/spectrum/",
                WebViewAssetLoader.InternalStoragePathHandler(this, com.folialite.SpectrumStore.root(this)),
            )
            .addPathHandler("/mods/", com.folialite.ModAssetHandler(com.folialite.ModStore.root(this)))
            .build()
    }

    private fun baseShouldShow(): Boolean {
        if (!Prefs.overlayEnabled || !Settings.canDrawOverlays(this) || appForeground) return false
        // 悬浮窗不渲染场景：WebView 侧固定走歌词样式，场景开关不再拦悬浮窗。
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (keyguard?.isKeyguardLocked == true) return false
        if (Prefs.overlayOnlyApps) {
            if (!ForegroundApps.hasUsageAccess(this)) return false
            val foreground = ForegroundApps.currentPackage(this) ?: return false
            if (!com.folialite.AppVisibility.isAllowed(com.folialite.AppVisibility.OVERLAY, foreground)) return false
        } else if (!Prefs.overlayAllApps) {
            // 应用名单开启时由名单决定显示范围；不能再被「仅桌面显示」拦一次，
            // 否则白名单里选中的 App 会被 launcher 检查全部挡掉。
            if (!ForegroundApps.hasUsageAccess(this)) return false
            val pkg = ForegroundApps.currentPackage(this) ?: return false
            if (!ForegroundApps.isLauncher(this, pkg)) return false
        }
        // 换歌/重新匹配的间隙先淡出。
        if (LyricRepo.matching) return false
        if (!MediaRepo.playing || MediaRepo.current == null) return false
        return true
    }

    private fun updateVisibility() {
        val now = System.currentTimeMillis()
        if (LyricRepo.matching || !LyricRepo.hasLyrics()) {
            contentReady = false
        }
        // 页面首帧就绪的兜底仍然保留（JS 的 ready 回调可能因 WebView 被冻结没回来），
        // 但它只影响「什么时候淡入」，不再是能不能显示的前提。
        if (pageLoaded && !contentReady && pageReadyAt > 0L && now - pageReadyAt > 900L) {
            contentReady = true
        }
        val base = baseShouldShow()
        if (!base) {
            hideAt = 0L
            wantShowAt = 0L
            setVisible(false)
            return
        }
        if (wantShowAt == 0L) wantShowAt = now
        if (LyricRepo.hasLyrics()) {
            hideAt = 0L
            // 必须等页面真正加载完再淡入。以前 !pageLoaded 会被当成“可以显示”，
            // 结果 AI 主题/背景图还没到位就先亮出一个黑/空窗口。
            val firstFrameGraceOver = pageLoaded && pageReadyAt > 0L &&
                (now - pageReadyAt > 1800L || now - wantShowAt > 3200L)
            if (contentReady || firstFrameGraceOver) setVisible(true)
            return
        }
        // 没有歌词：先留 5 秒缓冲（换歌/匹配间隙），仍然没有就隐藏。
        if (!visible) {
            if (now - wantShowAt > 5000L) setVisible(false)
            return
        }
        if (hideAt == 0L) hideAt = now + 5000L
        if (now >= hideAt) {
            hideAt = 0L
            setVisible(false)
        }
    }

    private fun setVisible(show: Boolean) {
        val view = webView ?: return
        if (show == visible) return
        visible = show
        // 妙控窗锁定且两个窗口都在显示时，把妙控窗并到这个窗口里画（见 RemoteWindowService.syncOverlayMerge）。
        // AI 主题更新会重载舞台 WebView，新页面的 __foliaRemoteCard 是空的；每次重新显示都强制把
        // 当前合并状态和几何重新推一遍，否则 lastPushedMerge 还停在 true，妙控窗会一直保持隐藏。
        com.folialite.remote.RemoteWindowService.syncOverlayMerge(this, forcePayload = show)
        // 横屏的状态栏歌词也并进舞台，避免多一个 overlay 窗口把触摸拦掉。
        com.folialite.statusbar.StatusBarLyricsService.onOverlayVisibilityChanged()
        animator?.cancel()
        /*
         * 透明度和可见性要挂在窗口的根布局（container）上，不能只改里面的 WebView：
         * 只改 WebView 时窗口本身仍然是「可见、不透明度 1」的全屏系统警报窗口，
         * Android 12+ 会判定它遮住了整个屏幕，穿透触摸就被拦掉——没歌词隐藏的时候也一样。
         */
        val overlayRoot = rootView ?: view
        val target = if (show) Prefs.overlayOpacity else 0f
        if (show) {
            overlayRoot.visibility = View.VISIBLE
            view.visibility = View.VISIBLE
            // WebView 建出来时是 alpha=0，靠旧的「淡入 WebView」逻辑才亮起来；现在淡入挂在根布局上，
            // 这里必须把它本身恢复成不透明，否则窗口可见、里面全透明——看着就是「悬浮窗不显示」。
            view.alpha = 1f
            // 后台里 WebView 的渲染/定时器可能被冻结：显示前主动恢复，并让页面重新拉一次原生状态。
            runCatching {
                view.onResume()
                view.resumeTimers()
                view.postInvalidate()
                view.evaluateJavascript(
                    "window.__foliaOverlayRefresh && window.__foliaOverlayRefresh();",
                    null,
                )
                // 悬浮窗显示时让各页面拉一次原生样式权威状态（后台冻结期间可能漏了广播）。
                view.postDelayed({ runCatching { com.folialite.lan.StyleSync.broadcastPull() } }, 120)
                view.postDelayed({ applyOverlayBottomInset() }, 60)
            }
        }
        animator = ValueAnimator.ofFloat(overlayRoot.alpha, target).apply {
            duration = 300L
            addUpdateListener { overlayRoot.alpha = it.animatedValue as Float }
            doOnEnd {
                if (!visible) {
                    overlayRoot.visibility = View.INVISIBLE
                    view.visibility = View.INVISIBLE
                    // 隐藏时暂停这块 WebView 的渲染/动画；否则它在后台继续跑整套可视化，
                    // 和主界面抢 CPU/GPU，表现就是操作偶尔卡一下。显示时 setVisible(true) 会 onResume。
                    runCatching { view.onPause() }
                }
            }
            start()
        }
    }

    private inline fun ValueAnimator.doOnEnd(crossinline action: () -> Unit) {
        addListener(object : android.animation.AnimatorListenerAdapter() {
            override fun onAnimationEnd(animation: android.animation.Animator) = action()
        })
    }

    companion object {
        const val ACTION_STOP = "com.folialite.overlay.STOP"
        const val ACTION_RELOAD = "com.folialite.overlay.RELOAD"
        private const val CHANNEL = "folia_lite_overlay"
        private const val NOTIFICATION_ID = 1001

        @Volatile var running = false
            private set
        @Volatile private var appForegroundState = false
        private var instance: OverlayService? = null

        fun refreshVisibility() {
            instance?.updateVisibility()
        }

        /** 语言切换后刷新常驻通知的渠道名和文案。 */
        fun refreshNotification() {
            val svc = instance ?: return
            svc.handler.post {
                runCatching {
                    svc.createChannel()
                    svc.getSystemService(NotificationManager::class.java)
                        .notify(NOTIFICATION_ID, svc.buildNotification())
                }
            }
        }

        /**
         * 状态栏歌词在横屏且舞台正显示时，把它的自绘 View 并进舞台窗口；
         * 悬浮模式锁定后也并进舞台，这样不需要多开一个 app overlay，触摸穿透仍由舞台负责。
         */
        fun attachStatusBarLyrics(view: android.view.View, width: Int, height: Int, x: Int, y: Int = 0): Boolean {
            val root = instance?.rootView ?: return false
            if (!isVisibleNow()) return false
            val params = FrameLayout.LayoutParams(width, height).apply {
                gravity = Gravity.TOP or Gravity.START
                leftMargin = x
                topMargin = y
            }
            if (view.parent === root) {
                view.layoutParams = params
            } else {
                (view.parent as? android.view.ViewGroup)?.removeView(view)
                root.addView(view, params)
            }
            return true
        }

        fun detachStatusBarLyrics(view: android.view.View) {
            (view.parent as? android.view.ViewGroup)?.removeView(view)
        }

        fun setAppForeground(foreground: Boolean) {
            appForegroundState = foreground
            instance?.let {
                it.appForeground = foreground
                it.updateVisibility()
            }
        }

        fun start(context: Context) {
            if (!Settings.canDrawOverlays(context)) return
            val intent = Intent(context, OverlayService::class.java)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, OverlayService::class.java))
        }

        fun reload(context: Context) {
            if (instance == null) return
            context.startService(Intent(context, OverlayService::class.java).setAction(ACTION_RELOAD))
        }

        fun refreshOpacity() {
            instance?.let {
                if (it.visible) it.rootView?.alpha = Prefs.overlayOpacity
            }
        }

        fun markContentReady() {
            instance?.let { service ->
                service.handler.post {
                    service.contentReady = true
                    service.updateVisibility()
                    // 页面刚拿到歌词并完成首帧时，妙控窗的合并卡片可能还没在页面里注册；
                    // 等页面真正就绪后再补推一次（尤其是 AI 主题重载之后）。
                    if (service.visible) {
                        com.folialite.remote.RemoteWindowService.syncOverlayMerge(service, forcePayload = true)
                    }
                }
            }
        }

        fun evaluateJs(script: String) {
            instance?.handler?.post {
                instance?.webView?.evaluateJavascript(script, null)
            }
        }

        /** 打开悬浮窗后还是不出现时，用一句话说清卡在哪一步（弹系统 Toast）。 */
        fun whyNotShowing(context: Context): String {
            if (!Prefs.overlayEnabled) return com.folialite.NativeTexts.overlayWhyDisabled()
            if (!Settings.canDrawOverlays(context)) return com.folialite.NativeTexts.overlayWhyPermission()
            if (!running) return com.folialite.NativeTexts.overlayWhyNotRunning()
            if (instance?.visible == true) return com.folialite.NativeTexts.overlayWhyVisible()
            if (instance?.appForeground == true) return com.folialite.NativeTexts.overlayWhyAppForeground()
            if (com.folialite.media.MediaRepo.current == null) return com.folialite.NativeTexts.overlayWhyNoTrack()
            if (!com.folialite.media.MediaRepo.playing) return com.folialite.NativeTexts.overlayWhyPaused()
            if (com.folialite.lyrics.LyricRepo.matching) return com.folialite.NativeTexts.overlayWhyMatching()
            if (!com.folialite.lyrics.LyricRepo.hasLyrics()) return com.folialite.NativeTexts.overlayWhyNoLyrics()
            if (!Prefs.overlayAllApps && !Prefs.overlayOnlyApps) return com.folialite.NativeTexts.overlayWhyDesktopOnly()
            return com.folialite.NativeTexts.overlayWhyReady()
        }

        /** 舞台当前是不是真的在显示（淡入淡出算一次切换，setVisible 里会同步合并状态）。 */
        fun isVisibleNow(): Boolean = instance?.visible == true

        /** 把「妙控窗要不要并到舞台上画」推给页面。 */
        fun pushRemoteCard(payloadJson: String) {
            evaluateJs("window.__foliaRemoteCard && window.__foliaRemoteCard($payloadJson);")
        }

        fun refreshOrientation(context: Context) {
            instance?.applyOrientation()
        }
    }
}

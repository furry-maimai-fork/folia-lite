package com.folialite.remote

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.WindowManager
import android.widget.FrameLayout
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewAssetLoader
import androidx.core.content.ContextCompat
import com.folialite.CappellaStore
import com.folialite.FontStore
import com.folialite.MainActivity
import com.folialite.ModAssetHandler
import com.folialite.ModStore
import com.folialite.Prefs
import com.folialite.R
import com.folialite.SpectrumStore
import com.folialite.ThemePush
import com.folialite.VideoStore
import com.folialite.overlay.OverlayBridge
import org.json.JSONObject

private data class RemoteLayout(
    val contentWidth: Int,
    val contentHeight: Int,
    val windowWidth: Int,
    val windowHeight: Int,
    val rotate: Boolean,
)

/**
 * 妙控窗：把上游的远端控制卡做成一个小尺寸悬浮窗。
 * 窗口宽度按屏幕比例收缩并封顶，设计稿是桌面大窗，手机上不会铺满整屏。
 */
class RemoteWindowService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var rootView: FrameLayout? = null
    private var visibilityAnimator: android.animation.ValueAnimator? = null
    private val appFilterListener: () -> Unit = {
        handler.post {
            updateFilterVisibility()
            // 黑白名单可能刚变：合并与否也跟着重算。
            syncOverlayMerge(this)
        }
    }
    /** Last answer of the foreground-app filter; the tick only animates when it changes. */
    private var lastAllowed: Boolean? = null
    /**
     * 前台应用检测全在原生侧跑（UsageStats），不依赖 WebView；900ms 一次，切到别的 App
     * 后妙控窗立即淡出，切回名单里的 App 又淡入。以前只在媒体事件时判断，切 App 后会一直停在
     * 上一个状态。
     */
    private val visibilityTick = object : Runnable {
        override fun run() {
            updateFilterVisibility()
            handler.postDelayed(this, 900L)
        }
    }

    private fun updateFilterVisibility(force: Boolean = false) {
        // 没有在播的歌就不显示：刚重启、系统媒体会话还没接上时，桌面会挂一张空卡片。
        val hasTrack = com.folialite.media.MediaRepo.current != null
        if (!hasTrack) {
            if (force || lastAllowed != false) {
                lastAllowed = false
                animateWindowVisible(false)
            }
            return
        }
        if (!Prefs.remoteOnlyApps) {
            if (force || lastAllowed != true) {
                lastAllowed = true
                animateWindowVisible(true)
            }
            return
        }
        val allowed = com.folialite.AppVisibility.isAllowed(
            com.folialite.AppVisibility.REMOTE,
            com.folialite.overlay.ForegroundApps.currentPackage(this),
        )
        if (allowed) {
            if (force || lastAllowed != true) {
                lastAllowed = true
                animateWindowVisible(true)
            }
            return
        }
        // 不在白名单就立刻收：检测已经常驻，切换 App 后最多差一个 tick；不能再留缓冲，
        // 否则窗口会短暂停在不该出现的 App 上。
        if (force || lastAllowed != false) {
            lastAllowed = false
            animateWindowVisible(false)
        }
    }

    /** 合并进悬浮窗舞台时自己不再画：窗口直接 GONE（GONE 的窗口也不参与遮挡）。 */
    @Volatile private var mergedIntoOverlay = false

    private fun animateWindowVisible(show: Boolean) {
        if (mergedIntoOverlay && show) return
        val view = webView ?: return
        val target = if (show) 1f else 0f
        if (show) {
            // 妙控窗现在是「外层 FrameLayout 窗口 + 内层 WebView」；只藏 WebView 时，
            // 外层透明窗口仍在 WindowManager 里，会继续算进 overlay 遮挡/触摸组合。
            rootView?.visibility = android.view.View.VISIBLE
            view.visibility = android.view.View.VISIBLE
            // 后台 WebView 可能被冻结：拉起窗口时恢复渲染并让页面重新拉一次状态。
            runCatching {
                view.onResume()
                view.resumeTimers()
                view.postInvalidate()
                view.evaluateJavascript(
                    "window.__foliaRemoteRefresh && window.__foliaRemoteRefresh();",
                    null,
                )
                // 妙控窗显示时让各页面拉一次原生样式权威状态（后台冻结期间可能漏了广播）。
                view.postDelayed({ runCatching { com.folialite.lan.StyleSync.broadcastPull() } }, 120)
            }
        }
        visibilityAnimator?.cancel()
        visibilityAnimator = android.animation.ValueAnimator.ofFloat(view.alpha, target).apply {
            duration = 260L
            addUpdateListener { view.alpha = it.animatedValue as Float }
            addListener(object : android.animation.AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: android.animation.Animator) {
                    if (!show) {
                        view.visibility = android.view.View.GONE
                        // 隐藏小窗时连外层窗口一起 GONE；否则透明窗口还会挡住触摸。
                        rootView?.visibility = android.view.View.GONE
                        // 隐藏后暂停这块 WebView 的渲染/动画，避免和主界面/悬浮窗抢资源。
                        runCatching { view.onPause() }
                    }
                }
            })
            start()
        }
    }
    private var params: WindowManager.LayoutParams? = null
    private var unlockView: android.view.View? = null
    private var unlockParams: WindowManager.LayoutParams? = null
    private var widthAnimator: android.animation.ValueAnimator? = null
    @Volatile private var dragBlocked = false
    private lateinit var windowManager: WindowManager
    private val themeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val json = intent?.getStringExtra(ThemePush.EXTRA_JSON) ?: return
            webView?.evaluateJavascript(
                "window.__foliaThemePushed && window.__foliaThemePushed(${JSONObject.quote(json)})",
                null,
            )
        }
    }

    override fun onCreate() {
        com.folialite.lyrics.LyricRepo.start(this)
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
        startForegroundCompat()
        com.folialite.media.MediaRepo.addListener(appFilterListener)
        ContextCompat.registerReceiver(
            this,
            themeReceiver,
            IntentFilter(ThemePush.ACTION),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        createWindow()
        handler.post(visibilityTick)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY

    override fun onConfigurationChanged(newConfig: android.content.res.Configuration) {
        super.onConfigurationChanged(newConfig)
        handler.post {
            applyScale()
            clampWindow()
            syncOverlayMerge(this, forcePayload = true)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        runCatching { unregisterReceiver(themeReceiver) }
        widthAnimator?.cancel()
        persistWindowPosition()
        unlockView?.let { runCatching { windowManager.removeView(it) } }
        unlockView = null
        rootView?.let { root ->
            runCatching { windowManager.removeView(root) }
            runCatching { root.removeAllViews() }
        }
        webView?.let { view ->
            runCatching { view.destroy() }
        }
        rootView = null
        webView = null
        running = false
        instance = null
        // 合并状态是 companion 里的静态量：服务重建时清掉，别让上一次的 GONE 卡住新窗口。
        lastPushedMerge = null
        pendingUnmerge = null
        com.folialite.media.MediaRepo.removeListener(appFilterListener)
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun createWindow() {
        val view = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.loadWithOverviewMode = false
            settings.useWideViewPort = true
            settings.mediaPlaybackRequiresUserGesture = false
            setBackgroundColor(Color.TRANSPARENT)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webChromeClient = WebChromeClient()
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
                    this@RemoteWindowService,
                    onCloseRemoteWindow = {
                        Prefs.remoteWindowEnabled = false
                        stopSelf()
                    },
                ),
                "FoliaNative",
            )
            loadUrl("https://appassets.androidplatform.net/assets/webui/index.html?page=remote")
        }
        val metrics = resources.displayMetrics
        val density = metrics.density
        val initial = computeRemoteLayout(metrics, Prefs.remoteWindowLocked)
        val params = WindowManager.LayoutParams(
            initial.windowWidth,
            initial.windowHeight,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
            y = (28 * density).toInt()
            // 上次拖到的位置：窗口尺寸可能变了，先按保存值放，随后 clampWindow() 收回屏幕内。
            if (Prefs.remoteWindowX != Int.MIN_VALUE && Prefs.remoteWindowY != Int.MIN_VALUE) {
                x = Prefs.remoteWindowX
                y = Prefs.remoteWindowY
            }
        }
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            clipChildren = false
            clipToPadding = false
            addView(
                view,
                FrameLayout.LayoutParams(initial.contentWidth, initial.contentHeight).apply {
                    gravity = Gravity.TOP or Gravity.START
                },
            )
        }
        this.params = params
        this.webView = view
        this.rootView = root
        installDrag(view, params, density)
        runCatching { windowManager.addView(root, params) }
        instance = this
        running = true
        applyLockState()
        clampWindow()
        updateFilterVisibility(force = true)
    }

    /** 妙控窗的固定 flags：不抢焦点、窗口外照样交给下层、允许超出屏幕边缘。 */
    private fun baseWindowFlags(): Int = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS

    /**
     * Android 12 起，触摸「穿过」悬浮窗会被系统拦下来：只要窗口的遮挡不透明度
     * （LayoutParams.alpha）超过 InputManager 给的上限（默认 0.8），下层 App 就收不到这次触摸。
     *
     * 以前锁定只加了 FLAG_NOT_TOUCHABLE，那只是「窗口自己不收触摸」，下层依旧点不动——
     * 表现就是锁了妙控窗以后，窗口下面那块屏幕跟死了一样。锁定时必须把窗口 alpha 压到上限。
     */
    private fun maxObscuringOpacityForTouch(): Float = if (Build.VERSION.SDK_INT >= 31) {
        runCatching {
            (getSystemService(Context.INPUT_SERVICE) as android.hardware.input.InputManager)
                .maximumObscuringOpacityForTouch
        }.getOrDefault(0.8f)
    } else {
        1f
    }

    /** 锁定时整个小窗触摸穿透；解锁统一回 App 设置里点。 */
    private fun applyLockState() {
        val root = rootView ?: return
        if (webView == null) return
        val params = params ?: return
        val locked = Prefs.remoteWindowLocked
        val wasTouchable = (params.flags and WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE) == 0
        params.flags = if (locked) {
            baseWindowFlags() or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        } else {
            baseWindowFlags()
        }
        params.alpha = if (locked) maxObscuringOpacityForTouch() * LOCKED_ALPHA_RATIO else 1f
        applyWindowGeometry()
        if (wasTouchable == locked) {
            /*
             * 「窗口吃不吃触摸」变了：有些 ROM 的 updateViewLayout 只重新排布、不刷新输入窗口的
             * 可触摸区域，窗口会继续吃掉下面的触摸。整窗摘下来按新参数重挂一次最稳
             * （WebView 不销毁，页面和播放状态都在）。
             */
            reattachWindow(root, params)
        } else {
            runCatching { windowManager.updateViewLayout(root, params) }
        }
        unlockView?.let { runCatching { windowManager.removeView(it) } }
        unlockView = null
        unlockParams = null
        clampWindow()
        updateUnlockPosition()
        // 锁定/解锁会改变「要不要并进悬浮窗舞台」，立刻同步一次。
        syncOverlayMerge(this)
    }

    /** 舞台把妙控窗画出来了就收自己的窗口（GONE 的窗口不参与遮挡），否则恢复按名单显示。 */
    private fun applyMerged(merge: Boolean) {
        val view = webView ?: return
        if (mergedIntoOverlay == merge) return
        mergedIntoOverlay = merge
        if (merge) {
            visibilityAnimator?.cancel()
            view.animate().cancel()
            view.visibility = android.view.View.GONE
            // 合并后整扇独立窗口必须一起 GONE（GONE 的窗口不参与遮挡和触摸组合）。
            rootView?.visibility = android.view.View.GONE
            // 合并进悬浮窗后这块 WebView 不再显示，暂停它的渲染/动画。
            runCatching { view.onPause() }
        } else {
            updateFilterVisibility(force = true)
        }
    }
    private fun reattachWindow(root: android.view.View, params: WindowManager.LayoutParams) {
        if (!root.isAttachedToWindow) {
            runCatching { windowManager.addView(root, params) }
            return
        }
        val removed = runCatching { windowManager.removeViewImmediate(root) }.isSuccess
        if (!removed) {
            runCatching { windowManager.updateViewLayout(root, params) }
            return
        }
        val added = runCatching { windowManager.addView(root, params) }.isSuccess
        if (!added) {
            runCatching { windowManager.updateViewLayout(root, params) }
        }
        runCatching {
            root.requestLayout()
            root.invalidate()
        }
    }

    private fun ensureUnlockView() {
        if (unlockView != null) return
        val density = resources.displayMetrics.density
        val size = (48 * density).toInt()
        // 透明触控块正好盖在页面里锁按钮的位置：界面还是原按钮，只有这块吃触摸。
        val button = android.view.View(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            contentDescription = com.folialite.NativeTexts.remoteUnlock()
            setOnClickListener {
                Prefs.remoteWindowLocked = false
                applyLockState()
            }
        }
        val lp = WindowManager.LayoutParams(
            size,
            size,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
        }
        runCatching { windowManager.addView(button, lp) }
        unlockView = button
        unlockParams = lp
    }

    private fun updateUnlockPosition() {
        val params = params ?: return
        val lp = unlockParams ?: return
        val button = unlockView ?: return
        val metrics = resources.displayMetrics
        val density = metrics.density
        val right = metrics.widthPixels / 2 + params.x + params.width / 2
        val bottom = metrics.heightPixels - params.y
        if (webView?.rotation == 90f) {
            // 强制横屏时页面整体旋转 90°，页面右上角落在窗口右下角。
            lp.x = (right - lp.width).coerceIn(0, metrics.widthPixels - lp.width)
            lp.y = (bottom - lp.height).coerceIn(0, metrics.heightPixels - lp.height)
        } else {
            val top = bottom - params.height
            // 覆盖页面右上角锁定按钮；向上留一点余量，避免视觉上落到按钮下面。
            lp.x = (right - lp.width).coerceIn(0, metrics.widthPixels - lp.width)
            lp.y = (top - (6 * density).toInt()).coerceIn(0, metrics.heightPixels - lp.height)
        }
        runCatching { windowManager.updateViewLayout(button, lp) }
    }

    private fun computeRemoteLayout(metrics: DisplayMetrics, locked: Boolean): RemoteLayout =
        layoutFor(metrics, locked)

    /**
     * 把当前尺寸/方向落到窗口：普通时窗口就是横卡本身；强制横屏且手机在竖屏时，
     * 窗口换成竖形，里面的 WebView 按悬浮窗同样的方式旋转 90°。
     */
    private fun applyWindowGeometry(contentWidthOverride: Int? = null) {
        val view = webView ?: return
        val root = rootView ?: return
        val params = params ?: return
        val metrics = resources.displayMetrics
        val layout = computeRemoteLayout(metrics, Prefs.remoteWindowLocked)
        val contentWidth = contentWidthOverride ?: layout.contentWidth
        val contentHeight = if (contentWidthOverride == null) {
            layout.contentHeight
        } else {
            (contentWidth * 176f / 594f).toInt().coerceAtLeast((48f * metrics.density).toInt())
        }
        val rotate = layout.rotate
        params.width = if (rotate) contentHeight else contentWidth
        params.height = if (rotate) contentWidth else contentHeight
        val child = view.layoutParams as? FrameLayout.LayoutParams
            ?: FrameLayout.LayoutParams(contentWidth, contentHeight)
        child.width = contentWidth
        child.height = contentHeight
        child.gravity = Gravity.TOP or Gravity.START
        view.layoutParams = child
        if (rotate) {
            val longSide = contentWidth.toFloat()
            val shortSide = contentHeight.toFloat()
            view.rotation = 90f
            view.translationX = -(longSide - shortSide) / 2f
            view.translationY = (longSide - shortSide) / 2f
        } else {
            view.rotation = 0f
            view.translationX = 0f
            view.translationY = 0f
        }
        runCatching { windowManager.updateViewLayout(root, params) }
        updateUnlockPosition()
    }

    /** 歌词/标题长度变化时，宽度也做过渡，不留下大片透明空白。 */
    private fun animateContentWidth(designWidth: Float, designHeight: Float) {
        if (designWidth <= 0f || designHeight <= 0f) return
        val metrics = resources.displayMetrics
        val layout = computeRemoteLayout(metrics, Prefs.remoteWindowLocked)
        val maxWidth = if (layout.rotate || metrics.widthPixels > metrics.heightPixels) {
            maxOf(metrics.widthPixels, metrics.heightPixels)
        } else {
            metrics.widthPixels
        }
        val target = (layout.contentHeight * designWidth / designHeight)
            .toInt()
            .coerceIn((220 * metrics.density).toInt(), maxWidth)
        widthAnimator?.cancel()
        applyWindowGeometry(target)
        clampWindow()
        syncOverlayMerge(this, forcePayload = true)
    }

    private fun applyScale() {
        applyWindowGeometry()
        clampWindow()
    }

    private fun clampWindow() {
        val root = rootView ?: return
        val params = params ?: return
        if (params.width <= 0 || params.height <= 0) return
        val metrics = resources.displayMetrics
        val maxX = ((metrics.widthPixels - params.width) / 2).coerceAtLeast(0)
        val maxY = (metrics.heightPixels - params.height).coerceAtLeast(0)
        params.x = params.x.coerceIn(-maxX, maxX)
        // gravity=bottom: y is the gap from the bottom edge.
        params.y = params.y.coerceIn(0, maxY)
        runCatching { windowManager.updateViewLayout(root, params) }
        updateUnlockPosition()
        persistWindowPosition()
    }

    /** 记住这次拖到哪儿：下次拉起妙控窗（含被系统回收后重开）还放回原处。 */
    private fun persistWindowPosition() {
        val params = params ?: return
        Prefs.remoteWindowX = params.x
        Prefs.remoteWindowY = params.y
    }

    /** 拖动卡片移动悬浮窗；点击仍然交给 WebView，不影响播放按钮。 */
    private fun installDrag(
        view: WebView,
        params: WindowManager.LayoutParams,
        density: Float,
    ) {
        var startX = 0
        var startY = 0
        var downRawX = 0f
        var downRawY = 0f
        var dragging = false
        var dragAllowed = false
        val threshold = 10 * density
        view.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> {
                    // 控制条已隐藏；整张卡片都可以拖动，空白区也能拖。
                    dragAllowed = true
                    startX = params.x
                    startY = params.y
                    downRawX = event.rawX
                    downRawY = event.rawY
                    dragging = false
                }
                android.view.MotionEvent.ACTION_MOVE -> {
                    if (!dragAllowed) return@setOnTouchListener false
                    if (Prefs.remoteWindowLocked || dragBlocked) return@setOnTouchListener false
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (!dragging && kotlin.math.hypot(dx, dy) > threshold) dragging = true
                    if (dragging) {
                        val metrics = resources.displayMetrics
                        val maxX = ((metrics.widthPixels - params.width) / 2).coerceAtLeast(0)
                        val maxY = (metrics.heightPixels - params.height).coerceAtLeast(0)
                        params.x = (startX + dx.toInt()).coerceIn(-maxX, maxX)
                        params.y = (startY - dy.toInt()).coerceIn(0, maxY)
                        rootView?.let { root ->
                            runCatching { windowManager.updateViewLayout(root, params) }
                        }
                        updateUnlockPosition()
                    }
                }
                android.view.MotionEvent.ACTION_UP,
                android.view.MotionEvent.ACTION_CANCEL -> {
                    if (dragging) persistWindowPosition()
                    dragging = false
                }
            }
            false
        }
    }

    private val assetLoader by lazy {
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .addPathHandler("/user/", WebViewAssetLoader.InternalStoragePathHandler(this, CappellaStore.root(this)))
            .addPathHandler("/video/", WebViewAssetLoader.InternalStoragePathHandler(this, VideoStore.root(this)))
            .addPathHandler("/font/", WebViewAssetLoader.InternalStoragePathHandler(this, FontStore.root(this)))
            .addPathHandler("/spectrum/", WebViewAssetLoader.InternalStoragePathHandler(this, SpectrumStore.root(this)))
            .addPathHandler("/mods/", ModAssetHandler(ModStore.root(this)))
            .build()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, com.folialite.NativeTexts.remoteChannel(), NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                },
            )
        }
    }

    private fun buildNotification(): Notification {
        val pending = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(com.folialite.NativeTexts.remoteTitle())
            .setContentText(com.folialite.NativeTexts.remoteText())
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

    companion object {
        private const val CHANNEL = "folia_remote_window"
        private const val NOTIFICATION_ID = 1002
        /**
         * 锁定时窗口 alpha 取系统上限的这个比例。文档说「不透明度 ≤ 上限」就放行，
         * 但 0.8 正好压在上限时实测仍有 ROM 拦触摸，所以再压一半留余量。
         */
        private const val LOCKED_ALPHA_RATIO = 0.5f
        /** 舞台短暂隐藏（换歌/匹配中）时，拖这么久再拆开合并，避免窗口闪一下。 */
        private const val MERGE_UNMERGE_DELAY_MS = 1500L
        @Volatile var running = false
            private set
        private var instance: RemoteWindowService? = null

        fun start(context: Context) {
            if (!Settings.canDrawOverlays(context)) return
            val intent = Intent(context, RemoteWindowService::class.java)
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, RemoteWindowService::class.java))
        }

        fun refreshVisibility() {
            instance?.appFilterListener?.invoke()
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

        /*
         * 合并渲染：悬浮窗（全屏可视化舞台）刚好在显示、且妙控窗处于锁定状态、并且按妙控窗自己的
         * 黑白名单这一刻也该显示时，不另开小窗，而是把妙控窗画进舞台那个窗口里。
         *
         * 两个窗口都用 TYPE_APPLICATION_OVERLAY，Android 12 起按「同一 UID 的系统警报窗口组合
         * 不透明度」判断是否放行穿透；两个窗口叠在一起时怎么调 alpha 都容易超上限，锁定时就永远
         * 点不动下面的桌面。合成一个窗口只剩舞台自己的不透明度，锁定穿透就正常了。
         * 两边的黑白名单是独立的，所以只有「两边都要显示」时才合并。
         */
        /** 上一次推给舞台的合并状态；只有变化才推，避免页面反复重画。 */
        private var lastPushedMerge: Boolean? = null
        private var pendingUnmerge: Runnable? = null

        /**
         * 竖屏/横屏各一份缩放；强制横屏的妙控窗按横屏那份算。
         * 强制横屏时窗口本身会变成竖形，里面的卡片再旋转 90°。
         */
        private fun layoutFor(metrics: DisplayMetrics, locked: Boolean): RemoteLayout {
            val density = metrics.density
            val landscape = metrics.widthPixels > metrics.heightPixels
            val rotate = Prefs.forceLandscape && Prefs.forceLandscapeRemote && !landscape
            val useLandscapeScale = landscape || rotate
            val longSide = maxOf(metrics.widthPixels, metrics.heightPixels).toFloat()
            val shortSide = minOf(metrics.widthPixels, metrics.heightPixels).toFloat()
            val baseSide = if (useLandscapeScale) longSide else shortSide
            val baseWidth = minOf(baseSide * 0.9f, 760f * density)
            val scale = if (useLandscapeScale) {
                Prefs.remoteWindowScaleLandscape
            } else {
                Prefs.remoteWindowScalePortrait
            }
            val capSide = if (useLandscapeScale) longSide else shortSide
            val contentWidth = (baseWidth * scale * (if (locked) 0.75f else 1f))
                .toInt()
                .coerceAtMost((capSide * 0.98f).toInt())
            val contentHeight = (contentWidth * 176f / 594f)
                .toInt()
                .coerceAtLeast((48f * density).toInt())
            return RemoteLayout(
                contentWidth = contentWidth,
                contentHeight = contentHeight,
                windowWidth = if (rotate) contentHeight else contentWidth,
                windowHeight = if (rotate) contentWidth else contentHeight,
                rotate = rotate,
            )
        }

        fun syncOverlayMerge(context: Context, forcePayload: Boolean = false) {
            val overlayVisible = com.folialite.overlay.OverlayService.isVisibleNow()
            val remoteAllowed = !Prefs.remoteOnlyApps || com.folialite.AppVisibility.isAllowed(
                com.folialite.AppVisibility.REMOTE,
                com.folialite.overlay.ForegroundApps.currentPackage(context),
            )
            val merge = overlayVisible && Prefs.remoteWindowEnabled && Prefs.remoteWindowLocked && remoteAllowed
            val handler = instance?.handler
            if (merge) {
                // 要合并就立刻合：舞台刚亮起来时不能等。
                pendingUnmerge?.let { handler?.removeCallbacks(it) }
                pendingUnmerge = null
                pushMerge(context, true, forcePayload)
                handler?.post { instance?.applyMerged(true) }
                return
            }
            /*
             * 反过来不着急拆：换歌、歌词匹配中舞台会短暂隐藏又出现，立刻拆开会让妙控窗
             * 「闪一下」。等一会儿还不再显示，才真的拆回自己的小窗。
             */
            if (handler == null) {
                if (lastPushedMerge != false) pushMerge(context, false)
                return
            }
            if (pendingUnmerge != null || lastPushedMerge == false) return
            val task = Runnable {
                pendingUnmerge = null
                pushMerge(context, false)
                instance?.applyMerged(false)
            }
            pendingUnmerge = task
            handler.postDelayed(task, MERGE_UNMERGE_DELAY_MS)
        }

        private fun pushMerge(context: Context, merge: Boolean, force: Boolean = false) {
            if (!force && lastPushedMerge == merge) return
            lastPushedMerge = merge
            com.folialite.overlay.OverlayService.pushRemoteCard(mergePayload(context, merge))
        }

        private fun mergePayload(context: Context, merge: Boolean): String {
            val metrics = context.resources.displayMetrics
            val density = metrics.density
            val layout = layoutFor(metrics, Prefs.remoteWindowLocked)
            val displayLandscape = metrics.widthPixels > metrics.heightPixels
            val overlayRotated = Prefs.forceLandscape && Prefs.forceLandscapeOverlay && !displayLandscape
            val remoteRotated = layout.rotate
            // 合并卡片按自己的有效方向画；若与悬浮窗舞台的旋转不同，用 delta 抵消。
            val rotation = when {
                remoteRotated && !overlayRotated -> 90
                !remoteRotated && overlayRotated -> -90
                else -> 0
            }
            val xPx = Prefs.remoteWindowX.takeIf { it != Int.MIN_VALUE } ?: 0
            val yPx = Prefs.remoteWindowY.takeIf { it != Int.MIN_VALUE } ?: (28 * density).toInt()
            // 妙控窗以「底部居中 + x/y 偏移」摆放；换成页面坐标后也按中心点摆放。
            val centerX = metrics.widthPixels / 2f + xPx
            val centerY = metrics.heightPixels - yPx - layout.windowHeight / 2f
            val pageCenterX: Float
            val pageCenterY: Float
            if (overlayRotated) {
                // 舞台画布旋转 90° 后，系统 (x, y) 对应舞台 (y, width - x)。
                pageCenterX = centerY
                pageCenterY = metrics.widthPixels - centerX
            } else {
                pageCenterX = centerX
                pageCenterY = centerY
            }
            return org.json.JSONObject()
                .put("visible", merge)
                .put("width", layout.contentWidth / density)
                .put("height", layout.contentHeight / density)
                .put("centerX", pageCenterX / density)
                .put("centerY", pageCenterY / density)
                .put("rotation", rotation)
                .toString()
        }

        /** 全局帧率上限变化时，把新值推给妙控窗页面。 */
        fun evaluateJs(script: String) {
            instance?.handler?.post {
                runCatching { instance?.webView?.evaluateJavascript(script, null) }
            }
        }

        fun refreshStyle(context: Context) {
            instance?.handler?.post {
                instance?.applyScale()
                syncOverlayMerge(context, forcePayload = true)
            }
        }

        fun refreshOrientation(context: Context) {
            instance?.handler?.post {
                instance?.applyWindowGeometry()
                instance?.clampWindow()
                syncOverlayMerge(context, forcePayload = true)
            }
        }

        fun applyLockState(context: Context) {
            instance?.handler?.post {
                instance?.applyLockState()
            }
        }

        fun setContentWidth(context: Context, designWidth: Float, designHeight: Float) {
            instance?.handler?.post {
                instance?.animateContentWidth(designWidth, designHeight)
            }
        }

        fun setDragBlocked(context: Context, blocked: Boolean) {
            instance?.dragBlocked = blocked
        }
    }
}

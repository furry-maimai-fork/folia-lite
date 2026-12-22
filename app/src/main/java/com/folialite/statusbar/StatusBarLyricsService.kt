package com.folialite.statusbar

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ViewGroup
import android.view.WindowManager
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.R
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.overlay.OverlayService
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 「状态栏歌词」：把当前歌词放到状态栏那一条，或自己拖动的悬浮条上的小窗。
 *
 * 状态栏模式：
 * - 竖屏时是独立小窗，窗口设成 FLAG_NOT_TOUCHABLE，系统状态栏在上面负责触摸；
 * - 横屏时系统状态栏可能隐藏，继续开第二个 app overlay 会撞 Android 12 的
 *   穿透限制。此时把小窗并进已显示的悬浮窗舞台（同一个窗口），触摸穿透由舞台负责。
 * - 没有可合并的舞台时仍用独立小窗，横屏会压低窗口不透明度以满足穿透限制。
 *
 * 自由悬浮模式：
 * - 显示在状态栏下方，可自由拖动，位置会记住；
 * - 锁定后变成触摸穿透；有舞台显示时并进舞台，否则压低窗口不透明度满足穿透限制。
 */
class StatusBarLyricsService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windowManager: WindowManager
    private var windowView: StatusBarLyricsView? = null
    private var ownParams: WindowManager.LayoutParams? = null
    private var ownAdded = false
    private var ownLandscape: Boolean? = null
    private var ownTouchable: Boolean? = null
    private var hostedInOverlay = false
    private var floatingX: Int? = null
    private var floatingY: Int? = null
    private var dragging = false
    private var dragStartX = 0
    private var dragStartY = 0
    private var dragStartRawX = 0f
    private var dragStartRawY = 0f

    private val tick = object : Runnable {
        override fun run() {
            if (!Prefs.statusBarLyricsEnabled || !Settings.canDrawOverlays(this@StatusBarLyricsService)) {
                stopSelf()
                return
            }
            syncNow()
            handler.postDelayed(this, 600L)
        }
    }

    override fun onCreate() {
        com.folialite.lyrics.LyricRepo.start(this)
        super.onCreate()
        windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        instance = this
        runCatching { createChannel() }
        runCatching { startForegroundCompat() }
        floatingX = Prefs.statusBarLyricsFloatingX.takeUnless { it == Int.MIN_VALUE }
        floatingY = Prefs.statusBarLyricsFloatingY.takeUnless { it == Int.MIN_VALUE }
        windowView = newWindowView()
        handler.post(tick)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!Prefs.statusBarLyricsEnabled || !Settings.canDrawOverlays(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        handler.post { syncNow() }
        return START_STICKY
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        handler.post { syncNow() }
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        removeOwnWindow()
        detachFromOverlay()
        windowView?.let { view ->
            (view.parent as? ViewGroup)?.removeView(view)
        }
        windowView = null
        ownParams = null
        instance = null
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun newWindowView(): StatusBarLyricsView =
        StatusBarLyricsView(this).also { view ->
            view.setOnTouchListener { _, event -> handleTouch(event) }
        }

    private fun shouldShow(): Boolean {
        if (!Prefs.statusBarLyricsEnabled) return false
        if (MediaRepo.current == null) return false
        val doc = LyricRepo.doc ?: return false
        return doc.lines.isNotEmpty()
    }

    private fun syncNow() {
        val view = windowView ?: return
        if (!shouldShow()) {
            removeOwnWindow()
            detachFromOverlay()
            return
        }
        val metrics = resources.displayMetrics
        val density = metrics.density
        val portrait = when (resources.configuration.orientation) {
            Configuration.ORIENTATION_LANDSCAPE -> false
            Configuration.ORIENTATION_PORTRAIT -> true
            else -> metrics.heightPixels >= metrics.widthPixels
        }
        val floating = Prefs.statusBarLyricsMode == "floating"
        val locked = floating && Prefs.statusBarLyricsLocked
        val fill = !floating && Prefs.statusBarLyricsFill && portrait
        val heightPx = statusBarHeightPx()
        val widthPx = if (fill) {
            metrics.widthPixels
        } else {
            (metrics.widthPixels * Prefs.statusBarLyricsWidth)
                .toInt()
                .coerceIn((132f * density).toInt(), metrics.widthPixels)
        }
        val xPx: Int
        val yPx: Int
        if (floating) {
            val maxX = (metrics.widthPixels - widthPx).coerceAtLeast(0)
            val minY = heightPx
            val maxY = (metrics.heightPixels - heightPx).coerceAtLeast(minY)
            val seedX = floatingX ?: ((metrics.widthPixels - widthPx) / 2)
            val seedY = floatingY ?: (minY + (16f * density).roundToInt())
            xPx = seedX.coerceIn(0, maxX)
            yPx = seedY.coerceIn(minY, maxY)
            if (floatingX != xPx || floatingY != yPx) {
                floatingX = xPx
                floatingY = yPx
                Prefs.statusBarLyricsFloatingX = xPx
                Prefs.statusBarLyricsFloatingY = yPx
            }
        } else {
            xPx = if (fill) 0 else ((metrics.widthPixels - widthPx) * Prefs.statusBarLyricsOffsetX).toInt()
            yPx = 0
        }

        // 状态栏模式：横屏且舞台显示时并进舞台。
        // 悬浮模式：只有锁定后才并进舞台（任意方向），解锁时可拖动，必须用自己的窗口。
        val hostAvailable = OverlayService.isVisibleNow() &&
            ((floating && locked) || (!floating && !portrait))
        if (hostAvailable) {
            removeOwnWindow()
            val attached = runCatching {
                OverlayService.attachStatusBarLyrics(view, widthPx, heightPx, xPx, yPx)
            }.getOrDefault(false)
            if (attached) {
                hostedInOverlay = true
                view.wake()
                return
            }
        }

        if (hostedInOverlay) {
            detachFromOverlay()
        }
        ensureOwnWindow(widthPx, heightPx, xPx, yPx, floating, !portrait, locked)
        recoverIfOffscreen()
    }

    private fun ensureOwnWindow(
        widthPx: Int,
        heightPx: Int,
        xPx: Int,
        yPx: Int,
        floating: Boolean,
        landscape: Boolean,
        locked: Boolean,
    ) {
        val touchable = floating && !locked
        if (ownAdded && ownTouchable != touchable) {
            // FLAG_NOT_TOUCHABLE 切换时整个窗口重建一次。旧 View 已经经历过移动/拖动，
            // 不把同一个 View 重新挂回去，免得它的旧父布局、旧位置或 WindowManager 残留状态
            // 让窗口切回状态栏后“消失”，只能重启服务才回来。
            removeOwnWindow()
        }
        val targetAlpha = if (!touchable && (floating || landscape)) min(1f, maxObscuringOpacity()) else 1f
        if (!ownAdded) {
            // 刚从悬浮窗舞台拆出来时还挂在那里，先摘下再挂回自己的窗口。
            windowView?.let { old -> (old.parent as? ViewGroup)?.removeView(old) }
            val view = newWindowView()
            windowView = view
            val params = WindowManager.LayoutParams(
                widthPx,
                heightPx,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                windowFlags(touchable),
                PixelFormat.TRANSLUCENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = xPx
                y = yPx
                alpha = targetAlpha
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    layoutInDisplayCutoutMode =
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                }
                if (Build.VERSION.SDK_INT >= 30) {
                    // 不要被系统栏 inset 往下顶；这样窗口天然就能贴屏幕最上边。
                    setFitInsetsTypes(0)
                    setFitInsetsSides(0)
                }
            }
            val added = runCatching { windowManager.addView(view, params) }
            if (added.isFailure) {
                android.util.Log.w("StatusBarLyrics", "addView failed", added.exceptionOrNull())
                ownParams = null
                ownAdded = false
                ownLandscape = null
                ownTouchable = null
                return
            }
            ownParams = params
            ownAdded = true
            ownLandscape = landscape
            ownTouchable = touchable
            if (!floating) {
                nudgeIntoTop(view)
                nudgeIntoTop(view, 120L)
            }
            view.postDelayed({ recoverIfOffscreen() }, 300L)
            view.wake()
            return
        }
        val view = windowView ?: return
        val params = ownParams ?: return
        val heightChanged = params.height != heightPx
        val orientationChanged = ownLandscape != null && ownLandscape != landscape
        if (floating) {
            val changed = heightChanged || orientationChanged || params.width != widthPx ||
                params.x != xPx || params.y != yPx || params.alpha != targetAlpha
            if (changed) {
                params.width = widthPx
                params.height = heightPx
                params.x = xPx
                params.y = yPx
                params.alpha = targetAlpha
                runCatching { windowManager.updateViewLayout(view, params) }
                ownLandscape = landscape
            }
        } else {
            val changed = heightChanged || orientationChanged || params.width != widthPx ||
                params.x != xPx || params.alpha != targetAlpha
            if (changed) {
                params.width = widthPx
                params.height = heightPx
                params.x = xPx
                params.alpha = targetAlpha
                // 不要再把 y 归零：nudge 量出来的顶部修正要保留，否则每轮轮询都会
                // 在“被系统夹到状态栏下面”和“再顶回去”之间来回跳。
                if (heightChanged || orientationChanged) params.y = 0
                runCatching { windowManager.updateViewLayout(view, params) }
                ownLandscape = landscape
                nudgeIntoTop(view)
                nudgeIntoTop(view, 120L)
            }
        }
        view.wake()
    }

    private fun handleTouch(event: MotionEvent): Boolean {
        val view = windowView ?: return false
        if (Prefs.statusBarLyricsMode != "floating" ||
            Prefs.statusBarLyricsLocked ||
            hostedInOverlay ||
            !ownAdded
        ) {
            return false
        }
        val params = ownParams ?: return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                dragging = true
                dragStartX = params.x
                dragStartY = params.y
                dragStartRawX = event.rawX
                dragStartRawY = event.rawY
            }
            MotionEvent.ACTION_MOVE -> {
                if (!dragging) return true
                val metrics = resources.displayMetrics
                val maxX = (metrics.widthPixels - params.width).coerceAtLeast(0)
                val minY = statusBarHeightPx()
                val maxY = (metrics.heightPixels - params.height).coerceAtLeast(minY)
                val x = (dragStartX + event.rawX - dragStartRawX).roundToInt().coerceIn(0, maxX)
                val y = (dragStartY + event.rawY - dragStartRawY).roundToInt().coerceIn(minY, maxY)
                if (params.x != x || params.y != y) {
                    params.x = x
                    params.y = y
                    floatingX = x
                    floatingY = y
                    runCatching { windowManager.updateViewLayout(view, params) }
                }
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                if (dragging) {
                    dragging = false
                    floatingX = params.x
                    floatingY = params.y
                    Prefs.statusBarLyricsFloatingX = params.x
                    Prefs.statusBarLyricsFloatingY = params.y
                }
            }
        }
        return true
    }

    private fun removeOwnWindow() {
        if (!ownAdded) return
        ownAdded = false
        ownLandscape = null
        ownTouchable = null
        dragging = false
        windowView?.let { view ->
            runCatching { windowManager.removeViewImmediate(view) }
        }
        ownParams = null
    }

    private fun detachFromOverlay() {
        if (!hostedInOverlay) return
        hostedInOverlay = false
        windowView?.let { view -> OverlayService.detachStatusBarLyrics(view) }
    }

    private fun windowFlags(touchable: Boolean): Int =
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            (if (touchable) 0 else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE)

    private fun statusBarHeightPx(): Int {
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        val raw = if (id > 0) resources.getDimensionPixelSize(id) else 0
        return maxOf(raw, (26f * resources.displayMetrics.density).toInt())
    }

    /** 某些 ROM 会把窗口往下顶一截；量到实际顶边后补回去。 */
    private fun nudgeIntoTop(view: StatusBarLyricsView, delayMs: Long = 0L) {
        val task = Runnable {
            if (!ownAdded || windowView !== view || Prefs.statusBarLyricsMode != "statusbar") return@Runnable
            val params = ownParams ?: return@Runnable
            val location = IntArray(2)
            view.getLocationOnScreen(location)
            if (location[1] != 0) {
                params.y -= location[1]
                runCatching { windowManager.updateViewLayout(view, params) }
            }
        }
        if (delayMs > 0L) view.postDelayed(task, delayMs) else view.post(task)
    }

    /**
     * 兜底：切模式/重挂窗口后，如果 nudge 或旧位置把窗口整块挪出了屏幕，就拉回可见范围。
     * 只在完全看不见时动作，避免重新引入状态栏上下抽搐。
     */
    private fun recoverIfOffscreen() {
        if (!ownAdded || hostedInOverlay) return
        val view = windowView ?: return
        val params = ownParams ?: return
        if (!view.isAttachedToWindow) return
        val location = IntArray(2)
        view.getLocationOnScreen(location)
        val metrics = resources.displayMetrics
        val width = if (view.width > 0) view.width else params.width
        val height = if (view.height > 0) view.height else params.height
        val fullyOffscreen = location[0] + width <= 0 || location[0] >= metrics.widthPixels ||
            location[1] + height <= 0 || location[1] >= metrics.heightPixels
        if (!fullyOffscreen) return
        android.util.Log.w(
            "StatusBarLyrics",
            "window offscreen at ${location[0]},${location[1]} (${width}x$height); resetting",
        )
        if (Prefs.statusBarLyricsMode == "floating") {
            val maxX = (metrics.widthPixels - params.width).coerceAtLeast(0)
            val minY = statusBarHeightPx()
            val maxY = (metrics.heightPixels - params.height).coerceAtLeast(minY)
            params.x = params.x.coerceIn(0, maxX)
            params.y = params.y.coerceIn(minY, maxY)
            floatingX = params.x
            floatingY = params.y
        } else {
            params.x = 0
            params.y = 0
        }
        runCatching { windowManager.updateViewLayout(view, params) }
        view.wake()
    }

    private fun maxObscuringOpacity(): Float {
        if (Build.VERSION.SDK_INT < 31) return 1f
        return runCatching {
            val input = getSystemService(Context.INPUT_SERVICE) as android.hardware.input.InputManager
            input.maximumObscuringOpacityForTouch
        }.getOrDefault(1f)
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        // 用同样的 channel id 再建一次会把渠道名改成当前语言，所以不跳过已存在的渠道。
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, com.folialite.NativeTexts.statusBarChannel(), NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            },
        )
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
            .setContentTitle(com.folialite.NativeTexts.statusBarTitle())
            .setContentText(com.folialite.NativeTexts.statusBarText())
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
        private const val CHANNEL = "folia_status_bar_lyrics"
        private const val NOTIFICATION_ID = 1003
        @Volatile private var instance: StatusBarLyricsService? = null

        fun start(context: Context) {
            if (!Prefs.statusBarLyricsEnabled) return
            if (!Settings.canDrawOverlays(context)) return
            val intent = Intent(context, StatusBarLyricsService::class.java)
            if (Build.VERSION.SDK_INT >= 26) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, StatusBarLyricsService::class.java))
        }

        fun sync(context: Context) {
            if (Prefs.statusBarLyricsEnabled) start(context) else stop(context)
        }

        /** 设置变化后立刻重摆。 */
        fun refresh(context: Context) {
            instance?.handler?.post { instance?.syncNow() }
        }

        /** 语言切换后刷新常驻通知的渠道名和文案。 */
        fun refreshNotification() {
            val svc = instance ?: return
            svc.handler.post {
                runCatching {
                    svc.createChannel()
                    val manager = svc.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    manager.notify(NOTIFICATION_ID, svc.buildNotification())
                }
            }
        }

        /** 悬浮窗舞台出现/消失时，让横屏合并状态立刻更新。 */
        fun onOverlayVisibilityChanged() {
            instance?.handler?.post { instance?.syncNow() }
        }
    }
}

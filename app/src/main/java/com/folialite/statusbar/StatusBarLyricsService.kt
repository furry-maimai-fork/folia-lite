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
import android.view.ViewGroup
import android.view.WindowManager
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.R
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.overlay.OverlayService
import kotlin.math.min

/**
 * 「状态栏歌词」：把当前歌词放到状态栏那一条上的小窗。
 *
 * 这是从 Sonnet 的精简悬浮歌词里只搬过来的状态栏模式：
 * - 竖屏时是独立小窗，窗口设成 FLAG_NOT_TOUCHABLE，系统状态栏在上面负责触摸；
 * - 横屏时系统状态栏可能隐藏，继续开第二个 app overlay 会撞 Android 12 的
 *   穿透限制。此时把小窗并进已显示的悬浮窗舞台（同一个窗口），触摸穿透由舞台负责。
 * - 没有可合并的舞台时仍用独立小窗，横屏会压低窗口不透明度以满足穿透限制。
 */
class StatusBarLyricsService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var windowManager: WindowManager
    private var windowView: StatusBarLyricsView? = null
    private var ownParams: WindowManager.LayoutParams? = null
    private var ownAdded = false
    private var ownLandscape: Boolean? = null
    private var hostedInOverlay = false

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
        windowView = StatusBarLyricsView(this)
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
        val fill = Prefs.statusBarLyricsFill && portrait
        val widthPx = if (fill) {
            metrics.widthPixels
        } else {
            (metrics.widthPixels * Prefs.statusBarLyricsWidth)
                .toInt()
                .coerceIn((132f * density).toInt(), metrics.widthPixels)
        }
        val xPx = if (fill) {
            0
        } else {
            ((metrics.widthPixels - widthPx) * Prefs.statusBarLyricsOffsetX).toInt()
        }
        val heightPx = statusBarHeightPx()

        val hostAvailable = !portrait && OverlayService.isVisibleNow()
        if (hostAvailable) {
            removeOwnWindow()
            val attached = runCatching {
                OverlayService.attachStatusBarLyrics(view, widthPx, heightPx, xPx)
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
        ensureOwnWindow(view, widthPx, heightPx, xPx, landscape = !portrait)
    }

    private fun ensureOwnWindow(
        view: StatusBarLyricsView,
        widthPx: Int,
        heightPx: Int,
        xPx: Int,
        landscape: Boolean,
    ) {
        // 刚从悬浮窗舞台拆出来时还挂在那里，先摘下再挂回自己的窗口。
        (view.parent as? ViewGroup)?.removeView(view)
        val touchLimit = if (landscape) maxObscuringOpacity() else 1f
        if (!ownAdded) {
            val params = WindowManager.LayoutParams(
                widthPx,
                heightPx,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                windowFlags(),
                PixelFormat.TRANSLUCENT,
            ).apply {
                gravity = Gravity.TOP or Gravity.START
                x = xPx
                y = 0
                alpha = min(1f, touchLimit)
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
            runCatching { windowManager.addView(view, params) }
            ownParams = params
            ownAdded = true
            ownLandscape = landscape
            nudgeIntoTop(view)
            nudgeIntoTop(view, 120L)
        } else {
            val params = ownParams ?: return
            val targetAlpha = min(1f, touchLimit)
            val heightChanged = params.height != heightPx
            val orientationChanged = ownLandscape != null && ownLandscape != landscape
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

    private fun removeOwnWindow() {
        if (!ownAdded) return
        ownAdded = false
        ownLandscape = null
        windowView?.let { view ->
            runCatching { windowManager.removeView(view) }
        }
        ownParams = null
    }

    private fun detachFromOverlay() {
        if (!hostedInOverlay) return
        hostedInOverlay = false
        windowView?.let { view -> OverlayService.detachStatusBarLyrics(view) }
    }

    private fun windowFlags(): Int =
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE

    private fun statusBarHeightPx(): Int {
        val id = resources.getIdentifier("status_bar_height", "dimen", "android")
        val raw = if (id > 0) resources.getDimensionPixelSize(id) else 0
        return maxOf(raw, (26f * resources.displayMetrics.density).toInt())
    }

    /** 某些 ROM 会把窗口往下顶一截；量到实际顶边后补回去。 */
    private fun nudgeIntoTop(view: StatusBarLyricsView, delayMs: Long = 0L) {
        val task = Runnable {
            if (!ownAdded) return@Runnable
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
        if (manager.getNotificationChannel(CHANNEL) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, "状态栏歌词", NotificationManager.IMPORTANCE_LOW).apply {
                setShowBadge(false)
            },
        )
    }

    private fun startForegroundCompat() {
        val pending = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notification = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Folia-Lite 状态栏歌词")
            .setContentText("当前歌词显示在状态栏上")
            .setContentIntent(pending)
            .setOngoing(true)
            .build()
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

        /** 悬浮窗舞台出现/消失时，让横屏合并状态立刻更新。 */
        fun onOverlayVisibilityChanged() {
            instance?.handler?.post { instance?.syncNow() }
        }
    }
}

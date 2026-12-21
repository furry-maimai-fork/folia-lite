package com.folialite.overlay

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.R
import com.folialite.remote.RemoteWindowService

/**
 * 「仅在指定应用显示」的常驻检测器：只要开关开着，就留一个前台服务一直看前台包。
 *
 * 它不依赖播放、不依赖 WebView，也不依赖悬浮窗/妙控窗自己活着：检测到白名单应用时把对应
 * 的服务拉起来（服务里的窗口再按原生条件显示），进程被系统回收后 START_STICKY 会把它拉回来。
 * 以前检测挂在悬浮窗服务的 900ms tick 上，服务一被回收、或者主应用被冻结，就没人再看前台应用。
 */
class AppFilterWatchService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var lastPackage: String? = null
    private var lastOverlayStartAt = 0L
    private var lastRemoteStartAt = 0L
    private val tick = object : Runnable {
        override fun run() {
            watch()
            handler.postDelayed(this, 400L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForegroundCompat()
        instance = this
        running = true
        handler.post(tick)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!needed()) {
            stopSelf()
            return START_NOT_STICKY
        }
        watch()
        return START_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        running = false
        instance = null
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun watch() {
        if (!needed()) {
            stopSelf()
            return
        }
        val now = System.currentTimeMillis()
        // 服务可能在后台被回收：检测到开关还开着就把它拉回来，窗口自己会按前台包决定显隐。
        if (Prefs.overlayEnabled && !OverlayService.running && now - lastOverlayStartAt > 5000L) {
            lastOverlayStartAt = now
            runCatching { OverlayService.start(this) }
        }
        if (Prefs.remoteWindowEnabled && !RemoteWindowService.running && now - lastRemoteStartAt > 5000L) {
            lastRemoteStartAt = now
            runCatching { RemoteWindowService.start(this) }
        }
        // 前台包变了就立刻让两个窗口重算；平时每 600ms 也重算一次，防止窗口自己的 tick 被系统节流。
        val foreground = ForegroundApps.currentPackage(this)
        if (foreground != lastPackage) {
            lastPackage = foreground
        }
        OverlayService.refreshVisibility()
        RemoteWindowService.refreshVisibility()
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, com.folialite.NativeTexts.appFilterChannel(), NotificationManager.IMPORTANCE_MIN).apply {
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
            .setContentTitle(com.folialite.NativeTexts.appFilterTitle())
            .setContentText(com.folialite.NativeTexts.appFilterText())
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
        private const val CHANNEL = "folia_lite_app_filter"
        private const val NOTIFICATION_ID = 1003

        @Volatile var running = false
            private set
        private var instance: AppFilterWatchService? = null

        /** 只要还有「仅在指定应用显示」的开关开着，就保持检测服务在跑。 */
        fun needed(): Boolean = Prefs.overlayOnlyApps || Prefs.remoteOnlyApps

        fun sync(context: Context) {
            if (needed()) start(context) else stop(context)
        }

        fun start(context: Context) {
            if (!needed()) return
            runCatching {
                val intent = Intent(context, AppFilterWatchService::class.java)
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, AppFilterWatchService::class.java)) }
        }

        fun refresh() {
            instance?.handler?.post { instance?.watch() }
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
    }
}


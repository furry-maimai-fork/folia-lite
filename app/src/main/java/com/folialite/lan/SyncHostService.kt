package com.folialite.lan

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import com.folialite.MainActivity
import com.folialite.Prefs
import com.folialite.R

/**
 * 被控端前台服务：让 [LanHost] 的 HTTP/UDP 服务在后台也活着，并给用户一条常驻通知。
 *
 * 启停规则（SYNC_V2_SPEC 5.2）：只有「总开关 foliaLinkEnabled 打开 && 角色 = host」时才运行；
 * 由 [sync] 统一按当前偏好收敛，App 启动/回到前台、setPref 改角色/总开关、Web 配对页都会触发。
 * Android 12+ 从后台启动前台服务会被系统拒绝：这里捕获异常并退化成进程内直起 [LanHost]，
 * 等 App 回到前台再由 [sync] 补拉正式前台服务；绝不因为启动限制把设置流程弄崩。
 */
class SyncHostService : Service() {
    /** 前台启动失败时退化成进程内服务：onDestroy 不能再把 LanHost 关掉。 */
    private var fallbackWithoutForeground = false

    override fun onCreate() {
        super.onCreate()
        instance = this
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            active = false
            fallbackWithoutForeground = false
            LanHost.stop()
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }
        // 角色/总开关已经变了（例如切到控制端）：不再当前台服务。
        if (!Prefs.foliaLinkEnabled || Prefs.lanTarget != "host") {
            active = false
            fallbackWithoutForeground = false
            LanHost.stop()
            runCatching { StyleSync.onRoleOrAcceptChanged() }
            stopForegroundCompat()
            stopSelf()
            return START_NOT_STICKY
        }
        val foregroundReady = runCatching {
            val notification = buildNotification()
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        }.isSuccess
        if (!foregroundReady) {
            // 通知渠道/前台启动被拒：退化成进程内服务（进程活着就能被控制端访问），不崩。
            // 先标记，避免 stopSelf 触发的 onDestroy 把刚起的 LanHost 又关掉。
            fallbackWithoutForeground = true
            runCatching { LanHost.start(applicationContext) }
            stopSelf()
            return START_NOT_STICKY
        }
        fallbackWithoutForeground = false
        active = true
        LanHost.start(applicationContext)
        // 把 StyleSync 已有的权威样式/主题推给 LanHost，并处理未就绪期间积压的样式命令。
        runCatching { StyleSync.onHostStarted() }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        active = false
        if (instance === this) instance = null
        if (!fallbackWithoutForeground) {
            runCatching { LanHost.stop() }
            runCatching { StyleSync.onRoleOrAcceptChanged() }
        }
        fallbackWithoutForeground = false
        super.onDestroy()
    }

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        if (Build.VERSION.SDK_INT >= 26) {
            val channel = NotificationChannel(CHANNEL_ID, com.folialite.NativeTexts.syncChannel(), NotificationManager.IMPORTANCE_LOW).apply {
                description = com.folialite.NativeTexts.syncChannelDesc()
                setShowBadge(false)
                enableLights(false)
                enableVibration(false)
                setSound(null, null)
            }
            runCatching { manager.createNotificationChannel(channel) }
        }
    }

    private fun buildNotification(): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(
                Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP,
            ),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val port = LanHost.runningPort().takeIf { it > 0 } ?: LanHost.PORT_START
        val name = Prefs.lanDeviceName
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(com.folialite.NativeTexts.syncTitle())
            .setContentText(com.folialite.NativeTexts.syncText(name, port))
            .setContentIntent(open)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setOngoing(true)
            .build()
    }

    @Suppress("DEPRECATION")
    private fun stopForegroundCompat() {
        runCatching {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE) else stopForeground(true)
        }
    }

    companion object {
        private const val CHANNEL_ID = "folia_lite_sync_host"
        private const val NOTIFICATION_ID = 4403
        private const val ACTION_START = "com.folialite.lan.SYNC_HOST_START"
        private const val ACTION_STOP = "com.folialite.lan.SYNC_HOST_STOP"

        /** 服务是否已在前台运行（避免每次回前台重复 startForegroundService）。 */
        @Volatile private var active = false
        @Volatile private var instance: SyncHostService? = null

        /** 语言切换后刷新常驻通知的渠道名和文案。 */
        fun refreshNotification(context: Context) {
            val svc = instance ?: return
            runCatching {
                svc.ensureChannel()
                val manager = context.getSystemService(NotificationManager::class.java) ?: return
                manager.notify(NOTIFICATION_ID, svc.buildNotification())
            }
        }

        /** 按当前偏好收敛：host + 总开关开 → 起；否则停（并清掉覆盖/配对窗）。 */
        fun sync(context: Context) {
            val ctx = context.applicationContext
            if (Prefs.foliaLinkEnabled && Prefs.lanTarget == "host") start(ctx) else stop(ctx)
        }

        fun start(context: Context) {
            if (!Prefs.foliaLinkEnabled || Prefs.lanTarget != "host") return
            if (active && LanHost.isRunning()) return
            val ctx = context.applicationContext
            try {
                val intent = Intent(ctx, SyncHostService::class.java).setAction(ACTION_START)
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(intent) else ctx.startService(intent)
            } catch (_: Throwable) {
                // Android 12+ 后台启动限制 / 系统拒绝：退化为进程内直起，等回前台再 sync。
                runCatching { LanHost.start(ctx) }
                runCatching { StyleSync.onHostStarted() }
            }
        }

        fun stop(context: Context) {
            val ctx = context.applicationContext
            runCatching { ctx.stopService(Intent(ctx, SyncHostService::class.java)) }
            // 服务可能因系统限制没起来/没收到 onDestroy：这里直接兜底关端口、释放线程与覆盖。
            runCatching { LanHost.stop() }
            // 停止被控端后收敛样式（若同时切到了控制端，StyleSync 会按新角色恢复/应用）。
            runCatching { StyleSync.onRoleOrAcceptChanged() }
        }
    }
}

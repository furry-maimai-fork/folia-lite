package com.folialite

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.IBinder

/**
 * Keeps the lockscreen visualizer available while the setting is on. It listens for screen/keyguard
 * changes and launches LockScreenActivity; the activity itself is showWhenLocked.
 */
class LockScreenService : Service() {
    private var receiver: BroadcastReceiver? = null
    private lateinit var notificationManager: NotificationManager
    private lateinit var lockNotification: Notification
    private lateinit var fullScreenPending: PendingIntent

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            notificationManager.createNotificationChannel(
                NotificationChannel(CHANNEL, com.folialite.NativeTexts.lockChannel(), NotificationManager.IMPORTANCE_HIGH).apply {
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
            .setContentTitle(com.folialite.NativeTexts.lockTitle())
            .setContentText(com.folialite.NativeTexts.lockText())
            .setContentIntent(pending)
            .setFullScreenIntent(fullScreenPending, true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .build()
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        notificationManager = getSystemService(NotificationManager::class.java)
        createChannel()
        fullScreenPending = PendingIntent.getActivity(
            this,
            1,
            Intent(this, LockScreenActivity::class.java).addFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_NO_ANIMATION or
                    Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS,
            ),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        lockNotification = buildNotification()
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(
                4402,
                lockNotification,
                android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
            )
        } else {
            startForeground(4402, lockNotification)
        }
        receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (!Prefs.lockScreenVisualizer) return
                when (intent?.action) {
                    Intent.ACTION_SCREEN_OFF -> maybeShow(true)
                    Intent.ACTION_SCREEN_ON -> maybeShow(false)
                }
            }
        }.also {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_SCREEN_ON)
            }
            registerReceiver(it, filter)
        }
    }

    private fun maybeShow(screenOff: Boolean) {
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (screenOff || keyguard.isKeyguardLocked) {
            runCatching { notificationManager.cancel(4402) }
            runCatching { notificationManager.notify(4402, lockNotification) }
            runCatching { fullScreenPending.send() }
            runCatching {
                startActivity(
                    Intent(this, LockScreenActivity::class.java).addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_CLEAR_TOP or
                            Intent.FLAG_ACTIVITY_NO_ANIMATION or
                            Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS,
                    ),
                )
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        receiver?.let { runCatching { unregisterReceiver(it) } }
        receiver = null
        if (instance === this) instance = null
        super.onDestroy()
    }

    companion object {
        private const val ACTION_STOP = "com.folialite.LOCK_SCREEN_STOP"
        private const val CHANNEL = "folia_lite_lock_screen_v2"
        @Volatile private var instance: LockScreenService? = null

        /** 语言切换后刷新常驻通知的渠道名和文案。 */
        fun refreshNotification() {
            val svc = instance ?: return
            runCatching {
                svc.createChannel()
                svc.lockNotification = svc.buildNotification()
                svc.notificationManager.notify(4402, svc.lockNotification)
            }
        }

        fun start(context: Context) {
            runCatching { context.startForegroundService(Intent(context, LockScreenService::class.java)) }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, LockScreenService::class.java))
        }
    }
}

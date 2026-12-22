package com.folialite.liveupdate

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import com.folialite.MainActivity
import com.folialite.NativeTexts
import com.folialite.Prefs
import com.folialite.R
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo

/**
 * Live Update 歌词通知：用系统 ProgressStyle（Android 16+ 可被提升为实况更新）持续显示
 * 当前分词。网页把 icu-folia 分词与时间轴推进来，这里在原生主线程高频查表，只在当前
 * 分词变化时 notify，同一个通知 ID 原地更新，不重复弹提示。
 */
class LiveUpdateLyricsService : Service() {
    private data class Snapshot(
        val title: String,
        val lineText: String,
        val chipText: String,
        val subText: String,
        val progress: Int,
        val active: Boolean,
    )

    private val handler = Handler(Looper.getMainLooper())
    private var lastSignature = ""
    private lateinit var notificationManager: NotificationManager

    private val tick = object : Runnable {
        override fun run() {
            if (!Prefs.liveUpdateLyricsEnabled) {
                stopSelf()
                return
            }
            updateNotification()
            handler.postDelayed(this, if (MediaRepo.playing) ACTIVE_TICK_MS else IDLE_TICK_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
        notificationManager = getSystemService(NotificationManager::class.java)
        runCatching { createChannel() }
        runCatching { startForegroundCompat(buildNotification(currentSnapshot())) }
        handler.post(tick)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISMISS) {
            // 用户划掉/取消实时活动后必须停止继续更新，否则下一次 notify 会把它复活。
            Prefs.liveUpdateLyricsEnabled = false
            stopSelf()
            return START_NOT_STICKY
        }
        if (!Prefs.liveUpdateLyricsEnabled) {
            stopSelf()
            return START_NOT_STICKY
        }
        handler.removeCallbacks(tick)
        handler.post(tick)
        return START_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        if (instance === this) instance = null
        runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun updateNotification() {
        val snapshot = currentSnapshot()
        val signature = listOf(
            snapshot.title,
            snapshot.lineText,
            snapshot.chipText,
            snapshot.subText,
            snapshot.progress.toString(),
            snapshot.active.toString(),
        ).joinToString("\u0000")
        if (signature == lastSignature) return
        lastSignature = signature
        runCatching { notificationManager.notify(NOTIFICATION_ID, buildNotification(snapshot)) }
    }

    private fun currentSnapshot(): Snapshot {
        val track = MediaRepo.current
        val position = MediaRepo.livePositionMs() + Prefs.lyricOffsetMs
        if (track != null) {
            val frame = LiveUpdateTimelineStore.frameAt(position, track.key, LyricRepo.revision)
            if (frame != null) {
                val progress = if (frame.totalWords > 0) {
                    ((frame.wordOrdinal + 1) * 100 / frame.totalWords).coerceIn(0, 100)
                } else {
                    0
                }
                return Snapshot(
                    title = frame.word,
                    lineText = frame.lineText,
                    chipText = chipText(frame.word),
                    subText = track.title,
                    progress = progress,
                    active = true,
                )
            }
            // 网页分词还没推上来（刚切歌/引擎加载中）时先用原生歌词的整行兜底。
            val fallback = fallbackLine(position)
            if (fallback != null) {
                return Snapshot(
                    title = fallback,
                    lineText = track.title,
                    chipText = chipText(fallback),
                    subText = track.title,
                    progress = 0,
                    active = true,
                )
            }
            return Snapshot(
                title = NativeTexts.liveUpdateTitle(),
                lineText = track.title,
                chipText = IDLE_CHIP,
                subText = "",
                progress = 0,
                active = false,
            )
        }
        return Snapshot(
            title = NativeTexts.liveUpdateTitle(),
            lineText = NativeTexts.liveUpdateWaiting(),
            chipText = IDLE_CHIP,
            subText = "",
            progress = 0,
            active = false,
        )
    }

    private fun fallbackLine(positionMs: Long): String? {
        val doc = LyricRepo.doc ?: return null
        val line = doc.lines.lastOrNull { it.startMs <= positionMs } ?: return null
        if (line.endMs > line.startMs && positionMs >= line.endMs) return null
        return line.text.takeIf { it.isNotBlank() }
    }

    private fun chipText(value: String): String {
        val clean = value.trim().replace('\n', ' ')
        if (clean.isEmpty()) return IDLE_CHIP
        return clean.take(MAX_CHIP_CHARS)
    }

    private fun buildNotification(snapshot: Snapshot): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val dismiss = PendingIntent.getService(
            this,
            1,
            Intent(this, LiveUpdateLyricsService::class.java).setAction(ACTION_DISMISS),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_folia_f)
            .setContentTitle(snapshot.title)
            .setContentText(snapshot.lineText)
            .setSubText(snapshot.subText.ifBlank { null })
            .setContentIntent(open)
            .setDeleteIntent(dismiss)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(false)
            .setShowWhen(false)
            .setCategory(Notification.CATEGORY_PROGRESS)
        if (Build.VERSION.SDK_INT >= 36) {
            val progress = snapshot.progress.coerceIn(0, 100)
            val style = Notification.ProgressStyle()
                .setProgress(progress)
                .setProgressSegments(listOf(Notification.ProgressStyle.Segment(100)))
            builder.setStyle(style)
            builder.setShortCriticalText(snapshot.chipText)
            // compileSdk 36 没有 setRequestPromotedOngoing（API 36.1 才加入），按框架文档用 extra 请求提升。
            builder.addExtras(Bundle().apply { putBoolean(EXTRA_REQUEST_PROMOTED_ONGOING, true) })
        } else {
            builder.setProgress(100, snapshot.progress.coerceIn(0, 100), false)
        }
        return builder.build()
    }

    private fun createChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL, NativeTexts.liveUpdateChannel(), NotificationManager.IMPORTANCE_LOW).apply {
                description = NativeTexts.liveUpdateChannelDesc()
                setShowBadge(false)
                enableLights(false)
                enableVibration(false)
                setSound(null, null)
            },
        )
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    companion object {
        const val NOTIFICATION_PERMISSION_REQUEST = 4109
        private const val CHANNEL = "folia_live_update_lyrics"
        private const val NOTIFICATION_ID = 4404
        private const val ACTION_DISMISS = "com.folialite.liveupdate.DISMISS"
        private const val EXTRA_REQUEST_PROMOTED_ONGOING = "android.requestPromotedOngoing"
        private const val ACTIVE_TICK_MS = 20L
        private const val IDLE_TICK_MS = 250L
        private const val MAX_CHIP_CHARS = 7
        private const val IDLE_CHIP = "♪"
        @Volatile private var instance: LiveUpdateLyricsService? = null

        fun start(context: Context) {
            if (!Prefs.liveUpdateLyricsEnabled) return
            runCatching {
                val intent = Intent(context, LiveUpdateLyricsService::class.java)
                if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
            }
        }

        fun stop(context: Context) {
            runCatching { context.stopService(Intent(context, LiveUpdateLyricsService::class.java)) }
        }

        fun sync(context: Context) {
            if (Prefs.liveUpdateLyricsEnabled) start(context) else stop(context)
        }

        /** 新时间轴到了或媒体切换：下一次 tick 立刻按新数据重建通知。 */
        fun refreshNow() {
            val svc = instance ?: return
            svc.handler.post {
                svc.lastSignature = ""
                svc.updateNotification()
                svc.handler.removeCallbacks(svc.tick)
                svc.handler.post(svc.tick)
            }
        }

        /** 语言切换后刷新渠道名与正在显示的通知文案。 */
        fun refreshNotification() {
            val svc = instance ?: return
            svc.handler.post {
                runCatching {
                    svc.createChannel()
                    svc.lastSignature = ""
                    svc.updateNotification()
                }
            }
        }

        fun canPostPromoted(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < 36) return false
            return runCatching {
                (context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).canPostPromotedNotifications()
            }.getOrDefault(false)
        }

        fun openPromotionSettings(context: Context) {
            val intent = if (Build.VERSION.SDK_INT >= 36) {
                Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                }
            } else {
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                }
            }
            if (context !is android.app.Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            runCatching { context.startActivity(intent) }.onFailure {
                val fallback = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(android.net.Uri.parse("package:${context.packageName}"))
                if (context !is android.app.Activity) fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                runCatching { context.startActivity(fallback) }
            }
        }
    }
}

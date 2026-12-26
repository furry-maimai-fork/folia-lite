package com.folialite.overlay

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Process

/** 前台应用识别：仅用于「悬浮窗只在桌面/指定应用显示」；没有使用情况访问权限时返回 null。 */
object ForegroundApps {
    /**
     * 查询 UsageStats 有系统调用成本，悬浮窗/妙控窗的 900ms tick 都问一次会重复扫描。
     * 500ms 的进程内缓存让同一次 tick 里的两处判断拿到同一个答案，也让检测保持在原生侧：
     * 后台 WebView 被冻结不影响这里。
     */
    private const val CACHE_MS = 300L
    private var cachedAt = 0L
    private var cachedPackage: String? = null
    /**
     * 最近一次 ACTIVITY_RESUMED 事件。只查最近 15 秒事件的话，在同一个 App 里待超过 15 秒后
     * 就查不到任何 resume 事件，会退回 queryUsageStats 的模糊结果（可能命中我们自己的 App），
     * 悬浮窗/妙控窗就会「显示一会又消失」。这里把最后一条事件一直留着，只有更新的 resume 事件
     * 才覆盖它。
     */
    private var lastEventAt = 0L
    private var lastEventPackage: String? = null
    private const val EVENT_LOOKBACK_MS = 2 * 60_000L

    fun hasUsageAccess(context: Context): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
        val mode = if (Build.VERSION.SDK_INT >= 29) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS,
                Process.myUid(),
                context.packageName,
            )
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun currentPackage(context: Context): String? {
        if (!hasUsageAccess(context)) return null
        val now = System.currentTimeMillis()
        if (now - cachedAt < CACHE_MS) return cachedPackage
        val resolved = queryCurrentPackage(context)
        cachedAt = now
        cachedPackage = resolved
        return resolved
    }

    private fun queryCurrentPackage(context: Context): String? {
        val manager = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
        val now = System.currentTimeMillis()
        val since = if (lastEventAt > 0L) {
            maxOf(lastEventAt - 1000L, now - EVENT_LOOKBACK_MS)
        } else {
            now - EVENT_LOOKBACK_MS
        }
        var latestAt = lastEventAt
        var latestPackage = lastEventPackage
        val events = runCatching { manager.queryEvents(since, now) }.getOrNull()
        if (events != null) {
            val event = UsageEvents.Event()
            while (events.hasNextEvent()) {
                events.getNextEvent(event)
                val resumed = if (Build.VERSION.SDK_INT >= 29) {
                    event.eventType == UsageEvents.Event.ACTIVITY_RESUMED
                } else {
                    @Suppress("DEPRECATION")
                    event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
                }
                if (resumed && event.timeStamp >= latestAt) {
                    latestAt = event.timeStamp
                    latestPackage = event.packageName
                }
            }
        }
        // 在同一个 App 里待很久时没有新的 resume 事件：沿用最后一条，而不是退回模糊统计。
        latestPackage?.let {
            lastEventAt = latestAt
            lastEventPackage = it
            return it
        }
        return manager.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 60_000, now)
            ?.filter { it.lastTimeUsed > 0 }
            ?.maxByOrNull { it.lastTimeUsed }
            ?.packageName
    }

    fun isLauncher(context: Context, packageName: String): Boolean {
        val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
        return context.packageManager.queryIntentActivities(home, 0)
            .any { it.activityInfo.packageName == packageName && !it.activityInfo.name.endsWith("FallbackHome") }
    }
}

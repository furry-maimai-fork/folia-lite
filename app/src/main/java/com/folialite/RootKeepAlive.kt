package com.folialite

import android.content.Context
import com.folialite.overlay.OverlayService
import java.io.File
import java.util.concurrent.Executors

/**
 * root 强保活：只在 root 可用且悬浮窗歌词服务正在运行时启用。
 *
 * 悬浮窗本身已经有前台服务；这里额外用 root 把进程放进 Doze 白名单、把待机桶设为
 * active，并把本进程的 oom_score_adj 拉到 -1000，避免被后台清理。退出悬浮窗时
 * 恢复 oom 优先级；待机桶/白名单是系统级设置，保持用户手动也能管理。
 */
object RootKeepAlive {
    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "RootKeepAlive").apply { isDaemon = true }
    }

    @Volatile private var wanted = false
    @Volatile private var generation = 0
    @Volatile private var applied = false

    private var appliedPid = 0
    private var previousOom: Int? = null

    fun sync(context: Context) {
        if (!Prefs.overlayEnabled || !OverlayService.running) return
        if (wanted || applied) return
        wanted = true
        val gen = ++generation
        val app = context.applicationContext
        executor.execute {
            if (gen != generation || !wanted) return@execute
            if (!Root.isRooted()) {
                wanted = false
                return@execute
            }
            if (gen != generation || !wanted) return@execute
            val pkg = app.packageName
            val pid = android.os.Process.myPid()
            val prev = readOomAdj(pid)
            val script = """
                cmd deviceidle whitelist +$pkg >/dev/null 2>&1
                am set-standby-bucket $pkg active >/dev/null 2>&1
                cmd appops set $pkg RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1
                echo -1000 > /proc/$pid/oom_score_adj 2>/dev/null
            """.trimIndent()
            Root.shell(script)
            previousOom = prev
            appliedPid = pid
            applied = true
        }
    }

    fun release() {
        if (!wanted && !applied) return
        wanted = false
        generation++
        if (!applied) return
        applied = false
        val prev = previousOom
        val pid = appliedPid
        previousOom = null
        appliedPid = 0
        if (prev == null || pid <= 0) return
        executor.execute {
            Root.shell("echo $prev > /proc/$pid/oom_score_adj 2>/dev/null")
        }
    }

    private fun readOomAdj(pid: Int): Int? = runCatching {
        File("/proc/$pid/oom_score_adj").readText().trim().toIntOrNull()
    }.getOrNull()
}

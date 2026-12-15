package com.folialite

import android.os.SystemClock
import java.util.concurrent.TimeUnit

/** 通过 root 管理器执行命令的最小封装，只在用户主动打开需要 root 的功能时调用。 */
object Root {
    private const val TIMEOUT_MS = 4_000L
    private const val CACHE_MS = 5_000L

    private val lock = Any()
    @Volatile private var checkedAt = 0L
    @Volatile private var cached = false

    /**
     * 是否真的拿到了 root 身份。用 `su -c id` 验证 uid=0，而不是只看有没有 su 文件。
     * 成功/失败短暂缓存，避免一次点击里反复弹 root 管理器授权框。
     */
    fun isRooted(force: Boolean = false): Boolean {
        val now = SystemClock.elapsedRealtime()
        if (!force && checkedAt != 0L && now - checkedAt < CACHE_MS) return cached
        synchronized(lock) {
            val nowInside = SystemClock.elapsedRealtime()
            if (!force && checkedAt != 0L && nowInside - checkedAt < CACHE_MS) return cached
            val result = probe()
            cached = result
            checkedAt = SystemClock.elapsedRealtime()
            return result
        }
    }

    private fun probe(): Boolean {
        val process = runCatching {
            ProcessBuilder("su", "-c", "id").redirectErrorStream(true).start()
        }.getOrNull() ?: return false
        return try {
            if (!process.waitFor(TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                process.destroyForcibly()
                return false
            }
            val output = process.inputStream.bufferedReader().use { it.readText() }
            process.exitValue() == 0 && Regex("""\buid=0\b""").containsMatchIn(output)
        } catch (_: Exception) {
            false
        } finally {
            runCatching { process.destroy() }
        }
    }

    data class ShellResult(val code: Int, val output: String)

    /** 执行一段 root shell 命令；失败或超时返回 null，调用方自行决定是否降级。 */
    fun shell(command: String, timeoutMs: Long = TIMEOUT_MS): ShellResult? {
        val process = runCatching {
            ProcessBuilder("su", "-c", command).redirectErrorStream(true).start()
        }.getOrNull() ?: return null
        return try {
            if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                process.destroyForcibly()
                null
            } else {
                ShellResult(
                    process.exitValue(),
                    process.inputStream.bufferedReader().use { it.readText() },
                )
            }
        } catch (_: Exception) {
            null
        } finally {
            runCatching { process.destroy() }
        }
    }
}

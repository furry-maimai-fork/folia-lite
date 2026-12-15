package com.folialite.superlyric

import android.os.IBinder
import android.os.RemoteException
import android.util.Log
import com.hchen.superlyricapi.ISuperLyricManager
import com.hchen.superlyricapi.SuperLyricData

/**
 * SuperLyric 3.x 兼容发布通道。
 *
 * 4.0 的 `Publisher.publish()` 只适合拥有自己 MediaSession 的播放器：服务端从那个会话取
 * 播放进度并自己推进歌词。Folia-Lite 只是一个读取系统媒体会话的壳，发布后没有自己的
 * 会话，客户端就会停在原地/一顿一顿。
 *
 * 这里直接使用仍被服务端保留的 3.x `super_lyric` 通道：发送全量歌词后按播放位置持续
 * 发增量帧（当前行 + position）。Halcyon 的 3.6 SuperLyricBridge 用的也是这条思路。
 */
object LegacySuperLyric {
    private const val TAG = "LegacySuperLyric"
    private const val SERVICE = "super_lyric"

    private val lock = Any()
    private var binder: IBinder? = null
    private var manager: ISuperLyricManager? = null
    @Volatile private var registered = false

    private val deathRecipient = IBinder.DeathRecipient { reset() }

    fun register(): Boolean {
        val m = obtain() ?: return false
        return ensureRegistered(m)
    }

    fun send(data: SuperLyricData): Boolean {
        val m = obtain() ?: return false
        if (!ensureRegistered(m)) return false
        return try {
            m.sendLyric(data)
            true
        } catch (t: Throwable) {
            fail("send", t)
            false
        }
    }

    fun sendStop(data: SuperLyricData): Boolean {
        val m = obtain() ?: return false
        if (!registered) return true
        return try {
            m.sendStop(data)
            true
        } catch (t: Throwable) {
            fail("sendStop", t)
            false
        }
    }

    fun unregister() {
        val m = manager
        if (m != null && registered) {
            runCatching { m.unregisterPublisher() }
        }
        registered = false
    }

    private fun ensureRegistered(m: ISuperLyricManager): Boolean {
        if (registered) return true
        return try {
            m.registerPublisher()
            registered = true
            // 3.x 服务端需要它才会跟系统媒体会话对齐；4.x 服务端会忽略这个调用。
            runCatching { m.setSystemPlayStateListenerEnabled(true) }
            true
        } catch (t: Throwable) {
            fail("register", t)
            false
        }
    }

    private fun obtain(): ISuperLyricManager? {
        synchronized(lock) {
            manager?.let { return it }
            val found = try {
                // ServiceManager 是系统隐藏类；通过反射访问，避免依赖编译期 hidden-api stub。
                val serviceManager = Class.forName("android.os.ServiceManager")
                val getService = serviceManager.getMethod("getService", String::class.java)
                getService.invoke(null, SERVICE) as? IBinder ?: return null
            } catch (t: Throwable) {
                Log.w(TAG, "cannot access ServiceManager: ${t.message}")
                return null
            }
            val resolved = try {
                ISuperLyricManager.Stub.asInterface(found)
            } catch (t: Throwable) {
                Log.w(TAG, "cannot resolve legacy manager: ${t.message}")
                null
            } ?: return null
            runCatching { found.linkToDeath(deathRecipient, 0) }
            binder = found
            manager = resolved
            registered = false
            return resolved
        }
    }

    private fun fail(where: String, t: Throwable) {
        if (t is RemoteException) {
            Log.w(TAG, "$where failed: ${t.message}")
            reset()
        } else {
            Log.w(TAG, "$where failed: ${t.message}")
        }
    }

    private fun reset() {
        synchronized(lock) {
            binder?.let { runCatching { it.unlinkToDeath(deathRecipient, 0) } }
            binder = null
            manager = null
            registered = false
        }
    }
}

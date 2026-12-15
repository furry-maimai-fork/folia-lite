package com.folialite.lyricapi

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.folialite.LyricApi
import com.folialite.Prefs
import com.folialite.lyricinfo.LyricInfoLink
import com.folialite.lyricon.LyriconLink
import com.folialite.lyricon.LyriconReceiveLink
import com.folialite.lyrics.LyricRepo
import com.folialite.superlyric.SuperLyricLink

/**
 * 歌词 API 的总调度：设置页五选一，只启动当前模式对应的那一条通道。
 *
 * 从接收模式切走或关掉开关时，会通知 LyricRepo 结束等待外部歌词并恢复本地匹配；
 * 进入接收模式时则清掉本地文档并只等待 API。
 */
object LyricApiLink {
    private val main = Handler(Looper.getMainLooper())
    private var activeMode: String? = null
    private var lastModeReceiving = false

    fun refresh(ctx: Context) {
        val app = ctx.applicationContext
        main.post { applyInternal(app) }
    }

    private fun applyInternal(ctx: Context) {
        val enabled = Prefs.lyricApiEnabled
        val mode = LyricApi.currentMode()
        val receiving = enabled && LyricApi.isReceiveMode(mode)

        if (!enabled) {
            stopActive()
            if (lastModeReceiving) {
                lastModeReceiving = false
                LyricRepo.onReceiveModeLeft()
            }
            activeMode = null
            return
        }

        if (activeMode == mode) return

        val previousMode = activeMode
        val wasReceiving = previousMode != null && LyricApi.isReceiveMode(previousMode)
        stopActive()

        // 进入接收模式、或换了另一个接收源：清掉当前文档，只等新来源。
        if (receiving && (previousMode != mode || wasReceiving)) {
            LyricRepo.onReceiveModeEntered()
        }
        if (wasReceiving && !receiving) {
            LyricRepo.onReceiveModeLeft()
        }

        when (mode) {
            LyricApi.MODE_SEND_LYRICON -> LyriconLink.start(ctx)
            LyricApi.MODE_SEND_SUPERLYRIC -> SuperLyricLink.startPublisher(ctx)
            LyricApi.MODE_RECV_LYRICON -> LyriconReceiveLink.start(ctx)
            LyricApi.MODE_RECV_SUPERLYRIC -> SuperLyricLink.startReceiver(ctx)
            LyricApi.MODE_RECV_LYRICINFO -> LyricInfoLink.start(ctx)
        }
        activeMode = mode
        lastModeReceiving = receiving
    }

    private fun stopActive() {
        when (activeMode) {
            LyricApi.MODE_SEND_LYRICON -> LyriconLink.stop()
            LyricApi.MODE_SEND_SUPERLYRIC -> SuperLyricLink.stopPublisher()
            LyricApi.MODE_RECV_LYRICON -> LyriconReceiveLink.stop()
            LyricApi.MODE_RECV_SUPERLYRIC -> SuperLyricLink.stopReceiver()
            LyricApi.MODE_RECV_LYRICINFO -> LyricInfoLink.stop()
        }
    }
}

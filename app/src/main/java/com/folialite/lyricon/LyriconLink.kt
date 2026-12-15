package com.folialite.lyricon

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.folialite.Prefs
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricTexts
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import io.github.proify.lyricon.lyric.model.LyricWord
import io.github.proify.lyricon.lyric.model.RichLyricLine
import io.github.proify.lyricon.lyric.model.Song
import io.github.proify.lyricon.provider.LyriconFactory
import io.github.proify.lyricon.provider.LyriconProvider
import io.github.proify.lyricon.provider.service.addConnectionListener

/**
 * 把 Folia-Lite 当前播放的歌曲和歌词提供给 Lyricon（状态栏歌词）。
 *
 * 只负责推送，不参与 Lite 自己的播放/歌词匹配。开关由设置页控制；歌词还在匹配时
 * 先推一条占位歌词，避免 Lyricon 还挂着上一首的歌词。真实歌词出来后再推完整的
 * 逐字/翻译内容。
 */
object LyriconLink {
    private const val POSITION_INTERVAL_MS = 100L

    private val main = Handler(Looper.getMainLooper())
    private var context: Context? = null
    private var provider: LyriconProvider? = null
    @Volatile private var running = false
    private var lastTrackKey = ""
    private var lastLyricState = ""
    private var lastPlaying: Boolean? = null

    private val mediaListener: () -> Unit = { main.post { syncFromState() } }
    private val lyricListener: () -> Unit = { main.post { syncFromState() } }

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            syncPosition()
            main.postDelayed(this, POSITION_INTERVAL_MS)
        }
    }

    fun start(ctx: Context) {
        main.post {
            if (!running) startInternal(ctx.applicationContext)
        }
    }

    fun stop() {
        main.post { stopInternal() }
    }

    private fun startInternal(ctx: Context) {
        if (running) return
        context = ctx
        val created = runCatching {
            LyriconFactory.createProvider(ctx)
        }.getOrNull()
        if (created == null) return
        provider = created
        running = true
        runCatching { created.autoSync = true }
        runCatching { created.player.setDisplayTranslation(true) }
        runCatching { created.player.setDisplayRoma(true) }
        runCatching {
            created.service.addConnectionListener {
                onConnected { main.post { resendCurrent() } }
                onReconnected { main.post { resendCurrent() } }
            }
        }
        runCatching { created.register() }
        MediaRepo.addListener(mediaListener)
        LyricRepo.addListener(lyricListener)
        main.removeCallbacks(tick)
        main.postDelayed(tick, POSITION_INTERVAL_MS)
        main.post { syncFromState() }
    }

    private fun stopInternal() {
        if (!running && provider == null) return
        running = false
        main.removeCallbacks(tick)
        runCatching { MediaRepo.removeListener(mediaListener) }
        runCatching { LyricRepo.removeListener(lyricListener) }
        val old = provider
        provider = null
        lastTrackKey = ""
        lastLyricState = ""
        lastPlaying = null
        if (old != null) {
            // 关掉开关时把 Lyricon 当前显示也清掉，别停在最后一句。
            runCatching { old.player.setSong(null) }
            runCatching { old.unregister() }
            runCatching { old.destroy() }
        }
    }

    private fun syncFromState() {
        if (!running) return
        val p = provider ?: return
        val track = MediaRepo.current
        val doc = currentLyrics(track)
        val placeholder = track != null && doc == null && isMatching()
        val stateKey = when {
            track == null -> "no-track"
            doc != null -> "doc:${LyricRepo.revision}"
            placeholder -> "placeholder:${Prefs.uiLanguageCode}"
            else -> "no-lyrics"
        }
        val trackKey = track?.key ?: ""

        if (trackKey != lastTrackKey || stateKey != lastLyricState) {
            val song = if (track == null) null else toSong(track, doc, placeholder)
            runCatching { p.player.setSong(song) }
            lastTrackKey = trackKey
            lastLyricState = stateKey
            // 歌曲变了以后播放态也跟着重推一次。
            lastPlaying = null
        }
        if (lastPlaying != MediaRepo.playing) {
            runCatching { p.player.setPlaybackState(MediaRepo.playing) }
            lastPlaying = MediaRepo.playing
        }
        if (track != null) {
            runCatching { p.player.setPosition(lyricPositionMs(track)) }
        }
    }

    private fun lyricPositionMs(track: Track): Long {
        val shifted = MediaRepo.livePositionMs() + Prefs.lyricOffsetMs.toLong()
        val duration = track.durationMs.coerceAtLeast(0L)
        return if (duration > 0L) shifted.coerceIn(0L, duration) else shifted.coerceAtLeast(0L)
    }

    private fun resendCurrent() {
        if (!running) return
        lastTrackKey = ""
        lastLyricState = ""
        lastPlaying = null
        syncFromState()
    }

    /** 语言变了：如果正停在占位歌词，立即用新语言重发一份。 */
    fun refreshPlaceholder() {
        main.post {
            if (running) syncFromState()
        }
    }

    private fun syncPosition() {
        if (!running) return
        val p = provider ?: return
        val track = MediaRepo.current ?: return
        runCatching { p.player.setPosition(lyricPositionMs(track)) }
    }

    private fun isMatching(): Boolean = LyricRepo.matching ||
        LyricRepo.status.startsWith("匹配中") ||
        LyricRepo.status.startsWith("AI ") ||
        LyricRepo.status.startsWith("等待电脑")

    /** 只有歌词确实属于当前曲目时才交给 Lyricon；上一首的迟到歌词不能用。 */
    private fun currentLyrics(track: Track?): LyricDoc? {
        if (track == null) return null
        if (LyricRepo.matchedKey != track.key) return null
        return LyricRepo.doc
    }

    private fun toSong(track: Track, doc: LyricDoc?, placeholder: Boolean): Song {
        val lines = when {
            doc != null -> doc.lines.mapIndexed { index, line ->
                val begin = line.startMs.coerceAtLeast(0)
                val nextStart = doc.lines.getOrNull(index + 1)?.startMs
                val end = line.endMs.takeIf { it > begin }
                    ?: (nextStart ?: track.durationMs).takeIf { it > begin }
                    ?: (begin + 1)
                RichLyricLine(
                    begin = begin,
                    end = end,
                    text = line.text,
                    translation = line.translation?.takeIf { it.isNotBlank() },
                    roma = line.romanization?.takeIf { it.isNotBlank() },
                    words = line.words.takeIf { it.isNotEmpty() }?.map { word ->
                        val wordBegin = word.startMs.coerceAtLeast(0)
                        LyricWord(
                            begin = wordBegin,
                            end = word.endMs.takeIf { it > wordBegin } ?: (wordBegin + 1),
                            text = word.text,
                        )
                    },
                )
            }
            placeholder -> {
                val duration = track.durationMs.coerceAtLeast(1)
                listOf(RichLyricLine(begin = 0, end = duration, text = LyricTexts.matchingPlaceholder()))
            }
            else -> emptyList()
        }
        return Song(
            id = track.key,
            name = track.title,
            artist = track.displayArtist,
            duration = track.durationMs.coerceAtLeast(0),
            lyrics = lines,
        )
    }
}

package com.folialite.superlyric

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.folialite.LyricApi
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricLine
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricWord
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import com.hchen.superlyricapi.LyricListener
import com.hchen.superlyricapi.LyricView
import com.hchen.superlyricapi.Publisher
import com.hchen.superlyricapi.Receiver
import com.hchen.superlyricapi.SuperLyric
import com.hchen.superlyricapi.model.Line
import com.hchen.superlyricapi.model.Lyric
import com.hchen.superlyricapi.model.Stop
import com.hchen.superlyricapi.model.Word
import java.util.concurrent.Executors
import kotlin.math.abs

/**
 * 与 SuperLyric API 的桥接。
 *
 * 同一时间只会由 LyricApiLink 启动一种方向：发布（Folia-Lite → SuperLyric）或接收
 * （SuperLyric → Folia-Lite）。接收端拿到的是完整歌词，播放进度仍由 Folia-Lite 自己的
 * MediaRepo 推进；发布端只推歌词文档，进度由 SuperLyric 服务从系统 MediaSession 读取。
 */
object SuperLyricLink {
    private const val TAG = "SuperLyricLink"
    private const val PLACEHOLDER = "正在匹配歌词…"
    private const val RECEIVER_RETRY_MS = 10_000L
    private const val PUBLISH_RETRY_MS = 10_000L

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "SuperLyricLink").apply { isDaemon = true }
    }

    private var context: Context? = null

    @Volatile private var receiverWanted = false
    @Volatile private var receiverRegistered = false
    @Volatile private var receiverGeneration = 0
    private var receiverListener: LyricListener? = null
    @Volatile private var lastReceiverSignature = ""
    @Volatile private var lastReceiverId: String? = null
    private val retryReceiver = object : Runnable {
        override fun run() {
            if (!receiverWanted) return
            if (!receiverRegistered) {
                worker.execute { registerReceiver() }
            }
            main.postDelayed(this, RECEIVER_RETRY_MS)
        }
    }

    @Volatile private var publisherWanted = false
    private var lastPublishSignature = ""
    private var publishRetryScheduled = false
    private val publishRetry = object : Runnable {
        override fun run() {
            publishRetryScheduled = false
            if (!publisherWanted) return
            worker.execute { publishFromState(force = true) }
        }
    }
    private val mediaListener: () -> Unit = {
        if (publisherWanted) worker.execute { publishFromState() }
    }
    private val lyricListener: () -> Unit = {
        if (publisherWanted) worker.execute { publishFromState() }
    }

    fun startPublisher(ctx: Context) {
        val app = ctx.applicationContext
        main.post { startPublisherInternal(app) }
    }

    fun stopPublisher() {
        main.post { stopPublisherInternal() }
    }

    fun startReceiver(ctx: Context) {
        val app = ctx.applicationContext
        main.post { startReceiverInternal(app) }
    }

    fun stopReceiver() {
        main.post { stopReceiverInternal() }
    }

    private fun startPublisherInternal(ctx: Context) {
        if (publisherWanted) return
        context = ctx
        publisherWanted = true
        lastPublishSignature = ""
        MediaRepo.addListener(mediaListener)
        LyricRepo.addListener(lyricListener)
        worker.execute { publishFromState(force = true) }
    }

    private fun stopPublisherInternal() {
        if (!publisherWanted) return
        publisherWanted = false
        main.removeCallbacks(publishRetry)
        publishRetryScheduled = false
        lastPublishSignature = ""
        runCatching { MediaRepo.removeListener(mediaListener) }
        runCatching { LyricRepo.removeListener(lyricListener) }
        worker.execute { runCatching { SuperLyric.publisher().clear() } }
    }

    private fun startReceiverInternal(ctx: Context) {
        if (receiverWanted) return
        context = ctx
        receiverWanted = true
        receiverGeneration++
        receiverRegistered = false
        lastReceiverSignature = ""
        lastReceiverId = null
        val listener = object : LyricListener {
            override fun onLyric(view: LyricView) {
                handleLyric(view)
            }

            override fun onStop(stop: Stop) {
                handleStop(stop)
            }
        }
        receiverListener = listener
        worker.execute { registerReceiver() }
        main.removeCallbacks(retryReceiver)
        main.postDelayed(retryReceiver, RECEIVER_RETRY_MS)
    }

    private fun stopReceiverInternal() {
        if (!receiverWanted && receiverListener == null) return
        val wasWanted = receiverWanted
        receiverWanted = false
        receiverGeneration++
        receiverRegistered = false
        main.removeCallbacks(retryReceiver)
        val listener = receiverListener
        receiverListener = null
        lastReceiverSignature = ""
        lastReceiverId = null
        if (listener != null) {
            worker.execute { runCatching { SuperLyric.receiver().unregister(listener) } }
        }
        if (wasWanted) {
            LyricRepo.onExternalStopped(LyricApi.SOURCE_SUPERLYRIC)
        }
    }

    private fun registerReceiver() {
        if (!receiverWanted) return
        val listener = receiverListener ?: return
        val result = runCatching { SuperLyric.receiver().register(listener) }.getOrNull()
        receiverRegistered = result == Receiver.RegisterResult.OK
        if (!receiverRegistered) {
            Log.w(TAG, "registerReceiver failed: $result")
        }
    }

    private fun handleLyric(view: LyricView) {
        if (!receiverWanted) return
        val lyric = view.lyric
        val signature = receiverSignature(lyric)
        if (signature == lastReceiverSignature) return
        val generation = receiverGeneration
        worker.execute {
            if (!receiverWanted || generation != receiverGeneration) return@execute
            val track = MediaRepo.current ?: return@execute
            if (!matchesTrack(track, lyric)) return@execute
            val ctx = context ?: return@execute
            val doc = toLyricDoc(lyric)
            val applied = LyricRepo.applyExternal(ctx, track.key, doc, LyricApi.SOURCE_SUPERLYRIC)
            if (applied) {
                lastReceiverSignature = signature
                lastReceiverId = lyric.id
            }
        }
    }

    private fun handleStop(stop: Stop) {
        if (!receiverWanted) return
        val stopId = stop.id
        val currentId = lastReceiverId
        main.post {
            if (!receiverWanted) return@post
            if (stopId != null && currentId != null && stopId != currentId) return@post
            lastReceiverSignature = ""
            lastReceiverId = null
            LyricRepo.onExternalStopped(LyricApi.SOURCE_SUPERLYRIC)
        }
    }

    private fun receiverSignature(lyric: Lyric): String = buildString {
        append(lyric.id)
        append('\u0000')
        append(lyric.title)
        append('\u0000')
        append(lyric.duration)
        append('\u0000')
        append(lyric.lineCount)
        append('\u0000')
        append(lyric.lines.firstOrNull()?.text)
        append('\u0000')
        append(lyric.lines.lastOrNull()?.text)
    }

    private fun matchesTrack(track: Track, lyric: Lyric): Boolean {
        val titles = listOf(track.lookupTitle, track.title)
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        val lyricTitle = lyric.title.trim()
        if (lyricTitle.isNotEmpty() && titles.isNotEmpty() && titles.none { it.equals(lyricTitle, ignoreCase = true) }) {
            return false
        }
        if (lyric.duration > 0L && track.durationMs > 0L && abs(lyric.duration - track.durationMs) > 2_000L) {
            return false
        }
        return true
    }

    private fun toLyricDoc(lyric: Lyric): LyricDoc {
        val lines = lyric.lines.map { line ->
            val start = line.start.coerceAtLeast(0L)
            val end = line.end.coerceAtLeast(start)
            val words = line.words?.map { word ->
                val wordStart = word.start.coerceAtLeast(0L)
                LyricWord(
                    text = word.text,
                    startMs = wordStart,
                    endMs = word.end.coerceAtLeast(wordStart),
                )
            }.orEmpty()
            LyricLine(
                text = line.text,
                startMs = start,
                endMs = end,
                translation = line.translation?.takeIf { it.isNotBlank() },
                romanization = line.phonetic?.takeIf { it.isNotBlank() },
                words = words,
            )
        }
        return LyricDoc(
            source = LyricApi.SOURCE_SUPERLYRIC,
            title = lyric.title,
            artist = lyric.artist,
            lines = lines,
        )
    }

    private fun publishFromState(force: Boolean = false) {
        if (!publisherWanted) return
        val track = MediaRepo.current
        val doc = currentLyrics(track)
        val placeholder = track != null && doc == null && isMatching()
        val stateKey = when {
            track == null -> "no-track"
            doc != null -> "doc:${LyricRepo.revision}"
            placeholder -> "placeholder"
            else -> "no-lyrics"
        }
        val trackKey = track?.key ?: ""
        val signature = "$trackKey|$stateKey"
        if (!force && signature == lastPublishSignature) return

        if (track == null || (doc == null && !placeholder)) {
            runCatching { SuperLyric.publisher().clear() }
            lastPublishSignature = signature
            main.post { removePublishRetry() }
            return
        }

        val lyric = toSuperLyric(track, doc, placeholder)
        if (lyric == null) {
            runCatching { SuperLyric.publisher().clear() }
            lastPublishSignature = signature
            main.post { removePublishRetry() }
            return
        }
        val result = runCatching { SuperLyric.publisher().publish(lyric) }.getOrNull()
        when (result) {
            Publisher.PublishResult.OK -> {
                lastPublishSignature = signature
                main.post { removePublishRetry() }
            }
            Publisher.PublishResult.SERVICE_UNAVAILABLE -> {
                Log.w(TAG, "publish unavailable; retrying")
                lastPublishSignature = ""
                schedulePublishRetry()
            }
            else -> {
                // 画幅过大、被拒绝、曲目校验失败等不是靠重试能解决的。
                Log.w(TAG, "publish failed: $result")
                lastPublishSignature = signature
                main.post { removePublishRetry() }
            }
        }
    }

    private fun schedulePublishRetry() {
        main.post {
            if (!publisherWanted || publishRetryScheduled) return@post
            publishRetryScheduled = true
            main.postDelayed(publishRetry, PUBLISH_RETRY_MS)
        }
    }

    private fun removePublishRetry() {
        publishRetryScheduled = false
        main.removeCallbacks(publishRetry)
    }

    private fun currentLyrics(track: Track?): LyricDoc? {
        if (track == null) return null
        if (LyricRepo.matchedKey != track.key) return null
        return LyricRepo.doc
    }

    private fun isMatching(): Boolean = LyricRepo.matching ||
        LyricRepo.status.startsWith("匹配中") ||
        LyricRepo.status.startsWith("AI ") ||
        LyricRepo.status.startsWith("等待")

    private fun toSuperLyric(track: Track, doc: LyricDoc?, placeholder: Boolean): Lyric? {
        val lines = when {
            doc != null -> doc.lines.mapIndexedNotNull { index, line ->
                val start = line.startMs.coerceAtLeast(0L)
                val nextStart = doc.lines.getOrNull(index + 1)?.startMs
                val end = line.endMs.takeIf { it >= start }
                    ?: (nextStart ?: track.durationMs).coerceAtLeast(start)
                val words = line.words.takeIf { it.isNotEmpty() }?.map { word ->
                    val wordStart = word.startMs.coerceAtLeast(0L)
                    Word(
                        text = word.text,
                        start = wordStart,
                        end = word.endMs.coerceAtLeast(wordStart),
                    )
                }?.sortedBy { it.start }
                try {
                    Line(
                        text = line.text,
                        start = start,
                        end = end,
                        words = words,
                        translation = line.translation?.takeIf { it.isNotBlank() },
                        phonetic = line.romanization?.takeIf { it.isNotBlank() },
                    )
                } catch (_: IllegalArgumentException) {
                    null
                }
            }
            placeholder -> {
                val duration = track.durationMs.coerceAtLeast(0L)
                listOf(Line(PLACEHOLDER, 0L, duration))
            }
            else -> emptyList()
        }
        if (lines.isEmpty()) return null
        val id = track.key.ifBlank {
            "${track.packageName}|${track.lookupTitle.ifBlank { track.title }}|${track.durationMs}"
        }
        val title = track.lookupTitle.ifBlank { track.title }.ifBlank { "未知歌曲" }
        return try {
            Lyric(
                id = id,
                title = title,
                artist = track.displayArtist,
                album = track.album,
                duration = track.durationMs.coerceAtLeast(0L),
                lines = lines.sortedBy { it.start },
            )
        } catch (_: IllegalArgumentException) {
            null
        }
    }
}

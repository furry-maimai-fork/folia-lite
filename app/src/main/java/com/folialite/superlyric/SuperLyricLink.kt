package com.folialite.superlyric

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import com.folialite.LyricApi
import com.folialite.Prefs
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricLine
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricTexts
import com.folialite.lyrics.LyricWord
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import com.hchen.superlyricapi.LyricListener
import com.hchen.superlyricapi.LyricView
import com.hchen.superlyricapi.Receiver
import com.hchen.superlyricapi.SuperLyric
import com.hchen.superlyricapi.SuperLyricData
import com.hchen.superlyricapi.SuperLyricLine
import com.hchen.superlyricapi.SuperLyricWord
import com.hchen.superlyricapi.model.Lyric
import com.hchen.superlyricapi.model.PlaybackState
import com.hchen.superlyricapi.model.Stop
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

/**
 * 与 SuperLyric API 的桥接。
 *
 * 同一时间只会由 LyricApiLink 启动一种方向：发布（Folia-Lite → SuperLyric）或接收
 * （SuperLyric → Folia-Lite）。
 *
 * 发布端不能只走 4.0 的全量 `publish()`：Folia-Lite 自己不拥有 MediaSession，SuperLyric
 * 服务端没有可用的播放会话，客户端会停在原地或一顿一顿。这里按 Halcyon 的思路改走仍被
 * 服务端保留的 3.x 通道：曲目开始时发全量歌词，播放期间持续发当前行 + position 的增量帧。
 */
object SuperLyricLink {
    private const val TAG = "SuperLyricLink"
    private const val RECEIVER_RETRY_MS = 10_000L
    private const val PUBLISH_TICK_MS = 100L
    private const val PUBLISH_RETRY_MS = 5_000L

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "SuperLyricLink").apply { isDaemon = true }
    }

    private var context: Context? = null

    @Volatile private var receiverWanted = false
    @Volatile private var receiverRegistered = false
    @Volatile private var receiverGeneration = 0
    private var receiverListener: LyricListener? = null
    private var receiverMediaListener: (() -> Unit)? = null
    @Volatile private var lastReceiverSignature = ""
    @Volatile private var lastReceiverId: String? = null
    private var receiverAccumulatorKey = ""
    private val receiverAccumulator = LinkedHashMap<Long, LyricLine>()
    @Volatile private var lastReceivedPlaceholder: LyricDoc? = null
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
    private val publishBusy = AtomicBoolean(false)
    @Volatile private var lastFullSignature = ""
    @Volatile private var publisherSessionActive = false
    @Volatile private var nextPublishAttemptAt = 0L
    private var lastStopData: SuperLyricData? = null
    private val publisherTick = object : Runnable {
        override fun run() {
            if (!publisherWanted) return
            requestPublish()
            main.postDelayed(this, PUBLISH_TICK_MS)
        }
    }
    private val mediaListener: () -> Unit = { requestPublish() }
    private val lyricListener: () -> Unit = { requestPublish() }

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
        lastFullSignature = ""
        publisherSessionActive = false
        nextPublishAttemptAt = 0L
        lastStopData = null
        MediaRepo.addListener(mediaListener)
        LyricRepo.addListener(lyricListener)
        main.removeCallbacks(publisherTick)
        main.post(publisherTick)
    }

    private fun stopPublisherInternal() {
        if (!publisherWanted) return
        publisherWanted = false
        main.removeCallbacks(publisherTick)
        runCatching { MediaRepo.removeListener(mediaListener) }
        runCatching { LyricRepo.removeListener(lyricListener) }
        worker.execute {
            if (publisherSessionActive) {
                runCatching { LegacySuperLyric.sendStop(lastStopData ?: SuperLyricData()) }
            }
            runCatching { LegacySuperLyric.unregister() }
            publisherSessionActive = false
            lastFullSignature = ""
            lastStopData = null
        }
    }

    private fun requestPublish() {
        if (!publisherWanted) return
        if (!publishBusy.compareAndSet(false, true)) return
        worker.execute {
            try {
                publishTick()
            } finally {
                publishBusy.set(false)
            }
        }
    }

    private fun startReceiverInternal(ctx: Context) {
        if (receiverWanted) return
        context = ctx
        receiverWanted = true
        receiverGeneration++
        receiverRegistered = false
        lastReceiverSignature = ""
        lastReceiverId = null
        receiverAccumulatorKey = ""
        receiverAccumulator.clear()
        lastReceivedPlaceholder = null
        // 用户中途临时授权通知使用权时，马上把 API 播放权交还给系统会话，
        // 这样即使 API 此时没再送新帧，LyricRepo 也能退回正常匹配。
        val mediaWatch: () -> Unit = {
            val ctx = context
            if (receiverWanted && ctx != null && MediaRepo.hasNotificationAccess(ctx)) {
                MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.SUPERLYRIC)
            }
        }
        receiverMediaListener = mediaWatch
        MediaRepo.addListener(mediaWatch)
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
        val mediaWatch = receiverMediaListener
        receiverMediaListener = null
        if (mediaWatch != null) {
            runCatching { MediaRepo.removeListener(mediaWatch) }
        }
        lastReceiverSignature = ""
        lastReceiverId = null
        receiverAccumulatorKey = ""
        receiverAccumulator.clear()
        lastReceivedPlaceholder = null
        if (listener != null) {
            worker.execute { runCatching { SuperLyric.receiver().unregister(listener) } }
        }
        if (wasWanted) {
            LyricRepo.onExternalStopped(LyricApi.SOURCE_SUPERLYRIC)
        }
        MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.SUPERLYRIC)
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
        updateApiPlayback(view)
        val lyric = view.lyric
        val signature = receiverSignature(lyric)
        if (signature == lastReceiverSignature) return
        val generation = receiverGeneration
        worker.execute {
            if (!receiverWanted || generation != receiverGeneration) return@execute
            val track = MediaRepo.current ?: return@execute
            if (!matchesTrack(track, lyric)) return@execute
            val ctx = context ?: return@execute
            val doc = toReceiverDoc(track, lyric)
            lastReceivedPlaceholder = doc.takeIf {
                it.lines.size == 1 && LyricTexts.isMatchingPlaceholder(it.lines[0].text)
            }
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
            lastReceivedPlaceholder = null
            LyricRepo.onExternalStopped(LyricApi.SOURCE_SUPERLYRIC)
            val current = MediaRepo.current
            if (current != null) {
                MediaRepo.applyExternal(
                    current,
                    false,
                    MediaRepo.livePositionMs(),
                    current.durationMs,
                    1f,
                    MediaRepo.ExternalSource.SUPERLYRIC,
                )
            }
        }
    }

    /** SuperLyric 的接收句柄本身就能给出曲目和播放进度，接收模式不必再读系统通知/MediaSession。 */
    private fun updateApiPlayback(view: LyricView) {
        val ctx = context ?: return
        if (MediaRepo.hasNotificationAccess(ctx)) {
            // 有系统媒体权限时让 MediaRepo 继续用系统会话，API 只负责歌词；
            // 这样 API 没送来歌词时还能退回正常匹配，也不会把系统会话锁死。
            MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.SUPERLYRIC)
            return
        }
        val lyric = view.lyric
        val publisher = view.publisher.orEmpty()
        val title = lyric.title.ifBlank { LyricTexts.unknownSong() }
        val artist = lyric.artist.ifBlank { LyricTexts.unknownArtist() }
        val id = lyric.id.ifBlank { "$title|$artist|${lyric.duration}" }
        val key = "sl:${publisher.ifBlank { "superlyric" }}|id:$id"
        val isNewTrack = MediaRepo.current?.key != key
        val cover = if (isNewTrack) {
            runCatching {
                com.folialite.lan.CoverRepo.coverFor(title, lyric.artist) { url ->
                    MediaRepo.updateExternalCover(key, url, MediaRepo.ExternalSource.SUPERLYRIC)
                }
            }.getOrNull()
        } else {
            null
        }
        val track = Track(
            key = key,
            title = title,
            artist = artist,
            album = lyric.album,
            durationMs = lyric.duration.coerceAtLeast(0L),
            coverUrl = cover,
            packageName = publisher,
            lookupTitle = lyric.title.ifBlank { title },
        )
        val playing = when (view.state) {
            PlaybackState.PLAYING, null -> true
            else -> false
        }
        MediaRepo.setExternalActive(true, MediaRepo.ExternalSource.SUPERLYRIC)
        MediaRepo.applyExternal(
            track,
            playing,
            view.position.coerceAtLeast(0L),
            track.durationMs,
            view.speed,
            MediaRepo.ExternalSource.SUPERLYRIC,
        )
    }

    /** 切换语言时，如果当前显示的是 SuperLyric 送来的匹配中占位，用新语言重放。 */
    fun refreshReceivedPlaceholder() {
        if (!receiverWanted) return
        val placeholder = lastReceivedPlaceholder ?: return
        val track = MediaRepo.current ?: return
        val ctx = context ?: return
        worker.execute {
            if (!receiverWanted || MediaRepo.current?.key != track.key) return@execute
            val localized = LyricTexts.localizeReceived(placeholder)
            if (LyricRepo.applyExternal(ctx, track.key, localized, LyricApi.SOURCE_SUPERLYRIC)) {
                lastReceivedPlaceholder = localized
            }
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
        val first = lyric.lines.firstOrNull()
        val last = lyric.lines.lastOrNull()
        append('\u0000')
        append(first?.start)
        append(':')
        append(first?.end)
        append(':')
        append(first?.text)
        append(':')
        append(first?.translation)
        append('\u0000')
        append(last?.start)
        append(':')
        append(last?.end)
        append(':')
        append(last?.text)
        append(':')
        append(last?.translation)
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

    /**
     * 有些发布端（如 Halcyon）走的是 3.x 的「每次只发当前行」模式。到这里就是一份单行
     * 文档；直接替换会让 Folia-Lite 的完整歌词页只剩当前行，表现为一顿一顿。这里把同一首
     * 歌陆续送来的单行按时间并入，完整文档（多行）则直接采用。
     */
    private fun toReceiverDoc(track: Track, lyric: Lyric): LyricDoc {
        val full = toLyricDoc(lyric)
        val key = "${track.key}|${lyric.title}|${lyric.artist}|${lyric.duration}"
        if (full.lines.size == 1 && LyricTexts.isMatchingPlaceholder(full.lines[0].text)) {
            receiverAccumulatorKey = key
            receiverAccumulator.clear()
            return LyricTexts.localizeReceived(full)
        }
        if (lyric.lineCount > 1) {
            receiverAccumulatorKey = key
            receiverAccumulator.clear()
            return full
        }
        if (key != receiverAccumulatorKey) {
            receiverAccumulatorKey = key
            receiverAccumulator.clear()
        }
        val line = full.lines.firstOrNull() ?: return full
        receiverAccumulator[line.startMs] = line
        return full.copy(lines = receiverAccumulator.values.sortedBy { it.startMs })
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

    private fun publishTick() {
        if (!publisherWanted) return
        if (SystemClock.elapsedRealtime() < nextPublishAttemptAt) return

        val track = MediaRepo.current
        val doc = currentLyrics(track)
        val placeholder = track != null && doc == null && isMatching()
        if (!MediaRepo.playing || track == null || (doc == null && !placeholder)) {
            stopPublisherSession()
            return
        }

        val duration = track.durationMs.coerceAtLeast(0L)
        val lines = when {
            doc != null -> doc.lines
            placeholder -> listOf(LyricLine(LyricTexts.matchingPlaceholder(), 0L, duration))
            else -> emptyList()
        }
        if (lines.isEmpty()) {
            stopPublisherSession()
            return
        }

        val rawPosition = MediaRepo.livePositionMs().coerceAtLeast(0L)
        val position = (rawPosition + Prefs.lyricOffsetMs.toLong()).let { value ->
            if (duration > 0L) value.coerceIn(0L, duration) else value.coerceAtLeast(0L)
        }
        val index = currentLineIndex(lines, position)
        val signature = when {
            placeholder -> "p:${track.key}:${Prefs.uiLanguageCode}"
            else -> "d:${track.key}:${LyricRepo.revision}"
        }

        if (!publisherSessionActive || signature != lastFullSignature) {
            val data = buildFullData(track, lines, index, position)
            if (LegacySuperLyric.send(data)) {
                publisherSessionActive = true
                lastFullSignature = signature
                lastStopData = metadataData(track)
                nextPublishAttemptAt = 0L
            } else {
                publishFailed()
            }
            return
        }

        // 占位歌词没有行推进；真实歌词按 100ms 的节奏持续发当前行 + position。
        if (placeholder) return
        val data = buildProgressData(track, lines, index, position)
        if (LegacySuperLyric.send(data)) {
            nextPublishAttemptAt = 0L
        } else {
            publishFailed()
        }
    }

    private fun stopPublisherSession() {
        if (!publisherSessionActive) return
        runCatching { LegacySuperLyric.sendStop(lastStopData ?: SuperLyricData()) }
        publisherSessionActive = false
        lastFullSignature = ""
        lastStopData = null
    }

    private fun publishFailed() {
        publisherSessionActive = false
        lastFullSignature = ""
        nextPublishAttemptAt = SystemClock.elapsedRealtime() + PUBLISH_RETRY_MS
    }

    private fun currentLineIndex(lines: List<LyricLine>, position: Long): Int {
        var index = -1
        for (i in lines.indices) {
            if (lines[i].startMs <= position) index = i else break
        }
        return index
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

    private fun metadataData(track: Track): SuperLyricData {
        val title = track.lookupTitle.ifBlank { track.title }.ifBlank { com.folialite.lyrics.LyricTexts.unknownSong() }
        val id = track.key.ifBlank {
            "${track.packageName}|$title|${track.durationMs}"
        }
        return SuperLyricData()
            .setTitle(title)
            .setArtist(track.displayArtist)
            .setAlbum(track.album)
            .setDuration(track.durationMs.coerceAtLeast(0L))
            .setLyricId(id)
    }

    private fun buildFullData(
        track: Track,
        lines: List<LyricLine>,
        index: Int,
        position: Long,
    ): SuperLyricData {
        val built = lines.mapIndexed { i, line ->
            toSuperLyricLine(line, lines.getOrNull(i + 1)?.startMs, track.durationMs)
        }
        val data = metadataData(track)
            .setAllLyrics(built)
            .setCurrentLyricIndex(index)
            .setPosition(position)
        val current = built.getOrNull(index) ?: return data
        data.setLyric(current)
        val source = lines.getOrNull(index)
        if (source != null) {
            source.translation?.takeIf { it.isNotBlank() }?.let {
                data.setTranslation(SuperLyricLine(it, current.startTime, current.endTime))
            }
            source.romanization?.takeIf { it.isNotBlank() }?.let {
                data.setSecondary(SuperLyricLine(it, current.startTime, current.endTime))
            }
        }
        return data
    }

    private fun buildProgressData(
        track: Track,
        lines: List<LyricLine>,
        index: Int,
        position: Long,
    ): SuperLyricData {
        val data = metadataData(track)
            .setCurrentLyricIndex(index)
            .setPosition(position)
        val source = lines.getOrNull(index) ?: return data
        val current = toSuperLyricLine(source, lines.getOrNull(index + 1)?.startMs, track.durationMs)
        data.setLyric(current)
        source.translation?.takeIf { it.isNotBlank() }?.let {
            data.setTranslation(SuperLyricLine(it, current.startTime, current.endTime))
        }
        source.romanization?.takeIf { it.isNotBlank() }?.let {
            data.setSecondary(SuperLyricLine(it, current.startTime, current.endTime))
        }
        return data
    }

    private fun toSuperLyricLine(line: LyricLine, nextStart: Long?, durationMs: Long): SuperLyricLine {
        val start = line.startMs.coerceAtLeast(0L)
        val end = line.endMs.takeIf { it >= start }
            ?: (nextStart ?: durationMs).coerceAtLeast(start)
        val words = line.words.takeIf { it.isNotEmpty() }?.map { word ->
            val wordStart = word.startMs.coerceAtLeast(0L)
            SuperLyricWord(
                word.text,
                wordStart,
                word.endMs.coerceAtLeast(wordStart),
            )
        }?.sortedBy { it.startTime }?.toTypedArray()
        return SuperLyricLine(
            line.text,
            words,
            line.translation?.takeIf { it.isNotBlank() },
            line.romanization?.takeIf { it.isNotBlank() },
            start,
            end,
        )
    }
}

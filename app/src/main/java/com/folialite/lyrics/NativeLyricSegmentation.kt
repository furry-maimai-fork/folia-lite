package com.folialite.lyrics

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.folialite.LockScreenActivity
import com.folialite.MainActivity
import com.folialite.liveupdate.LiveUpdateLyricsService
import com.folialite.liveupdate.LiveUpdateTimelineStore
import com.folialite.overlay.OverlayService
import com.folialite.remote.RemoteWindowService
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import kotlin.math.max

/**
 * 原生拆词中枢。监听 LyricRepo 的文档版本，在后台线程用 [NativeWordSegmenter] 算好
 * 每行的 autoWordSegments，然后：
 *   1. 通过 LyricRepo.docJson() 的 autoWordSegments 字段供各 WebView 读取；
 *   2. 广播 window.__foliaNativeWordSegments 给主界面/悬浮窗/妙控窗/锁屏；
 *   3. 同步更新原生 Live Update 通知分词时间轴（WebView 冻结时也能继续逐词更新）。
 *
 * WebView 只负责按 user record 覆盖自定义分词；默认分词始终以这里为准，跨界面一致。
 */
object NativeLyricSegmentation {
    private const val TAG = "NativeLyricSegmentation"
    data class Snapshot(val docRev: Int, val trackKey: String, val lines: List<List<String>>)

    @Volatile private var snapshot: Snapshot? = null
    @Volatile var revision: Int = 0
        private set

    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "folia-native-segment").apply { isDaemon = true }
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile private var appContext: Context? = null
    private var scheduledRev = Int.MIN_VALUE
    private var scheduledTrack = ""

    fun init(context: Context) {
        if (appContext != null) return
        val app = context.applicationContext
        appContext = app
        // 提前把词典/HMM 解压加载到内存，第一首歌词到来时就不用等。
        executor.execute { NativeWordSegmenter.ensureLoaded(app) }
        LyricRepo.addListener { scheduleFromRepo() }
    }

    /** 当前行切分；只在文档版本和曲目都对得上时返回。 */
    fun snapshotFor(docRev: Int, trackKey: String?): Snapshot? {
        val current = snapshot ?: return null
        if (current.docRev != docRev) return null
        if (current.trackKey.isNotEmpty() && !trackKey.isNullOrEmpty() && current.trackKey != trackKey) return null
        return current
    }

    fun linesFor(docRev: Int, trackKey: String?): List<List<String>>? = snapshotFor(docRev, trackKey)?.lines

    private fun scheduleFromRepo() {
        val rev = LyricRepo.revision
        val trackKey = LyricRepo.currentTrack?.key ?: ""
        synchronized(this) {
            if (rev == scheduledRev && trackKey == scheduledTrack) return
            scheduledRev = rev
            scheduledTrack = trackKey
        }
        val docLines = LyricRepo.doc?.lines
        executor.execute { compute(rev, trackKey, docLines) }
    }

    private fun compute(rev: Int, trackKey: String, docLines: List<LyricLine>?) {
        val context = appContext ?: return
        NativeWordSegmenter.ensureLoaded(context)
        val boundaries = docLines?.map { line ->
            val segments = NativeWordSegmenter.segment(line.text)
            if (segments.isNotEmpty() && segments.joinToString("") == line.text) segments else listOf(line.text)
        } ?: emptyList()
        if (LyricRepo.revision != rev) return
        snapshot = Snapshot(rev, trackKey, boundaries)
        revision += 1
        if (docLines == null || docLines.isEmpty()) {
            LiveUpdateTimelineStore.clear()
        } else {
            runCatching { publishLiveTimeline(rev, trackKey, docLines, boundaries) }
                .onFailure { Log.w(TAG, "native live timeline failed", it) }
        }
        if (LyricRepo.revision != rev) return
        val payload = buildPayload(rev, trackKey, boundaries)
        mainHandler.post {
            if (LyricRepo.revision != rev) return@post
            val script = "window.__foliaNativeWordSegments&&window.__foliaNativeWordSegments($payload)"
            runCatching { MainActivity.evaluateJsGlobal(script) }
            runCatching { OverlayService.evaluateJs(script) }
            runCatching { RemoteWindowService.evaluateJs(script) }
            runCatching { LockScreenActivity.evaluateJs(script) }
            runCatching { com.folialite.wallpaper.FoliaWallpaperService.evaluateJs(script) }
            runCatching { LiveUpdateLyricsService.refreshNow() }
        }
    }

    private fun buildPayload(rev: Int, trackKey: String, boundaries: List<List<String>>): String {
        val lines = JSONArray()
        for (segments in boundaries) {
            val line = JSONArray()
            for (segment in segments) line.put(segment)
            lines.put(line)
        }
        return JSONObject().apply {
            put("rev", rev)
            put("trackKey", trackKey)
            put("lines", lines)
        }.toString()
    }

    // ---- Live Update native word timeline ------------------------------------------------

    private fun publishLiveTimeline(
        docRev: Int,
        trackKey: String,
        docLines: List<LyricLine>,
        boundaries: List<List<String>>,
    ) {
        val out = ArrayList<LiveUpdateTimelineStore.Line>()
        var wordCount = 0
        docLines.forEachIndexed { index, line ->
            val text = line.text
            if (text.isBlank()) return@forEachIndexed
            val lineStart = max(0L, line.startMs)
            val lineEnd = max(line.endMs, lineStart + 1L)
            val pieces = boundaries.getOrNull(index)?.takeIf { it.isNotEmpty() && it.joinToString("") == text }
                ?: listOf(text)
            val times = boundaryTimes(line, text, lineStart.toDouble(), lineEnd.toDouble())
            val segments = ArrayList<LiveUpdateTimelineStore.Segment>()
            var offset = 0
            for (piece in pieces) {
                val from = offset.coerceAtMost(text.length)
                val to = (offset + piece.length).coerceAtMost(text.length)
                offset += piece.length
                if (to <= from || !isWordLike(piece)) continue
                val start = Math.round(times[from]).toLong().coerceIn(lineStart, lineEnd)
                var end = Math.round(times[to]).toLong().coerceIn(lineStart, lineEnd)
                if (end <= start) end = (start + 1).coerceAtMost(lineEnd)
                if (end <= start) continue
                segments.add(LiveUpdateTimelineStore.Segment(piece, start, end))
            }
            if (segments.isEmpty()) {
                segments.add(LiveUpdateTimelineStore.Segment(text, lineStart, lineEnd))
            }
            segments.sortBy { it.startMs }
            out.add(LiveUpdateTimelineStore.Line(lineStart, lineEnd, text, segments))
            wordCount += segments.size
        }
        out.sortBy { it.startMs }
        LiveUpdateTimelineStore.publish(
            LiveUpdateTimelineStore.Timeline(trackKey, docRev, out, wordCount),
        )
    }

    private fun isWordLike(piece: String): Boolean {
        var offset = 0
        while (offset < piece.length) {
            val cp = piece.codePointAt(offset)
            if (Character.isLetterOrDigit(cp) || Character.getType(cp) == Character.MODIFIER_LETTER.toInt()) return true
            offset += Character.charCount(cp)
        }
        return false
    }

    /**
     * 每个 UTF-16 边界对应的毫秒时间。有逐词时间时按词内字符线性插值（空格/标点在词间插值）；
     * 整行 LRC 没有逐词时间时，按整行起止时间均分。
     */
    private fun boundaryTimes(line: LyricLine, text: String, startMs: Double, endMs: Double): DoubleArray {
        val length = text.length
        val linear = DoubleArray(length + 1) { index ->
            startMs + (endMs - startMs) * (index.toDouble() / max(1, length))
        }
        val words = line.words
        if (words.isEmpty()) return linear
        val times = DoubleArray(length + 1) { Double.NaN }
        var cursor = 0
        var previous = startMs
        for (word in words) {
            val token = word.text
            if (token.isEmpty()) continue
            val at = text.indexOf(token, cursor)
            if (at < 0) return linear
            val wordStart = word.startMs.toDouble().coerceIn(startMs, endMs)
            val wordEnd = word.endMs.toDouble().coerceIn(wordStart, endMs)
            if (at > cursor) {
                val gap = at - cursor
                for (index in cursor..at) {
                    times[index] = previous + (wordStart - previous) * ((index - cursor).toDouble() / gap)
                }
            }
            for (index in 0..token.length) {
                times[at + index] = wordStart + (wordEnd - wordStart) * (index.toDouble() / max(1, token.length))
            }
            cursor = at + token.length
            previous = wordEnd
        }
        if (cursor < length) {
            val gap = length - cursor
            for (index in cursor..length) {
                times[index] = previous + (endMs - previous) * ((index - cursor).toDouble() / gap)
            }
        }
        for (index in 0..length) {
            if (!times[index].isFinite()) times[index] = linear[index]
        }
        return times
    }
}

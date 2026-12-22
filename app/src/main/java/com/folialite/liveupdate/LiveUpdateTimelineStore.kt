package com.folialite.liveupdate

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.max

/**
 * Live Update 歌词时间轴：网页用 icu-folia / 用户分词算好每个分词的起止时间后推给原生，
 * 原生服务按播放位置查表，不依赖 WebView 在后台继续跑计时器。
 */
object LiveUpdateTimelineStore {
    data class Segment(val text: String, val startMs: Long, val endMs: Long)
    data class Line(val startMs: Long, val endMs: Long, val text: String, val segments: List<Segment>)
    data class Timeline(val trackKey: String, val lyricRev: Int, val lines: List<Line>, val wordCount: Int)
    data class Frame(
        val word: String,
        val lineText: String,
        val lineIndex: Int,
        val wordIndex: Int,
        val wordOrdinal: Int,
        val totalWords: Int,
    )

    @Volatile private var timeline: Timeline? = null

    fun update(raw: String) {
        val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val trackKey = obj.optString("trackKey")
        val lyricRev = obj.optInt("lyricRev", -1)
        val lineArray = obj.optJSONArray("lines") ?: JSONArray()
        val lines = ArrayList<Line>(lineArray.length())
        var wordCount = 0
        for (index in 0 until lineArray.length()) {
            val lineObject = lineArray.optJSONObject(index) ?: continue
            val segmentArray = lineObject.optJSONArray("segs") ?: JSONArray()
            val segments = ArrayList<Segment>(segmentArray.length())
            for (segmentIndex in 0 until segmentArray.length()) {
                val segmentObject = segmentArray.optJSONObject(segmentIndex) ?: continue
                val text = segmentObject.optString("t").trim()
                if (text.isEmpty()) continue
                val start = segmentObject.optLong("s", -1L)
                val end = segmentObject.optLong("e", -1L)
                if (start < 0L || end <= start) continue
                segments.add(Segment(text, start, end))
            }
            if (segments.isEmpty()) continue
            segments.sortBy { it.startMs }
            val lineStart = lineObject.optLong("s", segments.first().startMs)
            val lineEnd = max(lineObject.optLong("e", segments.last().endMs), segments.last().endMs)
            lines.add(Line(lineStart, lineEnd, lineObject.optString("t"), segments))
            wordCount += segments.size
        }
        lines.sortBy { it.startMs }
        timeline = Timeline(trackKey, lyricRev, lines, wordCount)
    }

    fun clear() {
        timeline = null
    }

    /** 原生拆词算好的时间轴（网页推送的自定义分词时间轴仍走 update(raw)）。 */
    fun publish(timeline: Timeline) {
        this.timeline = timeline
    }

    /**
     * 返回播放位置对应的当前分词。行间空档返回 null，由服务显示间奏状态。
     * trackKey / lyricRev 不匹配说明是上一首或上一版歌词的时间轴，也返回 null。
     */
    fun frameAt(positionMs: Long, trackKey: String?, lyricRev: Int): Frame? {
        val current = timeline ?: return null
        if (current.trackKey.isNotBlank() && trackKey != current.trackKey) return null
        if (current.lyricRev >= 0 && current.lyricRev != lyricRev) return null
        if (current.lines.isEmpty()) return null

        var low = 0
        var high = current.lines.size - 1
        var lineIndex = -1
        while (low <= high) {
            val middle = (low + high) ushr 1
            if (current.lines[middle].startMs <= positionMs) {
                lineIndex = middle
                low = middle + 1
            } else {
                high = middle - 1
            }
        }
        if (lineIndex < 0) return null
        val line = current.lines[lineIndex]
        if (line.endMs > line.startMs && positionMs >= line.endMs) return null

        val segments = line.segments
        var wordIndex = 0
        for (index in segments.indices) {
            if (segments[index].startMs <= positionMs) wordIndex = index else break
        }
        var wordOrdinal = wordIndex
        for (index in 0 until lineIndex) wordOrdinal += current.lines[index].segments.size
        return Frame(
            word = segments[wordIndex].text,
            lineText = line.text,
            lineIndex = lineIndex,
            wordIndex = wordIndex,
            wordOrdinal = wordOrdinal,
            totalWords = current.wordCount,
        )
    }
}

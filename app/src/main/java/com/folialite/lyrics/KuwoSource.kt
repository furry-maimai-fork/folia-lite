package com.folialite.lyrics

import com.folialite.util.Http
import org.json.JSONObject
import kotlin.math.max

/** 酷我音乐的歌词搜索，以及按播放器上报的 rid 直查同一条目。 */
class KuwoSource : OnlineLyricSource {
    override val id = "kuwo"
    override val label = "酷我音乐"

    override fun search(query: String, durationMs: Long): List<LyricCandidate> {
        if (query.isBlank()) return emptyList()
        val url = "https://search.kuwo.cn/r.s?client=kt&all=${enc(query)}" +
            "&pn=0&rn=15&uid=0&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1" +
            "&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&mobi=1&issubtitle=1"
        val text = Http.get(url, mapOf("Referer" to "https://www.kuwo.cn/")) ?: return emptyList()
        val songs = runCatching { JSONObject(text) }.getOrNull()?.optJSONArray("abslist") ?: return emptyList()
        val out = ArrayList<LyricCandidate>()
        for (index in 0 until songs.length()) {
            val song = songs.optJSONObject(index) ?: continue
            val rid = song.optString("MUSICRID").removePrefix("MUSIC_")
            if (rid.length < 5 || rid.any { it !in '0'..'9' }) continue
            val durationSec = song.optString("DURATION").toLongOrNull() ?: song.optLong("DURATION")
            out.add(
                LyricCandidate(
                    id = "kuwo:$rid",
                    source = label,
                    title = clean(song.optString("NAME").ifBlank { song.optString("SONGNAME") }),
                    artist = clean(song.optString("ARTIST")),
                    album = clean(song.optString("ALBUM")),
                    durationMs = durationSec.coerceAtLeast(0) * 1000,
                    extra = rid,
                ),
            )
        }
        return out
    }

    override fun fetch(candidate: LyricCandidate): LyricDoc? {
        val rid = candidate.extra.ifBlank { candidate.id.substringAfter(':') }
        if (rid.length < 5 || rid.any { it !in '0'..'9' }) return null
        val url = "https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=$rid&httpsStatus=1"
        val text = Http.get(url, mapOf("Referer" to "https://m.kuwo.cn/")) ?: return null
        val json = runCatching { JSONObject(text) }.getOrNull() ?: return null
        val rows = json.optJSONObject("data")?.optJSONArray("lrclist") ?: return null
        val pending = ArrayList<Pair<Long, String>>()
        for (index in 0 until rows.length()) {
            val row = rows.optJSONObject(index) ?: continue
            val startMs = ((row.optString("time").toDoubleOrNull() ?: continue) * 1000).toLong()
            val lyric = clean(row.optString("lineLyric"))
            if (startMs >= 0 && lyric.isNotBlank()) pending.add(startMs to lyric)
        }
        val sorted = pending.sortedBy { it.first }
        val lines = sorted.mapIndexed { index, (startMs, lyric) ->
            val next = sorted.getOrNull(index + 1)?.first ?: (startMs + 4000)
            LyricLine(
                text = lyric,
                startMs = startMs,
                endMs = max(startMs + 300, next),
            )
        }
        if (lines.isEmpty()) return null
        return LyricDoc(label, candidate.title, candidate.artist, lines)
    }

    private fun clean(value: String): String = LyricParser.decodeEntities(value).trim()
}

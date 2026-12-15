package com.folialite.lyricinfo

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.folialite.LyricApi
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricParser
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricTexts
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * 读取 LyricInfo 模块写进 MediaMetadata.extras 的 lyricInfo JSON。
 *
 * lyricInfo 里可能同时有逐行 lyric、逐字 rawLyric、独立 translation 和 roma；这里解析成
 * Folia-Lite 的 LyricDoc，并交给 LyricRepo 作为外部歌词源。接收模式下原生不会主动去
 * 在线平台匹配，只等这个来源送歌词。
 */
object LyricInfoLink {
    private const val TAG = "LyricInfoLink"

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "LyricInfoLink").apply { isDaemon = true }
    }

    private var context: Context? = null
    @Volatile private var running = false
    private var lastSignature = ""

    private val mediaListener: () -> Unit = { requestRefresh() }
    private val infoListener: () -> Unit = { requestRefresh() }

    fun start(ctx: Context) {
        val app = ctx.applicationContext
        main.post {
            if (running) return@post
            context = app
            running = true
            lastSignature = ""
            MediaRepo.addListener(mediaListener)
            MediaRepo.addLyricInfoListener(infoListener)
            worker.execute { refreshNow() }
        }
    }

    fun stop() {
        main.post {
            if (!running) return@post
            running = false
            lastSignature = ""
            runCatching { MediaRepo.removeListener(mediaListener) }
            runCatching { MediaRepo.removeLyricInfoListener(infoListener) }
            LyricRepo.onExternalStopped(LyricApi.SOURCE_LYRICINFO)
        }
    }

    private fun requestRefresh() {
        if (running) worker.execute { refreshNow() }
    }

    private fun refreshNow() {
        if (!running) return
        val track = MediaRepo.current
        val json = MediaRepo.lyricInfoJson
        val signature = "${track?.key.orEmpty()}|${json?.hashCode() ?: 0}|${json?.length ?: 0}"
        if (signature == lastSignature) return
        lastSignature = signature

        if (track == null || json.isNullOrBlank()) {
            LyricRepo.onExternalStopped(LyricApi.SOURCE_LYRICINFO)
            return
        }
        val parsed = runCatching { parse(json) }.getOrNull()
        if (parsed == null) {
            Log.w(TAG, "lyricInfo JSON parse failed")
            LyricRepo.onExternalStopped(LyricApi.SOURCE_LYRICINFO)
            return
        }
        if (!matchesTrack(track, parsed)) {
            LyricRepo.onExternalStopped(LyricApi.SOURCE_LYRICINFO)
            return
        }
        val ctx = context ?: return
        val doc = LyricTexts.localizeReceived(parsed)
        LyricRepo.applyExternal(ctx, track.key, doc, LyricApi.SOURCE_LYRICINFO)
    }

    /** 切换语言时，如果当前显示的是外部送来的占位歌词，用新语言重放一次。 */
    fun refreshPlaceholder() {
        main.post {
            if (!running) return@post
            lastSignature = ""
            worker.execute { refreshNow() }
        }
    }

    private fun parse(raw: String): LyricDoc? {
        val json = JSONObject(raw)
        val name = json.optString("songName").trim()
        val artist = json.optString("artist").trim()
        val lyric = json.optString("lyric")
        val rawLyric = json.optString("rawLyric")
        val translation = json.optString("translation").takeIf { it.isNotBlank() }
        val roma = json.optString("roma").takeIf { it.isNotBlank() }

        val lines = parseBestLines(rawLyric, lyric, translation, roma)
        if (lines.isEmpty()) return null
        return LyricDoc(
            source = LyricApi.SOURCE_LYRICINFO,
            title = name,
            artist = artist,
            lines = lines,
        )
    }

    private fun parseBestLines(
        rawLyric: String,
        lyric: String,
        translation: String?,
        roma: String?,
    ) = run {
        if (rawLyric.isNotBlank()) {
            val sideTranslation = translation.orEmpty()
            val sideRoma = roma.orEmpty()
            // 增强 LRC（<mm:ss.xx> 逐字），最常见。
            val enhanced = LyricParser.parseLrc(rawLyric, translation, roma)
            if (enhanced.isNotEmpty()) return@run enhanced
            // rawLyric 也可能是 QRC 或 KRC。
            val qrc = LyricParser.parseQrc(rawLyric, sideTranslation, sideRoma)
            if (qrc.isNotEmpty()) return@run qrc
            val krc = LyricParser.parseKrc(rawLyric, sideTranslation, sideRoma)
            if (krc.isNotEmpty()) return@run krc
        }
        LyricParser.parseLrc(lyric, translation, roma)
    }

    private fun matchesTrack(track: Track, doc: LyricDoc): Boolean {
        val titles = listOf(track.lookupTitle, track.title)
            .map { it.trim() }
            .filter { it.isNotEmpty() }
        val docTitle = doc.title.trim()
        if (docTitle.isNotEmpty() && titles.isNotEmpty() && titles.none { it.equals(docTitle, ignoreCase = true) }) {
            return false
        }
        return true
    }
}

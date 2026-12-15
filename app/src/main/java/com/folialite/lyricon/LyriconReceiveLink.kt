package com.folialite.lyricon

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.folialite.LyricApi
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricLine
import com.folialite.lyrics.LyricRepo
import com.folialite.lyrics.LyricTexts
import com.folialite.lyrics.LyricWord
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import io.github.proify.lyricon.lyric.model.RichLyricLine
import io.github.proify.lyricon.lyric.model.Song
import io.github.proify.lyricon.subscriber.ActivePlayerListener
import io.github.proify.lyricon.subscriber.ConnectionListener
import io.github.proify.lyricon.subscriber.LyriconFactory
import io.github.proify.lyricon.subscriber.LyriconSubscriber
import io.github.proify.lyricon.subscriber.ProviderInfo
import java.util.concurrent.Executors

/**
 * 接收 Lyricon 当前活跃播放器的歌曲、歌词和进度。
 *
 * 这是 Lyricon 的 Subscriber（订阅端）通道，和「发送 Lyricon」的 Provider 通道方向相反。
 * Folia-Lite 本身不需要 root，但 Lyricon 中心服务必须存在并处于激活状态。
 */
object LyriconReceiveLink {
    private const val TAG = "LyriconReceiveLink"

    private val main = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "LyriconReceiveLink").apply { isDaemon = true }
    }

    private var context: Context? = null
    @Volatile private var running = false
    private var subscriber: LyriconSubscriber? = null
    private var activeListener: ActivePlayerListener? = null
    private var connectionListener: ConnectionListener? = null
    private var mediaListener: (() -> Unit)? = null

    @Volatile private var providerInfo: ProviderInfo? = null
    @Volatile private var currentTrack: Track? = null
    @Volatile private var playing: Boolean? = null
    @Volatile private var positionMs: Long = 0L
    @Volatile private var lastReceivedPlaceholder: LyricDoc? = null
    /** 有系统媒体权限时，如果系统曲目还没就绪，先存着 API 歌词，等系统轨道出现再套用。 */
    @Volatile private var pendingDoc: LyricDoc? = null

    fun start(ctx: Context) {
        val app = ctx.applicationContext
        main.post { startInternal(app) }
    }

    fun stop() {
        main.post { stopInternal() }
    }

    private fun startInternal(ctx: Context) {
        if (running) return
        context = ctx
        running = true
        providerInfo = null
        currentTrack = null
        playing = null
        positionMs = 0L
        lastReceivedPlaceholder = null
        pendingDoc = null

        val created = runCatching { LyriconFactory.createSubscriber(ctx) }.getOrNull()
        if (created == null) {
            Log.w(TAG, "cannot create Lyricon subscriber")
            running = false
            MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.LYRICON)
            return
        }
        subscriber = created

        // 用户中途授权通知使用权时，交还 API 播放权，交给系统媒体会话；
        // LyricRepo 随后可以在 API 没继续送帧时走正常匹配兜底。
        val watch: () -> Unit = {
            val ctx = context
            if (running && ctx != null && MediaRepo.hasNotificationAccess(ctx)) {
                MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.LYRICON)
            }
        }
        mediaListener = watch
        MediaRepo.addListener(watch)

        val playerListener = object : ActivePlayerListener {
            override fun onActiveProviderChanged(providerInfo: ProviderInfo?) {
                if (!running) return
                this@LyriconReceiveLink.providerInfo = providerInfo
                if (providerInfo == null) {
                    clearCurrent()
                }
            }

            override fun onSongChanged(song: Song?) {
                if (!running) return
                worker.execute { handleSong(song) }
            }

            override fun onReceiveText(text: String?) {
                // 纯文本没有时间轴，结构化歌词到达时会覆盖；这里只用来补占位说明。
                if (!running || text.isNullOrBlank()) return
                worker.execute { handlePlainText(text) }
            }

            override fun onPlaybackStateChanged(isPlaying: Boolean) {
                if (!running) return
                playing = isPlaying
                pushPlayback()
            }

            override fun onPositionChanged(position: Long) {
                if (!running) return
                positionMs = position.coerceAtLeast(0L)
                pushPlayback()
            }

            override fun onSeekTo(position: Long) {
                if (!running) return
                positionMs = position.coerceAtLeast(0L)
                pushPlayback()
            }

            override fun onDisplayTranslationChanged(isDisplayTranslation: Boolean) = Unit

            override fun onDisplayRomaChanged(isDisplayRoma: Boolean) = Unit
        }
        activeListener = playerListener

        val conn = object : ConnectionListener {
            override fun onConnected(subscriber: LyriconSubscriber) {
                Log.i(TAG, "Lyricon subscriber connected")
            }

            override fun onReconnected(subscriber: LyriconSubscriber) {
                Log.i(TAG, "Lyricon subscriber reconnected")
            }

            override fun onDisconnected(subscriber: LyriconSubscriber) {
                Log.w(TAG, "Lyricon subscriber disconnected")
            }

            override fun onConnectTimeout(subscriber: LyriconSubscriber) {
                Log.w(TAG, "Lyricon subscriber connect timeout")
            }
        }
        connectionListener = conn

        runCatching { created.addConnectionListener(conn) }
        runCatching { created.subscribeActivePlayer(playerListener) }
        runCatching { created.register() }
            .onFailure { Log.w(TAG, "register failed: ${it.message}") }
    }

    private fun stopInternal() {
        if (!running && subscriber == null) return
        running = false
        val sub = subscriber
        subscriber = null
        val listener = activeListener
        activeListener = null
        val conn = connectionListener
        connectionListener = null
        val watch = mediaListener
        mediaListener = null
        if (watch != null) {
            runCatching { MediaRepo.removeListener(watch) }
        }
        if (sub != null) {
            if (listener != null) runCatching { sub.unsubscribeActivePlayer(listener) }
            if (conn != null) runCatching { sub.removeConnectionListener(conn) }
            runCatching { sub.unregister() }
            runCatching { sub.destroy() }
        }
        clearCurrent()
        MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.LYRICON)
        LyricRepo.onExternalStopped(LyricApi.SOURCE_LYRICON)
        context = null
    }

    /** 切换语言时，如果当前显示的是 Lyricon 送来的匹配中占位，用新语言重放。 */
    fun refreshPlaceholder() {
        if (!running) return
        val placeholder = lastReceivedPlaceholder ?: return
        val track = MediaRepo.current ?: return
        val ctx = context ?: return
        worker.execute {
            if (!running || currentTrack?.key != track.key) return@execute
            val localized = LyricTexts.localizeReceived(placeholder)
            if (LyricRepo.applyExternal(ctx, track.key, localized, LyricApi.SOURCE_LYRICON)) {
                lastReceivedPlaceholder = localized
            }
        }
    }

    private fun clearCurrent() {
        currentTrack = null
        lastReceivedPlaceholder = null
        pendingDoc = null
        playing = null
        positionMs = 0L
        MediaRepo.applyExternal(null, false, 0L, 0L, 1f, MediaRepo.ExternalSource.LYRICON)
        if (running) {
            LyricRepo.onExternalStopped(LyricApi.SOURCE_LYRICON)
        }
    }

    private fun pushPlayback() {
        if (!running) return
        val ctx = context ?: return
        if (MediaRepo.hasNotificationAccess(ctx)) {
            // 有系统媒体权限时由系统会话提供曲目/进度，API 只负责歌词。
            MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.LYRICON)
            val doc = pendingDoc
            val systemTrack = MediaRepo.current
            if (doc != null && systemTrack != null) {
                if (LyricRepo.applyExternal(ctx, systemTrack.key, doc, LyricApi.SOURCE_LYRICON)) {
                    pendingDoc = null
                }
            }
            return
        }
        val track = currentTrack ?: return
        MediaRepo.applyExternal(
            track,
            playing != false,
            positionMs.coerceAtLeast(0L),
            track.durationMs,
            1f,
            MediaRepo.ExternalSource.LYRICON,
        )
    }

    private fun handleSong(song: Song?) {
        if (!running) return
        if (song == null) {
            clearCurrent()
            return
        }
        val ctx = context ?: return
        val info = providerInfo
        val rawTitle = song.name?.trim().orEmpty()
        val rawArtist = song.artist?.trim().orEmpty()
        val title = rawTitle.ifBlank { LyricTexts.unknownSong() }
        val artist = rawArtist.ifBlank { LyricTexts.unknownArtist() }
        val duration = song.duration.coerceAtLeast(0L)
        val album = listOf("album", "ALBUM", "albumName", "ALBUM_NAME")
            .firstNotNullOfOrNull { song.metadata?.get(it)?.takeIf { value -> value.isNotBlank() } }
            .orEmpty()
        val identity = song.id?.trim()?.takeIf { it.isNotBlank() }
            ?: "$rawTitle|$rawArtist|$duration"
        val key = "lyricon|id:$identity"
        val packageName = info?.playerPackageName?.takeIf { it.isNotBlank() }
            ?: info?.providerPackageName?.takeIf { it.isNotBlank() }
            ?: "lyricon"
        val hasAccess = MediaRepo.hasNotificationAccess(ctx)
        val isNewTrack = currentTrack?.key != key
        val cover = if (isNewTrack && !hasAccess) {
            runCatching {
                com.folialite.lan.CoverRepo.coverFor(title, artist) { url ->
                    MediaRepo.updateExternalCover(key, url, MediaRepo.ExternalSource.LYRICON)
                }
            }.getOrNull()
        } else {
            null
        }
        val track = Track(
            key = key,
            title = title,
            artist = artist,
            album = album,
            durationMs = duration,
            coverUrl = cover,
            packageName = packageName,
            lookupTitle = rawTitle.ifBlank { title },
        )
        currentTrack = track
        if (isNewTrack) positionMs = 0L
        val doc = toLyricDoc(song, title, artist, duration)
        lastReceivedPlaceholder = doc.takeIf {
            it.lines.size == 1 && LyricTexts.isMatchingPlaceholder(it.lines[0].text)
        }
        if (hasAccess) {
            // 有系统媒体权限时使用系统曲目和播放进度，API 只提供歌词；API 缺席时
            // LyricRepo 还能退回正常匹配。
            MediaRepo.setExternalActive(false, MediaRepo.ExternalSource.LYRICON)
            val systemTrack = MediaRepo.current
            if (systemTrack != null) {
                if (!LyricRepo.applyExternal(ctx, systemTrack.key, doc, LyricApi.SOURCE_LYRICON)) {
                    pendingDoc = doc
                } else {
                    pendingDoc = null
                }
            } else {
                pendingDoc = doc
            }
            return
        }
        pendingDoc = null
        MediaRepo.setExternalActive(true, MediaRepo.ExternalSource.LYRICON)
        MediaRepo.applyExternal(
            track,
            playing != false,
            positionMs,
            duration,
            1f,
            MediaRepo.ExternalSource.LYRICON,
        )
        LyricRepo.applyExternal(ctx, key, doc, LyricApi.SOURCE_LYRICON)
    }

    private fun handlePlainText(text: String) {
        if (!running) return
        val track = currentTrack ?: return
        val ctx = context ?: return
        val doc = LyricDoc(
            source = LyricApi.SOURCE_LYRICON,
            title = track.lookupTitle,
            artist = track.artist,
            lines = listOf(
                LyricLine(
                    text = text.trim(),
                    startMs = 0L,
                    endMs = track.durationMs.coerceAtLeast(1L),
                ),
            ),
        )
        lastReceivedPlaceholder = null
        val hasAccess = MediaRepo.hasNotificationAccess(ctx)
        if (hasAccess) {
            val systemTrack = MediaRepo.current
            if (systemTrack != null) {
                LyricRepo.applyExternal(ctx, systemTrack.key, doc, LyricApi.SOURCE_LYRICON)
                pendingDoc = null
            } else {
                pendingDoc = doc
            }
            return
        }
        pendingDoc = null
        LyricRepo.applyExternal(ctx, track.key, doc, LyricApi.SOURCE_LYRICON)
    }

    private fun toLyricDoc(song: Song, title: String, artist: String, duration: Long): LyricDoc {
        val lines = song.lyrics.orEmpty().mapNotNull { line ->
            toLyricLine(line)
        }.sortedBy { it.startMs }
        if (lines.isEmpty()) {
            return LyricDoc(
                source = LyricApi.SOURCE_LYRICON,
                title = title,
                artist = artist,
                lines = listOf(
                    LyricLine(
                        text = LyricTexts.matchingPlaceholder(),
                        startMs = 0L,
                        endMs = duration.coerceAtLeast(1L),
                    ),
                ),
            )
        }
        val doc = LyricDoc(
            source = LyricApi.SOURCE_LYRICON,
            title = title,
            artist = artist,
            lines = lines,
        )
        return LyricTexts.localizeReceived(doc)
    }

    private fun toLyricLine(line: RichLyricLine): LyricLine? {
        val text = line.text?.trim().orEmpty().ifBlank {
            line.words?.joinToString("") { it.text.orEmpty() }.orEmpty().trim()
        }
        if (text.isBlank()) return null
        val start = line.begin.coerceAtLeast(0L)
        val end = line.end.takeIf { it > start }
            ?: (start + line.duration.coerceAtLeast(1L))
        val words = line.words.orEmpty().mapNotNull { word ->
            val wordText = word.text.orEmpty()
            if (wordText.isEmpty()) return@mapNotNull null
            val wordStart = word.begin.coerceAtLeast(start)
            LyricWord(
                text = wordText,
                startMs = wordStart,
                endMs = word.end.coerceAtLeast(wordStart),
            )
        }
        return LyricLine(
            text = text,
            startMs = start,
            endMs = end,
            translation = line.translation?.takeIf { it.isNotBlank() },
            romanization = line.roma?.takeIf { it.isNotBlank() },
            words = words,
        )
    }
}

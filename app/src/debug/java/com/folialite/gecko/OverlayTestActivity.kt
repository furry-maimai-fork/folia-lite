package com.folialite.gecko

import android.graphics.Color
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import com.folialite.Prefs
import com.folialite.lyrics.LyricDoc
import com.folialite.lyrics.LyricLine
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import com.folialite.media.Track
import com.folialite.overlay.OverlayService

/**
 * Debug-only host for checking the native overlay service without Gecko.
 *
 * adb shell am start -n folia.maimai.cn.gecko/com.folialite.gecko.OverlayTestActivity
 */
class OverlayTestActivity : AppCompatActivity() {
    private var fakeSession: MediaSession? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setShowWhenLocked(true)
        setTurnScreenOn(true)
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }
        val label = TextView(this).apply {
            text = "Overlay test\n若悬浮层启动，画面上应出现频谱/歌词浮层"
            setTextColor(Color.WHITE)
            textSize = 18f
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
        }
        root.addView(label)
        setContentView(root)

        fakeSession = MediaSession(this, "folia-overlay-fake").apply {
            setMetadata(
                MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, "夜空中最亮的星")
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, "逃跑计划")
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, "世界")
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, 252_000)
                    .build(),
            )
            setPlaybackState(
                PlaybackState.Builder()
                    .setState(PlaybackState.STATE_PLAYING, 30_000, 1f)
                    .setActions(PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_SEEK_TO)
                    .build(),
            )
            isActive = true
        }
        runCatching {
            val field = LyricRepo::class.java.getDeclaredField("doc")
            field.isAccessible = true
            field.set(
                LyricRepo,
                LyricDoc(
                    source = "test",
                    title = "夜空中最亮的星",
                    artist = "逃跑计划",
                    lines = listOf(
                        LyricLine("夜空中最亮的星", 0, 5_000),
                        LyricLine("能否听清", 5_000, 10_000),
                        LyricLine("那仰望的人", 10_000, 15_000),
                    ),
                ),
            )
        }
        runCatching {
            val track = Track(
                key = "test|夜空中最亮的星",
                title = "夜空中最亮的星",
                artist = "逃跑计划",
                album = "世界",
                durationMs = 252_000,
                coverUrl = null,
                packageName = packageName,
            )
            val current = MediaRepo::class.java.getDeclaredField("current").apply { isAccessible = true }
            current.set(MediaRepo, track)
            val playing = MediaRepo::class.java.getDeclaredField("playing").apply { isAccessible = true }
            playing.setBoolean(MediaRepo, true)
        }
        Prefs.overlayEnabled = true
        Prefs.overlayAllApps = true
        val handler = android.os.Handler(android.os.Looper.getMainLooper())
        val inject = object : Runnable {
            override fun run() {
                runCatching {
                    val field = LyricRepo::class.java.getDeclaredField("doc")
                    field.isAccessible = true
                    field.set(
                        LyricRepo,
                        LyricDoc(
                            source = "test",
                            title = "夜空中最亮的星",
                            artist = "逃跑计划",
                            lines = listOf(
                                LyricLine("夜空中最亮的星", 0, 5_000),
                                LyricLine("能否听清", 5_000, 10_000),
                                LyricLine("那仰望的人", 10_000, 15_000),
                            ),
                        ),
                    )
                    val matchingField = LyricRepo::class.java.getDeclaredField("matching")
                    matchingField.isAccessible = true
                    matchingField.setBoolean(LyricRepo, false)
                    OverlayService.refreshVisibility()
                }
                handler.postDelayed(this, 800)
            }
        }
        handler.postDelayed(inject, 1_500)
        OverlayService.setAppForeground(false)
        if (Settings.canDrawOverlays(this)) {
            OverlayService.start(this)
        }
    }

    override fun onDestroy() {
        OverlayService.setAppForeground(false)
        fakeSession?.isActive = false
        fakeSession?.release()
        fakeSession = null
        super.onDestroy()
    }
}

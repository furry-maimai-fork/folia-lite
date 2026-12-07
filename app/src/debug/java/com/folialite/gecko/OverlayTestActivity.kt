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
        Prefs.overlayEnabled = true
        Prefs.overlayAllApps = true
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

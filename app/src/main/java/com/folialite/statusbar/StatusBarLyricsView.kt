package com.folialite.statusbar

import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.text.TextPaint
import android.view.View
import com.folialite.Prefs
import com.folialite.lyrics.LyricLine
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * 状态栏歌词的绘制层：单行当前歌词 + 逐词/整句扫光。
 *
 * 行为对应 Sonnet「精简」悬浮歌词的状态栏模式：只占状态栏那一条，不画控件，
 * 宽度/左右/避开区域/字号/底色透明度都来自设置。字体和配色优先读取当前应用主题。
 */
class StatusBarLyricsView(context: Context) : View(context) {
    private val density = resources.displayMetrics.density
    private val handler = Handler(Looper.getMainLooper())
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    private val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = Typeface.DEFAULT_BOLD
    }
    private val backgroundPaint = Paint(Paint.ANTI_ALIAS_FLAG)

    private var cachedTheme: String? = null
    private var backgroundColor = Color.BLACK
    private var primaryColor = Color.WHITE
    private var accentColor = Color.CYAN
    private var scrollOffsetPx = 0f
    private var tickScheduled = false

    private val tick = object : Runnable {
        override fun run() {
            if (!isAttachedToWindow) {
                tickScheduled = false
                return
            }
            if (!powerManager.isInteractive) {
                tickScheduled = false
                return
            }
            invalidate()
            if (MediaRepo.playing) {
                handler.postDelayed(this, 33L)
            } else {
                tickScheduled = false
            }
        }
    }

    init {
        setBackgroundColor(Color.TRANSPARENT)
        setLayerType(LAYER_TYPE_HARDWARE, null)
    }

    fun wake() {
        invalidate()
        if (MediaRepo.playing && powerManager.isInteractive && isAttachedToWindow && !tickScheduled) {
            tickScheduled = true
            handler.post(tick)
        }
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        tickScheduled = false
        wake()
    }

    override fun onDetachedFromWindow() {
        handler.removeCallbacks(tick)
        tickScheduled = false
        super.onDetachedFromWindow()
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val width = width
        val height = height
        if (width <= 0 || height <= 0) return
        refreshTheme()

        val opacity = Prefs.statusBarLyricsBackgroundOpacity.coerceIn(0f, 1f)
        if (opacity > 0f) {
            backgroundPaint.color = withAlpha(backgroundColor, opacity)
            canvas.drawRect(0f, 0f, width.toFloat(), height.toFloat(), backgroundPaint)
        } else {
            backgroundPaint.color = Color.TRANSPARENT
        }

        val doc = LyricRepo.doc ?: return
        val position = MediaRepo.livePositionMs()
        val index = doc.lines.indexOfLast { it.startMs <= position }
        if (index < 0) return
        val line = doc.lines[index]
        drawLine(canvas, line, position, width, height, opacity)
    }

    private fun drawLine(
        canvas: Canvas,
        line: LyricLine,
        position: Long,
        width: Int,
        height: Int,
        opacity: Float,
    ) {
        val text = line.text
        if (text.isBlank()) return
        val portrait = when (resources.configuration.orientation) {
            Configuration.ORIENTATION_LANDSCAPE -> false
            Configuration.ORIENTATION_PORTRAIT -> true
            else -> resources.displayMetrics.heightPixels >= resources.displayMetrics.widthPixels
        }
        val fill = Prefs.statusBarLyricsFill && portrait
        val padX = 10f * density
        val holeW = if (fill) (Prefs.statusBarLyricsAvoidWidth * width).coerceAtMost(width * 0.9f) else 0f
        val holeLeft = if (holeW > 1f) Prefs.statusBarLyricsAvoidOffsetX * (width - holeW) else 0f
        val holeRight = (holeLeft + holeW).coerceAtMost(width.toFloat())
        val avoidActive = fill && holeW > 1f
        val usableWidth = max(40f * density, width - padX * 2f - (if (avoidActive) holeW else 0f))

        val baseSize = (Prefs.statusBarLyricsFontSize * density)
            .coerceAtMost(height * 0.92f)
            .coerceAtLeast(8f * density)
        textPaint.textSize = baseSize
        var measured = textPaint.measureText(text)
        if (measured > usableWidth) {
            val shrink = (usableWidth / measured).coerceAtLeast(0.72f)
            textPaint.textSize = (baseSize * shrink).coerceAtLeast(8f * density)
            measured = textPaint.measureText(text)
        }

        val sungWidth = sungWidth(text, line, position, measured)
        val limit = max(0f, measured - usableWidth)
        val targetScroll = if (limit > 0f) {
            (sungWidth - usableWidth * 0.32f).coerceIn(0f, limit)
        } else {
            0f
        }
        scrollOffsetPx = if (abs(targetScroll - scrollOffsetPx) > usableWidth) {
            targetScroll
        } else {
            scrollOffsetPx + (targetScroll - scrollOffsetPx) * 0.24f
        }

        val x = if (avoidActive) {
            if (measured <= usableWidth) padX + (usableWidth - measured) / 2f else padX - scrollOffsetPx
        } else {
            if (measured <= usableWidth) (width - measured) / 2f else padX - scrollOffsetPx
        }

        val fm = textPaint.fontMetrics
        val baseline = height / 2f - (fm.ascent + fm.descent) / 2f
        textPaint.setShadowLayer(2.5f * density, 0f, 1f * density, 0x99000000.toInt())
        val baseAlpha = if (opacity > 0f) 1f else 0.92f

        if (!avoidActive) {
            paintText(canvas, text, x, baseline, sungWidth, 0f, width.toFloat(), baseAlpha)
        } else {
            paintText(canvas, text, x, baseline, sungWidth, 0f, holeLeft, baseAlpha)
            paintText(
                canvas,
                text,
                x + holeW,
                baseline,
                sungWidth,
                holeRight,
                width.toFloat(),
                baseAlpha,
            )
        }
    }

    private fun paintText(
        canvas: Canvas,
        text: String,
        x: Float,
        baseline: Float,
        sungWidth: Float,
        clipLeft: Float,
        clipRight: Float,
        alpha: Float,
    ) {
        if (clipRight <= clipLeft) return
        val top = 0f
        val bottom = height.toFloat()
        canvas.save()
        canvas.clipRect(clipLeft, top, clipRight, bottom)
        textPaint.color = withAlpha(primaryColor, alpha)
        canvas.drawText(text, x, baseline, textPaint)
        val highlightRight = x + sungWidth
        if (highlightRight > clipLeft) {
            canvas.save()
            canvas.clipRect(clipLeft, top, min(clipRight, highlightRight), bottom)
            textPaint.color = withAlpha(accentColor, alpha)
            canvas.drawText(text, x, baseline, textPaint)
            canvas.restore()
        }
        canvas.restore()
    }

    private fun sungWidth(text: String, line: LyricLine, position: Long, measured: Float): Float {
        val words = line.words
        if (words.size > 1 && words.joinToString("") { it.text } == text) {
            var sung = 0f
            for (word in words) {
                val wordWidth = textPaint.measureText(word.text)
                if (position >= word.endMs) {
                    sung += wordWidth
                    continue
                }
                if (position > word.startMs) {
                    val span = (word.endMs - word.startMs).coerceAtLeast(1L)
                    sung += wordWidth * ((position - word.startMs).toFloat() / span).coerceIn(0f, 1f)
                }
                break
            }
            return sung.coerceIn(0f, measured)
        }
        val span = (line.endMs - line.startMs).coerceAtLeast(1L)
        val progress = ((position - line.startMs).toFloat() / span).coerceIn(0f, 1f)
        return measured * progress
    }

    private fun refreshTheme() {
        val raw = Prefs.activeThemeJson
        if (raw == cachedTheme) return
        cachedTheme = raw
        val parsed = runCatching { JSONObject(raw.orEmpty()) }.getOrNull() ?: return
        val dual = parsed.optJSONObject("dual") ?: parsed
        val dark = dual.optJSONObject("dark") ?: dual
        backgroundColor = parseColor(dark.optString("backgroundColor"), backgroundColor)
        primaryColor = parseColor(dark.optString("primaryColor"), primaryColor)
        accentColor = parseColor(dark.optString("accentColor"), accentColor)
        textPaint.typeface = when (dark.optString("fontStyle")) {
            "serif" -> Typeface.SERIF
            "mono" -> Typeface.MONOSPACE
            else -> Typeface.DEFAULT_BOLD
        }
    }

    private fun parseColor(value: String?, fallback: Int): Int = runCatching {
        if (value.isNullOrBlank()) fallback else Color.parseColor(value)
    }.getOrDefault(fallback)

    private fun withAlpha(color: Int, alpha: Float): Int {
        val a = (Color.alpha(color) * alpha.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }
}

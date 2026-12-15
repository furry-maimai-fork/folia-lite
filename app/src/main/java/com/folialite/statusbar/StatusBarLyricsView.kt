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
 * 行为对应 Sonnet「精简」悬浮歌词：状态栏模式只占状态栏那一条，自由悬浮模式则是一个
 * 可拖动的小条。两种模式都不画控件，宽度/左右/避开区域/字号/底色透明度都来自设置；
 * 字体和配色优先读取当前应用主题。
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
    private var keywordColors: List<WordColor> = emptyList()
    private var keywordRevision = 0
    private var cachedRangeText: String? = null
    private var cachedRangeRevision = -1
    private var cachedRanges: List<TextColorRange> = emptyList()
    private var prefixText: String? = null
    private var prefixSize = -1f
    private var prefixTypeface: Typeface? = null
    private var prefixWidths: FloatArray = FloatArray(0)

    private data class WordColor(val word: String, val color: Int)
    private data class TextColorRange(val start: Int, val end: Int, val color: Int)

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
        val fill = Prefs.statusBarLyricsMode != "floating" && Prefs.statusBarLyricsFill && portrait
        val padX = 10f * density
        val holeW = if (fill) (Prefs.statusBarLyricsAvoidWidth * width).coerceAtMost(width * 0.9f) else 0f
        val holeLeft = if (holeW > 1f) Prefs.statusBarLyricsAvoidOffsetX * (width - holeW) else 0f
        val holeRight = (holeLeft + holeW).coerceAtMost(width.toFloat())
        val avoidActive = fill && holeW > 1f
        val usableWidth = max(40f * density, width - padX * 2f - (if (avoidActive) holeW else 0f))

        val padY = min(6f * density, height * 0.10f)
        val rowHeight = (height - padY * 2f).coerceAtLeast(1f)
        val baseSize = (Prefs.statusBarLyricsFontSize * density)
            .coerceAtMost(rowHeight)
            .coerceAtLeast(6f * density)
        textPaint.textSize = baseSize
        // 只按高度比例裁字号不够：粗体/中文字体的 ascent+descent 往往比字号本身高，
        // 留在 0.92×高度会切掉上下半截字。这里按字体真实行高再收一次。
        val initialMetrics = textPaint.fontMetrics
        val metricHeight = initialMetrics.descent - initialMetrics.ascent
        if (metricHeight > rowHeight) {
            textPaint.textSize = (baseSize * rowHeight / metricHeight).coerceAtLeast(6f * density)
        }
        var measured = textPaint.measureText(text)
        if (measured > usableWidth) {
            val shrink = (usableWidth / measured).coerceAtLeast(0.72f)
            textPaint.textSize = (textPaint.textSize * shrink).coerceAtLeast(6f * density)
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

        var x = if (avoidActive) {
            if (measured <= usableWidth) padX + (usableWidth - measured) / 2f else padX - scrollOffsetPx
        } else {
            if (measured <= usableWidth) (width - measured) / 2f else padX - scrollOffsetPx
        }
        if (avoidActive) {
            // 避开区域切成真空洞时，洞边缘必须落在字的边界上，不能把字劈成两半。
            x = snapToCharBoundary(text, x, holeLeft, measured)
        }

        val fm = textPaint.fontMetrics
        val baseline = height / 2f - (fm.ascent + fm.descent) / 2f
        textPaint.setShadowLayer(2.5f * density, 0f, 1f * density, 0x99000000.toInt())
        val baseAlpha = if (opacity > 0f) 1f else 0.92f
        val ranges = keywordRanges(text)

        if (!avoidActive) {
            paintText(canvas, text, x, baseline, sungWidth, 0f, width.toFloat(), baseAlpha, ranges)
        } else {
            paintText(canvas, text, x, baseline, sungWidth, 0f, holeLeft, baseAlpha, ranges)
            paintText(
                canvas,
                text,
                x + holeW,
                baseline,
                sungWidth,
                holeRight,
                width.toFloat(),
                baseAlpha,
                ranges,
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
        ranges: List<TextColorRange>,
    ) {
        // 横向超长滚动或避开区域裁切时，裁切边必须落在字与字之间；
        // 否则窗口边缘会留下半个字（用户看到的「字被切开」）。
        val visible = charClipBounds(text, x, clipLeft, clipRight) ?: return
        val visibleLeft = visible.first
        val visibleRight = visible.second
        val top = 0f
        val bottom = height.toFloat()
        canvas.save()
        canvas.clipRect(visibleLeft, top, visibleRight, bottom)
        textPaint.color = withAlpha(primaryColor, alpha)
        canvas.drawText(text, x, baseline, textPaint)
        val highlightRight = x + sungWidth
        if (highlightRight > visibleLeft) {
            canvas.save()
            canvas.clipRect(visibleLeft, top, min(visibleRight, highlightRight), bottom)
            textPaint.color = withAlpha(accentColor, alpha)
            canvas.drawText(text, x, baseline, textPaint)
            // AI 主题会给出 wordColors：唱到的关键词用 AI 标出来的关键色，
            // 未唱部分仍是底色，和播放页/妙控窗的规则一致。
            if (ranges.isNotEmpty()) {
                val prefix = prefixWidthsFor(text)
                for (range in ranges) {
                    if (range.end <= range.start) continue
                    textPaint.color = withAlpha(range.color, alpha)
                    val rangeX = x + prefix[range.start]
                    canvas.drawText(text, range.start, range.end, rangeX, baseline, textPaint)
                }
            }
            canvas.restore()
        }
        canvas.restore()
    }

    private fun snapToCharBoundary(text: String, x: Float, holeLeft: Float, measured: Float): Float {
        if (holeLeft <= x || holeLeft >= x + measured) return x
        val prefix = prefixWidthsFor(text)
        var best = x
        var bestDelta = Float.MAX_VALUE
        for (index in 0..text.length) {
            val candidate = holeLeft - prefix[index]
            val delta = abs(candidate - x)
            if (delta < bestDelta) {
                bestDelta = delta
                best = candidate
            }
        }
        return best
    }

    /**
     * 把外部裁切范围收进「完整字符」边界。返回的是屏幕坐标下的 [left, right]；
     * 若这个范围里一个字都放不下就返回 null。
     */
    private fun charClipBounds(text: String, x: Float, clipLeft: Float, clipRight: Float): Pair<Float, Float>? {
        if (clipRight <= clipLeft) return null
        val prefix = prefixWidthsFor(text)
        // smallest start >= clipLeft
        var lo = 0
        var hi = text.length
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (x + prefix[mid] < clipLeft) lo = mid + 1 else hi = mid
        }
        val start = lo
        // largest end <= clipRight
        var left = start
        var right = text.length
        while (left < right) {
            val mid = (left + right + 1) ushr 1
            if (x + prefix[mid] <= clipRight) left = mid else right = mid - 1
        }
        val end = left
        if (end <= start) return null
        val visibleLeft = max(clipLeft, x + prefix[start])
        val visibleRight = min(clipRight, x + prefix[end])
        if (visibleRight <= visibleLeft) return null
        return visibleLeft to visibleRight
    }

    private fun prefixWidthsFor(text: String): FloatArray {
        val size = textPaint.textSize
        val typeface = textPaint.typeface
        if (text == prefixText && size == prefixSize && typeface === prefixTypeface) {
            return prefixWidths
        }
        val widths = FloatArray(text.length + 1)
        for (index in 0..text.length) {
            widths[index] = textPaint.measureText(text, 0, index)
        }
        prefixText = text
        prefixSize = size
        prefixTypeface = typeface
        prefixWidths = widths
        return widths
    }

    private fun keywordRanges(text: String): List<TextColorRange> {
        if (keywordColors.isEmpty()) return emptyList()
        if (text == cachedRangeText && keywordRevision == cachedRangeRevision) return cachedRanges
        val found = ArrayList<TextColorRange>()
        for (entry in keywordColors) {
            val word = entry.word
            if (word.isEmpty()) continue
            var from = 0
            while (from <= text.length - word.length) {
                val start = text.indexOf(word, from, ignoreCase = true)
                if (start < 0) break
                found.add(TextColorRange(start, start + word.length, entry.color))
                from = start + max(1, word.length)
            }
        }
        cachedRangeText = text
        cachedRangeRevision = keywordRevision
        cachedRanges = found
        return found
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
        keywordRevision++
        val parsed = runCatching { JSONObject(raw.orEmpty()) }.getOrNull()
        if (parsed == null) {
            keywordColors = emptyList()
            return
        }
        val dual = parsed.optJSONObject("dual") ?: parsed
        val dark = dual.optJSONObject("dark") ?: dual
        backgroundColor = parseColor(dark.optString("backgroundColor"), backgroundColor)
        primaryColor = parseColor(dark.optString("primaryColor"), primaryColor)
        accentColor = parseColor(dark.optString("accentColor"), accentColor)
        keywordColors = parseWordColors(dark.optJSONArray("wordColors") ?: parsed.optJSONArray("wordColors"))
        textPaint.typeface = when (dark.optString("fontStyle")) {
            "serif" -> Typeface.SERIF
            "mono" -> Typeface.MONOSPACE
            else -> Typeface.DEFAULT_BOLD
        }
    }

    private fun parseWordColors(array: org.json.JSONArray?): List<WordColor> {
        if (array == null) return emptyList()
        val result = ArrayList<WordColor>()
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val word = item.optString("word").trim()
            if (word.isEmpty()) continue
            val color = runCatching { Color.parseColor(item.optString("color")) }.getOrNull() ?: continue
            result.add(WordColor(word, color))
        }
        return result
    }

    private fun parseColor(value: String?, fallback: Int): Int = runCatching {
        if (value.isNullOrBlank()) fallback else Color.parseColor(value)
    }.getOrDefault(fallback)

    private fun withAlpha(color: Int, alpha: Float): Int {
        val a = (Color.alpha(color) * alpha.coerceIn(0f, 1f)).toInt().coerceIn(0, 255)
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }
}

package com.folialite.media

import android.content.Context

/**
 * 智能动感与实时频谱的 WebView 桥数据出口。
 *
 * 拍点 / 鼓点 / 包络 / 播放位置都在进程级单例 [BeatClock] 里，频谱帧在
 * [FoliaClient] 里——它们与具体是哪一块 WebView 无关。主界面的 NativeBridge、
 * 悬浮窗 / 锁屏 / 妙控窗的 OverlayBridge 是三个不同的桥对象，但都把这几个方法
 * 转发到这里，保证每一块画面读到的是同一份数据。
 *
 * 以前只有主桥挂了这些方法，悬浮窗那块 WebView 调 `FoliaNative.beatEvents()`
 * 只能是 undefined，于是歌词样式拿不到包络、动感整个失效——表现就是「悬浮窗
 * 歌词没有动感」。把出口收拢到一处，两个桥都接上，就不会再漏。
 */
object BeatBridge {
    /** 诊断：当前曲目的节拍表是否就绪、多少拍、有没有鼓点与包络。 */
    fun status(): String = BeatClock.describe()

    /** 合并好的拍点事件表；还没加载好回 null，网页按节奏重试。 */
    fun events(): String? = BeatClock.eventsJson()

    /** 分类鼓点表（kick / snare / hat）。 */
    fun drums(): String? = BeatClock.drumsJson()

    /** 十八条语义包络（0..1000 整数）。 */
    fun envelopes(): String? = BeatClock.envelopesJson()

    /** 此刻播放位置（毫秒），没在放回 -1。 */
    fun positionMs(): Long {
        val seconds = BeatClock.positionSec()
        return if (seconds < 0) -1L else (seconds * 1000.0).toLong()
    }

    /**
     * Folia 实时频谱的一帧（12 段 + 三个标量，0..1000 整数）。
     *
     * 联动时主界面与悬浮窗各自读同一帧（40ms 内共用，见 [FoliaClient.realtimeSpectrum]），
     * 不再依赖主界面往其它 WebView 广播——那样悬浮窗只要晚一帧就会停在旧数据。
     */
    fun foliaSpectrum(context: Context): String? {
        val frame = FoliaClient.realtimeSpectrum(context) ?: return null
        fun level(value: Float): Int = (value * 1000f).toInt().coerceIn(0, 1000)
        // 段落亮度用 -1 表示「这首还没做段落分析」。不能走 level()：它会把 -1 夹成 0，
        // 网页就分不清「还没分析」和「这一段最暗」了。
        fun section(value: Float): Int = if (value < 0f) -1 else (value * 1000f).toInt().coerceIn(0, 1000)
        val out = StringBuilder(192)
        out.append("{\"bass\":").append(level(frame.bass))
        out.append(",\"mid\":").append(level(frame.mid))
        out.append(",\"treble\":").append(level(frame.treble))
        out.append(",\"rms\":").append(level(frame.rms))
        out.append(",\"beatEnvelope\":").append(level(frame.beatEnvelope))
        out.append(",\"sectionLevel\":").append(section(frame.sectionLevel))
        out.append(",\"beat\":").append(frame.beat)
        out.append(",\"playing\":").append(frame.playing)
        out.append(",\"bands\":[")
        frame.bands.forEachIndexed { index, value ->
            if (index > 0) out.append(',')
            out.append(level(value))
        }
        return out.append("]}").toString()
    }
}

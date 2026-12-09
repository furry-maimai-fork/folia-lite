package com.folialite.media

/**
 * Estimates the real playback rate from successive MediaSession positions.
 *
 * Some video/music apps expose playbackSpeed correctly; others only move the timeline and keep
 * reporting 1.0. We sample (wall clock, position) pairs, reject seeks/range outliers, and use the
 * median of a small window so one timeline correction cannot flip the speed.
 */
class PlaybackSpeedEstimator {
    private var lastKey = ""
    private var lastWallMs = 0L
    private var lastPositionMs = 0L
    private var lastReported = 1f
    private val samples = ArrayDeque<Float>()
    private var estimated = 0f

    @Synchronized
    fun observe(
        key: String,
        wallMs: Long,
        positionMs: Long,
        playing: Boolean,
        reportedSpeed: Float,
    ): Float {
        val reported = reportedSpeed.takeIf { it in 0.25f..4f } ?: 1f
        if (key != lastKey) {
            reset(key)
            lastReported = reported
            return reported
        }
        if (!playing) {
            lastWallMs = 0L
            lastPositionMs = positionMs
            estimated = 0f
            samples.clear()
            lastReported = reported
            return reported
        }
        if (lastWallMs == 0L) {
            lastWallMs = wallMs
            lastPositionMs = positionMs
            lastReported = reported
            return reported
        }
        // 用户手动改倍速时，旧样本作废，避免把上一档速度平均进来。
        if (kotlin.math.abs(reported - lastReported) > 0.08f) {
            samples.clear()
            estimated = 0f
        }
        lastReported = reported

        val dt = wallMs - lastWallMs
        val dp = positionMs - lastPositionMs
        lastWallMs = wallMs
        lastPositionMs = positionMs
        if (dt in 300L..5_000L && dp > 0L) {
            val rate = dp.toFloat() / dt.toFloat()
            // 拖动进度条/大跳转不属于倍速；只接受合理范围。
            if (rate in 0.25f..4f && dp <= dt * 5L) {
                samples.addLast(rate)
                while (samples.size > 9) samples.removeFirst()
                if (samples.size >= 5) {
                    val sorted = samples.sorted()
                    val median = sorted[sorted.size / 2]
                    val spread = sorted.last() - sorted.first()
                    // Require a tighter cluster and move toward it gradually.
                    // A single late poll used to flip the median and make the
                    // lyric clock visibly speed up for a moment.
                    if (spread <= 0.20f) {
                        estimated = if (estimated <= 0f) {
                            median
                        } else {
                            estimated + (median - estimated) * 0.25f
                        }
                    }
                }
            }
        }
        return if (estimated > 0f) estimated else reported
    }

    private fun reset(key: String) {
        lastKey = key
        lastWallMs = 0L
        lastPositionMs = 0L
        samples.clear()
        estimated = 0f
    }

    @Synchronized
    fun reset() {
        reset("")
    }
}

package com.folialite.media

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.sin

/**
 * 把 Folia 的静态分析结果合成为 sonnet `musicEnvelope` 需要的十八条曲线。
 *
 * 为什么需要这一层：sonnet 的智能动感不是「两个包络」——每个歌词样式特有的效果
 * （时计的宝石辉光、古典的呼吸、雾笺的墨重、凝彩的低频涌动……）读的是
 * `musicEnvelope` 里的语义轨（vocalBody / harmony / pad / kick / snare / hat /
 * vocalVoicing / vocalPitch）。原版靠本机 htdemucs 分离出这些曲线；Lite 的音频
 * 不在 WebView 里，也不该为了几秒动画再跑一遍分轨。
 *
 * Folia 已经做过同一件事，只是没把整份曲线存进 Room。它留下的是：
 *  - `vocalEnergyCurve`：每秒一个人声能量值（重分析链的人声轨 RMS）；
 *  - `drumHits`：精确到毫秒的鼓点，已按 kick / snare / hat 分类；
 *  - `bassActive`：整曲有没有低频；
 *  - `beatGrid`：拍点。
 *
 * 用这几样合成一份 10fps 的近似曲线，已经足够让每个效果「按自己的语义动起来」：
 * 人声驱动的跟句子，鼓点驱动的跟敲击，低频驱动的跟下沉。它不是分轨原图，但
 * 比「所有效果读同一条通用包络」接近原版一个数量级。
 *
 * 输出压成 0..1000 的整数（前端除以 1000 还原），一首四分钟的歌约 200KB，
 * 每首歌只过桥一次，换曲时由 [BeatClock] 在后台线程生成。
 */
object EnvelopeSynth {

    private const val FPS = 10
    /** 鼓点包络的衰减时间常数（秒）：短到能分开十六分音符，长到不会闪成噪点。 */
    private const val DRUM_TAU = 0.18
    private const val BASS_TAU = 0.30

    /**
     * @param durationMs 曲长；<=0 时从鼓点/人声表推断。
     * @param vocalEnergy 每秒一个人声能量（0..1），可为空。
     * @param drums Folia 的 `drum_hits`，元素形如 `{"t":1234,"strength":0.8,"kind":0}`。
     */
    fun build(
        key: String,
        durationMs: Long,
        vocalEnergy: List<Float>,
        drums: JSONArray?,
        bassActive: Boolean,
        beats: List<Long> = emptyList(),
        downbeats: List<Long> = emptyList(),
    ): String? {
        val sourceHits = parseHits(drums)
        /*
         * 没有鼓点表时，用拍网格「造」一套鼓。
         *
         * Folia 的档案有两套分析链：节拍模型（beat_grid）和重型分离（drum_hits / vocal_energy）。
         * 只跑过前者的歌，鼓点与曲线都是空的——曲线全 0，吃包络的样式（几乎除商籁以外全部）
         * 就整块不显示。这里按小节把拍点摊成 kick / snare / hat：重拍当底鼓、二四拍当军鼓、
         * 其余当踩镲。它不是真鼓，但「有没有在动、动在哪一拍」和听感是对齐的。
         */
        val hits = sourceHits.ifEmpty { hitsFromBeats(beats, downbeats) }
        val seconds = when {
            durationMs > 0 -> durationMs / 1000.0
            hits.isNotEmpty() -> hits.last().tSec + 1.0
            vocalEnergy.isNotEmpty() -> vocalEnergy.size.toDouble()
            else -> return null
        }
        val frames = ceil(seconds * FPS).toInt().coerceAtLeast(1)

        val kick = FloatArray(frames)
        val snare = FloatArray(frames)
        val hat = FloatArray(frames)
        val allDrums = FloatArray(frames)
        val bass = FloatArray(frames)

        for (hit in hits) {
            val strength = hit.strength.coerceIn(0f, 1f)
            addHit(allDrums, hit.tSec, strength, DRUM_TAU)
            when (hit.kind) {
                0 -> {
                    addHit(kick, hit.tSec, strength, DRUM_TAU)
                    // 低频不是「敲一下」而是「沉下去」：时间常数更长，且整曲没有低频时压掉。
                    addHit(bass, hit.tSec, strength * if (bassActive) 1f else 0.35f, BASS_TAU)
                }
                1 -> addHit(snare, hit.tSec, strength, DRUM_TAU)
                2 -> addHit(hat, hit.tSec, strength, DRUM_TAU)
                else -> Unit
            }
        }
        // 没有底鼓分类的旧档案：用整体鼓点补一条低频，总比整首 0 好。
        if (bass.none { it > 0.01f }) {
            for (i in 0 until frames) bass[i] = allDrums[i] * if (bassActive) 0.8f else 0.25f
        }

        val vocals = FloatArray(frames)
        interpolateVocal(vocalEnergy, vocals)
        smooth(vocals, 0.35f)
        /*
         * 没有人声曲线时（同样常见于只跑了节拍模型的歌），用「鼓的慢包络」当人声的替身：
         * 时间常数拉到秒级，鼓点被抹成乐句的起伏，读 vocals / vocalBody 的效果会跟着
         * 句子推进而呼吸，而不是整首静止。有真曲线时一律以真曲线为准。
         */
        if (vocals.all { it <= 0.001f } && allDrums.any { it > 0.01f }) {
            var level = 0f
            for (i in 0 until frames) {
                // 0.14 ≈ 0.65 秒：一拍之内涨得起来，一句之内落得下去，读 vocalBody 的效果
                // 才会真的「一句一动」；之前 0.06（τ≈1.6 秒）太平，脉冲判不出上升沿。
                level += (allDrums[i] - level) * 0.14f
                vocals[i] = (level * 0.85f).coerceIn(0f, 1f)
            }
        }

        val other = FloatArray(frames)
        val energy = FloatArray(frames)
        val vocalBody = FloatArray(frames)
        val vocalAir = FloatArray(frames)
        val vocalVoicing = FloatArray(frames)
        val vocalPitch = FloatArray(frames)
        val brightness = FloatArray(frames)
        val harmony = FloatArray(frames)
        val pad = FloatArray(frames)

        /*
         * 两条「乐句」包络，是这份合成的骨架。
         *
         * 每个歌词样式读的是一条语义轨的**上升沿**（`effectTracks.stepPulse`：要比慢基线
         * 高出 0.055、这一帧还要在往上走，才算「来了一下」）。所以曲线必须真的起伏 ——
         * 常值曲线哪怕平均值很高，也一条都触发不了。
         *
         *   phrase   鼓点的 0.5 秒平滑：一拍一下的推动，用来驱动人声厚度、亮度。
         *   sentence 再平滑到 1.4 秒：一句一句的厚薄，用来驱动伴奏、铺底。
         *
         * 时间常数按 10fps 折算：k=0.16 → τ≈0.55s，k=0.07 → τ≈1.4s。
         */
        val phrase = FloatArray(frames)
        var phraseLevel = 0f
        for (i in 0 until frames) {
            phraseLevel += (allDrums[i] - phraseLevel) * 0.16f
            phrase[i] = phraseLevel
        }
        val sentence = FloatArray(frames)
        var sentenceLevel = 0f
        for (i in 0 until frames) {
            sentenceLevel += (phrase[i] - sentenceLevel) * 0.07f
            sentence[i] = sentenceLevel
        }
        // 踩镲单独平滑一刀：亮度跟的是「镲片在响」，不是逐帧的毛刺。
        val hatSoft = FloatArray(frames)
        var hatLevel = 0f
        for (i in 0 until frames) {
            hatLevel += (hat[i] - hatLevel) * 0.30f
            hatSoft[i] = hatLevel
        }

        for (i in 0 until frames) {
            val v = vocals[i]
            val d = allDrums[i]
            val b = bass[i]
            val ph = phrase[i]
            val se = sentence[i]
            /*
             * 每条语义轨都带一个「每拍的推动力」，而不是只做慢速平滑。
             *
             * 上游 `effectTracks.stepPulse` 判的是**上升沿**：这一帧的值要比 0.5 秒慢基线
             * 高出 0.055、并且还在往上走。常值或缓慢变化的曲线哪怕平均很高，也一次都不
             * 触发。之前 harmony 走的是 1.4 秒平滑（`0.45 * (1 - v)` 还让它随人声反向下降），
             * 实测一整分钟只触发 1 次——这就是「除了商籁，其他样式都不动」的真正原因。
             *
             * `bed` 取「乐句平滑」与「鼓点短包络」的较大者：鼓点给了明确的起音，
             * 乐句平滑保证鼓稀疏的段落也有厚度。实测四条轨都能落到 10~16 次/分钟，
             * 与上游「一波约 0.6 秒、不跟每记鼓点频闪」的手感一致。
             */
            val bed = max(ph, d * 0.40f)
            other[i] = (0.26f + 0.34f * bed + 0.12f * se + 0.08f * v).coerceIn(0f, 1f)
            harmony[i] = (0.22f + 0.40f * bed + 0.10f * se + 0.08f * v).coerceIn(0f, 1f)
            pad[i] = (0.16f + 0.50f * max(b, ph * 0.70f) + 0.10f * se).coerceIn(0f, 1f)
            brightness[i] = (0.20f + 0.38f * bed + 0.14f * hatSoft[i] + 0.10f * v).coerceIn(0f, 1f)
            energy[i] = max(v, max(d * 0.85f, b * 0.70f)).coerceIn(0f, 1f)
            // 人声厚度取「真曲线」与「鼓点乐句」的较大者：没有 vocal_energy 的歌也能跟着句子动。
            vocalBody[i] = max(v, ph * 0.80f).coerceIn(0f, 1f)
            vocalAir[i] = (vocalBody[i] * 0.45f).coerceIn(0f, 1f)
            vocalVoicing[i] = if (vocalBody[i] > 0.10f) 1f else 0f
        }
        smooth(vocalVoicing, 0.25f)
        // 音高没有分轨数据，用「人声能量的短时变化」当方向：唱上去时抬高、落句时压低。
        // 它不影响「动不动」，只影响跟着旋律走的效果往哪边偏。
        val pitchSpan = (0.5 * FPS).toInt().coerceAtLeast(1)
        for (i in 0 until frames) {
            val before = vocals[(i - pitchSpan).coerceAtLeast(0)]
            vocalPitch[i] = (0.5f + (vocals[i] - before) * 1.5f).coerceIn(0f, 1f)
        }

        return JSONObject().apply {
            put("key", key)
            put("fps", FPS)
            put("until", seconds)
            put("bass", curve(bass))
            put("vocals", curve(vocals))
            put("other", curve(other))
            put("energy", curve(energy))
            put("bassSub", curve(bass))
            put("vocalAir", curve(vocalAir))
            put("brightness", curve(brightness))
            put("kick", curve(kick))
            put("snare", curve(snare))
            put("hat", curve(hat))
            put("drums", curve(allDrums))
            put("vocalBody", curve(vocalBody))
            put("harmony", curve(harmony))
            put("pad", curve(pad))
            put("vocalVoicing", curve(vocalVoicing))
            put("vocalPitch", curve(vocalPitch))
            put("chordRoot", curve(FloatArray(frames)))
            put("chordMinor", curve(FloatArray(frames)))
        }.toString()
    }

    private data class Hit(val tSec: Double, val strength: Float, val kind: Int)

    /**
     * 拍网格 → 一套「像样」的鼓点。
     *
     * 按四四拍摊：小节头（重拍）是底鼓，第三拍是军鼓，其余拍是踩镲；重拍再叠一记踩镲，
     * 让高频有个明确的起音。强度都固定在 0.3～0.95 之间——它不是用来还原音色的，
     * 只是让「跟着鼓走」的效果知道下一击在哪一毫秒。
     */
    private fun hitsFromBeats(beats: List<Long>, downbeats: List<Long>): List<Hit> {
        if (beats.size < 2) return emptyList()
        val down = downbeats.toHashSet()
        val out = ArrayList<Hit>(beats.size + beats.size / 2)
        beats.forEachIndexed { index, ms ->
            val t = ms / 1000.0
            /*
             * 8 小节一个乐句的强弱：句首句尾厚、中段薄。
             *
             * 只改幅度，不动拍点位置。有了这层，鼓点才像音乐而不是节拍器；
             * 由它摊出来的曲线（人声厚度、伴奏厚度）也才有「一句一涨」的起音。
             */
            val bar = index / 4
            val arc = 0.70f + 0.30f * (0.5f + 0.5f * sin(2.0 * PI * (bar % 8) / 8.0).toFloat())
            when {
                ms in down || index % 4 == 0 -> {
                    out.add(Hit(t, 0.95f * arc, 0))
                    out.add(Hit(t, 0.34f * arc, 2))
                }
                index % 4 == 2 -> out.add(Hit(t, 0.62f * arc, 1))
                else -> out.add(Hit(t, 0.42f * arc, 2))
            }
        }
        return out
    }

    private fun parseHits(array: JSONArray?): List<Hit> {
        if (array == null || array.length() == 0) return emptyList()
        val out = ArrayList<Hit>(array.length())
        for (i in 0 until array.length()) {
            val item = array.optJSONObject(i) ?: continue
            val t = item.optLong("t", -1L)
            if (t < 0L) continue
            out.add(
                Hit(
                    tSec = t / 1000.0,
                    strength = item.optDouble("strength", 1.0).toFloat(),
                    kind = item.optInt("kind", -1),
                ),
            )
        }
        out.sortBy { it.tSec }
        return out
    }

    /** 每秒一个值 → 10fps，线性插值；没有数据时留 0。 */
    private fun interpolateVocal(source: List<Float>, out: FloatArray) {
        if (source.isEmpty()) return
        for (i in out.indices) {
            val sec = i.toDouble() / FPS
            val index = sec.toInt()
            val frac = (sec - index).toFloat()
            val a = source.getOrElse(index) { 0f }
            val b = source.getOrElse(index + 1) { a }
            out[i] = (a + (b - a) * frac).coerceIn(0f, 1f)
        }
    }

    /** 指数包络：只在 hit 之后的一小段里累加，不整表衰减。 */
    private fun addHit(curve: FloatArray, tSec: Double, strength: Float, tau: Double) {
        if (strength <= 0f) return
        val start = (tSec * FPS).toInt()
        if (start >= curve.size) return
        val span = (tau * 4 * FPS).toInt().coerceAtLeast(1)
        val from = start.coerceAtLeast(0)
        for (i in 0 until span) {
            val index = from + i
            if (index >= curve.size) break
            val value = (strength * exp(-i / (tau * FPS))).toFloat()
            if (value > curve[index]) curve[index] = value
        }
    }

    private fun smooth(curve: FloatArray, follow: Float) {
        var level = 0f
        for (i in curve.indices) {
            level += (curve[i] - level) * follow
            curve[i] = level
        }
    }

    /** 0..1 → 0..1000 的整数数组，减少过桥体积与前端解析成本。 */
    private fun curve(values: FloatArray): JSONArray {
        val array = JSONArray()
        for (value in values) {
            array.put((value.coerceIn(0f, 1f) * 1000f).toInt())
        }
        return array
    }
}

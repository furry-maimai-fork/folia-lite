package com.folialite.lyrics

import org.json.JSONArray
import org.json.JSONObject

// lyrics/LyricFilter.kt
// 歌词过滤落在原生：网页（播放页、悬浮窗、锁屏、联动）读的都是 LyricRepo 这一份
// 已经过滤过的文档，所以规则只需要在一处保存、由原生广播版本号。
//
// 规则来自网页的设置（useLyricSettingsStore），通过 bridge.setLyricFilter 传进来：
// {
//   "rules": [{ "shape": "starts|contains|whole|ends", "words": "作词\n作曲", "on": true }],
//   "staffPolicy": "always|smart|hide",
//   "staffMinDwellSeconds": 1.5,
//   "staffAbsorbMode": "off|before|both",
//   "staffPattern": ""
// }

/** 一行歌词匹配一条规则：shape 决定词和行文本怎么比。 */
data class LyricFilterRule(
    val shape: String,
    val words: List<String>,
    val on: Boolean,
)

data class LyricFilterSettings(
    val rules: List<LyricFilterRule> = emptyList(),
    val staffPolicy: String = "smart",
    val staffMinDwellSeconds: Double = 1.5,
    val staffAbsorbMode: String = "off",
    val staffPattern: String = "",
) {
    val isEmpty: Boolean get() = rules.none { it.on && it.words.isNotEmpty() } && staffPolicy == "keep"
}

object LyricFilter {
    /** 内置的制作人员关键词（和上游 staffCredits 的常见词表对齐）。 */
    private val STAFF_KEYS = listOf(
        "作词", "作曲", "编曲", "制作人", "监制", "混音", "母带", "录音", "和声", "配唱",
        "吉他", "贝斯", "鼓", "键盘", "弦乐", "合声", "统筹", "企划", "出品", "发行",
        "词", "曲", "Lyrics", "Composer", "Arranger", "Producer", "Mix", "Master", "Recorded",
    )

    fun parse(json: String?): LyricFilterSettings {
        if (json.isNullOrBlank()) return LyricFilterSettings()
        return runCatching {
            val root = JSONObject(json)
            val rules = ArrayList<LyricFilterRule>()
            val array = root.optJSONArray("rules") ?: JSONArray()
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                val words = item.optString("words")
                    .split('\n')
                    .map { it.trim() }
                    .filter { it.isNotEmpty() }
                if (words.isEmpty()) continue
                rules.add(
                    LyricFilterRule(
                        shape = item.optString("shape", "contains"),
                        words = words,
                        on = item.optBoolean("on", true),
                    ),
                )
            }
            LyricFilterSettings(
                rules = rules,
                staffPolicy = root.optString("staffPolicy", "smart"),
                staffMinDwellSeconds = root.optDouble("staffMinDwellSeconds", 1.5).coerceIn(0.6, 4.0),
                staffAbsorbMode = root.optString("staffAbsorbMode", "off"),
                staffPattern = root.optString("staffPattern", ""),
            )
        }.getOrDefault(LyricFilterSettings())
    }

    /** 过滤整份文档；没有规则时原样返回（保证 identity 不变，缓存与比较都不受影响）。 */
    fun apply(doc: LyricDoc, settings: LyricFilterSettings): LyricDoc {
        if (settings.isEmpty) return doc
        var lines = doc.lines
        lines = dropRuleLines(lines, settings.rules)
        lines = applyStaffPolicy(lines, settings)
        if (lines.size == doc.lines.size) return doc
        return doc.copy(lines = lines)
    }

    private fun dropRuleLines(lines: List<LyricLine>, rules: List<LyricFilterRule>): List<LyricLine> {
        val active = rules.filter { it.on && it.words.isNotEmpty() }
        if (active.isEmpty()) return lines
        return lines.filterNot { line -> active.any { rule -> matches(rule, line.text) } }
    }

    private fun matches(rule: LyricFilterRule, text: String): Boolean {
        val raw = text.trim()
        if (raw.isEmpty()) return false
        return rule.words.any { word ->
            when (rule.shape) {
                "starts" -> raw.startsWith(word)
                "ends" -> raw.endsWith(word)
                "whole" -> raw == word
                else -> raw.contains(word)
            }
        }
    }

    /** 开头那一段制作人员信息：always 保留、hide 删掉、smart 看前奏够不够放。 */
    private fun applyStaffPolicy(lines: List<LyricLine>, settings: LyricFilterSettings): List<LyricLine> {
        // keep：开头这段制作人员信息始终保留（上游的值就是 keep，不是 always）。
        if (settings.staffPolicy == "keep") return lines
        if (lines.isEmpty()) return lines
        val pattern = runCatching {
            if (settings.staffPattern.isBlank()) null else Regex(settings.staffPattern)
        }.getOrNull()
        val isStaff = { text: String ->
            val raw = text.trim()
            raw.isNotEmpty() && (
                (pattern?.containsMatchIn(raw) == true) ||
                    STAFF_KEYS.any { key -> raw.startsWith(key) || raw.contains("$key：") || raw.contains("$key:") }
                )
        }
        var end = 0
        while (end < lines.size && isStaff(lines[end].text)) end += 1
        if (end == 0) return lines
        // 吸收相邻行：把紧跟其后、还没进入正片的那几行一起算进块里。
        if (settings.staffAbsorbMode != "off") {
            val limit = if (settings.staffAbsorbMode == "both") 2 else 1
            var extra = 0
            while (end + extra < lines.size - 1 && extra < limit) extra += 1
            end += extra
        }
        // 整首都是署名信息（纯音乐 / 只有制作人员表的歌词）：后面没有正文可量“前奏”。
        // 上游这时直接保留；hide 仍然整块隐藏。以前 lines[end] 越界，一放纯音乐就崩。
        if (end >= lines.size) {
            return if (settings.staffPolicy == "hide") emptyList() else lines
        }
        val windowSeconds = (lines[end].startMs - lines[0].startMs) / 1000.0
        val needed = settings.staffMinDwellSeconds * end
        val keep = settings.staffPolicy != "hide" && windowSeconds >= needed
        return if (keep) lines else lines.drop(end)
    }
}

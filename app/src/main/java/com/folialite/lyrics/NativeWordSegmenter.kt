package com.folialite.lyrics

import android.content.Context
import android.icu.text.BreakIterator
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.max

/**
 * 原生版 icu-folia 拆词：把基座的 jieba 词典/HMM + BudouX 日语 + 后处理规则搬进 Kotlin，
 * 词典等数据打包在 assets/icu_folia。这样 WebView 被后台冻结时，拆词和 Live Update
 * 通知仍能由原生进程独立完成，不再退回整行。
 */
object NativeWordSegmenter {
    private const val TAG = "NativeWordSegmenter"
    private const val ASSET_DIR = "icu_folia"
    private const val MAX_HMM_WORD_LENGTH = 2
    private val engine = AtomicReference<Engine?>(null)

    @Synchronized
    fun ensureLoaded(context: Context): Boolean {
        if (engine.get() != null) return true
        return try {
            engine.set(Engine(context.applicationContext))
            true
        } catch (error: Throwable) {
            Log.w(TAG, "icu-folia assets failed to load", error)
            false
        }
    }

    fun isReady(): Boolean = engine.get() != null

    /** 按 icu-folia 的顺序切一行；未加载时退回 Android ICU，仍保证覆盖整行且不丢字。 */
    fun segment(text: String): List<String> {
        if (text.isEmpty()) return emptyList()
        val loaded = engine.get()
        if (loaded == null) return icuOnlyFallback(text)
        return runCatching { loaded.segment(text) }.getOrElse {
            Log.w(TAG, "segment failed; falling back to ICU", it)
            icuOnlyFallback(text)
        }
    }

    /** 非汉字/日文部分只需要 ICU 词边界时也走这里（也用于加载失败兜底）。 */
    fun icuWordPieces(text: String): List<String> {
        if (text.isEmpty()) return emptyList()
        val iterator = BreakIterator.getWordInstance(Locale.getDefault())
        iterator.setText(text)
        val pieces = ArrayList<String>()
        var start = iterator.first()
        var end = iterator.next()
        while (end != BreakIterator.DONE) {
            if (end > start) pieces.add(text.substring(start, end))
            start = end
            end = iterator.next()
        }
        if (start < text.length) pieces.add(text.substring(start))
        return pieces
    }

    private fun icuOnlyFallback(text: String): List<String> {
        val pieces = icuWordPieces(text)
        return if (pieces.joinToString("") == text) pieces else listOf(text)
    }

    private data class Piece(val text: String, val matched: Boolean)

    private class Engine(context: Context) {
        private val assets = context.assets
        private val words: String
        private val starts: IntArray
        private val count: Int
        private val freqs: IntArray
        private var total: Long
        private var logTotal: Double
        private val added = HashMap<String, Int>()
        private val addedPrefixes = HashSet<String>()
        private val addedFirstCodes = HashSet<Int>()

        private val start = DoubleArray(4)
        private val trans = Array(4) { DoubleArray(4) { MIN_FLOAT } }
        private val emit = Array(4) { HashMap<Int, Double>() }
        private val t2s = HashMap<Char, Char>()

        private val budouxGroups: Array<HashMap<String, Double>>
        private val budouxBaseScore: Double

        init {
            val encoded = assets.open("$ASSET_DIR/dict_words.b64").use { it.readBytes() }
            val raw = String(java.util.Base64.getMimeDecoder().decode(encoded), Charsets.UTF_8)
            words = raw
            var wordCount = if (raw.isNotEmpty()) 1 else 0
            for (char in raw) if (char == '\n') wordCount += 1
            count = wordCount
            starts = IntArray(count + 1)
            var at = 0
            for (index in raw.indices) {
                if (raw[index] == '\n' && at < count) {
                    at += 1
                    starts[at] = index + 1
                }
            }
            starts[0] = 0
            starts[count] = raw.length + 1

            val freqBytes = assets.open("$ASSET_DIR/dict_freqs.bin").use { it.readBytes() }
            freqs = IntArray(count)
            var cursor = 0
            for (index in 0 until count) {
                var value = 0
                var scale = 1
                while (true) {
                    val byte = freqBytes[cursor++].toInt() and 0xff
                    value += (byte and 0x7f) * scale
                    if (byte < 0x80) break
                    scale *= 0x80
                }
                freqs[index] = value
            }
            total = assets.open("$ASSET_DIR/dict_total.txt").bufferedReader().use { it.readText() }.trim().toLong()
            logTotal = Math.log(total.toDouble())

            val hmmText = assets.open("$ASSET_DIR/hmm.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
            val hmm = JSONObject(hmmText)
            val startObject = hmm.getJSONObject("start")
            val transObject = hmm.getJSONObject("trans")
            val emitObject = hmm.getJSONObject("emit")
            for (state in STATES.indices) {
                val name = STATES[state]
                start[state] = startObject.getDouble(name)
                val row = transObject.optJSONObject(name)
                for (to in STATES.indices) {
                    trans[state][to] = row?.optDouble(STATES[to], MIN_FLOAT) ?: MIN_FLOAT
                }
                val entry = emitObject.getJSONObject(name)
                val chars = entry.getString("chars")
                val logBytes = Base64.decode(entry.getString("logs"), Base64.DEFAULT)
                val buffer = ByteBuffer.wrap(logBytes).order(ByteOrder.LITTLE_ENDIAN)
                var codePointIndex = 0
                for (codePoint in chars.codePoints().toArray()) {
                    emit[state][codePoint] = buffer.getDouble(codePointIndex * 8)
                    codePointIndex += 1
                }
            }
            val pairs = hmm.optString("t2s", "")
            var pairIndex = 0
            while (pairIndex + 1 < pairs.length) {
                t2s[pairs[pairIndex]] = pairs[pairIndex + 1]
                pairIndex += 2
            }

            val budouxText = assets.open("$ASSET_DIR/budoux_ja.json").bufferedReader(Charsets.UTF_8).use { it.readText() }
            val budoux = JSONObject(budouxText)
            budouxGroups = Array(BUDOUX_KEYS.size) { HashMap<String, Double>() }
            var sum = 0.0
            for (groupIndex in BUDOUX_KEYS.indices) {
                val group = budoux.optJSONObject(BUDOUX_KEYS[groupIndex]) ?: continue
                val keys = group.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val value = group.getDouble(key)
                    budouxGroups[groupIndex][key] = value
                    sum += value
                }
            }
            budouxBaseScore = -0.5 * sum

            // 与 icu-folia engines.ts 的加载顺序一致。
            CHINESE_EXTRA_WORDS.forEach { addWord(it) }
            addWord("的话", 1)
        }

        fun segment(text: String): List<String> {
            if (text.isEmpty()) return emptyList()
            val pieces = icuWordPieces(text)
            val out = ArrayList<String>()
            var index = 0
            while (index < pieces.size) {
                if (!isCjPiece(pieces[index])) {
                    out.add(pieces[index])
                    index += 1
                    continue
                }
                val runPieces = ArrayList<String>()
                while (index < pieces.size && isCjPiece(pieces[index])) {
                    runPieces.add(pieces[index])
                    index += 1
                }
                val run = runPieces.joinToString("")
                out.addAll(cutCjRun(run, runPieces))
            }
            return joinHyphenatedWords(out)
        }

        private fun cutCjRun(run: String, icuPieces: List<String>): List<String> {
            if (containsKana(run)) {
                val bunsetsu = parseJapanese(run)
                return if (rebuilds(bunsetsu, run)) bunsetsu else icuPieces
            }
            val cut = cutChinese(run)
            return if (rebuilds(cut, run)) attachTrailingParticles(cut) else icuPieces
        }

        private fun cutChinese(text: String): List<String> {
            val simplified = simplify(text)
            val words = cutJieba(simplified, true)
            val result = ArrayList<String>(words.size)
            var cursor = 0
            for (word in words) {
                val end = (cursor + word.length).coerceAtMost(text.length)
                if (cursor >= text.length) break
                result.add(text.substring(cursor, end))
                cursor = end
            }
            if (cursor < text.length) {
                // 数据异常时也保证不丢原文字符。
                return listOf(text)
            }
            return result
        }

        private fun simplify(text: String): String {
            if (t2s.isEmpty()) return text
            var changed = false
            val chars = CharArray(text.length)
            for (index in text.indices) {
                val mapped = t2s[text[index]]
                chars[index] = mapped ?: text[index]
                if (mapped != null) changed = true
            }
            return if (changed) String(chars) else text
        }

        private fun attachTrailingParticles(words: List<String>): List<String> {
            val out = ArrayList<String>(words.size)
            for (word in words) {
                val host = out.lastOrNull()
                val isParticle = word.length == 1 && word[0] in CHINESE_TRAILING_PARTICLES
                val hostBlocked = host != null && host.length == 1 && host[0] in CHINESE_NON_HOSTS
                if (host != null && isParticle && !hostBlocked) {
                    out[out.size - 1] = host + word
                } else {
                    out.add(word)
                }
            }
            return out
        }

        // ---- jieba port --------------------------------------------------------------

        private fun compareAt(index: Int, text: String, from: Int, to: Int): Int {
            val wordStart = starts[index]
            val wordLength = starts[index + 1] - 1 - wordStart
            val keyLength = to - from
            val shared = minOf(wordLength, keyLength)
            for (offset in 0 until shared) {
                val diff = words[wordStart + offset].code - text[from + offset].code
                if (diff != 0) return diff
            }
            return wordLength - keyLength
        }

        private fun lowerBound(text: String, from: Int, to: Int): Int {
            var low = 0
            var high = count
            while (low < high) {
                val mid = (low + high) ushr 1
                if (compareAt(mid, text, from, to) < 0) low = mid + 1 else high = mid
            }
            return low
        }

        private fun freqAt(text: String, from: Int, to: Int): Int {
            if (from >= text.length || to <= from) return 0
            if (addedFirstCodes.contains(text[from].code)) {
                added[text.substring(from, to)]?.let { return it }
            }
            val index = lowerBound(text, from, to)
            return if (index < count && compareAt(index, text, from, to) == 0) freqs[index] else 0
        }

        private fun isPrefixAt(text: String, from: Int, to: Int): Boolean {
            if (from >= text.length || to <= from) return false
            if (addedFirstCodes.contains(text[from].code) && addedPrefixes.contains(text.substring(from, to))) return true
            val index = lowerBound(text, from, to)
            if (index >= count) return false
            val wordStart = starts[index]
            if (starts[index + 1] - 1 - wordStart < to - from) return false
            for (offset in 0 until to - from) {
                if (words[wordStart + offset] != text[from + offset]) return false
            }
            return true
        }

        private fun freqOf(word: String): Int = freqAt(word, 0, word.length)

        private fun viterbi(chars: IntArray): IntArray {
            val n = chars.size
            val probs = DoubleArray(n * 4)
            val back = IntArray(n * 4) { -1 }
            for (state in STATES.indices) {
                probs[state] = start[state] + (emit[state][chars[0]] ?: MIN_FLOAT)
            }
            for (t in 1 until n) {
                for (state in STATES.indices) {
                    val emitProb = emit[state][chars[t]] ?: MIN_FLOAT
                    var best = Double.NEGATIVE_INFINITY
                    var bestPrev = -1
                    for (prev in PREV_STATES[state]) {
                        val prob = probs[(t - 1) * 4 + prev] + trans[prev][state] + emitProb
                        if (prob > best || (prob == best && prev > bestPrev)) {
                            best = prob
                            bestPrev = prev
                        }
                    }
                    probs[t * 4 + state] = best
                    back[t * 4 + state] = bestPrev
                }
            }
            val lastE = probs[(n - 1) * 4 + E]
            val lastS = probs[(n - 1) * 4 + S]
            var state = if (lastS >= lastE) S else E
            val labels = IntArray(n)
            for (t in n - 1 downTo 0) {
                labels[t] = state
                state = back[t * 4 + state]
                if (state < 0 && t > 0) break
            }
            return labels
        }

        private fun cutHmm(text: String, out: MutableList<String>) {
            for (block in splitCodePointRuns(text, ::isHanHmm)) {
                if (!block.matched) {
                    out.addAll(splitHmmSkip(block.text))
                    continue
                }
                val chars = block.text.codePoints().toArray()
                val labels = viterbi(chars)
                val words = ArrayList<String>()
                var begin = 0
                var next = 0
                for (index in labels.indices) {
                    when (labels[index]) {
                        B -> begin = index
                        E -> {
                            words.add(String(chars, begin, index + 1 - begin))
                            next = index + 1
                        }
                        S -> {
                            words.add(String(Character.toChars(chars[index])))
                            next = index + 1
                        }
                    }
                }
                if (next < chars.size) words.add(String(chars, next, chars.size - next))
                for (word in words) {
                    if (word.codePointCount(0, word.length) > MAX_HMM_WORD_LENGTH) {
                        var offset = 0
                        while (offset < word.length) {
                            val cp = word.codePointAt(offset)
                            out.add(String(Character.toChars(cp)))
                            offset += Character.charCount(cp)
                        }
                    } else {
                        out.add(word)
                    }
                }
            }
        }

        private fun route(text: String, bounds: IntArray): IntArray {
            val n = bounds.size - 1
            val best = DoubleArray(n + 1)
            val nextIndex = IntArray(n + 1)
            for (index in n - 1 downTo 0) {
                var bestProb = Double.NEGATIVE_INFINITY
                var bestEnd = index
                var end = index
                var found = false
                while (end < n && isPrefixAt(text, bounds[index], bounds[end + 1])) {
                    val freq = freqAt(text, bounds[index], bounds[end + 1])
                    if (freq > 0) {
                        found = true
                        val prob = Math.log(freq.toDouble()) - logTotal + best[end + 1]
                        if (prob >= bestProb) {
                            bestProb = prob
                            bestEnd = end
                        }
                    }
                    end += 1
                }
                if (!found) {
                    bestProb = Math.log(1.0) - logTotal + best[index + 1]
                    bestEnd = index
                }
                best[index] = bestProb
                nextIndex[index] = bestEnd + 1
            }
            return nextIndex
        }

        private fun cutBlock(text: String, hmm: Boolean, out: MutableList<String>) {
            val n = text.codePointCount(0, text.length)
            val bounds = IntArray(n + 1)
            var offset = 0
            for (index in 0 until n) {
                offset += Character.charCount(text.codePointAt(offset))
                bounds[index + 1] = offset
            }
            val nextIndex = route(text, bounds)
            var buffer = ArrayList<String>()
            fun flush() {
                if (buffer.size == 1) {
                    out.add(buffer[0])
                } else if (buffer.size > 1) {
                    val run = buffer.joinToString("")
                    if (freqOf(run) == 0) cutHmm(run, out) else out.addAll(buffer)
                }
                buffer = ArrayList()
            }
            var latin = StringBuilder()
            var index = 0
            while (index < n) {
                val end = nextIndex[index]
                val word = text.substring(bounds[index], bounds[end])
                if (!hmm) {
                    if (end - index == 1 && isLatinChar(word)) {
                        latin.append(word)
                    } else {
                        if (latin.isNotEmpty()) out.add(latin.toString())
                        latin = StringBuilder()
                        out.add(word)
                    }
                } else if (end - index == 1) {
                    buffer.add(word)
                } else {
                    flush()
                    out.add(word)
                }
                index = end
            }
            if (hmm) flush() else if (latin.isNotEmpty()) out.add(latin.toString())
        }

        private fun cutJieba(text: String, hmm: Boolean): List<String> {
            val out = ArrayList<String>()
            for (block in splitCodePointRuns(text, ::isHanDefault)) {
                if (block.matched) {
                    cutBlock(block.text, hmm, out)
                    continue
                }
                for (piece in splitWhitespace(block.text)) {
                    if (piece.matched) {
                        out.add(piece.text)
                    } else {
                        var offset = 0
                        while (offset < piece.text.length) {
                            val cp = piece.text.codePointAt(offset)
                            out.add(String(Character.toChars(cp)))
                            offset += Character.charCount(cp)
                        }
                    }
                }
            }
            return out
        }

        private fun addWord(word: String, explicitFreq: Int? = null): Int {
            val weight = explicitFreq ?: suggestFreq(word)
            total += weight - freqOf(word)
            logTotal = Math.log(total.toDouble())
            added[word] = weight
            if (word.isNotEmpty()) addedFirstCodes.add(word[0].code)
            val prefix = StringBuilder()
            var offset = 0
            while (offset < word.length) {
                val cp = word.codePointAt(offset)
                prefix.appendCodePoint(cp)
                addedPrefixes.add(prefix.toString())
                offset += Character.charCount(cp)
            }
            return weight
        }

        private fun suggestFreq(word: String): Int {
            var logFreq = 0.0
            for (piece in cutJieba(word, false)) {
                val f = freqOf(piece).takeIf { it > 0 } ?: 1
                logFreq += Math.log(f.toDouble()) - logTotal
            }
            return max(Math.floor(Math.exp(logFreq + logTotal)).toInt() + 1, freqOf(word).takeIf { it > 0 } ?: 1)
        }

        // ---- BudouX Japanese port ----------------------------------------------------

        private fun parseJapanese(sentence: String): List<String> {
            if (sentence.isEmpty()) return emptyList()
            val boundaries = ArrayList<Int>()
            for (index in 1 until sentence.length) {
                var score = budouxBaseScore
                score += lookupBudoux(0, sentence, index - 3, index - 2)
                score += lookupBudoux(1, sentence, index - 2, index - 1)
                score += lookupBudoux(2, sentence, index - 1, index)
                score += lookupBudoux(3, sentence, index, index + 1)
                score += lookupBudoux(4, sentence, index + 1, index + 2)
                score += lookupBudoux(5, sentence, index + 2, index + 3)
                score += lookupBudoux(6, sentence, index - 2, index)
                score += lookupBudoux(7, sentence, index - 1, index + 1)
                score += lookupBudoux(8, sentence, index, index + 2)
                score += lookupBudoux(9, sentence, index - 3, index)
                score += lookupBudoux(10, sentence, index - 2, index + 1)
                score += lookupBudoux(11, sentence, index - 1, index + 2)
                score += lookupBudoux(12, sentence, index, index + 3)
                if (score > 0) boundaries.add(index)
            }
            val result = ArrayList<String>()
            var start = 0
            for (boundary in boundaries) {
                result.add(sentence.substring(start, boundary))
                start = boundary
            }
            result.add(sentence.substring(start))
            return result
        }

        private fun lookupBudoux(group: Int, sentence: String, start: Int, end: Int): Double {
            val from = start.coerceIn(0, sentence.length)
            val to = end.coerceIn(from, sentence.length)
            if (to <= from) return 0.0
            return budouxGroups[group][sentence.substring(from, to)] ?: 0.0
        }

        // ---- icu-folia post rules ---------------------------------------------------

        private fun joinHyphenatedWords(pieces: List<String>): List<String> {
            val out = ArrayList<String>()
            var index = 0
            while (index < pieces.size) {
                val piece = pieces[index]
                val previous = out.lastOrNull()
                val next = pieces.getOrNull(index + 1)
                if (piece.length == 1 && piece[0] in HYPHENS && previous != null && next != null) {
                    val lastPart = previous.split(HYPHEN_SPLIT).lastOrNull() ?: ""
                    if (isAlphabeticWord(lastPart) && isAlphabeticWord(next)) {
                        out[out.size - 1] = previous + piece + next
                        index += 2
                        continue
                    }
                }
                out.add(piece)
                index += 1
            }
            return out
        }

        private fun rebuilds(pieces: List<String>, text: String): Boolean =
            pieces.isNotEmpty() && pieces.joinToString("") == text
    }

    private fun isCjPiece(piece: String): Boolean {
        if (piece.isEmpty()) return false
        var offset = 0
        while (offset < piece.length) {
            val cp = piece.codePointAt(offset)
            if (!isHanOrKana(cp)) return false
            offset += Character.charCount(cp)
        }
        return true
    }

    private fun containsKana(text: String): Boolean {
        var offset = 0
        while (offset < text.length) {
            val cp = text.codePointAt(offset)
            if (isKana(cp)) return true
            offset += Character.charCount(cp)
        }
        return false
    }

    private fun isKana(cp: Int): Boolean {
        val script = Character.UnicodeScript.of(cp)
        return script == Character.UnicodeScript.HIRAGANA ||
            script == Character.UnicodeScript.KATAKANA ||
            cp == 0x30FC
    }

    private fun isHanOrKana(cp: Int): Boolean {
        val script = Character.UnicodeScript.of(cp)
        if (script == Character.UnicodeScript.HAN ||
            script == Character.UnicodeScript.HIRAGANA ||
            script == Character.UnicodeScript.KATAKANA
        ) return true
        return cp == 0x30FC || cp == 0x3005 || cp == 0x3006 || cp == 0x3007
    }

    private fun isHanDefault(cp: Int): Boolean {
        if (cp in 0x3400..0x4DBF || cp in 0x4E00..0x9FFF || cp in 0xF900..0xFAFF) return true
        if (cp in 0x20000..0x2A6DF || cp in 0x2A700..0x2B73F || cp in 0x2B740..0x2B81F) return true
        if (cp in 0x2B820..0x2CEAF || cp in 0x2CEB0..0x2EBEF || cp in 0x2F800..0x2FA1F) return true
        return cp in 'a'.code..'z'.code || cp in 'A'.code..'Z'.code || cp in '0'.code..'9'.code ||
            cp == '+'.code || cp == '#'.code || cp == '&'.code || cp == '.'.code ||
            cp == '_'.code || cp == '%'.code || cp == '-'.code
    }

    private fun isHanHmm(cp: Int): Boolean = cp in 0x4E00..0x9FD5

    private fun isLatinChar(word: String): Boolean =
        word.length == 1 && (word[0] in 'a'..'z' || word[0] in 'A'..'Z' || word[0] in '0'..'9')

    private val ALPHABETIC_WORD = Regex("^[\\p{L}\\p{M}\\p{N}]+$")
    private val HYPHEN_SPLIT = Regex("[-‐‑]")
    private val HYPHENS = setOf('-', '‐', '‑')
    private val HMM_SKIP = Regex("[a-zA-Z0-9]+(?:\\.[0-9]+)?%?")

    private fun isAlphabeticWord(word: String): Boolean {
        if (word.isEmpty() || !ALPHABETIC_WORD.matches(word)) return false
        var offset = 0
        while (offset < word.length) {
            val cp = word.codePointAt(offset)
            val script = Character.UnicodeScript.of(cp)
            if (script == Character.UnicodeScript.HAN ||
                script == Character.UnicodeScript.HIRAGANA ||
                script == Character.UnicodeScript.KATAKANA ||
                script == Character.UnicodeScript.HANGUL
            ) return false
            offset += Character.charCount(cp)
        }
        return true
    }

    private fun splitCodePointRuns(text: String, match: (Int) -> Boolean): List<Piece> {
        if (text.isEmpty()) return emptyList()
        val result = ArrayList<Piece>()
        var index = 0
        while (index < text.length) {
            val start = index
            val cp = text.codePointAt(index)
            val matched = match(cp)
            index += Character.charCount(cp)
            while (index < text.length) {
                val nextCp = text.codePointAt(index)
                if (match(nextCp) != matched) break
                index += Character.charCount(nextCp)
            }
            result.add(Piece(text.substring(start, index), matched))
        }
        return result
    }

    private fun isJsWhitespace(cp: Int): Boolean =
        cp == 0x20 || cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D ||
            cp == 0xA0 || cp == 0x1680 || cp in 0x2000..0x200A || cp == 0x2028 || cp == 0x2029 ||
            cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF

    private fun splitWhitespace(text: String): List<Piece> {
        if (text.isEmpty()) return emptyList()
        val result = ArrayList<Piece>()
        var index = 0
        var plainStart = 0
        fun flushPlain(end: Int) {
            if (end > plainStart) result.add(Piece(text.substring(plainStart, end), false))
        }
        while (index < text.length) {
            val ch = text[index]
            if (ch == '\r' && index + 1 < text.length && text[index + 1] == '\n') {
                flushPlain(index)
                result.add(Piece("\r\n", true))
                index += 2
                plainStart = index
                continue
            }
            val cp = text.codePointAt(index)
            val length = Character.charCount(cp)
            if (isJsWhitespace(cp)) {
                flushPlain(index)
                result.add(Piece(text.substring(index, index + length), true))
                index += length
                plainStart = index
                continue
            }
            index += length
        }
        flushPlain(text.length)
        return result
    }

    private fun splitHmmSkip(text: String): List<String> {
        if (text.isEmpty()) return emptyList()
        val result = ArrayList<String>()
        var cursor = 0
        for (match in HMM_SKIP.findAll(text)) {
            if (match.range.first > cursor) result.add(text.substring(cursor, match.range.first))
            result.add(match.value)
            cursor = match.range.last + 1
        }
        if (cursor < text.length) result.add(text.substring(cursor))
        return result.filter { it.isNotEmpty() }
    }

    private const val MIN_FLOAT = -3.14e100
    private const val B = 0
    private const val E = 1
    private const val M = 2
    private const val S = 3
    private val STATES = arrayOf("B", "E", "M", "S")
    private val PREV_STATES = arrayOf(intArrayOf(E, S), intArrayOf(B, M), intArrayOf(M, B), intArrayOf(S, E))
    private val BUDOUX_KEYS = arrayOf(
        "UW1", "UW2", "UW3", "UW4", "UW5", "UW6",
        "BW1", "BW2", "BW3", "TW1", "TW2", "TW3", "TW4",
    )

    private val CHINESE_EXTRA_WORDS = listOf(
        "我哋", "你哋", "佢哋", "佢", "冇", "冇人", "唔好", "唔使", "唔系", "唔该", "唔知", "唔会", "唔识",
        "系咪", "喺度", "返嚟", "过嚟", "嚟", "点解", "乜嘢", "咩嘢", "咁样", "钟意", "而家", "依家", "听日",
        "琴日", "边度", "边个", "几时", "嗰度", "嗰个", "呢度", "呢个", "嘢", "心事", "揾", "睇", "攰",
    )

    private val CHINESE_TRAILING_PARTICLES = setOf(
        '的', '地', '得', '了', '着', '著', '过', '過', '们', '們',
        '吗', '嗎', '呢', '吧', '啊', '呀', '啦', '嘛', '哦', '喔', '么', '麼', '哇', '呐', '咯',
        '嘅', '咗', '喇', '囉', '咩', '㗎', '噃', '喎', '啫', '吖', '嘞',
    )

    private val CHINESE_NON_HOSTS = setOf(
        '和', '与', '與', '跟', '同', '及', '或', '而', '在', '从', '從', '向', '对', '對', '把', '被', '给', '給',
        '让', '讓', '为', '為', '也', '都', '就', '又', '再', '还', '還', '才', '很', '太', '最', '更', '不', '没', '沒',
        '别', '別', '未', '是', '係', '唔', '冇', '啲',
    )
}

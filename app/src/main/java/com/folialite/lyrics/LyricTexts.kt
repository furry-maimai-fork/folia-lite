package com.folialite.lyrics

import com.folialite.Prefs

/** 原生侧也会推给 Lyricon/SuperLyric 的歌词占位文案。 */
object LyricTexts {
    private val placeholderTexts = setOf(
        "正在匹配歌词",
        "正在匹配歌詞",
        "正在匹配歌词中",
        "正在匹配歌詞中",
        "正在搜索歌词",
        "正在搜索歌詞",
        "matching lyrics",
        "searching lyrics",
        "finding lyrics",
        "searching for lyrics",
        "loading lyrics",
        "lirik yang cocok",
        "mencari lirik",
        "menunggu lirik",
        "memuat lirik",
        "lời bài hát phù hợp",
        "đang tìm lời bài hát",
        "đang chờ lời bài hát",
        "đang tải lời bài hát",
        "正在到处嗅歌词喵，稍等一下我",
    )

    fun matchingPlaceholder(): String = when (Prefs.uiLanguageCode) {
        "miao" -> "正在到处嗅歌词喵，稍等一下我…"
        "zh-TW" -> "正在匹配歌詞…"
        "en" -> "Matching lyrics..."
        "in" -> "Lirik yang cocok..."
        "vi" -> "Lời bài hát phù hợp..."
        else -> "正在匹配歌词…"
    }

    fun unknownSong(): String = when (Prefs.uiLanguageCode) {
        "miao" -> "不认识的歌喵"
        "zh-TW" -> "未知歌曲"
        "en" -> "Unknown song"
        "in" -> "Lagu tidak diketahui"
        "vi" -> "Bài hát không rõ"
        else -> "未知歌曲"
    }

    fun unknownArtist(): String = when (Prefs.uiLanguageCode) {
        "miao" -> "不认识唱歌的喵"
        "zh-TW" -> "未知歌手"
        "en" -> "Unknown artist"
        "in" -> "Artis tidak diketahui"
        "vi" -> "Nghệ sĩ không rõ"
        else -> "未知歌手"
    }

    fun waitingForSource(source: String?): String {
        val name = source?.takeIf { it.isNotBlank() } ?: "API"
        return when (Prefs.uiLanguageCode) {
            "miao" -> "等着 $name 把歌词送来喵…"
            "zh-TW" -> "等待 $name 傳送歌詞…"
            "en" -> "Waiting for lyrics from $name…"
            "in" -> "Menunggu lirik dari $name…"
            "vi" -> "Đang chờ lời từ $name…"
            else -> "等待 $name 发送歌词…"
        }
    }

    /** 接收到的来源占位（LyricInfo/SuperLyric 送的匹配中提示）也换成当前语言。 */
    fun localizeReceived(doc: LyricDoc): LyricDoc {
        if (doc.lines.size != 1) return doc
        val line = doc.lines[0]
        if (!isMatchingPlaceholder(line.text)) return doc
        return doc.copy(
            lines = listOf(
                line.copy(
                    text = matchingPlaceholder(),
                    translation = null,
                    romanization = null,
                    words = emptyList(),
                ),
            ),
        )
    }

    fun isMatchingPlaceholder(text: String): Boolean {
        val normalized = text.trim().lowercase().trimEnd('…', '.', '。', '!', '！', ' ')
        return normalized in placeholderTexts
    }
}

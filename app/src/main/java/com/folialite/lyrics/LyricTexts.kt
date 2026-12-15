package com.folialite.lyrics

import com.folialite.Prefs

/** 原生侧也会推给 Lyricon/SuperLyric 的歌词占位文案。 */
object LyricTexts {
    fun matchingPlaceholder(): String = when (Prefs.uiLanguageCode) {
        "miao" -> "正在到处嗅歌词喵，稍等一下我…"
        "zh-TW" -> "正在匹配歌詞…"
        "en" -> "Matching lyrics..."
        "in" -> "Lirik yang cocok..."
        "vi" -> "Lời bài hát phù hợp..."
        else -> "正在匹配歌词…"
    }
}

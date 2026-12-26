package com.folialite.lyrics

data class LyricWord(
    val text: String,
    val startMs: Long,
    val endMs: Long,
)

data class LyricLine(
    val text: String,
    val startMs: Long,
    val endMs: Long,
    val translation: String? = null,
    val romanization: String? = null,
    val words: List<LyricWord> = emptyList(),
)

data class LyricDoc(
    val source: String,
    val title: String = "",
    val artist: String = "",
    val lines: List<LyricLine>,
) {
    val wordLevel: Boolean get() = lines.any { it.words.size > 1 }
    val endMs: Long get() = lines.lastOrNull()?.endMs ?: 0L
}

data class LyricCandidate(
    /** 本地/会话来源没有 id，用 source + 下标。 */
    val id: String,
    val source: String,
    val title: String,
    val artist: String,
    val album: String = "",
    val durationMs: Long = 0,
    val wordLevel: Boolean = false,
    val extra: String = "",
    /** 搜索接口自带的专辑封面；没有就空着，由 CoverRepo 按歌名/歌手兜底。 */
    val cover: String = "",
    /** 由当前会话的曲库 id 直接查出的结果，不参与关键词候选的重复排序。 */
    val exact: Boolean = false,
)

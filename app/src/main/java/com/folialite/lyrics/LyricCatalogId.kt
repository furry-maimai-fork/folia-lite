package com.folialite.lyrics

/** 播放器曲库对应的歌词目录；QQ 音乐直接用 songmid，其余目录使用数字 id。 */
enum class LyricCatalog {
    NETEASE,
    QQ,
    KUGOU,
    KUWO,
    QISHUI,
}

data class LyricCatalogId(
    val catalog: LyricCatalog,
    val id: String,
)

/**
 * 把 MediaSession 上报的原始 mediaId 解析成**该播放器自己的**目录 id。
 *
 * 同一个数字在别家可能是另一首歌，所以先认包名再认格式，不能跨平台套用。
 * 这里只接收会话原样上报的值，不从歌名、时长或 key 反推 id。
 */
object LyricCatalogIds {
    private val QQ_SONG_MID = Regex("^[0-9A-Za-z]{10,32}$")

    fun resolve(packageName: String, mediaId: String): LyricCatalogId? {
        if (mediaId.isEmpty()) return null
        return when {
            packageName.startsWith("com.netease.cloudmusic") ->
                numeric(LyricCatalog.NETEASE, mediaId)
            packageName.startsWith("com.kugou") ->
                numeric(LyricCatalog.KUGOU, mediaId)
            packageName.startsWith("cn.kuwo") ->
                numeric(LyricCatalog.KUWO, mediaId)
            packageName.startsWith("com.luna.music") ->
                numeric(LyricCatalog.QISHUI, mediaId)
            // 标准版/HD 上报 songmid；简洁版通常不报 MEDIA_ID，若其他模块把
            // 它曲库里的数字 songId 补进标准字段，这里也可以按 QQ 自己的 id 使用。
            packageName.startsWith("com.tencent.qqmusic") ||
                packageName == "com.tencent.freemusic" -> qqId(mediaId)
            else -> null
        }
    }

    private fun numeric(catalog: LyricCatalog, value: String): LyricCatalogId? {
        if (value.length < 5 || value.any { it !in '0'..'9' }) return null
        return LyricCatalogId(catalog, value)
    }

    private fun qqId(value: String): LyricCatalogId? {
        numeric(LyricCatalog.QQ, value)?.let { return it }
        if (!QQ_SONG_MID.matches(value)) return null
        return LyricCatalogId(LyricCatalog.QQ, value)
    }
}

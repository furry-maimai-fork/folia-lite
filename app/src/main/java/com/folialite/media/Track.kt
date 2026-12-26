package com.folialite.media

import android.net.Uri

data class Track(
    val key: String,
    val title: String,
    val artist: String,
    val album: String,
    val durationMs: Long,
    val coverUrl: String?,
    val packageName: String,
    /**
     * 播放器上报的**原始 TITLE**，只用于跨应用匹配。
     *
     * [title] 是给界面看的：某些播放器把 "歌名 - 歌手" 整串塞进 TITLE，展示时会换成专辑名。
     * 拿那个值去 Folia 的库里查会一条都命中不了（专辑名 ≠ 歌名），表现就是
     * 「队列能读，但智能动感一直说没有拍点」。匹配一律用这个字段。
     */
    val lookupTitle: String = title,
    /**
     * 播放器在 MediaMetadata.METADATA_KEY_MEDIA_ID 里原样上报的曲库 id。
     *
     * 为空就是没有上报；不能拿 key 的后半段代替，因为它可能是时长桶，也可能是合成值。
     */
    val mediaId: String = "",
) {
    val displayArtist: String
        get() = artist.ifBlank { album.ifBlank { com.folialite.lyrics.LyricTexts.unknownArtist() } }
}

data class MediaExtras(
    val metadata: android.os.Bundle?,
    val rawLyricKeys: List<String>,
    val uri: Uri?,
)

package com.folialite

/**
 * 歌词 API 的统一模式。设置页只允许五选一（并且必须已取得 root）：
 *
 * - send_lyricon：把 Folia-Lite 的歌词发布给 Lyricon；
 * - send_superlyric：把 Folia-Lite 的歌词发布给 SuperLyric；
 * - recv_lyricon：订阅 Lyricon 当前活跃播放器的歌曲和歌词；
 * - recv_superlyric：接收 SuperLyric 的歌词作为 Lite 的歌词；
 * - recv_lyricinfo：读取当前 MediaSession 的 LyricInfo 歌词。
 */
object LyricApi {
    const val MODE_SEND_LYRICON = "send_lyricon"
    const val MODE_SEND_SUPERLYRIC = "send_superlyric"
    const val MODE_RECV_LYRICON = "recv_lyricon"
    const val MODE_RECV_SUPERLYRIC = "recv_superlyric"
    const val MODE_RECV_LYRICINFO = "recv_lyricinfo"

    val MODES = listOf(
        MODE_SEND_LYRICON,
        MODE_SEND_SUPERLYRIC,
        MODE_RECV_LYRICON,
        MODE_RECV_SUPERLYRIC,
        MODE_RECV_LYRICINFO,
    )

    /** 外部歌词源在 LyricDoc.source / 状态文案里的名字。 */
    const val SOURCE_LYRICON = "Lyricon"
    const val SOURCE_SUPERLYRIC = "SuperLyric"
    const val SOURCE_LYRICINFO = "LyricInfo"

    fun normalizeMode(raw: String?): String {
        val value = raw?.trim().orEmpty()
        return if (value in MODES) value else MODE_SEND_LYRICON
    }

    fun isReceiveMode(mode: String): Boolean =
        mode == MODE_RECV_LYRICON || mode == MODE_RECV_SUPERLYRIC || mode == MODE_RECV_LYRICINFO

    fun currentMode(): String = normalizeMode(Prefs.lyricApiMode)

    fun currentReceiveSource(): String? = when (currentMode()) {
        MODE_RECV_LYRICON -> SOURCE_LYRICON
        MODE_RECV_SUPERLYRIC -> SOURCE_SUPERLYRIC
        MODE_RECV_LYRICINFO -> SOURCE_LYRICINFO
        else -> null
    }

    /** 当前是否处于「接收歌词」模式（必须同时打开总开关）。 */
    fun isReceiving(): Boolean = Prefs.lyricApiEnabled && currentReceiveSource() != null

    /** 接收模式下应该等待的 API 名字；发送/关闭时是 null。 */
    fun receiveSource(): String? = if (Prefs.lyricApiEnabled) currentReceiveSource() else null

    /** 发送模式需要后台常驻，开启前要求电量优化白名单；接收模式不强制。 */
    fun requiresBattery(mode: String): Boolean =
        mode == MODE_SEND_LYRICON || mode == MODE_SEND_SUPERLYRIC
}

package com.folialite

import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import org.json.JSONArray
import java.util.UUID

/**
 * Lite 自己的少量偏好：面板里的歌词时间轴偏移、手动匹配的歌词来源。
 * 界面和动画设置都存在网页的原版 store 里，不在这里。
 */
object Prefs {
    private const val FILE = "folia_lite"

    lateinit var sp: SharedPreferences
        private set

    fun init(context: Context) {
        sp = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)
        // 从单独的 Lyricon 开关迁移到统一的歌词 API 模式。
        if (!sp.contains("lyric_api_enabled") && sp.getBoolean("lyricon_enabled", false)) {
            sp.edit()
                .putBoolean("lyric_api_enabled", true)
                .putString("lyric_api_mode", "send_lyricon")
                .apply()
        }
    }

    var lyricOffsetMs: Int
        get() = sp.getInt("lyric_offset", 0)
        set(value) = sp.edit().putInt("lyric_offset", value.coerceIn(-15000, 15000)).apply()

    /** 界面实际使用的语言；由网页在切换语言时同步，供推送出去的占位歌词等原生文案使用。 */
    var uiLanguageCode: String
        get() = normalizeUiLanguage(
            sp.getString("ui_language", null) ?: java.util.Locale.getDefault().toLanguageTag(),
        )
        set(value) = sp.edit().putString("ui_language", normalizeUiLanguage(value)).apply()

    private fun normalizeUiLanguage(value: String?): String {
        val raw = value?.trim().orEmpty()
        val lower = raw.lowercase()
        return when {
            lower == "miao" -> "miao"
            lower.startsWith("zh") ->
                if (lower.contains("hant") || lower.contains("-tw") ||
                    lower.contains("-hk") || lower.contains("-mo")
                ) "zh-TW" else "zh-CN"
            lower.startsWith("vi") -> "vi"
            lower.startsWith("in") || lower.startsWith("id") -> "in"
            lower.startsWith("en") -> "en"
            else -> "en"
        }
    }

    /**
     * 智能动感总开关。
     *
     * 它是**原生侧**的开关：节拍时钟在 Kotlin 里跑（见 `media/BeatClock.kt`），
     * 网页只是每帧来取两个包络值。所以开关必须落在这里，不能只存网页 store ——
     * 否则锁屏/悬浮窗那几个 WebView 各有一份，会各开各的。
     */
    var smartBeatEnabled: Boolean
        get() = sp.getBoolean("smart_beat_enabled", false)
        set(value) = sp.edit().putBoolean("smart_beat_enabled", value).apply()

    /** 轻拍强度（0..2，1 是调好的样子）。 */
    var beatStrength: Float
        get() = sp.getFloat("beat_strength", 1f).coerceIn(0f, 2f)
        set(value) = sp.edit().putFloat("beat_strength", value.coerceIn(0f, 2f)).apply()

    /** 重拍强度（0..2）。 */
    var downbeatStrength: Float
        get() = sp.getFloat("downbeat_strength", 1f).coerceIn(0f, 2f)
        set(value) = sp.edit().putFloat("downbeat_strength", value.coerceIn(0f, 2f)).apply()

    var keepScreenOn: Boolean
        get() = sp.getBoolean("keep_screen_on", false)
        set(value) = sp.edit().putBoolean("keep_screen_on", value).apply()

    /** 进入 App 后自动拉起上一次的播放（按系统播放键）。 */
    var autoWakeOnStart: Boolean
        get() = sp.getBoolean("auto_wake_on_start", false)
        set(value) = sp.edit().putBoolean("auto_wake_on_start", value).apply()

    /** 统一歌词 API 总开关；具体模式见 [LyricApi]。 */
    var lyricApiEnabled: Boolean
        get() = sp.getBoolean("lyric_api_enabled", false)
        set(value) = sp.edit().putBoolean("lyric_api_enabled", value).apply()

    var lyricApiMode: String
        get() = sp.getString("lyric_api_mode", "send_lyricon") ?: "send_lyricon"
        set(value) = sp.edit().putString("lyric_api_mode", value).apply()

    /** 启动直接进播放页（可视化歌词），不先停在电台墙。 */
    var startInPlayer: Boolean
        get() = sp.getBoolean("start_in_player", false)
        set(value) = sp.edit().putBoolean("start_in_player", value).apply()

    var manualMatch: String?
        get() = sp.getString("manual_match", null)
        set(value) = sp.edit().putString("manual_match", value).apply()

    /** 上一次真正在放歌的 App；没有活动 MediaSession 时用它把 App 拉起来。 */
    var lastMusicPackage: String?
        get() = sp.getString("last_music_package", null)
        set(value) = sp.edit().putString("last_music_package", value).apply()

    /** 汽水车机协议要求的 19 位设备号，生成一次后固定，换号会导致匿名 token 重新签发。 */
    var qishuiDeviceId: String?
        get() = sp.getString("qishui_device_id", null)
        set(value) = sp.edit().putString("qishui_device_id", value).apply()

    /** 记录过播放通知/媒体会话的 App，按最近一次出现排序。 */
    fun knownMusicApps(): JSONArray = try {
        JSONArray(sp.getString("known_music_apps", "[]") ?: "[]")
    } catch (_: Exception) {
        JSONArray()
    }

    fun saveKnownMusicApps(apps: JSONArray) {
        sp.edit().putString("known_music_apps", apps.toString()).apply()
    }

    /** 固定唤醒：只拉这个平台；关掉就沿用最近播放。 */
    var fixedWakeEnabled: Boolean
        get() = sp.getBoolean("fixed_wake_enabled", false)
        set(value) = sp.edit().putBoolean("fixed_wake_enabled", value).apply()

    /**
     * Folia 联动开关（设置 → Folia 联动）。
     *
     * 默认关：Lite 保持「通用遥控器」的角色，对任何播放器都一视同仁。
     * 只有它和 Folia 侧同名开关同时打开、且本机确实装了 Folia，才会进入专属模式
     * （读真实队列 / 特征、遥控队列）。单开不会改变任何既有行为。
     */
    var foliaLinkEnabled: Boolean
        get() = sp.getBoolean("folia_link_enabled", false)
        set(value) = sp.edit().putBoolean("folia_link_enabled", value).apply()

    var fixedWakePackage: String?
        get() = sp.getString("fixed_wake_package", null)
        set(value) = sp.edit().putString("fixed_wake_package", value).apply()

    /** 悬浮窗：只显示可视化舞台，触摸穿透。 */
    var overlayEnabled: Boolean
        get() = sp.getBoolean("overlay_enabled", false)
        set(value) = sp.edit().putBoolean("overlay_enabled", value).apply()

    /** 关：只在桌面显示；开：所有应用都显示（本应用前台仍隐藏）。 */
    var overlayAllApps: Boolean
        get() = sp.getBoolean("overlay_all_apps", false)
        set(value) = sp.edit().putBoolean("overlay_all_apps", value).apply()

    /** 整层透明度 0.1–1。 */
    var overlayOpacity: Float
        get() = sp.getFloat("overlay_opacity", 1f)
        set(value) = sp.edit().putFloat("overlay_opacity", value.coerceIn(0.1f, 1f)).apply()

    /**
     * 壁纸显示：把可视化舞台（保留背景与场景，隐藏所有界面元素）直接画成动态壁纸。
     * 只有本应用的动态壁纸服务是当前壁纸、且该开关为 true 时才会真的渲染。
     */
    var wallpaperDisplayEnabled: Boolean
        get() = sp.getBoolean("wallpaper_display_enabled", false)
        set(value) = sp.edit().putBoolean("wallpaper_display_enabled", value).apply()

    /**
     * 壁纸层的触摸支持：打开后 WallpaperService 才向系统要触摸事件，并且只把「点击」
     * （位移不超过阈值、抬手够快）转发给壁纸 WebView 的控件；滑动 / 拖拽手势不转发，交还桌面。
     */
    var wallpaperTouchEnabled: Boolean
        get() = sp.getBoolean("wallpaper_touch_enabled", false)
        set(value) = sp.edit().putBoolean("wallpaper_touch_enabled", value).apply()

    /** 壁纸层播放条距屏幕底部的高度（dp）；只在壁纸页面生效，不影响主界面播放条的位置。 */
    var wallpaperBarHeightDp: Int
        get() = sp.getInt("wallpaper_bar_height_dp", 96).coerceIn(32, 300)
        set(value) = sp.edit().putInt("wallpaper_bar_height_dp", value.coerceIn(32, 300)).apply()

    /**
     * 壁纸独立背景：打开后壁纸层不再用全局的「可视化背景」设置，只画下面的图片 / 视频；
     * 它也在没有歌词时继续显示（不会因为全局背景是模组 / 视频而整块消失）。
     */
    var wallpaperBackgroundEnabled: Boolean
        get() = sp.getBoolean("wallpaper_bg_enabled", false)
        set(value) = sp.edit().putBoolean("wallpaper_bg_enabled", value).apply()

    /** 独立壁纸背景的类型："image" 或 "video"。 */
    var wallpaperBackgroundKind: String
        get() = if (sp.getString("wallpaper_bg_kind", "image") == "video") "video" else "image"
        set(value) = sp.edit().putString("wallpaper_bg_kind", if (value == "video") "video" else "image").apply()

    /** 独立壁纸背景当前文件的文件名（在 filesDir/wallpaper-bg/ 下）；空 = 还没上传。 */
    var wallpaperBackgroundFile: String
        get() = sp.getString("wallpaper_bg_file", "") ?: ""
        set(value) = sp.edit().putString("wallpaper_bg_file", value).apply()

    /** 「独立背景」这个按钮的两个「用到」复选框：同一张独立图片 / 视频可以给壁纸 / 小部件用。 */
    var wallpaperOwnBackgroundOnWallpaper: Boolean
        get() = sp.getBoolean("wallpaper_own_bg_on_wallpaper", true)
        set(value) = sp.edit().putBoolean("wallpaper_own_bg_on_wallpaper", value).apply()

    var wallpaperOwnBackgroundOnWidget: Boolean
        get() = sp.getBoolean("wallpaper_own_bg_on_widget", true)
        set(value) = sp.edit().putBoolean("wallpaper_own_bg_on_widget", value).apply()

    /** 壁纸层选用的普通背景模式 id（和锁屏同一套背景选择）；空 = 跟随全局背景。 */
    var wallpaperBackgroundMode: String
        get() = sp.getString("wallpaper_bg_mode", "") ?: ""
        set(value) = sp.edit().putString("wallpaper_bg_mode", value.trim()).apply()

    /** 小部件选用的普通背景模式 id；空 = 跟随全局背景。 */
    var widgetBackgroundMode: String
        get() = sp.getString("widget_bg_mode", "") ?: ""
        set(value) = sp.edit().putString("widget_bg_mode", value.trim()).apply()

    /** 壁纸层是否隐藏底部字幕 / 翻译层。 */
    var wallpaperHideSubtitle: Boolean
        get() = sp.getBoolean("wallpaper_hide_subtitle", false)
        set(value) = sp.edit().putBoolean("wallpaper_hide_subtitle", value).apply()

    /** 小部件是否隐藏底部字幕 / 翻译层。 */
    var widgetHideSubtitle: Boolean
        get() = sp.getBoolean("widget_hide_subtitle", false)
        set(value) = sp.edit().putBoolean("widget_hide_subtitle", value).apply()

    /** 1/2/3 号固定样式小部件各自锁定的歌词样式 id（内建或 mod: 开头）。 */
    var widgetSlot1Style: String
        get() = sp.getString("widget_slot1_style", "classic") ?: "classic"
        set(value) = sp.edit().putString("widget_slot1_style", value.trim()).apply()

    var widgetSlot2Style: String
        get() = sp.getString("widget_slot2_style", "cappella") ?: "cappella"
        set(value) = sp.edit().putString("widget_slot2_style", value.trim()).apply()

    var widgetSlot3Style: String
        get() = sp.getString("widget_slot3_style", "monet") ?: "monet"
        set(value) = sp.edit().putString("widget_slot3_style", value.trim()).apply()

    fun widgetSlotStyle(slot: Int): String = when (slot) {
        1 -> widgetSlot1Style
        2 -> widgetSlot2Style
        3 -> widgetSlot3Style
        else -> ""
    }


    /** 状态栏歌词：只在状态栏那一条上画当前歌词，完整模式参考 Sonnet 的精简悬浮歌词。 */
    var statusBarLyricsEnabled: Boolean
        get() = sp.getBoolean("status_bar_lyrics_enabled", false)
        set(value) = sp.edit().putBoolean("status_bar_lyrics_enabled", value).apply()

    var statusBarLyricsBackgroundOpacity: Float
        get() = sp.getFloat("status_bar_lyrics_background_opacity", 0.62f)
        set(value) = sp.edit().putFloat("status_bar_lyrics_background_opacity", value.coerceIn(0f, 1f)).apply()

    var statusBarLyricsWidth: Float
        get() = sp.getFloat("status_bar_lyrics_width", 0.8f)
        set(value) = sp.edit().putFloat("status_bar_lyrics_width", value.coerceIn(0.5f, 1f)).apply()

    var statusBarLyricsOffsetX: Float
        get() = sp.getFloat("status_bar_lyrics_offset_x", 0.5f)
        set(value) = sp.edit().putFloat("status_bar_lyrics_offset_x", value.coerceIn(0f, 1f)).apply()

    var statusBarLyricsFill: Boolean
        get() = sp.getBoolean("status_bar_lyrics_fill", false)
        set(value) = sp.edit().putBoolean("status_bar_lyrics_fill", value).apply()

    var statusBarLyricsAvoidWidth: Float
        get() = sp.getFloat("status_bar_lyrics_avoid_width", 0.12f)
        set(value) = sp.edit().putFloat("status_bar_lyrics_avoid_width", value.coerceIn(0f, 0.5f)).apply()

    var statusBarLyricsAvoidOffsetX: Float
        get() = sp.getFloat("status_bar_lyrics_avoid_offset_x", 0.5f)
        set(value) = sp.edit().putFloat("status_bar_lyrics_avoid_offset_x", value.coerceIn(0f, 1f)).apply()

    var statusBarLyricsFontSize: Float
        get() = sp.getFloat("status_bar_lyrics_font_size", 14f)
        set(value) = sp.edit().putFloat("status_bar_lyrics_font_size", value.coerceIn(10f, 32f)).apply()

    /** 状态栏歌词显示模式：statusbar 贴状态栏，floating 为可自由拖动的悬浮窗。 */
    var statusBarLyricsMode: String
        get() = if (sp.getString("status_bar_lyrics_mode", "statusbar") == "floating") "floating" else "statusbar"
        set(value) = sp.edit().putString("status_bar_lyrics_mode", if (value == "floating") "floating" else "statusbar").apply()

    /** 悬浮模式下是否锁定位置；锁定后触摸穿透。 */
    var statusBarLyricsLocked: Boolean
        get() = sp.getBoolean("status_bar_lyrics_locked", false)
        set(value) = sp.edit().putBoolean("status_bar_lyrics_locked", value).apply()

    /** 悬浮模式记住上次位置；Int.MIN_VALUE 表示还没拖过。 */
    var statusBarLyricsFloatingX: Int
        get() = sp.getInt("status_bar_lyrics_floating_x", Int.MIN_VALUE)
        set(value) = sp.edit().putInt("status_bar_lyrics_floating_x", value).apply()

    var statusBarLyricsFloatingY: Int
        get() = sp.getInt("status_bar_lyrics_floating_y", Int.MIN_VALUE)
        set(value) = sp.edit().putInt("status_bar_lyrics_floating_y", value).apply()

    /** Live Update 歌词通知：在通知栏/锁屏实时显示当前分词。 */
    var liveUpdateLyricsEnabled: Boolean
        get() = sp.getBoolean("live_update_lyrics_enabled", false)
        set(value) = sp.edit().putBoolean("live_update_lyrics_enabled", value).apply()

    /** 「此版本不再提示」：只忽略这一个版本，下一个版本还会提示。 */
    var ignoredUpdateVersion: String?
        get() = sp.getString("ignored_update_version", null)
        set(value) = sp.edit().putString("ignored_update_version", value).apply()

    /** 最后一次应用的主题；主界面和悬浮窗共用，保证没有网络/主页面时也自洽。 */
    var activeThemeJson: String?
        get() = sp.getString("active_theme_json", null)
        set(value) = sp.edit().putString("active_theme_json", value).apply()

    var uiStorageJson: String?
        get() = sp.getString("ui_storage_json", null)
        set(value) = sp.edit().putString("ui_storage_json", value).apply()

    var aiBaseUrl: String
        get() = sp.getString("ai_base_url", "https://api.openai.com/v1") ?: "https://api.openai.com/v1"
        set(value) = sp.edit().putString("ai_base_url", value).apply()

    var aiApiKey: String
        get() = sp.getString("ai_api_key", "") ?: ""
        set(value) = sp.edit().putString("ai_api_key", value).apply()

    /** 原生后台预取的 AI 云主题：themeKey -> payload(JSON 字符串)。 */
    var aiCloudPrefetchJson: String
        get() = sp.getString("ai_cloud_prefetch", "{}") ?: "{}"
        set(value) = sp.edit().putString("ai_cloud_prefetch", value).apply()

    var aiModel: String
        get() = sp.getString("ai_model", "gpt-4o-mini") ?: "gpt-4o-mini"
        set(value) = sp.edit().putString("ai_model", value).apply()

    /** 是否一直显示系统状态栏和导航栏；安全区避让不受这个开关影响，始终生效。 */
    var alwaysShowSystemBars: Boolean
        get() = sp.getBoolean("always_show_system_bars", false)
        set(value) = sp.edit().putBoolean("always_show_system_bars", value).apply()

    /** 锁屏时把可视化界面显示在锁屏之上。 */
    var lockScreenVisualizer: Boolean
        get() = sp.getBoolean("lock_screen_visualizer", false)
        set(value) = sp.edit().putBoolean("lock_screen_visualizer", value).apply()

    var randomVisualizerSong: String?
        get() = sp.getString("random_visualizer_song", null)
        set(value) = sp.edit().putString("random_visualizer_song", value).apply()

    var randomVisualizerMode: String?
        get() = sp.getString("random_visualizer_mode", null)
        set(value) = sp.edit().putString("random_visualizer_mode", value).apply()

    var randomVisualizerSignature: String?
        get() = sp.getString("random_visualizer_signature", null)
        set(value) = sp.edit().putString("random_visualizer_signature", value).apply()

    /** UI 缩放；0 表示按屏幕尺寸自动。 */
    var uiScale: Float
        get() = sp.getFloat("ui_scale", 0f)
        // 0 表示自动（按屏幕尺寸）；手动值才夹到 0.6–2.5。以前 0 被夹成 0.6，选自动会跳成 60%。
        set(value) = sp.edit().putFloat("ui_scale", if (value <= 0f) 0f else value.coerceIn(0.6f, 2.5f)).apply()

    var gestureDoubleTapPause: Boolean
        get() = sp.getBoolean("gesture_double_tap_pause", true)
        set(value) = sp.edit().putBoolean("gesture_double_tap_pause", value).apply()

    var gestureSwipeSwitch: Boolean
        get() = sp.getBoolean("gesture_swipe_switch", true)
        set(value) = sp.edit().putBoolean("gesture_swipe_switch", value).apply()

    var overlayAppFilterMode: String
        get() = sp.getString("overlay_app_filter_mode", "allow") ?: "allow"
        set(value) = sp.edit().putString("overlay_app_filter_mode", value).apply()

    var remoteAppFilterMode: String
        get() = sp.getString("remote_app_filter_mode", "allow") ?: "allow"
        set(value) = sp.edit().putString("remote_app_filter_mode", value).apply()

    var forceLandscape: Boolean
        get() = sp.getBoolean("force_landscape", false)
        set(value) { sp.edit().putBoolean("force_landscape", value).commit() }

    var forceLandscapeMain: Boolean
        get() = sp.getBoolean("force_landscape_main", false)
        set(value) { sp.edit().putBoolean("force_landscape_main", value).commit() }

    var forceLandscapeOverlay: Boolean
        get() = sp.getBoolean("force_landscape_overlay", false)
        set(value) { sp.edit().putBoolean("force_landscape_overlay", value).commit() }

    var forceLandscapeLock: Boolean
        get() = sp.getBoolean("force_landscape_lock", false)
        set(value) { sp.edit().putBoolean("force_landscape_lock", value).commit() }

    var forceLandscapeRemote: Boolean
        get() = sp.getBoolean("force_landscape_remote", false)
        set(value) { sp.edit().putBoolean("force_landscape_remote", value).commit() }

    /** 强制横屏：壁纸层（VirtualDisplay 里的 WebView 自己转 90°，不动系统方向）。 */
    var forceLandscapeWallpaper: Boolean
        get() = sp.getBoolean("force_landscape_wallpaper", false)
        set(value) { sp.edit().putBoolean("force_landscape_wallpaper", value).commit() }

    var aiLyricMatchEnabled: Boolean
        get() = sp.getBoolean("ai_lyric_match_enabled", false)
        set(value) = sp.edit().putBoolean("ai_lyric_match_enabled", value).apply()

    var aiLyricPackages: String
        get() = sp.getString("ai_lyric_packages", "[]") ?: "[]"
        set(value) = sp.edit().putString("ai_lyric_packages", value).apply()

    var overlayOnlyApps: Boolean
        get() = sp.getBoolean("overlay_only_apps", false)
        set(value) = sp.edit().putBoolean("overlay_only_apps", value).apply()

    var overlayApps: String
        get() = sp.getString("overlay_apps", "") ?: ""
        set(value) = sp.edit().putString("overlay_apps", value).apply()

    var remoteOnlyApps: Boolean
        get() = sp.getBoolean("remote_only_apps", false)
        set(value) = sp.edit().putBoolean("remote_only_apps", value).apply()

    var remoteApps: String
        get() = sp.getString("remote_apps", "") ?: ""
        set(value) = sp.edit().putString("remote_apps", value).apply()

    var remoteWindowEnabled: Boolean
        get() = sp.getBoolean("remote_window_enabled", false)
        set(value) = sp.edit().putBoolean("remote_window_enabled", value).apply()

    var remoteWindowOpacity: Float
        get() = sp.getFloat("remote_window_opacity", 0.95f)
        set(value) = sp.edit().putFloat("remote_window_opacity", value.coerceIn(0.2f, 1f)).apply()

    var remoteWindowColor: String
        get() = sp.getString("remote_window_color", "#111114") ?: "#111114"
        set(value) = sp.edit().putString("remote_window_color", value).apply()

    /** 旧版单档缩放，只用于新双档设置的默认值迁移。 */
    var remoteWindowScale: Float
        get() = sp.getFloat("remote_window_scale", 1f)
        set(value) = sp.edit().putFloat("remote_window_scale", value.coerceIn(0.5f, 1.6f)).apply()

    var remoteWindowScalePortrait: Float
        get() = sp.getFloat("remote_window_scale_portrait", remoteWindowScale)
        set(value) = sp.edit().putFloat("remote_window_scale_portrait", value.coerceIn(0.5f, 1.6f)).apply()

    var remoteWindowScaleLandscape: Float
        get() = sp.getFloat("remote_window_scale_landscape", remoteWindowScale)
        set(value) = sp.edit().putFloat("remote_window_scale_landscape", value.coerceIn(0.5f, 1.6f)).apply()

    var remoteWindowBackground: String
        get() = sp.getString("remote_window_background", "default") ?: "default"
        set(value) = sp.edit().putString("remote_window_background", value).apply()

    var remoteExpandCover: Boolean
        get() = sp.getBoolean("remote_expand_cover", true)
        set(value) = sp.edit().putBoolean("remote_expand_cover", value).apply()

    var remoteTextShade: Boolean
        get() = sp.getBoolean("remote_text_shade", false)
        set(value) = sp.edit().putBoolean("remote_text_shade", value).apply()

    var remoteLyricPairs: Int
        get() = sp.getInt("remote_lyric_pairs", 2).coerceIn(1, 2)
        set(value) = sp.edit().putInt("remote_lyric_pairs", value.coerceIn(1, 2)).apply()

    var remoteWindowLocked: Boolean
        get() = sp.getBoolean("remote_window_locked", false)
        set(value) = sp.edit().putBoolean("remote_window_locked", value).apply()

    /**
     * 妙控窗上次拖到哪儿（相对窗口 gravity 的偏移，见 RemoteWindowService）。
     * `Int.MIN_VALUE` 表示还没拖过，用默认的底部居中；换屏幕尺寸时由 clampWindow 收回可见范围。
     */
    var remoteWindowX: Int
        get() = sp.getInt("remote_window_x", Int.MIN_VALUE)
        set(value) = sp.edit().putInt("remote_window_x", value).apply()

    var remoteWindowY: Int
        get() = sp.getInt("remote_window_y", Int.MIN_VALUE)
        set(value) = sp.edit().putInt("remote_window_y", value).apply()

    var remoteLyricRows: String
        get() = sp.getString("remote_lyric_rows", "[\"original\",\"auto\",\"original\",\"none\"]")
            ?: "[\"original\",\"auto\",\"original\",\"none\"]"
        set(value) = sp.edit().putString("remote_lyric_rows", value).apply()

    var remoteNextLineMode: String
        get() = sp.getString("remote_next_line_mode", "next") ?: "next"
        set(value) = sp.edit().putString("remote_next_line_mode", value).apply()

    /**
     * 联动角色：`host` 被控端（把本机播放/歌词共享出去）、`control` 控制端（连到别的被控端）、
     * `device` 本机 KT 版（同一台手机上的 Folia 妙控窗）。
     *
     * 旧版本只有 `device` / `lan` 两个值，读取时把 `lan` 归一到 `control`，写入也做归一化；
     * 默认保持 `device`，不改变 KT 版旧行为。
     */
    var lanTarget: String
        get() = normalizeLanTarget(sp.getString("lan_target", "device"))
        set(value) = sp.edit().putString("lan_target", normalizeLanTarget(value)).apply()

    fun normalizeLanTarget(raw: String?): String = when (raw?.trim()?.lowercase()) {
        "host" -> "host"
        "control", "lan" -> "control"
        "device", "kt" -> "device"
        else -> "device"
    }

    /** 联动总开关：关掉后完全不碰局域网（也不接管 MediaRepo、停掉被控端服务），回到通用遥控器。 */
    var lanEnabled: Boolean
        get() = sp.getBoolean("lan_enabled", true)
        set(value) = sp.edit().putBoolean("lan_enabled", value).apply()

    /** 设备身份：首次访问生成并持久化，二维码/发现/配对都用它。 */
    val lanDeviceId: String
        get() {
            sp.getString("lan_device_id", null)?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
            synchronized(this) {
                sp.getString("lan_device_id", null)?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
                val fresh = UUID.randomUUID().toString()
                sp.edit().putString("lan_device_id", fresh).apply()
                return fresh
            }
        }

    /** 设备名：默认机型名，去控制字符、最长 32 字符。 */
    var lanDeviceName: String
        get() = sanitizeDeviceName(sp.getString("lan_device_name", null))
        set(value) = sp.edit().putString("lan_device_name", sanitizeDeviceName(value)).apply()

    fun sanitizeDeviceName(raw: String?): String {
        val fallback = sanitizeRawDeviceName(Build.MODEL).ifBlank { "Android" }
        return sanitizeRawDeviceName(raw).ifBlank { fallback }
    }

    private fun sanitizeRawDeviceName(raw: String?): String =
        raw.orEmpty().replace(Regex("[\\p{Cntrl}]"), "").trim().take(32)

    /** 控制端接受：歌词/主题默认接受，样式默认不接受（本机样式独立）。 */
    var lanAcceptLyrics: Boolean
        get() = sp.getBoolean("lan_accept_lyrics", true)
        set(value) = sp.edit().putBoolean("lan_accept_lyrics", value).apply()

    var lanAcceptTheme: Boolean
        get() = sp.getBoolean("lan_accept_theme", true)
        set(value) = sp.edit().putBoolean("lan_accept_theme", value).apply()

    var lanAcceptStyle: Boolean
        get() = sp.getBoolean("lan_accept_style", false)
        set(value) = sp.edit().putBoolean("lan_accept_style", value).apply()

    /** 被控端权限：默认全开。allowControl = allowTransport && allowVolume && allowQueue（旧端兼容）。 */
    var lanAllowTransport: Boolean
        get() = sp.getBoolean("lan_allow_transport", true)
        set(value) = sp.edit().putBoolean("lan_allow_transport", value).apply()

    var lanAllowVolume: Boolean
        get() = sp.getBoolean("lan_allow_volume", true)
        set(value) = sp.edit().putBoolean("lan_allow_volume", value).apply()

    var lanAllowQueue: Boolean
        get() = sp.getBoolean("lan_allow_queue", true)
        set(value) = sp.edit().putBoolean("lan_allow_queue", value).apply()

    var lanAllowLyrics: Boolean
        get() = sp.getBoolean("lan_allow_lyrics", true)
        set(value) = sp.edit().putBoolean("lan_allow_lyrics", value).apply()

    var lanAllowTheme: Boolean
        get() = sp.getBoolean("lan_allow_theme", true)
        set(value) = sp.edit().putBoolean("lan_allow_theme", value).apply()

    var lanAllowStyle: Boolean
        get() = sp.getBoolean("lan_allow_style", true)
        set(value) = sp.edit().putBoolean("lan_allow_style", value).apply()

    var lanAllowPair: Boolean
        get() = sp.getBoolean("lan_allow_pair", true)
        set(value) = sp.edit().putBoolean("lan_allow_pair", value).apply()

    /** 被控端已发出的 token 记录：token -> {id,name,platform,at,lastSeen}。最多 10 台。 */
    var lanHostTokensJson: String
        get() = sp.getString("lan_host_tokens_json", "{}") ?: "{}"
        set(value) = sp.edit().putString("lan_host_tokens_json", value).apply()

    /** 被控端的主题覆盖（flat JSON）；空表示用本机主题。 */
    var lanHostThemeOverride: String?
        get() = sp.getString("lan_host_theme_override", null)?.takeIf { it.isNotBlank() }
        set(value) = sp.edit().putString("lan_host_theme_override", value?.takeIf { it.isNotBlank() }).apply()

    /**
     * 原生 StyleSync 的持久化状态（本机权威样式/样式目录/tuning 默认值/本机 flat 主题）。
     * 重启后先按它恢复权威样式，页面 hello 时再对齐；控制端接受样式期间它保存的是「本机快照」。
     */
    var styleSyncStateJson: String
        get() = sp.getString("style_sync_state_json", "{}") ?: "{}"
        set(value) = sp.edit().putString("style_sync_state_json", value).apply()

    /** 当前连接（或最近连接）的被控端设备 id，用于二维码/列表匹配与已配对判断。 */
    var lanHostId: String?
        get() = sp.getString("lan_host_id", null)?.takeIf { it.isNotBlank() }
        set(value) = sp.edit().putString("lan_host_id", value?.takeIf { it.isNotBlank() }).apply()

    /** 上一次连上的被控端 IP。换网络后重新扫描会覆盖。 */
    var lanHost: String?
        get() = sp.getString("lan_host", null)
        set(value) = sp.edit().putString("lan_host", value).apply()

    var lanPort: Int
        get() = sp.getInt("lan_port", 45871)
        set(value) = sp.edit().putInt("lan_port", value.coerceIn(1024, 65535)).apply()

    /** 配对换来的凭证；清空就是取消配对。 */
    var lanToken: String?
        get() = sp.getString("lan_token", null)
        set(value) = sp.edit().putString("lan_token", value).apply()

    var lanName: String?
        get() = sp.getString("lan_name", null)
        set(value) = sp.edit().putString("lan_name", value).apply()
}

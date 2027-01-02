package com.folialite

import android.app.Application
import android.content.Context
import android.content.Intent
import com.folialite.lyrics.LyricRepo
import com.folialite.media.BeatClock
import com.folialite.media.FoliaClient
import com.folialite.media.MediaRepo

class App : Application() {
    companion object {
        internal lateinit var settings: SettingsStore
            private set

        /** 始终指向实际 Activity，切换预设图标后既有通知和快捷方式仍可用。 */
        internal fun launchIntent(context: Context): Intent =
            if (BuildConfig.GECKO_BUILD) {
                Intent().setClassName(context, "com.folialite.gecko.GeckoWebUiActivity")
            } else {
                Intent(context, MainActivity::class.java)
            }
    }

    override fun onCreate() {
        super.onCreate()
        Prefs.init(this)
        settings = SettingsStore(filesDir, Prefs.uiStorageJson) { key, value, writer ->
            runCatching { RandomVisualizerStore.onSettingChanged(key) }
            WebViewBroadcast.onSettingChanged(key, value, writer)
        }
        MediaRepo.start(this)
        LyricRepo.start(this)
        // 原生拆词：监听歌词文档版本，拆好后广播给各 WebView 并驱动 Live Update 时间轴。
        com.folialite.lyrics.NativeLyricSegmentation.init(this)
        // 歌词 API（Lyricon / SuperLyric / LyricInfo）：按设置里的唯一模式启动对应通道。
        // API 现在要求真实 root；之前版本留下的启用状态如果已经失去 root，启动时清掉，
        // 避免非 root 用户绕过授权页继续使用。检查放后台，不卡启动。
        if (Prefs.lyricApiEnabled) {
            Thread {
                if (Root.isRooted()) {
                    com.folialite.lyricapi.LyricApiLink.refresh(this)
                    RootKeepAlive.sync(this)
                } else {
                    Prefs.lyricApiEnabled = false
                    com.folialite.lyricapi.LyricApiLink.refresh(this)
                }
            }.apply { isDaemon = true }.start()
        }
        // 智能动感的数据源：跟着系统媒体会话换曲，向同一台手机上的 Folia 反查拍点/鼓点/
        // 人声能量，并给出连续播放位置。网页那侧只负责把这些交给原版表现层
        // （见 media/BeatClock.kt 的头注释）。
        BeatClock.setEnabled(Prefs.smartBeatEnabled)
        MediaRepo.addListener { BeatClock.onMediaStateChanged(this) }
        // Live Update 歌词：设置开着时把前台服务拉起来；换歌/暂停恢复就立刻刷新当前分词。
        runCatching { com.folialite.liveupdate.LiveUpdateLyricsService.sync(this) }
        MediaRepo.addListener { runCatching { com.folialite.liveupdate.LiveUpdateLyricsService.refreshNow() } }
        // 每首随机动画由原生在换歌时先选好并广播；主界面 WebView 在后台被冻结也不影响。
        MediaRepo.addListener { runCatching { RandomVisualizerStore.onMediaStateChanged() } }
        // 启动时如果随机开关本来就开着，先按当前歌曲补一次（第一次 MediaRepo 回调前也可能已有状态）。
        runCatching { RandomVisualizerStore.onMediaStateChanged() }
        // 桌面图标选了「当前歌曲封面」跟随：系统媒体换歌/补封面时更新同一个桌面快捷方式。
        MediaRepo.addListener { runCatching { AppIconManager.onNowPlayingChanged(this) } }
        // 联动的 Provider 观察者：只在开关打开且真装着 Folia 时注册。
        // 它只把队列缓存标脏；前端那 700ms 的 state() 轮询要的是播放位置，躲不开，
        // 但队列/特征不必每次都跨进程重查（见 FoliaClient.syncObserver）。
        if (Prefs.foliaLinkEnabled && FoliaClient.isInstalled(this)) {
            FoliaClient.syncObserver(this, true)
        }
        // 多端同步：按角色/总开关收敛——控制端起轮询并接上外部播放源（连上之前不影响原有行为），
        // 被控端起前台服务（Android 12+ 若被系统拒绝，SyncHostService 会退化成进程内直起）。
        com.folialite.lan.LanLink.attach(this)
        com.folialite.lan.LanLink.refresh()
        UpdateChecker.check(false)
    }
}

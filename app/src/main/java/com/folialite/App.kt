package com.folialite

import android.app.Application
import com.folialite.lyrics.LyricRepo
import com.folialite.media.BeatClock
import com.folialite.media.FoliaClient
import com.folialite.media.MediaRepo

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Prefs.init(this)
        SettingsStore.init(this)
        AiCloudCache.init(this)
        MediaRepo.start(this)
        LyricRepo.start(this)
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
        // 联动的 Provider 观察者：只在开关打开且真装着 Folia 时注册。
        // 它只把队列缓存标脏；前端那 700ms 的 state() 轮询要的是播放位置，躲不开，
        // 但队列/特征不必每次都跨进程重查（见 FoliaClient.syncObserver）。
        if (Prefs.foliaLinkEnabled && FoliaClient.isInstalled(this)) {
            FoliaClient.syncObserver(this, true)
        }
        // 局域网联动：目标是「电脑」时，启动就把外部播放源接上（连上之前不影响任何原有行为）。
        com.folialite.lan.LanLink.attach(this)
        com.folialite.lan.LanLink.startIfEnabled()
        UpdateChecker.check(false)
    }
}

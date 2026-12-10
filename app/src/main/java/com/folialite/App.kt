package com.folialite

import android.app.Application
import com.folialite.lyrics.LyricRepo
import com.folialite.media.MediaRepo

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Prefs.init(this)
        SettingsStore.init(this)
        AiCloudCache.init(this)
        MediaRepo.start(this)
        LyricRepo.start(this)
        UpdateChecker.check(false)
    }
}

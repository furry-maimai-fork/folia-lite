package com.folialite.wallpaper

import android.app.Activity
import android.app.WallpaperManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent

/**
 * 「壁纸显示」的授权 / 替换引导。
 *
 * Android 没有给动态壁纸的运行时权限弹窗：用户把本应用的 WallpaperService 选成当前壁纸
 * 就是授权。这里直接拉起系统给本应用壁纸的预览页（CHANGE_LIVE_WALLPAPER），用户点
 * 「设为壁纸 / 应用」即可替换掉当前壁纸；个别 ROM 没有这个入口时退回系统壁纸选择器。
 */
object WallpaperGuide {
    private fun launch(context: Context, intent: Intent): Boolean = runCatching {
        if (context !is Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        true
    }.getOrDefault(false)

    /** 打开系统动态壁纸预览；返回是否成功拉起系统界面。 */
    fun open(context: Context): Boolean {
        val component = ComponentName(context, FoliaWallpaperService::class.java)
        val direct = Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER).apply {
            putExtra(WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT, component)
        }
        if (launch(context, direct)) return true
        if (launch(context, Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER))) return true
        return launch(context, Intent(Intent.ACTION_SET_WALLPAPER))
    }
}

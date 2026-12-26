package com.folialite.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Bundle

/** 桌面歌词小部件的入口：启停渲染服务，尺寸变化时让服务按新的宽高重建虚拟屏。 */
class FoliaWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        FoliaWidgetStageService.requestRefresh(context)
    }

    override fun onEnabled(context: Context) {
        FoliaWidgetStageService.requestRefresh(context)
    }

    override fun onDisabled(context: Context) {
        FoliaWidgetStageService.stop(context)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        FoliaWidgetStageService.requestRefresh(context)
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        FoliaWidgetStageService.requestRefresh(context)
    }
}

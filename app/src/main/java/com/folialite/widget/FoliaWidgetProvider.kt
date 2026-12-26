package com.folialite.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.os.Bundle

/** 桌面歌词小部件的入口：启停渲染服务，尺寸变化时让服务按新的宽高重建虚拟屏。 */
open class FoliaWidgetProvider : AppWidgetProvider() {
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

/** 1 号固定样式小部件：样式由设置里的「小部件 1 样式」决定，不跟随全局切换。 */
class FoliaWidgetSlot1Provider : FoliaWidgetProvider()

/** 2 号固定样式小部件。 */
class FoliaWidgetSlot2Provider : FoliaWidgetProvider()

/** 3 号固定样式小部件。 */
class FoliaWidgetSlot3Provider : FoliaWidgetProvider()

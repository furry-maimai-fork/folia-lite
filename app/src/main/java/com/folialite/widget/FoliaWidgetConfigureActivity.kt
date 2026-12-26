package com.folialite.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle

/**
 * 添加小部件时由桌面启动的零界面配置页。
 * 它在前台请求启动渲染服务，避免 Android 12+ 的后台 FGS 启动限制让新加的小部件一直黑屏。
 */
class FoliaWidgetConfigureActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        val result = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            setResult(RESULT_CANCELED, result)
            finish()
            return
        }
        FoliaWidgetStageService.requestRefresh(this)
        setResult(RESULT_OK, result)
        finish()
    }
}

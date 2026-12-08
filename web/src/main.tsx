// 第一个 import：限流器在 frameRateLimiter 模块求值时安装，这里最早引入它并挂上运行中的监听。
import './frameRateBoot';
import React from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import zhCN from '@/i18n/locales/zh-CN';
import './tw.css';
import '@/components/modal/settings/kit/kit.css';
import './lite.css';
import LiteApp from './app/LiteApp';
import LiteOverlayApp from './app/LiteOverlayApp';
import { reloadLiteModSettings } from './app/liteModSettings';
import { installModFontInjection } from './app/modFontInjection';
import { restoreNativeFont } from './app/nativeFont';
import './app/spectrum';

// src/main.tsx
// Folia-Lite 的 WebView 前端入口。页面里的组件全部来自 folia-major（电台墙、播放页、面板、播放胶囊），
// 这里只装语言、全局样式和外壳；数据由 app/useLiteModel 从原生桥读。

// Lite 自己注册的歌词来源名：原版匹配窗口的来源页签从这里取名字。
const translation = {
    ...zhCN,
    options: {
        ...(zhCN as any).options,
        playerControlSlotAction_hud: 'HUD 投影',
    },
    liteLyrics: {
        all: '全部',
        netease: '网易云音乐',
        qq: 'QQ 音乐',
        kugou: '酷狗音乐',
        qishui: '汽水音乐',
        lrclib: 'LRCLIB',
    },
};

i18n.use(initReactI18next).init({
    lng: 'zh-CN',
    fallbackLng: 'zh-CN',
    resources: { 'zh-CN': { translation } },
    interpolation: { escapeValue: false },
    returnNull: false,
});

// 帧率上限在 frameRateLimiter 模块求值时安装（每个 WebView 启动时按 localStorage 生效），
// frameRateBoot 只补运行中的 storage 事件和原生广播。
// 主界面改了模组设置后由原生广播到这里：重读 localStorage，挂载中的模组跟着重建。
(window as unknown as { __foliaSettingsChanged?: () => void }).__foliaSettingsChanged = () => {
    reloadLiteModSettings();
};

// 上传字体先挂进宿主文档（主界面/悬浮窗/锁屏/妙控窗共用同一个 origin 的 localStorage），
// 再装模组字体注入：模组的 srcdoc 舞台页看不到宿主的 @font-face，靠这里抄过去。
restoreNativeFont();
installModFontInjection();

const root = createRoot(document.getElementById('root')!);
const params = new URLSearchParams(window.location.search);
const overlayMode = params.get('mode') === 'overlay';
const lockMode = params.get('lock') === '1';
const remoteMode = params.get('page') === 'remote';
root.render(overlayMode ? <LiteOverlayApp /> : <LiteApp />);

// The overlay/lock/remote windows have a different origin, so publish the
// settings snapshot that the inline bootstrap script restores there.
if (!overlayMode && !lockMode && !remoteMode) {
    const nativeApi = window.FoliaNative as unknown as {
        saveUiStorage?: (json: string) => void;
    } | undefined;
    if (nativeApi?.saveUiStorage) {
        let last = '';
        const sync = () => {
            try {
                const data: Record<string, string> = {};
                for (let index = 0; index < localStorage.length; index += 1) {
                    const key = localStorage.key(index);
                    if (!key || key === '__folia_sync_at') continue;
                    data[key] = localStorage.getItem(key) ?? '';
                }
                const base = JSON.stringify(data);
                if (base === last) return;
                last = base;
                const stamp = String(Date.now());
                localStorage.setItem('__folia_sync_at', stamp);
                data.__folia_sync_at = stamp;
                nativeApi.saveUiStorage?.(JSON.stringify(data));
            } catch (_) {
                // ignore storage quota / private mode
            }
        };
        window.setTimeout(sync, 800);
        window.setInterval(sync, 2000);
    }
}

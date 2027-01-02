// 第一个 import：限流器在 frameRateLimiter 模块求值时安装，这里最早引入它并挂上运行中的监听。
import './frameRateBoot';
import React from 'react';
import { createRoot } from 'react-dom/client';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '@/i18n/locales/en';
import zhCN from '@/i18n/locales/zh-CN';
import zhTW from 'virtual:folia-locale-zh-TW';
import ind from '@/i18n/locales/in';
import vi from '@/i18n/locales/vi';
import { liteLocales, type LiteLanguage } from './i18n/liteLocales';
import { liteSettingsLocales } from './i18n/liteSettingsLocales';
import { autoLocales } from './i18n/autoLocales';
import { applyLiteLanguage, readLiteLanguagePreference } from './i18n/liteLanguage';
import './tw.css';
import '@/components/modal/settings/kit/kit.css';
import './lite.css';
import LiteApp from './app/LiteApp';
import LiteOverlayApp from './app/LiteOverlayApp';
import LiteFatalBoundary from './app/LiteFatalBoundary';
import { reloadLiteModSettings } from './app/liteModSettings';
import { installModFontInjection } from './app/modFontInjection';
import { restoreNativeFont } from './app/nativeFont';
import { installLiteRangeGuard } from './app/liteRangeGuard';
import './app/spectrum';
import { prewarmSavedVisualizer, prewarmVisualizersWhenIdle } from '@/components/visualizer/prewarmVisualizers';

// 原版贡献者页面用 window.open 打开外部主页；Android WebView 不会自己开新窗，交给系统浏览器。
const browserOpen = window.open.bind(window);
window.open = ((url?: string | URL, target?: string, features?: string) => {
    const href = typeof url === 'string' ? url : url?.toString() ?? '';
    const native = (window as unknown as { FoliaNative?: { openUrl?: (address: string) => void } }).FoliaNative;
    if (/^https?:\/\//i.test(href) && native?.openUrl) {
        native.openUrl(href);
        return null;
    }
    return browserOpen(url, target, features);
}) as typeof window.open;

// src/main.tsx
// Folia-Lite 的 WebView 前端入口。页面里的组件全部来自 folia-major（电台墙、播放页、面板、播放胶囊），
// 这里只装语言、全局样式和外壳；数据由 app/useLiteModel 从原生桥读。

// Lite 自己注册的歌词来源名：原版匹配窗口的来源页签从这里取名字。
// 语言集合在宿主五种语言之外加了 Lite 自己的 miao（简体喵文）；
// 上游组件的文案直接用宿主自己的 locale 文件，喵文下以简体中文兜底。
const sourceLabels: Record<LiteLanguage, Record<string, string>> = {
    'zh-CN': { all: '全部', netease: '网易云音乐', qq: 'QQ 音乐', kugou: '酷狗音乐', kuwo: '酷我音乐', qishui: '汽水音乐', lrclib: 'LRCLIB' },
    miao: { all: '全部', netease: '网易云音乐', qq: 'QQ 音乐', kugou: '酷狗音乐', kuwo: '酷我音乐', qishui: '汽水音乐', lrclib: 'LRCLIB' },
    'zh-TW': { all: '全部', netease: '網易雲音樂', qq: 'QQ 音樂', kugou: '酷狗音樂', kuwo: '酷我音樂', qishui: '汽水音樂', lrclib: 'LRCLIB' },
    en: { all: 'All', netease: 'NetEase Cloud Music', qq: 'QQ Music', kugou: 'Kugou Music', kuwo: 'Kuwo Music', qishui: 'Soda Music', lrclib: 'LRCLIB' },
    in: { all: 'Semua', netease: 'NetEase Cloud Music', qq: 'QQ Music', kugou: 'Kugou Music', kuwo: 'Kuwo Music', qishui: 'Soda Music', lrclib: 'LRCLIB' },
    vi: { all: 'Tất cả', netease: 'NetEase Cloud Music', qq: 'QQ Music', kugou: 'Kugou Music', kuwo: 'Kuwo Music', qishui: 'Soda Music', lrclib: 'LRCLIB' },
};

const withLite = (base: Record<string, unknown>, language: LiteLanguage) => ({
    ...base,
    options: {
        ...(base as { options?: Record<string, unknown> }).options,
        playerControlSlotAction_hud: 'HUD',
    },
    liteLyrics: sourceLabels[language],
    lite: { ...liteLocales[language], ...liteSettingsLocales[language], ...autoLocales[language] },
});

const initialLanguage = applyLiteLanguage(readLiteLanguagePreference());

i18n.use(initReactI18next).init({
    lng: initialLanguage,
    fallbackLng: 'zh-CN',
    supportedLngs: ['en', 'zh-CN', 'miao', 'zh-TW', 'in', 'vi'],
    resources: {
        en: { translation: withLite(en, 'en') },
        'zh-CN': { translation: withLite(zhCN, 'zh-CN') },
        miao: { translation: withLite(zhCN, 'miao') },
        'zh-TW': { translation: withLite(zhTW as Record<string, unknown>, 'zh-TW') },
        in: { translation: withLite(ind, 'in') },
        vi: { translation: withLite(vi, 'vi') },
    },
    interpolation: { escapeValue: false },
    returnNull: false,
});

/*
 * 宿主的 i18n/config 也会在模块加载时 init 同一个 i18next 实例（默认按系统语言），
 * 它的异步 init 有时会在我们之后落地，把语言又拉回系统语言，导致歌词来源名/「逐字」
 * 这些走宿主 t() 的文案不跟精简版的语言。这里在 init / 页面 load 后再压一次。
 */
const ensureMiaoResource = () => {
    // 宿主的 i18n/config 也会用五语言初始化同一个实例，会把 supportedLngs 和资源覆盖掉；
    // 喵文只存在于 Lite，所以每次复核语言时把它补回去。
    if (!i18n.hasResourceBundle('miao', 'translation')) {
        i18n.addResourceBundle('miao', 'translation', withLite(zhCN, 'miao'), true, true);
    }
    const supported = Array.isArray(i18n.options.supportedLngs) ? i18n.options.supportedLngs : [];
    if (!supported.includes('miao')) {
        i18n.options.supportedLngs = [...supported, 'miao'];
    }
};
const enforceLiteLanguage = () => {
    ensureMiaoResource();
    applyLiteLanguage(readLiteLanguagePreference());
};
i18n.on('initialized', enforceLiteLanguage);
window.setTimeout(enforceLiteLanguage, 0);
window.addEventListener('load', enforceLiteLanguage, { once: true });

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
// 滑杆防误触：竖直滚动时不要在滑杆上改值。
installLiteRangeGuard();

const root = createRoot(document.getElementById('root')!);
const params = new URLSearchParams(window.location.search);
const overlayMode = params.get('mode') === 'overlay';
// 任何界面渲染异常都不该把整页卸成黑屏：至少留一个重新加载按钮。
// 贴在别的 App 上的窗口（悬浮窗/妙控窗/锁屏）例外：不画错误页，只弹系统 Toast 再悄悄重载。
const remoteMode = params.get('page') === 'remote';
const lockMode = params.get('lock') === '1';
const matchMode = params.get('match') === '1';
// 只在常驻的播放主界面做上游的样式预热；悬浮窗、锁屏、妙控窗、壁纸和歌词匹配页各有自己的
// WebView，在那边再开隐藏 WebGL 上下文只会抢 GPU。启动时准备当前保存的样式，首屏后串行空闲准备其他。
const warmMainVisualizers = !overlayMode && !remoteMode && !lockMode && !matchMode;
if (warmMainVisualizers) prewarmSavedVisualizer();
root.render(
    <LiteFatalBoundary quiet={overlayMode || remoteMode || lockMode}>
        {overlayMode ? <LiteOverlayApp /> : <LiteApp />}
    </LiteFatalBoundary>,
);
if (warmMainVisualizers) prewarmVisualizersWhenIdle();

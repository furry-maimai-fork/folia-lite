// src/i18n/liteLanguage.ts
// Lite 的界面语言偏好：默认跟随系统；连上被控端后由多端同步状态里的语言覆盖。
// 支持宿主五种语言（en / zh-CN / zh-TW / in / vi），外加 Lite 自己的 miao（简体喵文）。

import i18n from 'i18next';
import { setLanguage } from '../bridge';
import { LITE_LANGUAGES, type LiteLanguage } from './liteLocales';

export type LiteLanguagePreference = 'system' | LiteLanguage;

export const LITE_LANGUAGE_STORAGE_KEY = 'lite_app_language';

export const normalizeLiteLanguage = (value: string | null | undefined): LiteLanguage => {
    const raw = String(value || '').trim();
    if (!raw) return 'en';
    const lowered = raw.toLowerCase();
    if (lowered === 'in' || lowered.startsWith('id')) return 'in';
    if (lowered === 'vi' || lowered.startsWith('vi-')) return 'vi';
    if (lowered.startsWith('zh')) {
        return /(hant|tw|hk|mo)/.test(lowered) ? 'zh-TW' : 'zh-CN';
    }
    return (LITE_LANGUAGES as readonly string[]).includes(lowered) ? (lowered as LiteLanguage) : 'en';
};

export const detectLiteSystemLanguage = (): LiteLanguage => normalizeLiteLanguage(
    typeof navigator !== 'undefined' ? (navigator.languages?.[0] ?? navigator.language) : 'en',
);

export const readLiteLanguagePreference = (): LiteLanguagePreference => {
    if (typeof window === 'undefined') return 'system';
    const saved = window.localStorage.getItem(LITE_LANGUAGE_STORAGE_KEY);
    if (saved === 'system') return 'system';
    if (saved && (LITE_LANGUAGES as readonly string[]).includes(saved)) return saved as LiteLanguage;
    return 'system';
};

export const applyLiteLanguage = (preference: LiteLanguagePreference): LiteLanguage => {
    const language = preference === 'system' ? detectLiteSystemLanguage() : preference;
    if (i18n.language !== language) void i18n.changeLanguage(language);
    if (typeof document !== 'undefined') document.documentElement.lang = language === 'miao' ? 'zh-CN' : language;
    setLanguage(language);
    return language;
};

export const setLiteLanguagePreference = (preference: LiteLanguagePreference) => {
    if (typeof window !== 'undefined') window.localStorage.setItem(LITE_LANGUAGE_STORAGE_KEY, preference);
    return applyLiteLanguage(preference);
};

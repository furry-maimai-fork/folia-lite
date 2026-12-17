import type { DualTheme, Theme } from '@/types';
import {
    normalizeLanPermissions,
    normalizeLanRole,
    normalizeLanTheme,
    type LanAccept,
    type LanPermissions,
    type LanRole,
    type LanState,
    type LanTheme,
} from '../bridge';

// src/app/lanSync.ts
// 多端同步（v2）里不碰 React 的小工具：角色/接受/权限归一化、扁平主题与 DualTheme 互转。
// 旧版原生缺字段时都在这里兜底，界面和同步 hook 共用同一套判断。

export const LAN_DEFAULT_ACCEPT: LanAccept = { lyrics: true, theme: true, style: false };

export const resolveLanRole = (lan: LanState | undefined | null): LanRole => {
    if (!lan) return 'device';
    return normalizeLanRole(lan.role, normalizeLanRole(lan.target, 'device'));
};

export const resolveLanAccept = (lan: LanState | undefined | null): LanAccept => {
    const raw = lan?.accept;
    if (!raw || typeof raw !== 'object') return { ...LAN_DEFAULT_ACCEPT };
    return {
        lyrics: raw.lyrics !== false,
        theme: raw.theme !== false,
        style: raw.style === true,
    };
};

/**
 * 被控端当前权限。控制端读远程 permissions（旧模组没有时按「全开」兜底），
 * 被控端读本机 hostService.permissions（缺省全开）；KT 没有权限概念，返回 null。
 */
export const resolveLanPermissions = (lan: LanState | undefined | null): LanPermissions | null => {
    const role = resolveLanRole(lan);
    if (role === 'device') return null;
    if (lan?.permissions && typeof lan.permissions === 'object') {
        return normalizeLanPermissions(lan.permissions, true);
    }
    if (lan?.hostService?.permissions && typeof lan.hostService.permissions === 'object') {
        return normalizeLanPermissions(lan.hostService.permissions, true);
    }
    return normalizeLanPermissions(null, true);
};

/** 控制端已连上被控端（旧 native 的 target='lan' 已在 readState 归一化成 control）。 */
export const isLanControlLinked = (lan: LanState | undefined | null): boolean => (
    resolveLanRole(lan) === 'control' && Boolean(lan?.connected)
);

/** 被控端服务应当运行：角色=host 且总开关开着。 */
export const isLanHostActive = (lan: LanState | undefined | null): boolean => (
    resolveLanRole(lan) === 'host' && lan?.enabled !== false
);

/** 控制端正在跟随被控端样式：已连接 + 接受样式。 */
export const isLanStyleFollowActive = (lan: LanState | undefined | null): boolean => (
    isLanControlLinked(lan) && resolveLanAccept(lan).style
);

export type LanStyleIntensity = 'calm' | 'normal' | 'chaotic';

export const normalizeLanIntensity = (value: unknown): LanStyleIntensity => (
    value === 'calm' || value === 'chaotic' ? value : 'normal'
);

/** 扁平远端主题 → DualTheme（强调色 + 关键词高亮色）；一个颜色都没有就返回 null。 */
export const flatLanThemeToDual = (value: unknown, fallbackName = 'Host theme'): DualTheme | null => {
    const remote = normalizeLanTheme(value);
    if (!remote) return null;
    if (!remote.accentColor && !remote.primaryColor) return null;
    const dark = {
        name: remote.name || fallbackName,
        backgroundColor: remote.backgroundColor || '#0b0b10',
        primaryColor: remote.primaryColor || '#f5f5f7',
        secondaryColor: remote.secondaryColor || 'rgba(255,255,255,0.62)',
        accentColor: remote.accentColor || '#8b7bff',
        wordColors: Array.isArray(remote.wordColors) ? remote.wordColors : [],
        fontStyle: 'sans',
        isDaylight: Boolean(remote.isDaylight),
        animationIntensity: 'normal',
    } as Theme;
    return { dark, light: { ...dark, isDaylight: true } as Theme };
};

/** 本机当前主题 → 扁平主题（host 宿主代理推送给原生 / 控制端覆盖被控端用）。 */
export const flatThemeFromLocal = (local: Theme): LanTheme => {
    const themed = local as Theme & { isDaylight?: boolean };
    return {
        name: themed.name || '',
        accentColor: themed.accentColor || '',
        primaryColor: themed.primaryColor || '',
        secondaryColor: themed.secondaryColor || '',
        backgroundColor: themed.backgroundColor || '',
        isDaylight: Boolean(themed.isDaylight),
        wordColors: Array.isArray(themed.wordColors) ? themed.wordColors : [],
    };
};

/** 设备平台显示名（发现列表/客户端列表用）。 */
export const lanPlatformLabel = (platform: string | undefined | null): string => {
    const value = String(platform || '').toLowerCase();
    if (value === 'android') return 'Android';
    if (value === 'win32' || value === 'windows') return 'Windows';
    if (value === 'darwin' || value === 'macos' || value === 'mac') return 'macOS';
    if (value === 'linux') return 'Linux';
    return platform ? String(platform) : '';
};

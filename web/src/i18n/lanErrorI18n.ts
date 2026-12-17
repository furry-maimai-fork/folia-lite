import { lt, ltp } from './liteT';

// src/i18n/lanErrorI18n.ts
// 原生 LAN 错误（LanLink.kt）是中文硬编码；这里按原文映射到当前界面语言，未知错误原样回退。
// 新增原生错误时在这里补一条；文案 key 在 liteLocales.ts 的 link.err.* 下（6 语言含 miao）。

type ExactEntry = [key: string, fallback: string];

const EXACT: Record<string, ExactEntry> = {
    '没有找到局域网地址，先连上 Wi-Fi': ['link.err.noWifi', '没有找到局域网地址，先连上 Wi-Fi'],
    '没找到设备：确认对方已开启多端同步且在同一 Wi-Fi': ['link.err.noDevice', '没找到设备：确认对方已开启多端同步且在同一 Wi-Fi'],
    '先扫描，找到设备再连': ['link.err.scanFirst', '先扫描，找到设备再连'],
    '配对失效，请重新扫码或输入被控端显示的 6 位配对码': ['link.err.pairInvalidCode', '配对失效，请重新扫码或输入被控端显示的 6 位配对码'],
    '配对码是 6 位数字（被控端设置页上有）': ['link.err.codeFormat', '配对码是 6 位数字（被控端设置页上有）'],
    '配对码不对，看被控端上的那 6 位': ['link.err.codeWrong', '配对码不对，看被控端上的那 6 位'],
    '配对码过期了，让被控端刷新一个': ['link.err.codeExpired', '配对码过期了，让被控端刷新一个'],
    '被控端关掉了「允许新设备配对」': ['link.err.pairingClosed', '被控端关掉了「允许新设备配对」'],
    '被控端还没打开配对页，先在对方设备上进入多端同步设置': ['link.err.pairWindowClosed', '被控端还没打开配对页，先在对方设备上进入多端同步设置'],
    '配对已暂停，等一分钟再试': ['link.err.pairBlocked', '配对已暂停，等一分钟再试'],
    '这是本机自己的二维码，请扫另一台设备': ['link.err.ownQr', '这是本机自己的二维码，请扫另一台设备'],
    '配对失效，请重新扫码': ['link.err.pairExpired', '配对失效，请重新扫码'],
    '对方未开放播放控制权限': ['link.err.permTransport', '对方未开放播放控制权限'],
    '对方未开放音量控制权限': ['link.err.permVolume', '对方未开放音量控制权限'],
    '对方未开放队列控制权限': ['link.err.permQueue', '对方未开放队列控制权限'],
    '对方未开放歌词回写权限': ['link.err.permLyrics', '对方未开放歌词回写权限'],
    '对方未开放主题修改权限': ['link.err.permTheme', '对方未开放主题修改权限'],
    '对方未开放样式修改权限': ['link.err.permStyle', '对方未开放样式修改权限'],
    '对方未开放该操作权限': ['link.err.permOther', '对方未开放该操作权限'],
    '对方不支持进度跳转': ['link.err.noSeek', '对方不支持进度跳转'],
    '对方不支持从队列点歌': ['link.err.noPlayIndex', '对方不支持从队列点歌'],
    '对方不支持打乱队列': ['link.err.noShuffle', '对方不支持打乱队列'],
    '对方不支持样式回写': ['link.err.noStyleWrite', '对方不支持样式回写'],
    '样式数据无效': ['link.err.styleInvalid', '样式数据无效'],
    '样式数据里没有可应用字段': ['link.err.styleEmpty', '样式数据里没有可应用字段'],
    '对方不支持主题回写': ['link.err.noThemeWrite', '对方不支持主题回写'],
    '主题数据无效': ['link.err.themeInvalid', '主题数据无效'],
    '主题里没有可识别字段': ['link.err.themeEmpty', '主题里没有可识别字段'],
    '还没连上被控端': ['link.err.notConnected', '还没连上被控端'],
    '对方不支持歌词回写': ['link.err.noLyricsWrite', '对方不支持歌词回写'],
    '本机当前没有可推送的歌词': ['link.err.noLyrics', '本机当前没有可推送的歌词'],
    '当前歌词来自被控端，无需回写': ['link.err.lyricsRemote', '当前歌词来自被控端，无需回写'],
    '对方拒绝操作（无权限）': ['link.err.rejectedNoPerm', '对方拒绝操作（无权限）'],
    '对方不支持该操作': ['link.err.noOperation', '对方不支持该操作'],
    '命令参数有误': ['link.err.badParams', '命令参数有误'],
};

type PatternEntry = {
    pattern: RegExp;
    key: string;
    fallback: string;
    params: (match: RegExpMatchArray) => Record<string, string | number>;
};

const PATTERNS: PatternEntry[] = [
    {
        pattern: /^连不上设备（(.+):(\d+)）$/,
        key: 'link.err.connectPeer',
        fallback: '连不上设备（{{host}}:{{port}}）',
        params: match => ({ host: match[1], port: match[2] }),
    },
    {
        pattern: /^连不上被控端（(.+):(\d+)）$/,
        key: 'link.err.connectHost',
        fallback: '连不上被控端（{{host}}:{{port}}）',
        params: match => ({ host: match[1], port: match[2] }),
    },
    {
        pattern: /^配对失败（(\d+)）$/,
        key: 'link.err.pairFailed',
        fallback: '配对失败（{{code}}）',
        params: match => ({ code: match[1] }),
    },
    {
        pattern: /^对方拒绝操作（(.+)）$/,
        key: 'link.err.rejected',
        fallback: '对方拒绝操作（{{code}}）',
        params: match => ({ code: match[1] }),
    },
];

/** 把原生 LAN 错误原文映射成当前语言；未知原文原样返回。 */
export const localizeLanError = (raw: string | null | undefined): string => {
    const text = String(raw ?? '').trim();
    if (!text) return '';
    const exact = EXACT[text];
    if (exact) return lt(exact[0], exact[1]);
    for (const entry of PATTERNS) {
        const match = text.match(entry.pattern);
        if (match) return ltp(entry.key, entry.fallback, entry.params(match));
    }
    return text;
};

export default localizeLanError;

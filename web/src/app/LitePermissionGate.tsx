import { useMemo, useState } from 'react';
import { BellRing, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { useKitReducedMotion, kitMotionTokens } from '@/components/modal/settings/kit/motion';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import type { Theme } from '@/types';
import { copyText, hasRoot, openPermission, setLyricApiEnabled, setLyricApiMode } from '../bridge';

import { lt } from '../i18n/liteT';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
// src/app/LitePermissionGate.tsx
// 没有「通知使用权」时挡在最前面的网页提示：内容全部是网页 UI（原版 kit 的配色和字体），
// 没有关闭按钮，也不能从底下的界面绕过去。授权后下一次轮询（或 onResume 的 __foliaResume）
// 会把 state.notificationAccess 翻成 true，整页自动进入。

type Props = {
    theme: Theme;
    onRecheck: () => void;
    packageName?: string;
    notificationAccess: boolean;
};

const STEPS = [
    lt("auto.dc84eb7a8e", "点下面按钮，去系统「通知使用权」里开启"),
    lt("auto.53dd787535", "找到「Folia-Lite」，打开右侧开关"),
    lt("auto.57b832f80e", "切回来会自动继续，不用重开 App"),
];

export default function LitePermissionGate({ theme, onRecheck, packageName, notificationAccess }: Props) {
    const reduced = useKitReducedMotion();
    const [opened, setOpened] = useState(false);
    const [copied, setCopied] = useState(false);
    const [apiPickerOpen, setApiPickerOpen] = useState(false);
    const [apiNotice, setApiNotice] = useState('');
    const adbCommand = `adb shell cmd notification allow_listener ${packageName || 'folia.maimai.cn'}/com.folialite.media.MediaNotificationListener`;
    const copyAdbCommand = () => {
        copyText(adbCommand);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    };
    const requestNotificationPermission = () => {
        setOpened(true);
        openPermission('notification');
    };
    const showRootRequiredToast = () => {
        // 没有通知权限时，给非 root 用户一个直接回到通知授权的入口。
        const canUseNotification = !notificationAccess;
        setStatusMessage({
            type: 'error',
            text: lt('root.required', '需要 root 权限才能打开歌词 API'),
            subtitle: canUseNotification
                ? lt('permission.noRootHint', '没有 root？授权通知权限也可以')
                : undefined,
            actionLabel: canUseNotification
                ? lt('permission.authorizeNotification', '授权通知权限')
                : undefined,
            onAction: canUseNotification ? requestNotificationPermission : undefined,
            durationMs: canUseNotification ? 6000 : 3000,
        });
    };
    const openApiPicker = () => {
        // 面板只对 root 用户开放；非 root 用原版状态浮层提示，右上角仍可打叉关闭。
        if (!hasRoot()) {
            showRootRequiredToast();
            return;
        }
        setApiPickerOpen(true);
    };
    const selectReceiveApi = (mode: string) => {
        // 接收模式不要求电池白名单；先关掉再切，避免旧模式是发送模式时被拦截。
        setLyricApiEnabled(false);
        setApiPickerOpen(false);
        const modeOk = setLyricApiMode(mode);
        const enabledOk = modeOk && setLyricApiEnabled(true);
        if (!modeOk || !enabledOk) {
            setApiNotice('');
            showRootRequiredToast();
            window.setTimeout(onRecheck, 150);
            return;
        }
        setApiNotice(mode === 'recv_lyricinfo'
            ? lt('permission.lyricInfoNeedsNotification', '已选择接收 LyricInfo；它仍需要通知使用权。')
            : '');
        window.setTimeout(onRecheck, 150);
    };
    const apiOptions = [
        {
            mode: 'recv_superlyric',
            label: lt('settings.lyricApiRecvSuperLyric', '接收SuperLyric'),
            hint: lt('permission.pickerSuperLyricHint', '不需要通知使用权，直接接收 SuperLyric 歌词。'),
        },
        {
            mode: 'recv_lyricon',
            label: lt('settings.lyricApiRecvLyricon', '接收 Lyricon'),
            hint: lt('permission.pickerLyriconHint', '需要已激活的 Lyricon 核心服务；不需要通知使用权。'),
        },
        {
            mode: 'recv_lyricinfo',
            label: lt('settings.lyricApiRecvLyricInfo', '接收LyricInfo'),
            hint: lt('permission.pickerLyricInfoHint', '仍需要通知使用权，才能读取系统的 LyricInfo 数据。'),
        },
    ];

    const style = useMemo(() => ({
        ...settingsTokens(false, theme),
        ...kitMotionTokens(reduced),
        background: `radial-gradient(120% 90% at 50% -10%, ${theme.accentColor}40 0%, transparent 58%), linear-gradient(180deg, #0a0a0e 0%, #050507 100%)`,
    }), [theme, reduced]);

    return (
        <div
            className="st-window fixed inset-0 z-[500] flex items-center justify-center overflow-y-auto px-5 py-8 text-[color:var(--st-t1)]"
            style={style}
            role="dialog"
            aria-modal="true"
            aria-labelledby="lite-permission-title"
            data-testid="permission-gate"
        >
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
                <div
                    className="absolute -top-28 left-1/2 h-72 w-72 -translate-x-1/2 rounded-full opacity-25 blur-3xl"
                    style={{ background: theme.accentColor }}
                />
                <div className="absolute -bottom-32 -right-20 h-72 w-72 rounded-full bg-sky-400/10 blur-3xl" />
            </div>

            <div className="relative w-full max-w-[350px] rounded-3xl border border-white/10 bg-white/[0.055] p-6 shadow-2xl backdrop-blur-2xl">
                <div className="flex items-center justify-between">
                    <div
                        className="flex h-12 w-12 items-center justify-center rounded-2xl text-[color:var(--st-accent)]"
                        style={{ background: `${theme.accentColor}1f` }}
                    >
                        <BellRing size={24} />
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/20 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-300">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400" />{lt("auto.86bddceb9d", "未授权")}</span>
                </div>

                <h1 id="lite-permission-title" className="mt-5 text-[19px] font-bold leading-6">{lt("auto.7d412a3e65", "需要通知使用权")}</h1>
                <p className="mt-2 text-[13px] leading-6 text-[color:var(--st-t2)]">{lt("auto.d6d128742a", "Folia-Lite 需要通知使用权，才能认出歌曲、显示歌词和控制播放")}</p>

                <ol className="mt-4 space-y-2.5">
                    {STEPS.map((step, index) => (
                        <li key={step} className="flex gap-2.5 text-[12px] leading-5 text-[color:var(--st-t2)]">
                            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--st-fill)] text-[10px] font-semibold text-[color:var(--st-t3)]">
                                {index + 1}
                            </span>
                            {step}
                        </li>
                    ))}
                </ol>

                <button
                    type="button"
                    onClick={requestNotificationPermission}
                    className="st-t-fast mt-5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[var(--st-accent)] text-[14px] font-semibold text-[color:var(--st-on-accent)] transition-opacity active:opacity-90"
                >
                    <ExternalLink size={16} />{lt("auto.f89bc54aef", "去系统授权页")}</button>

                <div className="mt-4 rounded-2xl border border-white/10 bg-black/20 p-3">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[color:var(--st-t1)]">
                            {lt('permission.adbTitle', 'ADB 授权命令')}
                        </span>
                        <button
                            type="button"
                            onClick={copyAdbCommand}
                            className="st-t-fast inline-flex shrink-0 items-center gap-1 rounded-lg bg-[var(--st-fill)] px-2 py-1 text-[11px] text-[color:var(--st-t2)] transition-colors hover:text-[color:var(--st-t1)]"
                        >
                            {copied ? <Check size={13} /> : <Copy size={13} />}
                            {copied
                                ? lt('auto.e381a5763d', '已复制')
                                : lt('permission.adbCopy', '复制 adb 命令')}
                        </button>
                    </div>
                    <code className="mt-2 block max-h-24 overflow-auto break-all rounded-lg bg-black/30 px-2.5 py-2 font-mono text-[10px] leading-4 text-[color:var(--st-t2)]">
                        {adbCommand}
                    </code>
                    <p className="mt-2 text-[10.5px] leading-5 text-[color:var(--st-t3)]">
                        {lt('permission.adbHint', '如果系统里找不到入口，可连电脑执行这条 adb 命令授权：')}
                    </p>
                </div>

                <div className="mt-2 flex items-center justify-center">
                    <button
                        type="button"
                        onClick={onRecheck}
                        className="st-t-fast inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                    >
                        <RefreshCw size={13} />{lt("auto.4bbaac3770", "已授权，点此重查")}</button>
                </div>

                <p className="mt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                    {opened
                        ? lt("auto.de9be2de1c", "系统页面已打开，授完权回来就行")
                        : lt("auto.5f70f80d43", "没授权前会一直停在这一页")}
                </p>

                <div className="mt-4 border-t border-white/10 pt-3">
                    {apiNotice && (
                        <p className="mb-2 text-center text-[11px] leading-5 text-amber-300">{apiNotice}</p>
                    )}
                    <button
                        type="button"
                        onClick={openApiPicker}
                        className="st-t-fast flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-[var(--st-fill)] text-[13px] font-medium text-[color:var(--st-t1)] transition-colors hover:bg-white/10 active:opacity-90"
                    >
                        {lt('permission.openApi', '打开歌词 API 接收')}
                    </button>
                    <p className="mt-2 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                        {lt('permission.noRootHint', '没有 root？授权通知权限也可以')}
                    </p>
                    {!notificationAccess && (
                        <button
                            type="button"
                            onClick={requestNotificationPermission}
                            className="st-t-fast mt-2 flex h-9 w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-transparent text-[12px] font-medium text-[color:var(--st-t1)] transition-colors hover:bg-[var(--st-fill)] active:opacity-90"
                        >
                            {lt('permission.authorizeNotification', '授权通知权限')}
                        </button>
                    )}
                </div>
            </div>

            {apiPickerOpen && (
                <div
                    className="fixed inset-0 z-[550] flex items-end justify-center bg-black/55 px-4 pb-5 pt-10 backdrop-blur-sm"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="lite-api-picker-title"
                >
                    <div className="w-full max-w-[350px] rounded-3xl border border-white/10 bg-[var(--st-win,#1a1a1d)] p-4 shadow-2xl">
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h2 id="lite-api-picker-title" className="text-[15px] font-bold text-[color:var(--st-t1)]">
                                    {lt('permission.pickerTitle', '选择接收歌词的 API')}
                                </h2>
                                <p className="mt-1 text-[11px] leading-5 text-[color:var(--st-t3)]">
                                    {lt('permission.pickerHint', '拿不到歌曲或封面时会用占位。')}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setApiPickerOpen(false)}
                                className="st-t-fast shrink-0 rounded-lg px-2 py-1 text-[12px] text-[color:var(--st-t2)] hover:bg-[var(--st-fill)]"
                            >
                                {lt('permission.pickerCancel', '取消')}
                            </button>
                        </div>
                        <div className="mt-3 space-y-2">
                            {apiOptions.map(option => (
                                <button
                                    key={option.mode}
                                    type="button"
                                    onClick={() => selectReceiveApi(option.mode)}
                                    className="st-t-fast block w-full rounded-2xl border border-white/10 bg-[var(--st-fill)] px-3 py-2.5 text-left transition-colors hover:border-white/20 active:opacity-90"
                                >
                                    <span className="block text-[13px] font-medium text-[color:var(--st-t1)]">{option.label}</span>
                                    <span className="mt-0.5 block text-[11px] leading-5 text-[color:var(--st-t3)]">{option.hint}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

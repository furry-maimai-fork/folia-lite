import { useMemo, useState } from 'react';
import { BellRing, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { useKitReducedMotion, kitMotionTokens } from '@/components/modal/settings/kit/motion';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import type { Theme } from '@/types';
import { copyText, openPermission, setLyricApiEnabled, setLyricApiMode } from '../bridge';

import { lt } from '../i18n/liteT';
// src/app/LitePermissionGate.tsx
// 没有「通知使用权」时挡在最前面的网页提示：内容全部是网页 UI（原版 kit 的配色和字体），
// 没有关闭按钮，也不能从底下的界面绕过去。授权后下一次轮询（或 onResume 的 __foliaResume）
// 会把 state.notificationAccess 翻成 true，整页自动进入。

type Props = {
    theme: Theme;
    onRecheck: () => void;
    packageName?: string;
};

const STEPS = [
    lt("auto.dc84eb7a8e", "点下面按钮，去系统「通知使用权」里开启"),
    lt("auto.53dd787535", "找到「Folia-Lite」，打开右侧开关"),
    lt("auto.57b832f80e", "切回来会自动继续，不用重开 App"),
];

export default function LitePermissionGate({ theme, onRecheck, packageName }: Props) {
    const reduced = useKitReducedMotion();
    const [opened, setOpened] = useState(false);
    const [copied, setCopied] = useState(false);
    const adbCommand = `adb shell cmd notification allow_listener ${packageName || 'folia.maimai.cn'}/com.folialite.media.MediaNotificationListener`;
    const copyAdbCommand = () => {
        copyText(adbCommand);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    };
    const useSuperLyric = () => {
        // 接收模式不要求电池白名单；先关掉再切，避免旧模式是发送模式时被拦截。
        setLyricApiEnabled(false);
        setLyricApiMode('recv_superlyric');
        setLyricApiEnabled(true);
        window.setTimeout(onRecheck, 150);
    };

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
                    onClick={() => {
                        setOpened(true);
                        openPermission('notification');
                    }}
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

                <button
                    type="button"
                    onClick={useSuperLyric}
                    className="st-t-fast mt-2 block w-full rounded-lg px-3 py-2 text-center text-[11px] leading-5 text-[color:var(--st-t3)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t2)]"
                >
                    {lt('permission.useSuperLyric', '改用 SuperLyric 接收（不需要通知权限）')}
                </button>

                <p className="mt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                    {opened
                        ? lt("auto.de9be2de1c", "系统页面已打开，授完权回来就行")
                        : lt("auto.5f70f80d43", "没授权前会一直停在这一页")}
                </p>
            </div>
        </div>
    );
}

import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Music, Upload } from 'lucide-react';
import type { LiteModel } from '../app/useLiteModel';
import {
    nativeAppIconState,
    openPermission,
    pickNativeAppIcon,
    setNativeAppIconFromCover,
    setNativeAppIconPreset,
    type NativeAppIconResult,
    type NativeAppIconState,
} from '../bridge';
import { lt } from '../i18n/liteT';
import liteIcon from '../assets/app-icons/lite.png';
import sonnetIcon from '../assets/app-icons/sonnet.png';
import foliaBlackIcon from '../assets/app-icons/folia-black.png';
import foliaColorIcon from '../assets/app-icons/folia-color.png';
import liteClassicIcon from '../assets/app-icons/lite-classic.png';

const PRESETS = [
    { id: 'lite', label: 'Lite', preview: liteIcon },
    { id: 'sonnet', label: 'Sonnet', preview: sonnetIcon },
    { id: 'folia_black', labelKey: 'appIcon.foliaBlack', label: 'Folia 黑色', preview: foliaBlackIcon },
    { id: 'folia_color', labelKey: 'appIcon.foliaColor', label: 'Folia 彩色', preview: foliaColorIcon },
    { id: 'classic', labelKey: 'appIcon.classic', label: 'Lite 经典', preview: liteClassicIcon },
];

type Message = { ok: boolean; text: string };

export default function LiteAppIconPanel({ model }: { model: LiteModel }) {
    const [state, setState] = useState<NativeAppIconState | null>(() => nativeAppIconState());
    const [busy, setBusy] = useState('');
    const [message, setMessage] = useState<Message | null>(null);

    useEffect(() => {
        setState(nativeAppIconState());
    }, []);
    useEffect(() => {
        const refresh = () => {
            if (document.visibilityState === 'visible') setState(nativeAppIconState());
        };
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        return () => {
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('focus', refresh);
        };
    }, []);

    const current = state?.current ?? 'lite';
    const supportedPresets = useMemo(() => {
        const ids = state?.presets;
        return ids?.length ? PRESETS.filter(item => ids.includes(item.id)) : PRESETS;
    }, [state?.presets]);
    const customMode = state?.customMode ?? '';
    const customActive = Boolean(state?.customShortcutPinned) && customMode !== '';

    const applyPreset = (id: string) => {
        if (busy) return;
        const result = setNativeAppIconPreset(id);
        if (result.ok) {
            setState(prev => ({
                ...(prev ?? {}),
                ok: true,
                current: result.current ?? id,
                customMode: result.customMode ?? '',
            }));
            setMessage({ ok: true, text: lt('appIcon.applied', '已切换桌面图标，返回桌面查看') });
        } else {
            setMessage({ ok: false, text: lt('appIcon.failed', '切换图标失败') });
        }
    };

    const acceptCustomResult = (result: NativeAppIconResult) => {
        if (!result.ok) {
            setMessage({
                ok: false,
                text: lt('appIcon.customFailed', '没有成功添加桌面图标，请检查图片或到系统设置开启「桌面快捷方式」权限后重试'),
            });
            return;
        }
        setState(prev => (prev ? {
            ...prev,
            customMode: result.customMode ?? prev.customMode,
            customShortcutPinned: result.updated ? true : prev.customShortcutPinned,
        } : prev));
        if (result.updated) {
            setMessage({
                ok: true,
                text: result.customMode === 'cover'
                    ? lt('appIcon.coverFollowing', '已开始跟随当前歌曲封面，换歌时会自动更新')
                    : lt('appIcon.customUpdated', '桌面快捷方式图标已更新'),
            });
            return;
        }
        setMessage({
            ok: true,
            text: lt('appIcon.customRequested', '已发送添加请求，请在系统弹窗中确认添加到桌面'),
        });
        // 用户点完系统确认框后，刷新一下「自定义快捷方式」的固定状态。
        window.setTimeout(() => setState(nativeAppIconState()), 1800);
    };

    const useCover = async () => {
        if (busy) return;
        if (!model.coverUrl) {
            setMessage({ ok: false, text: lt('appIcon.noCover', '当前歌曲没有封面，播放一首带封面的歌后再试') });
            return;
        }
        setBusy('cover');
        const result = await setNativeAppIconFromCover(model.coverUrl);
        setBusy('');
        acceptCustomResult(result);
    };

    const uploadImage = async () => {
        if (busy) return;
        setBusy('upload');
        const result = await pickNativeAppIcon();
        setBusy('');
        acceptCustomResult(result);
    };

    return (
        <div className="pb-2" data-lite-app-icons>
            <div className="px-2 pb-2 text-[11px] leading-5 text-[color:var(--st-t2)]">
                {lt('appIcon.hint', '选一个预设图标，或用自己的图片添加桌面快捷方式')}
            </div>

            {!state ? (
                <div className="mx-2 rounded-xl bg-[var(--st-fill)] px-3 py-3 text-[11px] text-[color:var(--st-t3)]">
                    {lt('appIcon.unsupported', '当前版本不支持自定义桌面图标')}
                </div>
            ) : (
                <>
                    <div className="grid grid-cols-3 gap-2 px-2">
                        {supportedPresets.map(item => {
                            const selected = !customActive && current === item.id;
                            const label = 'labelKey' in item && item.labelKey ? lt(item.labelKey, item.label) : item.label;
                            return (
                                <button
                                    key={item.id}
                                    type="button"
                                    disabled={Boolean(busy)}
                                    onClick={() => applyPreset(item.id)}
                                    className={`relative flex min-w-0 flex-col items-center gap-2 rounded-2xl border px-2 py-3 text-center transition-colors disabled:opacity-55 ${
                                        selected
                                            ? 'border-[var(--st-accent)] bg-[var(--st-fill2)]'
                                            : 'border-[var(--st-line)] bg-[var(--st-fill)] hover:bg-[var(--st-fill2)]'
                                    }`}
                                >
                                    <img
                                        src={item.preview}
                                        alt=""
                                        draggable={false}
                                        className="h-16 w-16 shrink-0 rounded-[18px] object-cover shadow-lg"
                                    />
                                    <span className="max-w-full truncate text-[11px] text-[color:var(--st-t1)]">{label}</span>
                                    {selected && (
                                        <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-[var(--st-accent)] text-[color:var(--st-on-accent)]">
                                            <Check size={11} strokeWidth={3} />
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>

                    <div className="mx-2 mt-3 border-t border-[var(--st-line)] px-1 pt-3">
                        <div className="text-[12px] font-medium text-[color:var(--st-t1)]">
                            {lt('appIcon.customTitle', '用图片当桌面图标')}
                        </div>
                        <div className="mt-1 text-[10px] leading-4 text-[color:var(--st-t3)]">
                            {lt('appIcon.customHint', '歌曲封面和上传的图片会以桌面快捷方式添加，点它同样直接进入 Folia-Lite。')}
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                            <button
                                type="button"
                                disabled={Boolean(busy) || !model.coverUrl}
                                onClick={() => void useCover()}
                                className={`relative flex min-w-0 flex-col items-center gap-2 rounded-2xl border px-2 py-3 text-center transition-colors disabled:opacity-45 ${
                                    customActive && customMode === 'cover'
                                        ? 'border-[var(--st-accent)] bg-[var(--st-fill2)]'
                                        : 'border-[var(--st-line)] bg-[var(--st-fill)] hover:bg-[var(--st-fill2)]'
                                }`}
                            >
                                <span className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-[18px] bg-[var(--st-fill2)] text-[color:var(--st-t2)] shadow-lg">
                                    {busy === 'cover' ? (
                                        <Loader2 size={24} className="animate-spin" />
                                    ) : model.coverUrl ? (
                                        <img
                                            src={model.coverUrl}
                                            alt=""
                                            draggable={false}
                                            className="h-full w-full object-cover"
                                        />
                                    ) : (
                                        <Music size={26} />
                                    )}
                                </span>
                                <span className="max-w-full truncate text-[11px] text-[color:var(--st-t1)]">
                                    {lt('appIcon.useCover', '当前歌曲封面')}
                                </span>
                                <span className="-mt-1.5 text-[9px] text-[color:var(--st-t3)]">
                                    {lt('appIcon.followTag', '跟随换歌')}
                                </span>
                                {customActive && customMode === 'cover' && (
                                    <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-[var(--st-accent)] text-[color:var(--st-on-accent)]">
                                        <Check size={11} strokeWidth={3} />
                                    </span>
                                )}
                            </button>
                            <button
                                type="button"
                                disabled={Boolean(busy)}
                                onClick={() => void uploadImage()}
                                className={`relative flex min-w-0 flex-col items-center gap-2 rounded-2xl border px-2 py-3 text-center transition-colors disabled:opacity-45 ${
                                    customActive && customMode === 'upload'
                                        ? 'border-[var(--st-accent)] bg-[var(--st-fill2)]'
                                        : 'border-[var(--st-line)] bg-[var(--st-fill)] hover:bg-[var(--st-fill2)]'
                                }`}
                            >
                                <span className="grid h-16 w-16 shrink-0 place-items-center rounded-[18px] bg-[var(--st-fill2)] text-[color:var(--st-t2)] shadow-lg">
                                    {busy === 'upload'
                                        ? <Loader2 size={24} className="animate-spin" />
                                        : <Upload size={26} />}
                                </span>
                                <span className="max-w-full truncate text-[11px] text-[color:var(--st-t1)]">
                                    {lt('appIcon.upload', '上传图片')}
                                </span>
                                <span className="-mt-1.5 text-[9px] text-[color:var(--st-t3)]">
                                    {lt('appIcon.uploadTag', '自定义')}
                                </span>
                                {customActive && customMode === 'upload' && (
                                    <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-[var(--st-accent)] text-[color:var(--st-on-accent)]">
                                        <Check size={11} strokeWidth={3} />
                                    </span>
                                )}
                            </button>
                        </div>
                        <div className="mt-2 text-[10px] leading-4 text-[color:var(--st-t3)]">
                            {lt('appIcon.followHint', '选「当前歌曲封面」后会一直跟随当前播放：换歌时桌面快捷方式图标自动更新。')}
                        </div>
                        {state.legacyShortcutPinned && (
                            <div className="mt-2 rounded-lg bg-amber-500/10 px-2.5 py-2 text-[10px] leading-4 text-amber-200">
                                {lt('appIcon.legacyShortcutHint', '检测到旧版本创建的桌面快捷方式，它可能无法再更新。请长按桌面上的旧图标选择移除，再重新点选「上传图片」或「当前歌曲封面」添加新快捷方式。')}
                            </div>
                        )}
                        {!state.customShortcutPinned && (
                            <div className="mt-2 rounded-lg bg-[var(--st-fill)] px-2.5 py-2 text-[10px] leading-4 text-[color:var(--st-t3)]">
                                <div>
                                    {lt('appIcon.shortcutHelp', '点选后如果没有弹出「添加到桌面」的确认框，请到系统设置 → 应用管理 → Folia-Lite → 权限里开启「桌面快捷方式 / 添加桌面快捷方式」，再回来重试。')}
                                </div>
                                <button
                                    type="button"
                                    onClick={() => openPermission('appIcon')}
                                    className="mt-1.5 rounded-md bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)] transition-colors hover:brightness-110"
                                >
                                    {lt('appIcon.openSettings', '打开应用设置')}
                                </button>
                            </div>
                        )}
                        {!model.coverUrl && (
                            <div className="mt-2 inline-flex items-center gap-1 text-[10px] leading-4 text-[color:var(--st-t3)]">
                                {lt('appIcon.noCoverShort', '未检测到歌曲封面')}
                            </div>
                        )}
                        {state.customShortcutPinned && (
                            <div className="mt-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                                {lt('appIcon.customPinned', '已添加过自定义图标快捷方式，下次更换会直接更新它')}
                            </div>
                        )}
                    </div>
                </>
            )}

            {message && (
                <div
                    role="status"
                    className={`mx-2 mt-2 rounded-lg px-3 py-2 text-[11px] leading-4 ${
                        message.ok ? 'bg-[var(--st-fill)] text-[color:var(--st-t2)]' : 'bg-red-500/10 text-red-300'
                    }`}
                >
                    {message.text}
                </div>
            )}
        </div>
    );
}

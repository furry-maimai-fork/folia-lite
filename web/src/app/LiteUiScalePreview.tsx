import { useEffect, useState } from 'react';
import { setUiScale } from '../bridge';
import { clearLiteUiScalePreview, previewLiteUiScale } from './useLiteUiScale';

import { lt } from '../i18n/liteT';
// src/app/LiteUiScalePreview.tsx
// 缩放预览：设置面板会先收起，这个浮层挂在播放页最上层，倒计时结束自动恢复。

type Pending = { preview: number; persist: number };
type Props = { nativeScale: number };
const EVENT = 'lite-ui-scale-preview';

export const requestLiteUiScalePreview = (preview: number, persist: number) => {
    window.dispatchEvent(new CustomEvent<Pending>(EVENT, { detail: { preview, persist } }));
};

export default function LiteUiScalePreview({ nativeScale }: Props) {
    const [pending, setPending] = useState<Pending | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const [countdown, setCountdown] = useState(0);

    useEffect(() => {
        const onRequest = (event: Event) => {
            const detail = (event as CustomEvent<Pending>).detail;
            if (!detail) return;
            previewLiteUiScale(detail.preview);
            setPending(detail);
            setConfirmed(false);
        };
        window.addEventListener(EVENT, onRequest);
        return () => {
            window.removeEventListener(EVENT, onRequest);
            clearLiteUiScalePreview();
        };
    }, []);

    useEffect(() => {
        if (!pending || confirmed) return undefined;
        setCountdown(5);
        const started = Date.now();
        const timer = window.setInterval(() => {
            const left = Math.max(0, 5 - Math.floor((Date.now() - started) / 1000));
            setCountdown(left);
            if (left <= 0) {
                window.clearInterval(timer);
                clearLiteUiScalePreview();
                setPending(null);
            }
        }, 200);
        return () => window.clearInterval(timer);
    }, [pending, confirmed]);

    // 确认后不要按固定时间清预览：等原生状态真的带回新值再撤，
    // 否则轮询稍慢就会在几百毫秒后又跳回旧比例。
    useEffect(() => {
        if (!pending || !confirmed) return;
        if (Math.abs(nativeScale - pending.persist) < 0.001) {
            clearLiteUiScalePreview();
            setPending(null);
            setConfirmed(false);
        }
    }, [confirmed, nativeScale, pending]);

    if (!pending) return null;

    const confirm = () => {
        setUiScale(pending.persist);
        setConfirmed(true);
    };
    const cancel = () => {
        clearLiteUiScalePreview();
        setPending(null);
        setConfirmed(false);
    };

    return (
        <div
            className="fixed inset-x-0 z-[500] flex justify-center px-4"
            style={{ top: 'calc(var(--lite-safe-top, 0px) + 12px)' }}
        >
            <div className="flex w-full max-w-[440px] items-center gap-3 rounded-2xl border border-white/15 bg-[#17171a]/95 px-4 py-3 text-white shadow-2xl backdrop-blur-md">
                <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold">{lt("auto.6eceeaf924", "界面缩放预览")}{Math.round(pending.preview * 100)}%</div>
                    <div className="mt-0.5 text-[11px] text-white/55">
                        {confirmed ? lt("auto.9ca32f988d", "正在保存…") : (countdown > 0 ? `${countdown} 秒后自动恢复原缩放` : lt("auto.0654d3fc74", "正在恢复…"))}
                    </div>
                </div>
                {!confirmed && (
                    <>
                        <button type="button" onClick={cancel} className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-[11px] text-white/75">{lt("auto.4d0b4688c7", "取消")}</button>
                        <button type="button" onClick={confirm} className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-[11px] font-medium text-black">{lt("auto.b56d9ac6c5", "确定")}</button>
                    </>
                )}
            </div>
        </div>
    );
}

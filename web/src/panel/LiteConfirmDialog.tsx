import { useEffect, useId, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import { lt } from '../i18n/liteT';

// src/panel/LiteConfirmDialog.tsx
// 应用内自绘确认框（替代 window.confirm）：主题 token 配色、点遮罩/Escape 取消、默认焦点在取消。
// 放在设置弹层的 .st-window 内渲染，才能继承那层重映射过的 --st-* 变量；fixed 不受 overflow 裁剪。

type LiteConfirmDialogProps = {
    title: string;
    body: string;
    confirmLabel: string;
    cancelLabel?: string;
    /** 确认按钮的 data 值，测试用：remove / clear。 */
    confirmKind: string;
    onConfirm: () => void;
    onCancel: () => void;
};

export default function LiteConfirmDialog({
    title,
    body,
    confirmLabel,
    cancelLabel,
    confirmKind,
    onConfirm,
    onCancel,
}: LiteConfirmDialogProps) {
    const titleId = useId();
    const bodyId = useId();
    const cancelRef = useRef<HTMLButtonElement | null>(null);
    const cancelRefCb = useRef(onCancel);
    cancelRefCb.current = onCancel;

    useEffect(() => {
        cancelRef.current?.focus();
    }, []);

    // 捕获阶段拦 Escape：只关确认框，不让下面的设置弹层/面板收到。
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            cancelRefCb.current();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, []);

    return (
        <div
            className="lite-overlay fixed inset-0 z-[580] flex items-center justify-center bg-black/55 px-5"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={bodyId}
            data-lite-confirm="dialog"
            onClick={onCancel}
        >
            <div
                className="w-full max-w-[340px] rounded-2xl border border-[var(--st-line2)] bg-[var(--st-win)] p-5 text-[color:var(--st-t1)] shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--st-fill2)] text-amber-400">
                        <AlertTriangle size={18} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h3 id={titleId} className="text-[15px] font-semibold leading-6">{title}</h3>
                        <p id={bodyId} className="mt-2 text-[12px] leading-5 text-[color:var(--st-t2)]">{body}</p>
                    </div>
                </div>
                <div className="mt-5 flex gap-2">
                    <button
                        ref={cancelRef}
                        type="button"
                        data-lite-confirm="cancel"
                        onClick={onCancel}
                        className="h-10 flex-1 rounded-xl bg-[var(--st-fill)] text-[12px] text-[color:var(--st-t2)] transition-colors hover:bg-[var(--st-fill2)] hover:text-[color:var(--st-t1)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--st-accent)]"
                    >
                        {cancelLabel || lt('link.cancel', '取消')}
                    </button>
                    <button
                        type="button"
                        data-lite-confirm="ok"
                        data-confirm-kind={confirmKind}
                        onClick={onConfirm}
                        className="h-10 flex-1 rounded-xl bg-rose-500/90 text-[12px] font-medium text-white transition-colors hover:bg-rose-500 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--st-accent)]"
                    >
                        {confirmLabel}
                    </button>
                </div>
            </div>
        </div>
    );
}

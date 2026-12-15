import { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { useLiteOverlayClose } from '../panel/useLiteOverlayClose';
import { lt } from '../i18n/liteT';

// 状态栏歌词的 AI 选词会按每首调用模型，默认只推荐视频平台使用；
// 这里在两个入口提醒：用户主动打开时、以及更新前已经打开的老用户首次启动时。
const WARNING_KEY = 'lite.aiLyricMatchWarningAcknowledged';

function readAcknowledged(): boolean {
    try {
        return window.localStorage.getItem(WARNING_KEY) === '1';
    } catch (_) {
        return false;
    }
}

export function hasAcknowledgedAiLyricWarning(): boolean {
    return readAcknowledged();
}

export function acknowledgeAiLyricWarning(): void {
    try {
        window.localStorage.setItem(WARNING_KEY, '1');
    } catch (_) {
        // ignore
    }
}

type DialogProps = {
    mode?: 'enable' | 'startup';
    onConfirm: () => void;
    onCancel?: () => void;
};

export function LiteAiLyricWarning({ mode = 'enable', onConfirm, onCancel }: DialogProps) {
    const closeAction = mode === 'startup' ? onConfirm : (onCancel ?? onConfirm);
    const { closing, close } = useLiteOverlayClose(closeAction);
    return createPortal(
        <div
            className={`lite-overlay fixed inset-0 z-[560] flex items-center justify-center bg-black/55 px-5${closing ? ' lite-overlay-out' : ''}`}
            role="alertdialog"
            aria-modal="true"
            onClick={close}
        >
            <div
                className="w-full max-w-[340px] rounded-2xl border border-white/10 bg-[#17171a] p-5 text-[#f4f4f5] shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
                        <AlertTriangle size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="text-[15px] font-semibold leading-6">
                            {lt('aiLyric.warningTitle', 'AI 搜歌词提醒')}
                        </div>
                    </div>
                    <button
                        type="button"
                        aria-label={lt('auto.6c14bd7f6f', '关闭')}
                        onClick={close}
                        className="rounded-lg p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <X size={16} />
                    </button>
                </div>
                <p className="mt-4 text-[12px] leading-5 text-white/70">
                    {lt('aiLyric.warningBody', '仅对视频平台推荐开启，其他平台只会徒增 AI Token 消耗')}
                </p>
                <div className="mt-4 flex gap-2">
                    {mode === 'enable' && (
                        <button
                            type="button"
                            onClick={close}
                            className="h-10 flex-1 rounded-xl text-[12px] text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                        >
                            {lt('aiLyric.warningCancel', '取消')}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onConfirm}
                        className={`h-10 rounded-xl bg-white text-[12px] font-medium text-black transition-transform active:scale-[0.98] ${mode === 'enable' ? 'flex-1' : 'w-full'}`}
                    >
                        {mode === 'enable'
                            ? lt('aiLyric.warningConfirm', '仍要开启')
                            : lt('aiLyric.warningAck', '知道了')}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** 老用户升级后首次启动，如果 AI 搜歌词已经开着，就补一次警告。 */
export function LiteAiLyricStartupWarning({ enabled, hidden = false }: { enabled: boolean; hidden?: boolean }) {
    const [dismissed, setDismissed] = useState(false);
    if (hidden || !enabled || dismissed || hasAcknowledgedAiLyricWarning()) return null;
    return (
        <LiteAiLyricWarning
            mode="startup"
            onConfirm={() => {
                acknowledgeAiLyricWarning();
                setDismissed(true);
            }}
        />
    );
}

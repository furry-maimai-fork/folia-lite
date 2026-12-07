import { createPortal } from 'react-dom';
import { BellOff, Download, Sparkles, X } from 'lucide-react';
import { openDownloadPage } from '../bridge';

type Props = {
    version: string;
    url: string;
    onLater: () => void;
    onIgnore: () => void;
};

// src/app/LiteUpdateDialog.tsx
// 启动检查到新版本时的弹窗；「此版本不再提示」只忽略这一个版本。
export default function LiteUpdateDialog({ version, url, onLater, onIgnore }: Props) {
    return createPortal(
        <div
            className="fixed inset-0 z-[260] flex items-center justify-center bg-black/55 px-5 backdrop-blur-[2px]"
            onClick={onLater}
        >
            <div
                className="w-full max-w-[340px] overflow-hidden rounded-2xl border border-white/10 bg-[#17171a] p-5 text-[#f4f4f5] shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
                        <Sparkles size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="text-[16px] font-semibold leading-6">发现新版本</div>
                        <div className="mt-0.5 text-[12px] text-white/55">Folia-Lite v{version}</div>
                    </div>
                    <button
                        type="button"
                        aria-label="稍后再说"
                        onClick={onLater}
                        className="rounded-lg p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <X size={16} />
                    </button>
                </div>

                <p className="mt-4 text-[12px] leading-5 text-white/60">
                    有新版本可以更新。下载后覆盖安装即可，播放与设置都会保留。
                </p>

                <button
                    type="button"
                    disabled={!url}
                    onClick={() => {
                        openDownloadPage();
                        onLater();
                    }}
                    className="mt-4 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-white text-[13px] font-medium text-black transition-transform active:scale-[0.98] disabled:opacity-40"
                >
                    <Download size={15} />
                    下载更新
                </button>

                <div className="mt-2 flex items-center gap-2">
                    <button
                        type="button"
                        onClick={onLater}
                        className="h-9 flex-1 rounded-xl text-[12px] text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        稍后
                    </button>
                    <button
                        type="button"
                        onClick={onIgnore}
                        className="flex h-9 flex-1 items-center justify-center gap-1 rounded-xl text-[12px] text-white/45 transition-colors hover:bg-white/10 hover:text-white/80"
                    >
                        <BellOff size={13} />
                        此版本不再提示
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

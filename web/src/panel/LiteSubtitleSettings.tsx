import { Captions, X } from 'lucide-react';
import type { Theme } from '@/types';
import LiteSubtitleSurface from './LiteSubtitleSurface';
import { useAndroidBack } from '../app/androidBack';

type Props = { theme: Theme; onClose: () => void };

/** 字幕设置面板：外壳与原版一致，内容使用 Lite 解锁行选项后的原版设置页。 */
export default function LiteSubtitleSettings({ theme, onClose }: Props) {
    useAndroidBack(true, onClose);
    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xl" onClick={onClose}>
            <div
                data-testid="subtitle-settings-panel"
                className="lite-subtitle-settings lite-ui-zoom flex h-[78vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl backdrop-blur-md"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-2.5">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-white/70"><Captions size={15} /></span>
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold text-white">字幕设置</div>
                        <div className="truncate text-[11px] text-white/45">底部字幕</div>
                    </div>
                    <button type="button" onClick={onClose} aria-label="关闭字幕设置" className="rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/10 hover:text-white">
                        <X size={18} />
                    </button>
                </div>
                <div className="min-h-0 flex-1">
                    <LiteSubtitleSurface isDaylight={false} theme={theme} onOpenMoreSettings={onClose} />
                </div>
            </div>
        </div>
    );
}

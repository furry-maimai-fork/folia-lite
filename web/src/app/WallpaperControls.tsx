import type { PointerEvent as ReactPointerEvent } from 'react';
import { Pause, Play, Repeat2, SkipBack, SkipForward } from 'lucide-react';
import { VISUALIZER_REGISTRY } from '@/components/visualizer/registry';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { control } from '../bridge';
import { lt } from '../i18n/liteT';
import type { LiteModel } from './useLiteModel';

// src/app/WallpaperControls.tsx
// 壁纸层的触摸控件条：只在「壁纸显示 → 触摸支持」打开时渲染，只负责点击——
// 上一首 / 播放暂停 / 下一首 / 切换动画。位置由设置里的「播放条高度」决定，且只作用于壁纸层。
// 触摸事件由原生 WallpaperService.Engine 过滤成点击后转发进来，这里不接任何手势。

type Props = {
    model: LiteModel;
    /** 距屏幕底部的高度（dp）；WebView 里 1 CSS px = 1 dp。 */
    heightDp: number;
};

const stop = (event: ReactPointerEvent) => {
    event.stopPropagation();
};

const ICON = 20;

export default function WallpaperControls({ model, heightDp }: Props) {
    const mode = useVisualizerSettingsStore(state => state.visualizerMode);
    const setMode = useVisualizerSettingsStore(state => state.handleSetVisualizerMode);
    const playing = model.playerState === 'PLAYING';

    const switchAnimation = () => {
        const entries = VISUALIZER_REGISTRY;
        if (entries.length < 2) return;
        const index = entries.findIndex(entry => entry.mode === mode);
        const next = entries[(index + 1) % entries.length];
        if (next && next.mode !== mode) setMode(next.mode);
    };

    const plain = 'grid h-11 w-11 place-items-center rounded-full text-[color:var(--text-primary)] transition-transform active:scale-95';
    const bottom = Math.max(0, Math.min(300, Math.round(Number(heightDp) || 0)));

    return (
        <div
            data-wallpaper-controls=""
            onPointerDown={stop}
            onPointerUp={stop}
            onPointerMove={stop}
            onClick={event => event.stopPropagation()}
            style={{
                position: 'absolute',
                left: '50%',
                bottom: `${bottom}px`,
                transform: 'translateX(-50%)',
                zIndex: 60,
                display: 'flex',
                alignItems: 'center',
                gap: '2px',
                padding: '4px 6px',
                borderRadius: '9999px',
                border: '1px solid color-mix(in srgb, var(--text-primary) 16%, transparent)',
                background: 'color-mix(in srgb, var(--bg-color) 62%, transparent)',
                color: 'var(--text-primary)',
                pointerEvents: 'auto',
                touchAction: 'manipulation',
                userSelect: 'none',
                WebkitUserSelect: 'none',
                WebkitTapHighlightColor: 'transparent',
                boxShadow: '0 6px 24px rgba(0,0,0,0.28)',
            }}
        >
            <button
                type="button"
                aria-label={lt('settings.wallpaperPrev', '上一首')}
                className={plain}
                onClick={() => control('prev')}
            >
                <SkipBack size={ICON} />
            </button>
            <button
                type="button"
                aria-label={playing ? lt('settings.wallpaperPause', '暂停') : lt('settings.wallpaperPlay', '播放')}
                className="grid h-11 w-11 place-items-center rounded-full transition-transform active:scale-95"
                style={{ background: 'var(--text-accent)', color: 'var(--text-on-accent)' }}
                onClick={() => control('toggle')}
            >
                {playing ? <Pause size={ICON} /> : <Play size={ICON} />}
            </button>
            <button
                type="button"
                aria-label={lt('settings.wallpaperNext', '下一首')}
                className={plain}
                onClick={() => control('next')}
            >
                <SkipForward size={ICON} />
            </button>
            <span
                aria-hidden="true"
                style={{
                    width: '1px',
                    height: '24px',
                    margin: '0 3px',
                    background: 'color-mix(in srgb, var(--text-primary) 18%, transparent)',
                }}
            />
            <button
                type="button"
                aria-label={lt('settings.wallpaperSwitchAnimation', '切换动画')}
                className={plain}
                onClick={switchAnimation}
            >
                <Repeat2 size={ICON} />
            </button>
        </div>
    );
}

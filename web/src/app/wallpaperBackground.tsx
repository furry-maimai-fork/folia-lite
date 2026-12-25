import { defineVisualizerBackground } from '@/components/visualizer/backgrounds/definition';
import { appendVisualizerBackgroundEntry } from '@/components/visualizer/backgrounds/registry';

/*
 * 「壁纸独立背景」：只在壁纸模式的 LiteOverlayApp 里注册、只通过传给 SceneHost / VisualizerBackdropLayers
 * 的 background 配置对象上的 wallpaperOwnAsset 字段驱动，不读写全局的可视化背景 store。
 * 图片 / 视频都铺满整屏（object-cover），放在歌词和场景的下面；没有歌词时也照常画出来。
 */
export const WALLPAPER_OWN_BACKGROUND_MODE = 'mod:wallpaper:own';

export type WallpaperOwnBackgroundAsset = {
    kind: 'image' | 'video';
    url: string;
};

type WallpaperOwnBackgroundConfig = {
    wallpaperOwnAsset?: WallpaperOwnBackgroundAsset;
};

function WallpaperOwnBackgroundLayer({ asset }: { asset?: WallpaperOwnBackgroundAsset }) {
    if (!asset?.url) return null;
    if (asset.kind === 'video') {
        return (
            <video
                key={asset.url}
                src={asset.url}
                autoPlay
                loop
                muted
                playsInline
                preload="auto"
                aria-hidden
                className="absolute inset-0 h-full w-full pointer-events-none object-cover"
            />
        );
    }
    return (
        <img
            key={asset.url}
            src={asset.url}
            alt=""
            aria-hidden
            draggable={false}
            className="absolute inset-0 h-full w-full pointer-events-none object-cover"
        />
    );
}

appendVisualizerBackgroundEntry(defineVisualizerBackground({
    mode: WALLPAPER_OWN_BACKGROUND_MODE,
    order: 46,
    labelKey: 'lite.wallpaper.ownBackground',
    labelFallback: '壁纸独立背景',
    // 换文件 / 换类型时整块背景换新（和歌曲换背景走的是同一个入口）。
    song: props => {
        const asset = (props.config as (typeof props.config & WallpaperOwnBackgroundConfig) | undefined)?.wallpaperOwnAsset;
        return [asset?.kind ?? '', asset?.url ?? ''];
    },
    render: props => {
        const asset = (props.config as (typeof props.config & WallpaperOwnBackgroundConfig) | undefined)?.wallpaperOwnAsset;
        return <WallpaperOwnBackgroundLayer asset={asset} />;
    },
}));

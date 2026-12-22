import { useSyncExternalStore } from 'react';

export type HudMirrorTransform = 'scaleX(-1)' | 'scaleY(-1)';

/**
 * HUD 投影的镜像轴。竖屏时沿屏幕宽度轴左右翻转；横屏后宽高互换，沿高度轴上下翻转，
 * 这样反射到镜子里的画面方向才和屏幕实际朝向一致。
 */
export function hudMirrorTransform(landscape: boolean): HudMirrorTransform {
    return landscape ? 'scaleY(-1)' : 'scaleX(-1)';
}

/** 读取屏幕当前是否为横屏（跟随视口实际方向，不依赖设备自然方向）。 */
export function isLandscapeViewport(): boolean {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') return window.matchMedia('(orientation: landscape)').matches;
    return window.innerWidth > window.innerHeight;
}

/** 监听屏幕方向变化：matchMedia 的 change 为主，resize/orientationchange 兜底老 WebView。 */
function subscribeLandscape(onChange: () => void): () => void {
    const media = typeof window.matchMedia === 'function'
        ? window.matchMedia('(orientation: landscape)')
        : null;
    window.addEventListener('resize', onChange);
    window.addEventListener('orientationchange', onChange);
    if (media && typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
    else media?.addListener(onChange);
    return () => {
        window.removeEventListener('resize', onChange);
        window.removeEventListener('orientationchange', onChange);
        if (media && typeof media.removeEventListener === 'function') media.removeEventListener('change', onChange);
        else media?.removeListener(onChange);
    };
}

/** HUD 开启时使用：屏幕旋转后立即重新渲染成与新方向匹配的镜像轴。 */
export function useLiteHudMirror(): HudMirrorTransform {
    const landscape = useSyncExternalStore(subscribeLandscape, isLandscapeViewport, () => false);
    return hudMirrorTransform(landscape);
}

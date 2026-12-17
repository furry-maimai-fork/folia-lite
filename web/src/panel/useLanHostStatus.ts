import { useCallback, useEffect, useRef, useState } from 'react';
import { hasLanHostBridge, lanHostStatus, type LanHostStatusData } from '../bridge';

// src/panel/useLanHostStatus.ts
// 被控端设置区打开时轮询 lanHostStatus：二维码/6 位码按需生成，不走 700ms 的 state 轮询；
// 页面隐藏时停轮询（配对窗也由设置区/原生关闭），回到前台立刻刷新一次。

const HOST_STATUS_INTERVAL_MS = 1500;

export type LanHostStatusState = {
    status: LanHostStatusData | null;
    /** 旧原生没有 lanHostStatus() 时为 false，界面退回 state.lan.hostService 并提示更新。 */
    supported: boolean;
    /** 动作后立刻重读一次（不等下一次轮询）。 */
    refresh: () => void;
};

export function useLanHostStatus(active: boolean): LanHostStatusState {
    const [status, setStatus] = useState<LanHostStatusData | null>(null);
    const [supported] = useState(() => hasLanHostBridge());
    const activeRef = useRef(active);
    activeRef.current = active;

    const refresh = useCallback(() => {
        if (!hasLanHostBridge()) return;
        const next = lanHostStatus();
        if (next) setStatus(next);
    }, []);

    useEffect(() => {
        if (!active) return undefined;
        let alive = true;
        const tick = () => {
            if (!alive || document.visibilityState === 'hidden') return;
            const next = lanHostStatus();
            if (alive && next) setStatus(next);
        };
        tick();
        const timer = window.setInterval(tick, HOST_STATUS_INTERVAL_MS);
        const onVisibility = () => {
            if (document.visibilityState === 'visible') tick();
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            alive = false;
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [active]);

    return { status, supported, refresh };
}

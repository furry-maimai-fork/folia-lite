import { useCallback, useEffect, useRef, useState } from 'react';

// src/app/useOptimisticSetting.ts
//
// 多端同步设置项的乐观值：点击后先按目标值回显，等原生 state / lanHostStatus 回读确认；
// 在途的旧轮询（还是点击前的值）不会把 UI 弹回去；确认失败（超时）就回到原生确认值并回调提示；
// 外部把值改成别的（例如另一页面/角色切换）则直接跟随原生。切角色/断连/关总开关时调用 clear() 清 pending。

export type OptimisticSettingOptions<T> = {
    /** 比较原生确认值与目标值；默认 Object.is。 */
    equals?: (a: T, b: T) => boolean;
    /** 等原生确认的最长时间（毫秒），超时回滚。默认 3000。 */
    timeoutMs?: number;
    /** 超时回滚之后调用（用于短提示）；此时动作值已回到原生确认值。 */
    onTimeout?: (target: T, confirmed: T) => void;
    /** 原生确认到位时调用（可选）。 */
    onConfirm?: (target: T) => void;
};

export type OptimisticSetting<T> = {
    /** 当前应显示的值：有 pending 时是目标值，否则是原生确认值。 */
    value: T;
    pending: boolean;
    /** 正在等待确认的目标值；没有 pending 时为 null。 */
    target: T | null;
    /** 设置乐观目标值（调用方负责同时把值发给原生）。 */
    set: (next: T) => void;
    /** 清掉 pending 与其计时器，立即回到原生确认值。 */
    clear: () => void;
};

type PendingEntry<T> = {
    value: T;
    target: T;
    /** 发起时的原生确认值；确认值仍是它说明轮询还是旧的，保持乐观值。 */
    baseline: T;
};

export function useOptimisticSetting<T>(confirmed: T, options: OptimisticSettingOptions<T> = {}): OptimisticSetting<T> {
    const equalsRef = useRef(options.equals ?? Object.is);
    equalsRef.current = options.equals ?? Object.is;
    const timeoutMsRef = useRef(options.timeoutMs ?? 3000);
    timeoutMsRef.current = options.timeoutMs ?? 3000;
    const onTimeoutRef = useRef(options.onTimeout);
    onTimeoutRef.current = options.onTimeout;
    const onConfirmRef = useRef(options.onConfirm);
    onConfirmRef.current = options.onConfirm;
    const confirmedRef = useRef(confirmed);
    confirmedRef.current = confirmed;

    const [pending, setPendingState] = useState<PendingEntry<T> | null>(null);
    const pendingRef = useRef<PendingEntry<T> | null>(pending);
    pendingRef.current = pending;
    const timerRef = useRef<number | null>(null);

    const stopTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const clear = useCallback(() => {
        stopTimer();
        pendingRef.current = null;
        setPendingState(null);
    }, [stopTimer]);

    /*
     * 原生值变化时：
     *   · 等于目标 → 确认成功，收掉 pending；
     *   · 等于基线（或还是发起时的旧值）→ 在途旧轮询，保持乐观值继续等；
     *   · 变成别的值 → 外部改了，原生为准，收掉 pending 并跟随。
     */
    useEffect(() => {
        const current = pendingRef.current;
        if (!current) return;
        if (equalsRef.current(confirmed, current.target)) {
            stopTimer();
            pendingRef.current = null;
            setPendingState(null);
            onConfirmRef.current?.(current.target);
            return;
        }
        if (!equalsRef.current(confirmed, current.baseline)) {
            stopTimer();
            pendingRef.current = null;
            setPendingState(null);
        }
    }, [confirmed, stopTimer]);

    const set = useCallback((next: T) => {
        const confirmedNow = confirmedRef.current;
        stopTimer();
        if (equalsRef.current(next, confirmedNow)) {
            // 改回当前确认值：不再等确认（调用方仍会把该值发给原生，最终以原生为准）。
            pendingRef.current = null;
            setPendingState(null);
            return;
        }
        const entry: PendingEntry<T> = { value: next, target: next, baseline: confirmedNow };
        pendingRef.current = entry;
        setPendingState(entry);
        timerRef.current = window.setTimeout(() => {
            timerRef.current = null;
            const current = pendingRef.current;
            if (!current) return;
            pendingRef.current = null;
            setPendingState(null);
            onTimeoutRef.current?.(current.target, confirmedRef.current);
        }, timeoutMsRef.current);
    }, [stopTimer]);

    useEffect(() => () => stopTimer(), [stopTimer]);

    return {
        value: pending ? pending.value : confirmed,
        pending: pending !== null,
        target: pending ? pending.target : null,
        set,
        clear,
    };
}

import { useEffect, useRef } from 'react';

// src/app/androidBack.ts
// A small LIFO stack for Android's back gesture. The native side asks
// window.__foliaHandleBack() first; the topmost open sheet/modal consumes it.
//
// 顺序按「谁后打开谁先收到」，所以注册必须只跟 `active` 走：以前依赖里带着 `handler`，
// 而调用方几乎都传内联箭头函数，父组件每次重渲染都会让这个 effect 重跑，
// 于是底下那层（比如播放页面板）被反复挪到栈顶——上层打开的主题乐园/弹窗
// 按返回时反而把它关掉，再按一次才轮到上层，看着就像「返回键乱跳」。

type BackHandler = () => void;

const stack: BackHandler[] = [];
let installed = false;

export function installAndroidBack(): void {
    if (installed) return;
    installed = true;
    (window as unknown as { __foliaHandleBack?: () => boolean }).__foliaHandleBack = () => {
        const handler = stack[stack.length - 1];
        if (!handler) return false;
        handler();
        return true;
    };
}

export function useAndroidBack(active: boolean, handler: BackHandler): void {
    // 总是调最新的 handler，但注册表里那一条的身份保持不变。
    const latest = useRef(handler);
    latest.current = handler;
    useEffect(() => {
        if (!active) return undefined;
        installAndroidBack();
        const entry: BackHandler = () => latest.current();
        stack.push(entry);
        return () => {
            const index = stack.lastIndexOf(entry);
            if (index >= 0) stack.splice(index, 1);
        };
    }, [active]);
}

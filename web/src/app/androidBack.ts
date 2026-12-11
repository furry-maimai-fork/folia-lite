import { useEffect } from 'react';

// src/app/androidBack.ts
// A small LIFO stack for Android's back gesture. The native side asks
// window.__foliaHandleBack() first; the topmost open sheet/modal consumes it.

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
    useEffect(() => {
        if (!active) return undefined;
        installAndroidBack();
        stack.push(handler);
        return () => {
            const index = stack.lastIndexOf(handler);
            if (index >= 0) stack.splice(index, 1);
        };
    }, [active, handler]);
}

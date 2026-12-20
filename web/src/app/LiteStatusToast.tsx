import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'framer-motion';
import { StatusToast } from '@/components/app/dialogs/StatusToast';
import { useStatusMessage, useStatusMessageStore } from '@/stores/useStatusMessageStore';

// src/app/LiteStatusToast.tsx
// 原版的状态浮层（带 LoadingBars 的「正在匹配最佳歌词」动画）。Lite 没有挂 AppDialogs，
// 这里单独把原版 StatusToast 挂到 body 上；普通消息到点自动消失，加载中的消息由
// useLiteModel 在原生匹配完成时收尾。
export default function LiteStatusToast() {
    const message = useStatusMessage();

    useEffect(() => {
        if (!message || message.persistent || message.activity === 'loading') return undefined;
        const timer = window.setTimeout(
            () => useStatusMessageStore.getState().setMessage(null),
            message.durationMs ?? 3000,
        );
        return () => window.clearTimeout(timer);
    }, [message?.nonce, message?.text, message?.activity, message?.persistent, message?.durationMs]);

    if (!message) {
        return createPortal(
            <div className="pointer-events-none fixed inset-x-0 top-[30px] z-[600] grid justify-items-center px-4">
                <AnimatePresence />
            </div>,
            document.body,
        );
    }

    const toastKey = message.activityId !== undefined
        ? `activity:${message.activityId}`
        : `${message.type}:${message.text}:${message.nonce ?? 0}`;
    // 没歌/唤起/等授权的提示必须一直留着：去掉右上角的关闭按钮；
    // 取消按钮本身也不关闭（见 useLiteNoTrackBanner），有歌后由 hook 收起。
    const stickyNoTrack = message.channel === 'playback-load';
    // 无歌提示是常驻的，不能压在设置面板（z-60）和设置弹层上面；
    // 降到 z-55，仍在播放页按钮之上，但面板打开后会盖住它。其他临时提示保持 z-600。
    const layerClass = stickyNoTrack ? 'z-[55]' : 'z-[600]';
    // .lite-app 是 position:fixed，自己就是一个层叠上下文：从 body 挂出来的浮层（哪怕 z-index 再低）
    // 也永远压在整棵 .lite-app 上面。常驻的无歌提示要进到播放页所在的同一个层叠上下文里，
    // 这样 z-55 才会真正排在设置面板的 z-60 下面。
    const portalHost = stickyNoTrack
        ? document.querySelector<HTMLElement>('.lite-player') ?? document.body
        : document.body;

    return createPortal(
        <div data-lite-no-track={stickyNoTrack ? 'true' : undefined} className={`pointer-events-none fixed inset-x-0 top-[30px] ${layerClass} grid justify-items-center px-4`}>
            <AnimatePresence>
                <StatusToast
                    key={toastKey}
                    toast={{ ...message, isDaylight: false, toastKey }}
                />
            </AnimatePresence>
        </div>,
        portalHost,
    );
}

import { useEffect, useRef } from 'react';
import {
    beginStatusLoading,
    completeStatusLoading,
    failStatusLoading,
    setStatusMessage,
    type StatusMessage,
} from '@/stores/useStatusMessageStore';
import { lt } from '../i18n/liteT';
import { bringToFront, openPermission, resumeSystemPlayback } from '../bridge';

// src/app/useLiteNoTrackBanner.ts
// 没接上系统媒体会话时，用原版那张「当前不能播放」的提示卡：标题 + 倒计时 + 「取消」「唤起操作」
// 两颗按钮。倒计时交给 StatusToast 自己的按钮进度条（countdown.totalMs），10 秒到点自动唤起。
// 点「取消」：停掉自动唤起，同一张卡就地去掉倒计时和「取消」按钮（只留「唤起操作」），之后不会自动再倒计时；
// 这张卡不能关掉（右上角关闭按钮由 LiteStatusToast 隐藏），一直留到真正读到一首歌为止。
// 开了「进入后自动拉起播放」时不显示倒计时卡，直接进加载中的「正在尝试唤起…」；失败后回到可手动唤起的卡。
// 真正开始播放（不能只是读到一首暂停的歌）才把界面拉回前台；等待期间原生侧会一直点播放。

/** 多久没人管就自动唤起。 */
const AUTO_WAKE_MS = 10000;
/** 唤起后等这么久还没开始播放就算失败（原生重试 30 秒，这里多留 2 秒拿到最后一帧）。 */
const WAKE_TIMEOUT_MS = 32000;
/** 共用浮层通道。 */
const CHANNEL = 'playback-load' as const;

const TEXT = {
    idle: () => lt('noTrack.idle', '去后台放首歌吧'),
    autoWake: () => lt('noTrack.autoWake', '10 秒后自动唤起'),
    wake: () => lt('noTrack.wake', '唤起播放'),
    cancel: () => lt('noTrack.cancel', '取消'),
    waking: () => lt('noTrack.waking', '正在唤起系统播放器…'),
    trying: () => lt('noTrack.trying', '正在试着唤起…'),
    ready: () => lt('noTrack.ready', '已唤起播放'),
    manual: () => lt('noTrack.manual', '请手动唤起'),
};

export function useLiteNoTrackBanner(hasTrack: boolean, isPlaying: boolean, autoWakeOnStart = false, notificationAccess = true, apiReceiveMode = false): void {
    const autoTimerRef = useRef(0);
    const wakeTimerRef = useRef(0);
    const loadingRef = useRef<StatusMessage | null>(null);
    const cardRef = useRef<StatusMessage | null>(null);
    const wakingRef = useRef(false);
    const wakeRef = useRef<() => void>(() => {});
    const accessRef = useRef(notificationAccess);
    accessRef.current = notificationAccess;
    const hasTrackRef = useRef(hasTrack);
    hasTrackRef.current = hasTrack;
    // 「进入后自动拉起播放」是每次进入只做一次的启动动作。成功唤起 / 进入时已经有歌，
    // 都算这次机会已经用掉；之后划掉播放器不能再从后台自动拉起，只能手动点唤起。
    const autoWakeConsumedRef = useRef(false);

    const clearTimers = () => {
        window.clearTimeout(autoTimerRef.current);
        window.clearTimeout(wakeTimerRef.current);
        autoTimerRef.current = 0;
        wakeTimerRef.current = 0;
    };

    /** 取消：停掉自动唤起，同一张卡就地改成不带倒计时、不带「取消」按钮的版本。
     *  不改 nonce，浮层就不会换 key 重播进出动画，看上去只有一张卡。 */
    const cancelPrompt = () => {
        window.clearTimeout(autoTimerRef.current);
        autoTimerRef.current = 0;
        const current = cardRef.current;
        if (!current) return;
        const cancelled: StatusMessage = {
            ...current,
            countdown: undefined,
            cancelLabel: undefined,
            onCancel: undefined,
        };
        cardRef.current = cancelled;
        setStatusMessage(prev => (prev === current ? cancelled : prev));
    };

    /** 画提示卡：倒计时（进度由按钮自己走）+ 取消 + 唤起操作；到点自动唤起。 */
    const showPrompt = () => {
        clearTimers();
        wakingRef.current = false;
        loadingRef.current = null;
        const card: StatusMessage = {
            type: 'info',
            text: TEXT.idle(),
            persistent: true,
            channel: CHANNEL,
            nonce: Date.now(),
            actionLabel: TEXT.wake(),
            cancelLabel: TEXT.cancel(),
            countdown: { text: TEXT.autoWake(), seconds: Math.round(AUTO_WAKE_MS / 1000), totalMs: AUTO_WAKE_MS },
            onAction: () => wakeRef.current(),
            onCancel: () => cancelPrompt(),
        };
        cardRef.current = card;
        setStatusMessage(card);
        autoTimerRef.current = window.setTimeout(() => {
            autoTimerRef.current = 0;
            wakeRef.current();
        }, AUTO_WAKE_MS);
    };

    /** 不自动唤起的手动卡：没有倒计时/进度，能点「唤起操作」，没有「取消」按钮。 */
    const showCancelled = () => {
        const card: StatusMessage = {
            type: 'info',
            text: TEXT.idle(),
            persistent: true,
            channel: CHANNEL,
            nonce: Date.now(),
            actionLabel: TEXT.wake(),
            onAction: () => wakeRef.current(),
        };
        cardRef.current = card;
        setStatusMessage(card);
    };

    const dismissCard = () => {
        const card = cardRef.current;
        cardRef.current = null;
        setStatusMessage(current => (current === card ? null : current));
    };

    const wake = (loadingText: string = TEXT.waking()) => {
        // 没有通知使用权时读不到任何媒体会话，也不该在授权页后面偷偷拉起别的 App；
        // 等权限拿到、通知会话能读之后再唤起。
        if (!accessRef.current || wakingRef.current) return;
        wakingRef.current = true;
        clearTimers();
        cardRef.current = null;
        const loading = beginStatusLoading(loadingText, { channel: CHANNEL });
        loadingRef.current = loading;
        resumeSystemPlayback();
        wakeTimerRef.current = window.setTimeout(() => {
            wakingRef.current = false;
            loadingRef.current = null;
            failStatusLoading(loading, TEXT.manual());
            // 唤起失败：提示卡继续留着，不能关掉，直到有歌为止。
            if (!hasTrackRef.current) showCancelled();
        }, WAKE_TIMEOUT_MS);
    };

    wakeRef.current = () => wake(TEXT.waking());

    // 通知使用权没给：普通模式把唤醒/提示收掉；API 接收模式且还没接到歌时，
    // 上面留一张授权卡，点一下直接去系统开权限。授权卡同样不自动消失、不能用取消关掉。
    useEffect(() => {
        if (notificationAccess) return undefined;
        clearTimers();
        wakingRef.current = false;
        loadingRef.current = null;
        if (!apiReceiveMode || hasTrack) {
            cardRef.current = null;
            setStatusMessage(current => (current?.channel === CHANNEL ? null : current));
            return undefined;
        }
        const card: StatusMessage = {
            type: 'info',
            text: lt('noTrack.apiNoAccess', '还没等到歌词 API；授权通知使用权后，会自动识别播放器并唤起播放'),
            persistent: true,
            channel: CHANNEL,
            nonce: Date.now(),
            actionLabel: lt('noTrack.authorize', '去授权'),
            cancelLabel: TEXT.cancel(),
            onAction: () => openPermission('notification'),
            onCancel: () => {
                // 取消只表示不自动拉起；授权卡留到拿到权限并读到歌为止。
            },
        };
        cardRef.current = card;
        setStatusMessage(card);
        return () => {
            if (cardRef.current === card) {
                cardRef.current = null;
                setStatusMessage(current => (current === card ? null : current));
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notificationAccess, apiReceiveMode, hasTrack]);

    // 没歌、也没在唤起：挂倒计时卡；开了「进入后自动拉起播放」就只在进入时尝试一次，
    // 用掉之后只保留不带倒计时的手动唤起卡。
    useEffect(() => {
        if (!notificationAccess || wakingRef.current) return undefined;
        if (autoWakeOnStart) {
            if (!autoWakeConsumedRef.current) {
                autoWakeConsumedRef.current = true;
                // 进入时已经有歌（可能是暂停的）也算这次启动机会用过了；
                // 只有刚进入时确实没有歌才自动拉一次。
                if (hasTrack) return undefined;
                wake(TEXT.trying());
            } else if (!hasTrack) {
                // 自动唤起已经用掉（或本来就有歌），后面再没歌时只留手动按钮，
                // 不重新挂 10 秒倒计时，避免在后台自己再拉起播放器。
                showCancelled();
            }
        } else if (!hasTrack) {
            showPrompt();
        }
        return () => {
            window.clearTimeout(autoTimerRef.current);
            autoTimerRef.current = 0;
            // 唤起中的加载交给「真的开始播放」或超时收尾；普通提示在接上歌后收起。
            if (!wakingRef.current) dismissCard();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasTrack, notificationAccess, autoWakeOnStart]);

    // 读到歌还不算成功：必须真的在播放，才拉回前台。只读到暂停的歌时继续等，
    // 原生侧会一直点播放；这样不会出现「拉回前台发现没在播→再点一次→音乐 App 又抢前台」。
    useEffect(() => {
        if (!notificationAccess || !hasTrack || !isPlaying) return undefined;
        clearTimers();
        const loading = loadingRef.current;
        loadingRef.current = null;
        if (wakingRef.current) {
            wakingRef.current = false;
            // 唤起成功：先把界面拉回前台，等它真回到前台再提示「已唤起播放」。
            bringToFront();
            const announce = () => {
                completeStatusLoading(loading, TEXT.ready());
                // 打勾卡默认只留 850ms，这里补一条久一点的，别一闪就没了。
                window.setTimeout(() => {
                    if (document.visibilityState !== 'visible') return;
                    setStatusMessage({ type: 'success', text: TEXT.ready(), channel: CHANNEL, durationMs: 2200 });
                }, 900);
            };
            if (document.visibilityState === 'visible') {
                announce();
            } else {
                const onVisible = () => {
                    if (document.visibilityState !== 'visible') return;
                    document.removeEventListener('visibilitychange', onVisible);
                    announce();
                };
                document.addEventListener('visibilitychange', onVisible);
                // 有的设备切回来时 visibilitychange 不一定发，兜底轮询一下。
                const poll = window.setInterval(() => {
                    if (document.visibilityState !== 'visible') return;
                    window.clearInterval(poll);
                    document.removeEventListener('visibilitychange', onVisible);
                    announce();
                }, 300);
                window.setTimeout(() => { window.clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); }, 4000);
            }
            return undefined;
        }
        if (loading) completeStatusLoading(loading, TEXT.ready());
        dismissCard();
        return undefined;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasTrack, isPlaying, notificationAccess]);

    useEffect(() => () => { clearTimers(); }, []);
}

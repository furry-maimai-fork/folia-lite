import { useEffect, useRef } from 'react';
import { setStatusMessage, type StatusMessage } from '@/stores/useStatusMessageStore';
import { lt } from '../i18n/liteT';
import { openPermission } from '../bridge';

// src/app/useLiteNoTrackBanner.ts
// 没接上系统媒体会话时一直挂「去后台放首歌吧」提示：只有「取消」按钮，点了不关卡片、
// 不自动拉起系统播放器；必须一直显示到真正读到一首歌为止。取消只用于表达「不自动拉起」，
// 现在没有倒计时/自动唤起，所以它不改变卡片的存留。
// 没有通知使用权时改为授权提示：保留「去授权」，同样不自动消失；拿到权限并读到歌才收起。

/** 共用浮层通道；LiteStatusToast 用这个通道关掉右上角的关闭按钮。 */
const CHANNEL = 'playback-load' as const;

export function useLiteNoTrackBanner(hasTrack: boolean, notificationAccess = true, apiReceiveMode = false): void {
    const cardRef = useRef<StatusMessage | null>(null);

    const dismissCard = () => {
        const card = cardRef.current;
        cardRef.current = null;
        setStatusMessage(current => (current === card ? null : current));
    };

    // 没有通知使用权：普通模式把提示收掉；API 接收模式且还没接到歌时留一张授权卡。
    // 授权卡不自动关闭，也不能用取消关掉；点「去授权」或拿到歌后自然收起。
    useEffect(() => {
        if (notificationAccess) return undefined;
        if (!apiReceiveMode || hasTrack) {
            dismissCard();
            return undefined;
        }
        const card: StatusMessage = {
            type: 'info',
            text: lt('noTrack.apiNoAccess', '还没等到歌词 API；授权通知使用权后才能识别播放器里的歌'),
            persistent: true,
            channel: CHANNEL,
            nonce: Date.now(),
            actionLabel: lt('noTrack.authorize', '去授权'),
            cancelLabel: lt('noTrack.cancel', '取消'),
            onAction: () => openPermission('notification'),
            onCancel: () => {
                // 取消只表示不自动拉起；提示必须留到拿到权限并读到歌为止。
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

    // 有通知使用权但没有歌：一直显示提示，不自动拉起，也不能关掉；有歌后收起。
    useEffect(() => {
        if (!notificationAccess || hasTrack) return undefined;
        const card: StatusMessage = {
            type: 'info',
            text: lt('noTrack.idle', '去后台放首歌吧'),
            persistent: true,
            channel: CHANNEL,
            nonce: Date.now(),
            cancelLabel: lt('noTrack.cancel', '取消'),
            onCancel: () => {
                // 取消只停掉自动拉起；提示保留到有歌为止，不能从这里关掉。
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
    }, [hasTrack, notificationAccess]);
}

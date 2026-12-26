import React, { lazy, Suspense, useCallback, useState } from 'react';
import type { ExportableLyric } from '@/services/lyricExport/types';
import { usePlaybackStore } from '@/stores/usePlaybackStore';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { currentTime } from '@/stores/motionSignals';
import { readLiveLyricTime } from '@/components/app/backgroundThrottling/backgroundLyricHoldStore';
import { FiaEditorContext } from '@/components/fiaEditor/FiaEditorHost';
import { PlayerState } from '@/types';
import { control } from '../bridge';
import { useAndroidBack } from './androidBack';

// Lite 没有原版的 <audio> 和桌面窗口，把 FIA 的试听时钟/拖动定位接到原生 MediaSession。
const Editor = lazy(() => import('@/components/fiaEditor/FiaEditor'));
const FileTool = lazy(() => import('@/components/fiaEditor/FiaFileTool'));

type Request = {
    entry: ExportableLyric;
    apply?: (content: string, name: string) => Promise<boolean>;
};

type Props = React.PropsWithChildren<{
    playable: boolean;
}>;

export default function LiteFiaEditorHost({ children, playable }: Props) {
    const [draft, open] = useState<Request | 'file' | null>(null);
    const song = usePlaybackStore(state => state.currentSong);
    const tail = usePlaybackStore(state => Boolean(state.transitionDisplay));
    const active = Boolean(song && !tail && draft && draft !== 'file'
        && getPlaybackSongKey(song) === draft.entry.songKey);

    const targetTime = useCallback((seconds: number) => (
        Math.max(0, seconds + currentTime.get() - readLiveLyricTime())
    ), []);

    const seek = useCallback((seconds: number) => {
        if (!playable || !active) return;
        control('seek', Math.round(targetTime(seconds) * 1000));
    }, [active, playable, targetTime]);

    const listenFrom = useCallback((seconds: number) => {
        if (!playable || !active) return;
        control('seek', Math.round(targetTime(seconds) * 1000));
        if (usePlaybackStore.getState().playerState !== PlayerState.PLAYING) control('play');
    }, [active, playable, targetTime]);

    useAndroidBack(draft !== null, () => {
        // 让原版 Sheet/FiaEditor 自己的关闭确认接管返回键；有改动时会弹「保留/放弃」而不是直接丢稿。
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

    return (
        <FiaEditorContext.Provider value={open}>
            {children}
            {draft && (
                <Suspense fallback={null}>
                    {draft === 'file'
                        ? <FileTool isDaylight={false} close={() => open(null)} />
                        : (
                            <Editor
                                entry={draft.entry}
                                apply={draft.apply}
                                active={active}
                                playable={active && playable}
                                isDaylight={false}
                                close={() => open(null)}
                                seek={seek}
                                listenFrom={listenFrom}
                                toggle={() => control('toggle')}
                            />
                        )}
                </Suspense>
            )}
        </FiaEditorContext.Provider>
    );
}

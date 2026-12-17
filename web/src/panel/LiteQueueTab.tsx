import { useEffect, useState } from 'react';
import { ListMusic, Shuffle } from 'lucide-react';
import type { LiteModel } from '../app/useLiteModel';
import { selectQueueItem, shuffleFoliaQueue } from '../bridge';
import { isLanControlLinked } from '../app/lanSync';

import { lt } from '../i18n/liteT';
// src/panel/LiteQueueTab.tsx
// 播放队列页签：数据来自 Kotlin 的 PlaybackQueue，点歌交给原生逐格切换和落点校验。
// 专属遥控器模式下，队列由 Folia 的真实队列提供，「打乱」也直接下发给它。
export default function LiteQueueTab({ model }: { model: LiteModel }) {
    const entries = model.state.queue?.entries ?? [];
    // 专属遥控器（本机 Folia）和控制端（连接被控端）都有「真实队列」，都能直接下发给对方打乱。
    // 被控端模式下本机就是数据源，不能被旧的「外部源」逻辑接管。
    const exclusive = model.state.folia?.exclusive === true || isLanControlLinked(model.state.lan);
    // 打乱是跨进程动作，队列要几百毫秒才回来：这段时间里把按钮按住，
    // 免得连点几次把队列打乱三遍。
    const [shuffling, setShuffling] = useState(false);
    useEffect(() => {
        if (!shuffling) return undefined;
        const timer = setTimeout(() => setShuffling(false), 1200);
        return () => clearTimeout(timer);
    }, [shuffling]);

    return (
        <div className="flex min-h-0 flex-col gap-2 px-1 py-2">
            <div className="flex items-center gap-2 px-2 text-[11px] text-[color:var(--st-t2)]">
                <ListMusic size={14} />{lt("auto.494625a5c7", "系统队列 · 共")}{entries.length}{lt("auto.fe7df3634e", "首")}{exclusive && entries.length > 1 && (
                    <button
                        type="button"
                        disabled={shuffling}
                        onClick={() => {
                            setShuffling(true);
                            shuffleFoliaQueue();
                        }}
                        className="ml-auto flex items-center gap-1 rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)] active:opacity-70 disabled:opacity-40"
                    >
                        <Shuffle size={11} />
                        {shuffling ? lt("auto.501e0fb072", "正在打乱…") : lt("auto.ccd6892021", "打乱")}
                    </button>
                )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {entries.map((entry, index) => {
                    // 当前曲：控制端拿到的被控端队列按 cursor 认（key 是被控端队列里的绝对位置，
                    // 和本地 Track 的 key 不是一回事）；本机 Folia 队列仍按 key 认。
                    const active = entry.key === model.song?.id
                        || index === (model.state.queue?.cursor ?? -1);
                    return (
                        <button
                            key={`${entry.key}-${index}`}
                            type="button"
                            onClick={() => {
                                if (!active) selectQueueItem(entry.key);
                            }}
                            className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${active ? 'bg-[var(--st-fill)]' : 'hover:bg-[var(--st-fill)]'}`}
                        >
                            <span className="w-5 shrink-0 text-center text-[11px] text-[color:var(--st-t3)]">{index + 1}</span>
                            {entry.cover ? (
                                <img src={entry.cover} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover" />
                            ) : (
                                <span className="h-9 w-9 shrink-0 rounded-lg bg-[var(--st-fill2)]" />
                            )}
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] text-[color:var(--st-t1)]">{entry.title || lt('settings.unknownSong', '未知歌曲')}</span>
                                <span className="block truncate text-[10px] text-[color:var(--st-t3)]">{entry.artist}</span>
                            </span>
                            {active && <span className="shrink-0 text-[10px] text-[color:var(--st-t2)]">{lt("auto.99854c7cb9", "正在播放")}</span>}
                        </button>
                    );
                })}
                {entries.length === 0 && (
                    <div className="px-3 py-8 text-center text-[12px] text-[color:var(--st-t3)]">{lt("auto.1afb4f8666", "播放队列里还没有歌")}</div>
                )}
            </div>
            {model.state.queue?.error && (
                <div className="px-2 text-[11px] text-amber-500/80">{model.state.queue.error}</div>
            )}
        </div>
    );
}

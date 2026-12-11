import { useEffect, useState } from 'react';
import { ListMusic, Shuffle } from 'lucide-react';
import type { LiteModel } from '../app/useLiteModel';
import { selectQueueItem, shuffleFoliaQueue } from '../bridge';

// src/panel/LiteQueueTab.tsx
// 播放队列页签：数据来自 Kotlin 的 PlaybackQueue，点歌交给原生逐格切换和落点校验。
// 专属遥控器模式下，队列由 Folia 的真实队列提供，「打乱」也直接下发给它。
export default function LiteQueueTab({ model }: { model: LiteModel }) {
    const entries = model.state.queue?.entries ?? [];
    const exclusive = model.state.folia?.exclusive === true;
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
                <ListMusic size={14} />
                原生队列 · 共 {entries.length} 首
                {exclusive && entries.length > 1 && (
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
                        {shuffling ? '打乱中' : '打乱'}
                    </button>
                )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {entries.map((entry, index) => {
                    const active = entry.key === model.song?.id;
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
                                <span className="block truncate text-[12px] text-[color:var(--st-t1)]">{entry.title || '未知歌曲'}</span>
                                <span className="block truncate text-[10px] text-[color:var(--st-t3)]">{entry.artist}</span>
                            </span>
                            {active && <span className="shrink-0 text-[10px] text-[color:var(--st-t2)]">正在播放</span>}
                        </button>
                    );
                })}
                {entries.length === 0 && (
                    <div className="px-3 py-8 text-center text-[12px] text-[color:var(--st-t3)]">还没有记录到播放队列</div>
                )}
            </div>
            {model.state.queue?.error && (
                <div className="px-2 text-[11px] text-amber-500/80">{model.state.queue.error}</div>
            )}
        </div>
    );
}

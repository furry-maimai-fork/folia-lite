// src/lite/drumHitsSink.ts
// 鼓点数据的**写入端**，只给 Lite 用。
//
// 为什么要多这一层：原版 `services/analysis/drumHits.ts` 只把鼓点表喂给自己的分轨流程，
// 对外只有 `getDrumHits` 这个读口。Lite 的鼓点来自同一台手机上的 Folia（原生已按
// kick / snare / hat 分好类），没有本地分轨，需要一个写入口。
//
// 做法是**替换模块**而不是在构建时改源码：vite 把 `services/analysis/drumHits` 指到这里，
// 原文件按原样 import 进来，只在外面加一个 Lite 自己的 Map 和两个写函数。
// 好处是这段代码在仓库里看得见、能 diff、上游升级时不用维护正则。
//
// 读的时候先看 Lite 的表，再看原版的表：两边都可能有（原版的分轨流程在 Lite 里不跑，
// 但保留回退，避免以后接入时互相踩）。

export * from '@/services/analysis/drumHits.ts?upstream';
import {
    getDrumHits as upstreamGetDrumHits,
} from '@/services/analysis/drumHits.ts?upstream';
import type { DrumHits } from '@/services/analysis/drumHits.ts?upstream';

const liteHits = new Map<string, DrumHits>();

/** 读口：Lite 的表优先，原版的表兜底。 */
export const getDrumHits = (key: string | null): DrumHits | null =>
    (key ? liteHits.get(key) ?? upstreamGetDrumHits(key) : null);

/** 写入一首歌的鼓点表（原生 `BeatClock` 已经分好类）。 */
export const __litePutDrumHits = (key: string, hits: DrumHits): void => {
    if (!key) return;
    liteHits.delete(key);
    liteHits.set(key, hits);
    // 只留最近四首：Lite 一次只有当前曲在放，切歌时上一首会被显式 drop。
    while (liteHits.size > 4) {
        const oldest = liteHits.keys().next().value;
        if (oldest === undefined) break;
        liteHits.delete(oldest);
    }
};

/** 换曲时丢掉上一首的鼓点。 */
export const __liteDropDrumHits = (key: string | null): void => {
    if (key) liteHits.delete(key);
};

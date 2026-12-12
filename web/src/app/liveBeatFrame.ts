// src/app/liveBeatFrame.ts
// Folia 实时 DSP 帧里和「动感」有关的两路信号：拍包络与段落亮度。
//
// 频谱模块每 50 毫秒把帧写进来（`spectrum.ts` 的 `applyFoliaFrame`），智能动感在
// **这首歌没有拍点表**时拿它兜底——Folia 还没分析完、或歌名/歌手对不上库里那条时，
// 这是唯一跟着耳朵听到的声音走的动感信号，比画面完全不动好。
//
// 分开一个模块而不是塞进 spectrum.ts：频谱那边只负责写，表现层只负责读，
// 不给频谱模块加一条被智能动感反向依赖的边。
export type LiveBeatFrame = {
    /** 这一拍走到哪了，0..1，Folia 的 DSP 旁路算出来的连续包络。 */
    envelope: number;
    /** 当前段的亮度 0..1；`-1` 表示这首还没做段落分析。 */
    sectionLevel: number;
    /** 这一帧刚好落在一拍上（包络之外给离散效果一个明确的点）。 */
    beat: boolean;
    /** 写入时刻（performance.now），用来判过期：停播/断连后不能一直拿最后一帧。 */
    at: number;
};

const EMPTY: LiveBeatFrame = { envelope: 0, sectionLevel: -1, beat: false, at: 0 };

let current: LiveBeatFrame = EMPTY;

export const putLiveBeatFrame = (frame: Omit<LiveBeatFrame, 'at'>): void => {
    current = {
        envelope: Number.isFinite(frame.envelope) ? Math.min(1, Math.max(0, frame.envelope)) : 0,
        sectionLevel: Number.isFinite(frame.sectionLevel) ? Math.min(1, frame.sectionLevel) : -1,
        beat: Boolean(frame.beat),
        at: performance.now(),
    };
};

export const clearLiveBeatFrame = (): void => {
    current = EMPTY;
};

/** 读当前帧；超过 `staleMs` 没更新就当成没有（Folia 停了或断开了）。 */
export const readLiveBeatFrame = (staleMs = 400): LiveBeatFrame => {
    if (current.at === 0 || performance.now() - current.at > staleMs) return EMPTY;
    return current;
};

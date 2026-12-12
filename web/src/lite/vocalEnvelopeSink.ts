// src/lite/vocalEnvelopeSink.ts
// 人声包络的**写入端**，只给 Lite 用（与 `drumHitsSink.ts` 同一套做法）。
//
// 为什么要多这一层：原版 `services/analysis/vocalEnvelope.ts` 只从 htdemucs 分出的人声轨
// 生成包络（`rememberVocalEnvelope`，还会落盘缓存），对外只有 `getVocalEnvelope` 这个读口。
// Lite 的音频不在 WebView 里，跑不了分轨；Folia 那边已经分析过同一首歌，原生把
// 「每秒一个人声能量」+ 分类鼓点合成成 10fps 的曲线过桥。这里把它换成原版要的形状，
// 写进 Lite 自己的表——**不落盘**：那是近似曲线，不能占着真分析的缓存位。
//
// 读的时候先看 Lite 的表，再看原版的表：两边都可能有（原版的分轨流程在 Lite 里不跑，
// 但保留回退，避免以后接入时互相踩）。

export * from '@/services/analysis/vocalEnvelope.ts?upstream';
import {
    getVocalEnvelope as upstreamGetVocalEnvelope,
    loadStoredVocalEnvelope as upstreamLoadStoredVocalEnvelope,
    VOCAL_FPS,
    type VocalEnvelope,
} from '@/services/analysis/vocalEnvelope.ts?upstream';

const liteEnvelopes = new Map<string, VocalEnvelope>();

/** 读口：Lite 的表优先，原版的表兜底。 */
export const getVocalEnvelope = (key: string | null): VocalEnvelope | null =>
    (key ? liteEnvelopes.get(key) ?? upstreamGetVocalEnvelope(key) : null);

/** 原版在雾笺切过来时会异步读一次磁盘缓存；Lite 的内存表直接命中，不必碰 IndexedDB。 */
export const loadStoredVocalEnvelope = async (key: string): Promise<VocalEnvelope | null> =>
    liteEnvelopes.get(key) ?? upstreamLoadStoredVocalEnvelope(key);

/** 写入一首歌的人声包络。只留最近四首（Lite 一次只有当前曲在放，切歌会显式 drop）。 */
export const __litePutVocalEnvelope = (key: string, envelope: VocalEnvelope): void => {
    if (!key) return;
    liteEnvelopes.delete(key);
    liteEnvelopes.set(key, envelope);
    while (liteEnvelopes.size > 4) {
        const oldest = liteEnvelopes.keys().next().value;
        if (oldest === undefined) break;
        liteEnvelopes.delete(oldest);
    }
};

/** 换曲时丢掉上一首。 */
export const __liteDropVocalEnvelope = (key: string | null): void => {
    if (key) liteEnvelopes.delete(key);
};

/*
 * 0..1 的人声能量 → 原版 `VocalEnvelope` 的 dB。
 *
 * `songLoudness(top) = 2^((top + 17.4) / 8)`：−17.4 dB 是「1 倍雨量」的锚点，
 * 每响 8 dB 翻一倍。曲线 0.6 对应这个锚点、斜率 40 dB/单位，于是通常的
 * 0.3~0.8 落在 −29~−9 dB，`top` 大多在 −12 上下，雨量倍数落在 0.6~2 之间。
 * 低于 `SILENT_LEVEL` 的帧直接记 −120 dB（原版用它表示「没人声」）。
 */
const LEVEL_DB_SLOPE = 40;
const LEVEL_DB_OFFSET = -17.4 - LEVEL_DB_SLOPE * 0.6;
const SILENT_LEVEL = 0.02;
/*
 * 起音只能从 Lite 那条 10fps 曲线上找。
 *
 * 原版挑的是人声轨频谱通量的峰（每个吐字一个）。Lite 的曲线是每秒一个人声能量、
 * 还经过平滑，没有逐字的时间——所以只能退一档：**乐句的峰**算一次起音。
 * 判据是「前后各 1.5 秒内最低处高出 0.05（约 2 dB）的局部峰，两次至少隔 1 秒」。
 *
 * 两个坑：① 直接按 50fps 的帧间差找上升沿不行——线性插值出来的曲线每帧变化不到
 * 1 dB，一个起音都挑不出来，雾笺的大雨点整首都不落；② 窗口也不能太窄（±0.3 秒）：
 * 人声能量曲线本身就是慢变的，窄窗内根本没有 0.05 的落差。按乐句尺度取 1.5 秒；
 * 真实曲目上大约是每 2~4 秒一次，雾笺的雨点不会空。
 */
const ONSET_PROMINENCE = 0.05;
const ONSET_REACH_SEC = 1.5;
const ONSET_GAP_SEC = 1;

const quantile = (values: Float32Array, share: number): number => {
    if (!values.length) return -120;
    const sorted = Float32Array.from(values).sort();
    return sorted[Math.min(sorted.length - 1, Math.floor(share * (sorted.length - 1)))] ?? -120;
};

/**
 * 把 Lite 合成的 0..1 人声能量（10fps）变成原版要的 50fps dB 曲线与起音。
 *
 * 原版 20 毫秒一帧（`VOCAL_FPS = 50`），Lite 的曲线 100 毫秒一帧，这里线性插值补到 50fps；
 * `untilSec` 是曲线覆盖到的长度，补满整首（雾笺按时间定死整首的雨点）。
 */
export const vocalEnvelopeFromLevels = (
    levels: Float32Array,
    fps: number,
    untilSec: number,
): VocalEnvelope | null => {
    if (!levels.length || !(fps > 0) || !(untilSec > 0)) return null;
    const frames = Math.max(1, Math.round(untilSec * VOCAL_FPS));
    const db = new Float32Array(frames);
    for (let frame = 0; frame < frames; frame += 1) {
        const at = (frame * fps) / VOCAL_FPS;
        const index = Math.min(levels.length - 1, Math.floor(at));
        const next = Math.min(levels.length - 1, index + 1);
        const level = levels[index] + (levels[next] - levels[index]) * (at - index);
        db[frame] = level <= SILENT_LEVEL ? -120 : LEVEL_DB_SLOPE * level + LEVEL_DB_OFFSET;
    }
    const top = quantile(db, 0.97);

    // 起音在源曲线（10fps）上找，再换算成 50fps 的帧号；见 ONSET_* 的说明。
    const onsets: number[] = [];
    const reach = Math.max(2, Math.round(fps * ONSET_REACH_SEC));
    let lastOnsetSec = -Infinity;
    for (let index = 1; index < levels.length - 1; index += 1) {
        const level = levels[index];
        if (level <= SILENT_LEVEL) continue;
        if (level < levels[index - 1] || level <= levels[index + 1]) continue;
        let lowest = level;
        for (let k = Math.max(0, index - reach); k <= Math.min(levels.length - 1, index + reach); k += 1) {
            if (k !== index) lowest = Math.min(lowest, levels[k]);
        }
        if (level - lowest < ONSET_PROMINENCE) continue;
        const atSec = index / fps;
        if (atSec - lastOnsetSec < ONSET_GAP_SEC) continue;
        onsets.push(Math.min(frames - 1, Math.round(atSec * VOCAL_FPS)));
        lastOnsetSec = atSec;
    }
    return { fps: VOCAL_FPS, db, top, onsets: Uint32Array.from(onsets) };
};

import { useEffect, useRef } from 'react';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { liveBeatEffectStrength, liveBeatEffects } from '@/components/visualizer/beatClockTargets';
import { beatEffectPartId, resolveBeatEffectPartStrength, resolveBeatEffectSetting } from '@/services/beatFx/beatEffects';
import {
    beginBeatFxTrack,
    isBeatFxReady,
    setBeatFxEvents,
    setBeatFxIntensities,
    setBeatFxLiveEffects,
    stopBeatFx,
    tickBeatFx,
} from '@/services/beatFx/beatFxLive';
import { ingestMusicEnvelope, getMusicEnvelope, MUSIC_ENVELOPE_KINDS, type MusicEnvelopeKind } from '@/services/analysis/musicEnvelope';
import { beatImpact, downbeatImpact, musicBody, musicSway, musicVocals, musicVoicing } from '@/stores/motionSignals';
import { __liteDropDrumHits, __litePutDrumHits } from '@/services/analysis/drumHits';
import { __liteDropVocalEnvelope, __litePutVocalEnvelope, getVocalEnvelope, vocalEnvelopeFromLevels } from '@/services/analysis/vocalEnvelope';
import { readLiveBeatFrame } from './liveBeatFrame';
import type { BeatFxEvent } from '@/services/beatFx/clock';
import type { LiteModel } from './useLiteModel';

// src/app/useLiteBeatFx.ts
// 智能动感的**数据搬运层**，不含任何节拍分析。
//
// 数据全部来自 Kotlin（`media/BeatClock.kt`）：跟着系统媒体会话换曲、向同一台手机上的
// Folia 反查拍点/鼓点/人声能量、合并排序、把静态特征合成成一份包络，再按原生播放位置
// 给出「此刻听到第几秒」。这里只做四件事：
//   1. 换曲时把原生合并好的事件表交给 `setBeatFxEvents`；
//   2. 换曲时把原生分好类的鼓点交给鼓点流（`__litePutDrumHits`）；
//   3. 换曲时把原生合成的十八条曲线交给 `ingestMusicEnvelope`；
//   4. 每个动画帧把原生位置交给 `tickBeatFx`，由原版表现层推进它自己的时钟。
//
// 第 4 条值得说明：**没有第二套时钟**。拍点从哪里来、哪些是重拍、每首的鼓点是哪一类，
// 都在原生算好；网页这边只是原版那套动画引擎按给定位置走帧——它本来就要跑，因为
// 视觉组件是 React/Pixi，读的是 motionSignals 里的 MotionValue。
// 以前为了「全原生」把时钟也搬到 Kotlin，再反向把计数写回 beatFxLive 的内部变量，
// 结果只能靠构建期改源码，上游一改格式就炸；这里换成公开接口后，原生和数据是单一真相，
// 表现层保持原样，一行上游代码都不用动。

type NativeBeatBridge = {
    beatEvents?: () => string | null;
    beatDrums?: () => string | null;
    beatEnvelopes?: () => string | null;
    /** 原生播放位置（毫秒），没在放返回 -1。 */
    beatPosition?: () => number;
};

type NativeEvents = { key?: string; events?: BeatFxEvent[] };
type NativeDrums = {
    key?: string;
    times?: number[];
    strengths?: number[];
    kinds?: number[];
    until?: number;
};
type NativeEnvelopes = {
    key?: string;
    fps?: number;
    until?: number;
} & Partial<Record<MusicEnvelopeKind, number[]>>;

const nativeBridge = (): NativeBeatBridge | undefined =>
    (window as unknown as { FoliaNative?: NativeBeatBridge }).FoliaNative;

/**
 * 原生还没加载完时的重试节奏（换曲那一刻它正在后台读 Folia）。
 *
 * Folia 的 profile 查询在 Provider 里最多阻塞 1.5 秒，加上 Room 冷启动可能更久；
 * 之前只重试到 2.9 秒，慢一点的歌就永远拿不到包络——表现是「只有商籁能动」。
 * 现在拖到约 9.5 秒，并且 `beatReady` 一变还会立刻重来一次（见各 effect）。
 */
const RETRY_MS = [120, 350, 800, 1600, 2600, 4000];

/**
 * 段落增益的下限：前奏/尾奏的拍点按 75% 打，副歌按 100%。
 *
 * 原版没有「段落亮度」这条信号（`folia-major` 里搜不到 sectionLevel），唯一能被所有
 * 样式读到的就是拍点包络；所以段落信息只在这里做**轻微**的强弱缩放，不做整体提亮，
 * 免得和频谱的 rms 抢同一条 `audioPower`。段落没分析出来（-1）时按 1 处理。
 */
const SECTION_GAIN_FLOOR = 0.75;

/*
 * 当前已经告诉表现层的曲目键。
 *
 * 三条数据（拍点 / 鼓点 / 包络）各自异步到达，谁先到都得先 `beginBeatFxTrack(key)`，
 * 否则 `getBeatFxHeard().key` 是空的，鼓点类和「按 heard.key 取表」的效果一条都取不到。
 * 但 `beginBeatFxTrack` 会清空事件表，所以只能切一次：三条路径共用这一个键，
 * 只有真的换曲时才调用它。
 */
let currentKey: string | null = null;

const ensureTrack = (key: string) => {
    if (key === currentKey) return;
    currentKey = key;
    beginBeatFxTrack(key);
};

export function useLiteBeatFx(model: LiteModel): void {
    // 联动开启时直接启用动感，不再要求用户另开一个开关。原生开关关闭时
    // 仍然可以手动打开；两者取并集。
    const enabled = Boolean(model.state.smartBeatEnabled) || Boolean(model.state.folia?.switchOn);
    const songKey = model.song?.id ?? '';
    const mode = useVisualizerSettingsStore(state => state.visualizerMode);
    const background = useVisualizerSettingsStore(state => state.visualizerBackgroundMode);
    // 效果强度表变了才重算（返回字符串，避免 selector 每次给新对象）。
    const effectKey = useVisualizerSettingsStore(state => liveBeatEffects({ ...state, pageTransparent: false })
        .flatMap((effect) => {
            const setting = resolveBeatEffectSetting(state.smartBeat, effect.id);
            return [
                `${effect.id}=${setting.strength}`,
                ...(effect.parts ?? []).map(part => `${beatEffectPartId(effect.id, part.key)}=${resolveBeatEffectPartStrength(setting, part.key)}`),
            ];
        })
        .join(','));
    // 已经切过曲的 key：`beatReady` 变化会让 effect 重跑，但那次只是「数据到了」，
    // 不是换曲，不能重置曲目（`beginBeatFxTrack` 会清空刚装上的事件表）。
    const switchedRef = useRef('');
    /** 当前画面上吃拍点的那个效果的强度；实时帧兜底时也要乘同一份。 */
    const beatIntensityRef = useRef(0);

    // 0) 让原版 store 的「智能动感模式」跟着原生开关走。
    //    视觉器判断「这个效果现在播不播」读的是 smartBeat.mode（off 时 liveBeatEffects 直接为空），
    //    Lite 没有原版那张设置页，所以由这里替它打开。
    useEffect(() => {
        if (!enabled) return;
        const store = useVisualizerSettingsStore.getState();
        if (store.smartBeat.mode === 'off') store.handleSetSmartBeat({ mode: 'on' });
    }, [enabled]);

    // 1) 效果强度 → beatFxLive（视觉器用 getBeatEffectStrength 决定「动多少」）。
    useEffect(() => {
        if (!enabled) {
            setBeatFxLiveEffects({});
            setBeatFxIntensities(0, 0);
            beatIntensityRef.current = 0;
            return;
        }
        const state = useVisualizerSettingsStore.getState();
        const clock = { ...state, pageTransparent: false };
        const strengths: Record<string, number> = {};
        for (const effect of liveBeatEffects(clock)) {
            const setting = resolveBeatEffectSetting(state.smartBeat, effect.id);
            strengths[effect.id] = setting.strength;
            for (const part of effect.parts ?? []) {
                strengths[beatEffectPartId(effect.id, part.key)] = resolveBeatEffectPartStrength(setting, part.key);
            }
        }
        setBeatFxLiveEffects(strengths);
        // 连续效果（整个画面随拍呼吸）的强度：与原版一样取当前画面上第一个吃拍点的效果。
        const strength = liveBeatEffectStrength(clock, 'beats');
        setBeatFxIntensities(strength, strength);
        beatIntensityRef.current = strength;
    }, [enabled, effectKey, mode, background]);

    // 2) 换曲：拍点事件表。原生还没加载好就按节奏重试。
    //    `beatReady` 也在依赖里：数据异步到达，它变 true 的那一刻要立刻重来一次，
    //    而不是把希望全押在那几轮重试上。
    useEffect(() => {
        if (!enabled || !songKey) {
            currentKey = null;
            beginBeatFxTrack(null);
            return undefined;
        }
        // 换曲第一时间把上一首的表摘掉：数据要几百毫秒才到，这期间如果还留着旧表，
        // 新歌的位置会按旧歌的拍点触发，画面会先乱跳几下。
        if (switchedRef.current !== songKey) {
            switchedRef.current = songKey;
            ensureTrack(songKey);
        }
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const apply = (attempt: number) => {
            if (cancelled) return;
            const raw = nativeBridge()?.beatEvents?.();
            if (!raw) {
                if (attempt < RETRY_MS.length) timer = setTimeout(() => apply(attempt + 1), RETRY_MS[attempt]);
                return;
            }
            let parsed: NativeEvents | null = null;
            try {
                parsed = JSON.parse(raw) as NativeEvents;
            } catch (_) {
                parsed = null;
            }
            const events = parsed?.events;
            const key = parsed?.key || songKey;
            // 先切曲目：即使没有拍点（只有鼓点），效果也要靠 heard.key 去取鼓点表。
            ensureTrack(key);
            if (!events?.length) return;
            setBeatFxEvents(key, events, 'beat_this', undefined, 1);
        };
        apply(0);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [enabled, songKey, model.state.beatReady]);

    // 2b) 换曲：鼓点表（kick / snare / hat）交给原版的鼓点流。
    //     与拍点流互相独立：节拍模型没跑出来时，鼓面/墨染/涟漪仍然能用。
    useEffect(() => {
        if (!enabled || !songKey) return undefined;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let installed: string | null = null;
        const apply = (attempt: number) => {
            if (cancelled) return;
            const raw = nativeBridge()?.beatDrums?.();
            if (!raw) {
                if (attempt < RETRY_MS.length) timer = setTimeout(() => apply(attempt + 1), RETRY_MS[attempt]);
                return;
            }
            let parsed: NativeDrums | null = null;
            try {
                parsed = JSON.parse(raw) as NativeDrums;
            } catch (_) {
                parsed = null;
            }
            const times = parsed?.times;
            const strengths = parsed?.strengths;
            if (!times?.length || !strengths?.length) return;
            const key = parsed?.key || songKey;
            ensureTrack(key);
            // kinds：0=底鼓 1=军鼓 2=踩镲，-1=未分类（旧分析结果，Uint8Array 里成 255，
            // 所有分类比较都不成立——这类鼓点只影响「按类别驱动」的效果，不会误判成军鼓）。
            __litePutDrumHits(key, {
                times: Float64Array.from(times),
                strengths: Float32Array.from(strengths),
                kinds: Uint8Array.from(parsed?.kinds ?? times.map(() => -1)),
                ...(parsed?.until && parsed.until > 0 ? { until: parsed.until } : {}),
            });
            installed = key;
        };
        apply(0);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            if (installed) __liteDropDrumHits(installed);
        };
    }, [enabled, songKey, model.state.beatReady]);

    // 2c) 每个歌词样式特有的动感：十八条音乐包络 + 人声包络。
    //     原版靠本机分轨算；Lite 的音频不在 WebView 里，由原生用 Folia 的人声能量 +
    //     分类鼓点合成一份近似曲线，这里只负责写进原版缓存。
    useEffect(() => {
        if (!enabled || !songKey) return undefined;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;
        let installedVocal: string | null = null;
        const apply = (attempt: number) => {
            if (cancelled) return;
            const raw = nativeBridge()?.beatEnvelopes?.();
            if (!raw) {
                if (attempt < RETRY_MS.length) timer = setTimeout(() => apply(attempt + 1), RETRY_MS[attempt]);
                return;
            }
            let parsed: NativeEnvelopes | null = null;
            try {
                parsed = JSON.parse(raw) as NativeEnvelopes;
            } catch (_) {
                parsed = null;
            }
            const fps = parsed?.fps;
            const until = parsed?.until;
            if (!parsed || !fps || !until) return;
            const key = parsed.key || songKey;
            ensureTrack(key);
            const curves: Partial<Record<MusicEnvelopeKind, Float32Array>> = {};
            for (const kind of MUSIC_ENVELOPE_KINDS) {
                const values = parsed[kind];
                if (Array.isArray(values) && values.length) {
                    // 原生按 0..1000 的整数过桥，这里还原成 0..1。
                    curves[kind] = Float32Array.from(values, value => value / 1000);
                }
            }
            /*
             * `refine: true` 是「整首覆盖」，不是「精修」。
             *
             * `place` 的语义是往后接：同一首第二次写、长度又没变时它会直接放弃（skip 已经
             * 到末尾），新曲线进不去。而 `beatReady` 一变这里会重跑一次（数据晚到的补偿），
             * 那就必须真的覆盖掉旧值。`until` 由上游按 first-write 保留，正好不会被改写。
             */
            ingestMusicEnvelope(key, { fps, fromSec: 0, untilSec: until, ...curves }, { refine: true });
            /*
             * 十八条曲线里，这个基座真正有人读的只有两条路：
             *   · kick/snare/hat → 鼓点流（走 2b，已经是独立的一条）；
             *   · 人声能量 → 雾笺「疏雨轻车」的雨点（`vocalEnvelope.ts` 的 50fps dB 曲线）。
             * 其余十六条（harmony/pad/brightness…）在 folia-major 0.8.2 里没有消费者，
             * 留着等上游接；真正会动的是人声这一条，所以在这里转成原版要的形状。
             */
            const vocals = curves.vocals;
            if (vocals?.length) {
                const vocalEnvelope = vocalEnvelopeFromLevels(vocals, fps, until);
                if (vocalEnvelope) {
                    __litePutVocalEnvelope(key, vocalEnvelope);
                    installedVocal = key;
                }
            }
        };
        apply(0);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
            if (installedVocal) __liteDropVocalEnvelope(installedVocal);
        };
    }, [enabled, songKey, model.state.beatReady]);

    // 3) 每帧：把原生位置交给原版引擎，由它推进时钟、衰减包络、采样十八条曲线。
    useEffect(() => {
        if (!enabled) {
            currentKey = null;
            beginBeatFxTrack(null);
            stopBeatFx();
            (window as unknown as { __liteBeatFxDebug?: unknown }).__liteBeatFxDebug = null;
            return undefined;
        }
        /**
         * 实时帧那一路：拍包络 + 段落亮度。
         *
         * 拍点表（Folia 的离线分析）在的时候以它为准——那是逐拍的真实检测，比实时 DSP
         * 的包络准。表还没到（这首没分析/没匹配上）时，用实时包络兜底，画面至少跟着
         * 耳朵听到的声音跳，而不是整块静止。段落亮度只做轻微强弱（见 SECTION_GAIN_FLOOR）。
         */
        const applyLiveBeat = () => {
            const live = readLiveBeatFrame();
            const section = live.sectionLevel >= 0 ? live.sectionLevel : 1;
            const gain = SECTION_GAIN_FLOOR + (1 - SECTION_GAIN_FLOOR) * section;
            if (isBeatFxReady()) {
                // 时钟这一帧刚写过包络，这里只叠段落增益，不重新起一条。
                if (gain < 1) beatImpact.set(beatImpact.get() * gain);
                return;
            }
            if (live.at === 0) return; // 没有实时帧（没联动 / 停播）：保持时钟衰减出来的 0。
            const pulse = Math.max(live.envelope, live.beat ? 1 : 0);
            beatImpact.set(pulse * gain * beatIntensityRef.current);
            downbeatImpact.set(0);
        };
        let frame = 0;
        const tick = () => {
            frame = requestAnimationFrame(tick);
            const raw = nativeBridge()?.beatPosition?.();
            const positionMs = typeof raw === 'number' ? raw : Number(raw);
            const seconds = Number.isFinite(positionMs) && positionMs >= 0 ? positionMs / 1000 : null;
            // The private base used by some builds has no beatFxLive music
            // signals; keep the same MotionValues fed from the native
            // envelopes so smart-beat styles still animate.
            const envelope = getMusicEnvelope(currentKey);
            const sample = (values?: Float32Array) => {
                if (!envelope || !values || seconds == null) return 0;
                const index = Math.min(values.length - 1, Math.max(0, Math.floor(seconds * envelope.fps)));
                return values[index] ?? 0;
            };
            musicVocals.set(sample(envelope?.vocals));
            musicVoicing.set(sample(envelope?.vocalVoicing));
            musicBody.set(sample(envelope?.energy));
            musicSway.set(envelope ? Math.max(0.18, Math.min(1, sample(envelope.energy) * 1.6)) : 1);
            // 暂停时也照常走帧、只是位置传 null：引擎据此把包络衰减到 0、让连续效果休息。
            // 传旧的最后一个位置反而会让它以为还在放。
            tickBeatFx(null, null, seconds);
            applyLiveBeat();
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [enabled]);

    // 4) 诊断：设置页读这份快照，一眼看出断在哪一环——没有包络（原生没给）、
    //    有包络但三个值全是 0（没采到）、还是值在动但画面不动（效果本身没启用）。
    useEffect(() => {
        if (!enabled) return undefined;
        const timer = setInterval(() => {
            const envelope = getMusicEnvelope(currentKey);
            const live = readLiveBeatFrame();
            const vocalEnvelope = getVocalEnvelope(currentKey);
            (window as unknown as { __liteBeatFxDebug?: unknown }).__liteBeatFxDebug = {
                key: currentKey ?? '',
                envelope: Boolean(envelope),
                frames: envelope?.bass.length ?? 0,
                until: envelope?.until ?? 0,
                vocals: Number(musicVocals.get().toFixed(3)),
                body: Number(musicBody.get().toFixed(3)),
                sway: Number(musicSway.get().toFixed(3)),
                voicing: Number(musicVoicing.get().toFixed(3)),
                /** 有 Folia 的拍点表（时钟在推）。 */
                clock: isBeatFxReady(),
                /** 拍点包络当前值（已乘效果强度）——它才是画面真正读的那一份。 */
                pulse: Number(beatImpact.get().toFixed(3)),
                /** 实时帧的拍包络/段落亮度（-1 = 没做段落分析）。 */
                live: live.at > 0,
                liveEnvelope: Number(live.envelope.toFixed(3)),
                section: Number(live.sectionLevel.toFixed(3)),
                /** 人声包络在不在：雾笺「疏雨轻车」的雨点靠它。 */
                vocal: Boolean(vocalEnvelope),
                vocalTop: Number((vocalEnvelope?.top ?? 0).toFixed(1)),
                vocalOnsets: vocalEnvelope?.onsets.length ?? 0,
            };
        }, 1000);
        return () => clearInterval(timer);
    }, [enabled]);
}

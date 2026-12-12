import { useSyncExternalStore } from 'react';
import builtinSpectrumUrl from '../assets/builtinSpectrum.bin?url';
import { audioBands, audioPower } from '@/stores/motionSignals';
import { clearLiveBeatFrame, putLiveBeatFrame } from './liveBeatFrame';
import {
    getSpectrumSettings as bridgeGetSpectrumSettings,
    pickSpectrumAudio as bridgePickSpectrumAudio,
    readFoliaSpectrum,
    requestMicrophonePermission,
    setSpectrum as bridgeSetSpectrum,
    setSpectrumSettingsNative,
    startMicrophoneSpectrum,
    startSystemAudio,
    stopMicrophoneSpectrum,
    stopSystemAudio,
} from '../bridge';

// src/app/spectrum.ts
// Lite 的频谱源。原版是直接分析 Web 播放器的 AnalyserNode；Lite 的歌由原生播放，
// 所以这里提供四种替代源，并把结果写进原版的 motionSignals，内置样式和模组读同一份。

export type SpectrumSource = 'file' | 'mic' | 'system' | 'random';

export type SpectrumSettings = {
    enabled: boolean;
    source: SpectrumSource;
    fileName: string;
    audioName: string;
    updatedAt: number;
    gain: number;
};

export type SpectrumState = 'off' | 'starting' | 'running' | 'error';

type Snapshot = {
    settings: SpectrumSettings;
    state: SpectrumState;
    message: string;
    /** 是否处于 Folia 联动（频谱读真实帧，本地假源已停）。 */
    linked: boolean;
};

const params = new URLSearchParams(window.location.search);
const isMainPage = params.get('mode') !== 'overlay'
    && params.get('lock') !== '1'
    && params.get('page') !== 'remote';
// 悬浮窗和锁屏也可以自己分析文件/麦克风/随机；系统音频由主界面或原生服务广播，避免重复申请投屏。
const canCapture = params.get('page') !== 'remote';

// 1.1.4 及以前把频谱设置/音频存在浏览器里；现在全部改到原生文件夹，顺手清掉旧数据。
try {
    window.localStorage.removeItem('lite_spectrum_settings_v1');
    indexedDB.deleteDatabase('folia_lite_spectrum');
} catch {
    // ignore
}

const parseSettings = (raw: string | null): SpectrumSettings | null => {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<SpectrumSettings>;
        const source = parsed.source;
        return {
            enabled: Boolean(parsed.enabled),
            source: source === 'mic' || source === 'system' || source === 'random' ? source : 'file',
            fileName: typeof parsed.fileName === 'string' ? parsed.fileName : '',
            audioName: typeof parsed.audioName === 'string' ? parsed.audioName : '',
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
            gain: typeof parsed.gain === 'number' ? Math.min(3, Math.max(0.5, parsed.gain)) : 2.2,
        };
    } catch {
        return null;
    }
};

const readSettings = (): SpectrumSettings => (
    parseSettings(bridgeGetSpectrumSettings()) ?? {
        enabled: false,
        source: 'random',
        fileName: '',
        audioName: '',
        updatedAt: 0,
        gain: 2.2,
    }
);

const sameSettings = (left: SpectrumSettings, right: SpectrumSettings) => (
    left.enabled === right.enabled
    && left.source === right.source
    && left.fileName === right.fileName
    && left.audioName === right.audioName
    && left.updatedAt === right.updatedAt
    && left.gain === right.gain
);

let settings = readSettings();
let state: SpectrumState = settings.enabled ? 'starting' : 'off';
let message = settings.enabled ? '正在启动…' : '';
let lastPushAt = 0;
const listeners = new Set<() => void>();
let snapshot: Snapshot = { settings, state, message, linked: false };

const emit = () => {
    snapshot = { settings, state, message, linked };
    listeners.forEach(listener => listener());
};

const persist = () => {
    setSpectrumSettingsNative(JSON.stringify(settings));
};

export const subscribeSpectrum = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
};

export const getSpectrumSnapshot = () => snapshot;

export const useSpectrumSettings = () => useSyncExternalStore(subscribeSpectrum, getSpectrumSnapshot, getSpectrumSnapshot);

const setStatus = (next: SpectrumState, text: string) => {
    state = next;
    message = text;
    emit();
};

/*
 * 连接 Folia 后频谱源整体切到「真实」那一路。
 *
 * 以前 Lite 的频谱是文件/麦克风/系统录音/内置模拟四选一：那四路都不是耳朵正在听的声音，
 * 尤其「内置模拟」纯属假数据，还会和智能动感的包络抢同一批视觉信号。Folia 的 DSP 旁路
 * 本来就在算 12 段实时频谱，联动时直接读它；本地源一律停掉，避免两路信号对撞。
 *
 * 用 setInterval（20fps）而不是 rAF：rAF 受全局帧率上限管理，关闭上限或掉帧时频率会变，
 * 而频谱读取是个固定成本的跨进程调用，没理由跟着画面帧率走。
 */
let linked = false;
let foliaTimer: number | undefined;
let foliaMisses = 0;

const clearFolia = () => {
    if (foliaTimer !== undefined) window.clearInterval(foliaTimer);
    foliaTimer = undefined;
    foliaMisses = 0;
    // 断连/停播后别让智能动感继续拿最后一帧跳舞。
    clearLiveBeatFrame();
};

const applyFoliaFrame = (raw: string) => {
    const frame = JSON.parse(raw) as {
        bass?: number; mid?: number; treble?: number; rms?: number;
        bands?: number[];
        beatEnvelope?: number; sectionLevel?: number; beat?: boolean;
    };
    const bands = Array.isArray(frame.bands) ? frame.bands : [];
    if (bands.length === 0 && frame.rms === undefined) return;
    /*
     * 动感那两路也在这里落地。
     *
     * Folia 的 DSP 旁路除了 12 段频谱还给了「这一拍走到哪了」（0..1 的连续包络）和
     * 「这一段多满」（段落亮度，-1 = 还没做段落分析）。原版没有对应信号，频谱模块以前
     * 只取 bands/rms，把这两样直接丢了——而那才是跟着耳朵听到的声音走的动感数据。
     * 写进 liveBeatFrame，歌曲没有 Folia 拍点表时由智能动感兜底。
     */
    putLiveBeatFrame({
        envelope: (frame.beatEnvelope ?? 0) / 1000,
        // 原生用 -1 表示「这首还没做段落分析」，别当成「最暗」。
        sectionLevel: frame.sectionLevel === undefined || frame.sectionLevel < 0 ? -1 : frame.sectionLevel / 1000,
        beat: Boolean(frame.beat),
    });
    const n = (value: number | undefined) => Math.min(255, Math.max(0,
        Math.round((value ?? 0) / 1000 * 255 * Math.min(3, Math.max(0.5, settings.gain || 1))),
    ));
    const average = (from: number, to: number) => {
        let sum = 0;
        let count = 0;
        for (let i = from; i <= to; i += 1) {
            if (i >= 0 && i < bands.length) { sum += bands[i]; count += 1; }
        }
        return count ? sum / count : 0;
    };
    const bins = new Uint8Array(64);
    for (let i = 0; i < bins.length; i += 1) {
        bins[i] = n(bands[Math.min(bands.length - 1, Math.floor(i * bands.length / bins.length))]);
    }
    audioPower.set(n(frame.rms));
    audioBands.bass.set(n(frame.bass));
    audioBands.lowMid.set(n(average(1, 3)));
    audioBands.mid.set(n(frame.mid));
    audioBands.vocal.set(n(average(4, 7)));
    audioBands.treble.set(n(frame.treble));
    audioBands.spectrum.set(bins);
    if (state !== 'running') setStatus('running', 'Folia 实时频谱 · 12 段');
};

const tickFolia = () => {
    if (!linked) return;
    let raw: string | null = null;
    try {
        raw = readFoliaSpectrum();
    } catch (_) {
        raw = null;
    }
    if (!raw) {
        foliaMisses += 1;
        if (foliaMisses === 6) {
            setStatus('error', 'Folia 没有返回实时频谱（需要 Folia 0.0.6+，且两端都已开启联动）');
        }
        return;
    }
    foliaMisses = 0;
    try {
        applyFoliaFrame(raw);
    } catch (_) {
        // 一帧坏数据不值得把整条链路停掉。
    }
};

const startFolia = () => {
    clearFolia();
    setStatus('starting', '正在读取 Folia 实时频谱…');
    foliaTimer = window.setInterval(tickFolia, 50);
    tickFolia();
};

/**
 * 由 LiteApp 按 `state.folia.exclusive` 调用。联动断开后恢复原来保存的本地源。
 */
export const setSpectrumLink = (next: boolean) => {
    if (linked === next) return;
    linked = next;
    emit();
    if (next) {
        // 停掉本地录音/模拟：它们既费电，也会和真实数据一起写 motionSignals。
        stopSpectrum();
        stopSystemAudio();
        stopMicrophoneSpectrum();
        startFolia();
    } else {
        clearFolia();
        if (settings.enabled) restartSpectrum();
        else setStatus('off', '');
    }
};

export const setSpectrumSettings = (patch: Partial<SpectrumSettings>) => {
    const restart = (patch.enabled !== undefined && patch.enabled !== settings.enabled)
        || (patch.source !== undefined && patch.source !== settings.source);
    settings = { ...settings, ...patch };
    persist();
    emit();
    if (restart) restartSpectrum();
};

/** 原生文件选择器选完会广播新设置；这里不再写任何浏览器存储。 */
export const pickSpectrumAudio = () => bridgePickSpectrumAudio();

const clearSignals = () => {
    audioPower.set(0);
    audioBands.bass.set(0);
    audioBands.lowMid.set(0);
    audioBands.mid.set(0);
    audioBands.vocal.set(0);
    audioBands.treble.set(0);
    audioBands.spectrum.set(new Uint8Array(0));
};

const broadcastSignals = (
    data: Uint8Array,
    bands: { bass: number; lowMid: number; mid: number; vocal: number; treble: number },
    power: number,
) => {
    const gain = Math.min(3, Math.max(0.5, settings.gain || 1));
    const spectrumData = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index += 1) {
        spectrumData[index] = Math.min(255, Math.round(data[index] * gain));
    }
    const scaled = {
        bass: Math.min(255, bands.bass * gain),
        lowMid: Math.min(255, bands.lowMid * gain),
        mid: Math.min(255, bands.mid * gain),
        vocal: Math.min(255, bands.vocal * gain),
        treble: Math.min(255, bands.treble * gain),
    };
    const scaledPower = Math.min(255, power * gain);
    audioPower.set(scaledPower);
    audioBands.bass.set(scaled.bass);
    audioBands.lowMid.set(scaled.lowMid);
    audioBands.mid.set(scaled.mid);
    audioBands.vocal.set(scaled.vocal);
    audioBands.treble.set(scaled.treble);
    audioBands.spectrum.set(spectrumData);

    // 主界面负责把频谱推给悬浮窗/锁屏，它们各自只读 motionSignals。
    if (!isMainPage) return;
    const now = performance.now();
    if (now - lastPushAt < 100) return;
    lastPushAt = now;
    const bins = new Uint8Array(64);
    for (let index = 0; index < bins.length; index += 1) {
        bins[index] = spectrumData[Math.min(spectrumData.length - 1, Math.floor(index * spectrumData.length / bins.length))];
    }
    bridgeSetSpectrum(JSON.stringify({
        scaled: true,
        power: scaledPower,
        bass: scaled.bass,
        lowMid: scaled.lowMid,
        mid: scaled.mid,
        vocal: scaled.vocal,
        treble: scaled.treble,
        spectrum: Array.from(bins),
    }));
};

const publish = (data: Uint8Array, sampleRate: number, fftSize: number) => {
    const binHz = sampleRate / fftSize;
    const energy = (minHz: number, maxHz: number) => {
        const start = Math.max(0, Math.floor(minHz / binHz));
        const end = Math.min(data.length - 1, Math.floor(maxHz / binHz));
        let sum = 0;
        for (let index = start; index <= end; index += 1) sum += data[index];
        return end >= start ? sum / (end - start + 1) : 0;
    };
    const process = (value: number, boost = 2) => Math.pow(value / 255, boost) * 255;
    const bass = energy(20, 150);
    const lowMid = energy(150, 400);
    const mid = energy(400, 1200);
    const vocal = energy(1000, 3500);
    const treble = energy(3500, 12000);
    broadcastSignals(data, {
        bass: process(bass, 1.8),
        lowMid: process(lowMid, 2),
        mid: process(mid, 2),
        vocal: process(vocal, 1.5),
        treble: process(treble, 2),
    }, process((bass + lowMid) / 2, 3));
};

const startAnalyser = (context: AudioContext, analyser: AnalyserNode) => {
    const data = new Uint8Array(analyser.frequencyBinCount);
    let frame = 0;
    const tick = () => {
        analyser.getByteFrequencyData(data);
        publish(data, context.sampleRate, analyser.fftSize);
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
};

const startFile = async (): Promise<(() => void) | null> => {
    if (!settings.audioName) {
        setStatus('error', '还没有选择音频文件');
        return null;
    }
    const context = new AudioContext();
    const element = new Audio();
    const url = `/spectrum/${encodeURIComponent(settings.audioName)}?v=${settings.updatedAt}`;
    element.src = url;
    element.loop = true;
    // 部分 WebView 对 MediaElementSource 的 loop 不生效，手动补一次从头播放。
    const restart = () => {
        try {
            element.currentTime = 0;
            void element.play();
        } catch {
            // ignore
        }
    };
    element.addEventListener('ended', restart);
    // 另一个兜底：某些 WebView 把 loop 吞了但会留下 ended 状态。
    const watchdog = window.setInterval(() => {
        if (element.ended) restart();
    }, 1000);
    const source = context.createMediaElementSource(element);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    const silent = context.createGain();
    silent.gain.value = 0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(context.destination);
    await context.resume();
    await element.play();
    setStatus('running', `正在读取 ${settings.fileName || '音频文件'}`);
    const stopFrames = startAnalyser(context, analyser);
    return () => {
        stopFrames();
        window.clearInterval(watchdog);
        element.removeEventListener('ended', restart);
        element.pause();
        source.disconnect();
        silent.disconnect();
        void context.close();
    };
};

const waitForMicPermission = () => new Promise<boolean>(resolve => {
    const native = (window as unknown as {
        FoliaNative?: { requestMicrophonePermission?: () => void };
    }).FoliaNative;
    if (typeof native?.requestMicrophonePermission !== 'function') {
        resolve(true);
        return;
    }
    let settled = false;
    let timer: number | undefined;
    const finish = (granted: boolean) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) window.clearTimeout(timer);
        resolve(granted);
    };
    (window as unknown as { __foliaMicPermission?: (granted: boolean) => void }).__foliaMicPermission = finish;
    timer = window.setTimeout(() => finish(false), 15000);
    requestMicrophonePermission();
});

let activeMicStream: MediaStream | null = null;

const startMic = async (): Promise<(() => void) | null> => {
    // Android 上直接用原生 AudioRecord：WebView 的 getUserMedia 在部分机型上会报
    // “Could not start audio source”，而原生采集只依赖 RECORD_AUDIO。
    const native = (window as unknown as {
        FoliaNative?: { startMicrophoneSpectrum?: () => void; stopMicrophoneSpectrum?: () => void };
    }).FoliaNative;
    if (typeof native?.startMicrophoneSpectrum === 'function') {
        native.startMicrophoneSpectrum();
        setStatus('starting', '正在启动麦克风…');
        return () => native.stopMicrophoneSpectrum?.();
    }
    if (!await waitForMicPermission()) {
        setStatus('error', '没有麦克风权限');
        return null;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
        setStatus('error', '当前 WebView 不支持麦克风');
        return null;
    }
    // 切来源时系统音频可能还占着录音设备一小会儿，先停掉并给它让路。
    stopSystemAudio();
    if (activeMicStream) {
        activeMicStream.getTracks().forEach(track => track.stop());
        activeMicStream = null;
    }
    await new Promise(resolve => window.setTimeout(resolve, 250));
    let stream: MediaStream | null = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3 && !stream; attempt += 1) {
        try {
            stream = await navigator.mediaDevices.getUserMedia({
                audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
            });
        } catch (error) {
            lastError = error;
            try {
                stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            } catch (fallbackError) {
                lastError = fallbackError;
                await new Promise(resolve => window.setTimeout(resolve, 300));
            }
        }
    }
    if (!stream) {
        throw lastError instanceof Error ? lastError : new Error('无法打开麦克风');
    }
    activeMicStream = stream;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    const silent = context.createGain();
    silent.gain.value = 0;
    source.connect(analyser);
    analyser.connect(silent);
    silent.connect(context.destination);
    await context.resume();
    setStatus('running', '正在分析麦克风');
    const stopFrames = startAnalyser(context, analyser);
    return () => {
        stopFrames();
        stream.getTracks().forEach(track => track.stop());
        if (activeMicStream === stream) activeMicStream = null;
        source.disconnect();
        silent.disconnect();
        void context.close();
    };
};

type SimulatedSpectrum = {
    fps: number;
    bins: number;
    frames: number;
    data: Uint8Array;
};

let simulatedPromise: Promise<SimulatedSpectrum> | null = null;

/** 随包内置的频谱数据：64 个对数频点 + 5 个频段 + 总能量，30 帧/秒。 */
const loadSimulated = (): Promise<SimulatedSpectrum> => {
    if (!simulatedPromise) {
        simulatedPromise = fetch(builtinSpectrumUrl)
            .then(response => response.arrayBuffer())
            .then(buffer => {
                const bytes = new Uint8Array(buffer);
                if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'FLSP') {
                    throw new Error('内置频谱格式错误');
                }
                const view = new DataView(buffer);
                const fps = view.getUint16(5, true);
                const bins = view.getUint16(7, true);
                const frames = view.getUint32(9, true);
                const stride = bins + 6;
                if (!fps || !bins || !frames || bytes.length < 13 + frames * stride) {
                    throw new Error('内置频谱数据不完整');
                }
                return { fps, bins, frames, data: new Uint8Array(buffer, 13) };
            })
            .catch(error => {
                simulatedPromise = null;
                throw error;
            });
    }
    return simulatedPromise;
};

const startSimulated = async (): Promise<(() => void) | null> => {
    setStatus('starting', '正在载入内置频谱…');
    let simulated: SimulatedSpectrum;
    try {
        simulated = await loadSimulated();
    } catch {
        // 数据坏了也不让频谱整个停掉，退回过程化随机。
        return startProceduralRandom();
    }
    setStatus('running', '内置模拟频谱（循环）');
    const { fps, bins, frames, data } = simulated;
    const stride = bins + 6;
    const duration = frames / fps;
    const spectrum = new Uint8Array(bins);
    const bands = [0, 0, 0, 0, 0];
    const startedAt = performance.now() / 1000;
    let frame = 0;
    const lerp = (from: number, to: number, amount: number) => from + (to - from) * amount;
    const tick = (now: number) => {
        // 明确按「一个完整时长」取模：播完就从头循环，不会停在最后一帧。
        let elapsed = now / 1000 - startedAt;
        if (!Number.isFinite(elapsed) || elapsed < 0) elapsed = 0;
        elapsed %= duration;
        const position = elapsed * fps;
        const first = Math.floor(position) % frames;
        const second = (first + 1) % frames;
        const amount = position - Math.floor(position);
        const firstOffset = first * stride;
        const secondOffset = second * stride;
        for (let index = 0; index < bins; index += 1) {
            spectrum[index] = Math.round(lerp(data[firstOffset + index], data[secondOffset + index], amount));
        }
        for (let index = 0; index < 5; index += 1) {
            bands[index] = lerp(data[firstOffset + bins + index], data[secondOffset + bins + index], amount);
        }
        const power = lerp(data[firstOffset + bins + 5], data[secondOffset + bins + 5], amount);
        broadcastSignals(spectrum, {
            bass: bands[0],
            lowMid: bands[1],
            mid: bands[2],
            vocal: bands[3],
            treble: bands[4],
        }, power);
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
};

const startProceduralRandom = (): (() => void) => {
    setStatus('running', '模拟频谱');
    let frame = 0;
    let last = performance.now();
    let time = Math.random() * 100;
    let nextChange = 2 + Math.random() * 3;
    let beatClock = 0;
    let beatInterval = 0.45 + Math.random() * 0.35;
    let beatAmp = 0;
    const target = [150, 130, 110, 90, 70].map(value => value + (Math.random() - 0.5) * 50);
    const current = [...target];
    const data = new Uint8Array(64);
    const fract = (value: number) => value - Math.floor(value);
    const hash = (value: number) => fract(Math.sin(value * 127.1) * 43758.5453);
    const noise = (x: number, seed = 0) => {
        const i = Math.floor(x);
        const f = x - i;
        const u = f * f * (3 - 2 * f);
        return hash(i + seed * 19.7) * (1 - u) + hash(i + 1 + seed * 19.7) * u;
    };
    const nextTargets = () => {
        const randomBetween = (min: number, max: number) => min + Math.random() * (max - min);
        target[0] = randomBetween(120, 230);
        target[1] = randomBetween(90, 205);
        target[2] = randomBetween(70, 190);
        target[3] = randomBetween(55, 165);
        target[4] = randomBetween(45, 150);
        beatInterval = 0.4 + Math.random() * 0.55;
    };
    const tick = (now: number) => {
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        time += dt;
        if (time > nextChange) {
            nextChange = time + 2.5 + Math.random() * 3.5;
            nextTargets();
        }
        // 目标值本身缓慢随机游走，画面因此一直变化，但不会一帧一个跳变。
        const follow = 1 - Math.exp(-dt * 0.9);
        for (let index = 0; index < current.length; index += 1) {
            current[index] += (target[index] - current[index]) * follow;
        }
        beatClock += dt;
        if (beatClock >= beatInterval) {
            beatClock = 0;
            beatAmp = 0.35 + Math.random() * 0.55;
            beatInterval = 0.4 + Math.random() * 0.55;
        }
        beatAmp *= Math.exp(-dt * 6.5);
        for (let index = 0; index < data.length; index += 1) {
            const x = index / (data.length - 1);
            const bandIndex = Math.min(current.length - 1, Math.floor(x * current.length));
            const envelope = Math.pow(1 - x, 0.85);
            const texture = 0.55 + 0.45 * noise(time * 1.1 + index * 0.16, index + 1);
            const slowWave = 0.85 + 0.15 * Math.sin(time * 0.7 + index * 0.22);
            const kick = beatAmp * 150 * Math.pow(1 - x, 4);
            data[index] = Math.max(0, Math.min(255, Math.round(
                (current[bandIndex] * envelope * texture * slowWave) + kick,
            )));
        }
        publish(data, 44100, 2048);
        frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
};

let cleanup: (() => void) | null = null;
let generation = 0;

export const stopSpectrum = () => {
    generation += 1;
    cleanup?.();
    cleanup = null;
    clearSignals();
};

export const restartSpectrum = () => {
    stopSpectrum();
    if (!canCapture) return;
    if (!settings.enabled) {
        setStatus('off', '');
        return;
    }
    if (!isMainPage && settings.source === 'system') {
        setStatus('starting', '等待主界面广播系统音频…');
        return;
    }
    const id = generation;
    setStatus('starting', '正在启动…');
    void (async () => {
        try {
            let stop: (() => void) | null = null;
            if (settings.source === 'file') stop = await startFile();
            else if (settings.source === 'mic') stop = await startMic();
            else if (settings.source === 'system') {
                startSystemAudio();
                setStatus('starting', '等待系统音频授权…');
                stop = () => stopSystemAudio();
            } else stop = await startSimulated();
            if (id !== generation) {
                stop?.();
                return;
            }
            if (!stop) {
                clearSignals();
                return;
            }
            cleanup = stop;
        } catch (error) {
            if (id !== generation) return;
            clearSignals();
            const text = error instanceof Error ? error.message : String(error);
            setStatus('error', /NotAllowed|Permission/i.test(text)
                ? '没有麦克风权限'
                : /Could not start audio source|NotReadable/i.test(text)
                    ? '麦克风启动失败：系统没有给出可用的录音源。请确认录音权限已允许，或改用音频文件/内置模拟'
                    : text);
        }
    })();
};

// 主界面启动时按保存的配置拉起；系统音频无法跨重启保留授权，启动后自动再请求一次投屏，
// 用户确认后继续录制，不用再进设置手动点。
if (canCapture && settings.enabled) {
    if (settings.source === 'system' && !isMainPage) {
        setStatus('starting', '等待主界面广播系统音频…');
    } else if (settings.source === 'system') {
        setStatus('starting', '正在恢复系统音频…');
        window.setTimeout(() => restartSpectrum(), 500);
    } else {
        window.setTimeout(() => restartSpectrum(), 0);
    }
}

// 原生把系统音频分析结果推过来；主界面广播的数值也走同一个入口。
const applyPayload = (payload: unknown) => {
    const value = typeof payload === 'string' ? JSON.parse(payload) : payload;
    if (!value || typeof value !== 'object') return;
    const record = value as Record<string, unknown>;
    const number = (key: string) => (typeof record[key] === 'number' ? record[key] as number : 0);
    // 主界面广播的数值已经乘过增益；原生系统音频/麦克风推来的还是原始值。
    const gain = record.scaled === true ? 1 : Math.min(3, Math.max(0.5, settings.gain || 1));
    audioPower.set(Math.min(255, number('power') * gain));
    audioBands.bass.set(Math.min(255, number('bass') * gain));
    audioBands.lowMid.set(Math.min(255, number('lowMid') * gain));
    audioBands.mid.set(Math.min(255, number('mid') * gain));
    audioBands.vocal.set(Math.min(255, number('vocal') * gain));
    audioBands.treble.set(Math.min(255, number('treble') * gain));
    const spectrum = Array.isArray(record.spectrum)
        ? new Uint8Array(record.spectrum.map(item => Math.min(255, Math.max(0, Math.round((Number(item) || 0) * gain)))))
        : new Uint8Array(0);
    audioBands.spectrum.set(spectrum);
};

(window as unknown as {
    __foliaSpectrum?: (payload: unknown) => void;
    __foliaSpectrumSettings?: (raw: unknown) => void;
    __foliaSystemAudioState?: (state: string, text: string) => void;
}).__foliaSpectrum = applyPayload;
(window as unknown as {
    __foliaSpectrumSettings?: (raw: unknown) => void;
}).__foliaSpectrumSettings = (raw) => {
    const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
    const next = parseSettings(text);
    if (!next || sameSettings(settings, next)) return;
    const restart = next.enabled !== settings.enabled
        || next.source !== settings.source
        || (next.source === 'file'
            && (next.audioName !== settings.audioName || next.updatedAt !== settings.updatedAt));
    settings = next;
    emit();
    if (restart) restartSpectrum();
};
(window as unknown as {
    __foliaSpectrumPickFailed?: (message: string) => void;
}).__foliaSpectrumPickFailed = (text) => {
    setStatus('error', text || '没有可用的文件管理器');
};
(window as unknown as {
    __foliaSystemAudioState?: (state: string, text: string) => void;
}).__foliaSystemAudioState = (next, text) => {
    if (next === 'running') setStatus('running', text || '正在分析系统音频');
    else if (next === 'error') setStatus('error', text || '系统音频不可用');
    else if (next === 'stopped') setStatus('off', '');
};

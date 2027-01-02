import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LiteModel } from '../app/useLiteModel';
import { appendVisualizerEntry, removeVisualizerEntry } from '@/components/visualizer/registry';
import {
    appendVisualizerBackgroundEntry,
    removeVisualizerBackgroundEntry,
} from '@/components/visualizer/backgrounds/registry';
import type { VisualizerSharedProps } from '@/components/visualizer/definition';
import { getLiteModValues, subscribeLiteModSettings, type LiteModSettingField } from './liteModSettings';
import { audioBands, audioPower } from '@/stores/motionSignals';
import {
    getLiteModRegistrations,
    loadLiteMods,
    subscribeLiteMods,
    type LiteModRegistration,
} from '../app/liteMods';

import { lt } from '../i18n/liteT';
export const useLiteModRegistrations = (): LiteModRegistration[] => {
    useEffect(() => { void loadLiteMods(); }, []);
    return useSyncExternalStore(subscribeLiteMods, getLiteModRegistrations, getLiteModRegistrations);
};

type HostProps = {
    model: LiteModel;
    registration: LiteModRegistration;
};

/** 原版 analyser 写 0..255，Folium 的模组契约是 0..1。 */
const normalizeAudio = (value: number) => (
    Number.isFinite(value) && value > 1 ? Math.min(1, value / 255) : Math.max(0, value)
);

const baseContext = (model: LiteModel, modelRef: { current: LiteModel }, registration: LiteModRegistration, container: HTMLElement) => {
    const listeners = new Set<(time: number) => void>();
    const onChangeListeners = new Set<() => void>();
    const disposers: Array<() => void> = [];
    const subscribeTime = (listener: (time: number) => void) => {
        listeners.add(listener);
        const stop = model.lyricTime.on('change', value => listeners.forEach(item => item(value)));
        return () => { listeners.delete(listener); stop(); };
    };
    const lyricTime = {
        get: () => model.lyricTime.get(),
        on: (_event: string, listener: (time: number) => void) => subscribeTime(listener),
        onLyricTime: (listener: (time: number) => void) => {
            listeners.add(listener);
            const stop = model.lyricTime.on('change', value => listeners.forEach(item => item(value)));
            return () => { listeners.delete(listener); stop(); };
        },
    };
    // 背景模组也要跟随设置面板：面板写入 liteModSettings 后通知 ctx.onChange，模组才会重建。
    const notifyChange = () => onChangeListeners.forEach(listener => {
        try {
            listener();
        } catch (error) {
            console.warn('[LiteMod] onChange failed', error);
        }
    });
    const stopSettings = subscribeLiteModSettings(notifyChange);
    const context = {
        lines: model.lines,
        song: model.song,
        seed: model.song?.id == null ? null : String(model.song.id),
        isPreview: false,
        staticMode: false,
        staticLineIndex: -1,
        lyricTime,
        currentTime: lyricTime,
        subscribe: (listener: () => void) => {
            onChangeListeners.add(listener);
            return () => onChangeListeners.delete(listener);
        },
        onLyricTime: (listener: (time: number) => void) => lyricTime.onLyricTime(listener),
        getLineIndex: () => modelRef.current.currentLineIndex,
        getDuration: () => modelRef.current.duration,
        isPaused: () => modelRef.current.playerState !== 'PLAYING',
        getTheme: () => ({ ...modelRef.current.theme, isDaylight: false }),
        getSubtitleTheme: () => modelRef.current.theme,
        getCoverUrl: () => modelRef.current.coverUrl,
        getSurface: () => ({ hostBackground: true, transparent: false }),
        getLayout: () => null,
        getSettings: () => getLiteModValues(registration.mode, (registration.def.settings as never[]) ?? []),
        getDisplay: () => ({
            showText: true,
            lyricsFontScale: 1,
            subtitleFontScale: 1,
            subtitleOverlayOpacity: 0.8,
            subtitleOverlayBackground: false,
            subtitleUpcomingLyricsBlur: false,
            showHarmonySubtitle: false,
            harmonySubtitleBackground: false,
            showSubtitleTranslation: true,
            hideTranslationSubtitle: false,
            subtitleContentMode: 'translation',
            isPlayerChromeHidden: false,
            isPanelOpen: false,
            visualizerOpacity: 1,
        }),
        onChange: (listener: () => void) => { onChangeListeners.add(listener); return () => onChangeListeners.delete(listener); },
        onResize: (listener: (size: { width: number; height: number }) => void) => {
            const emit = () => listener({ width: container.clientWidth, height: container.clientHeight });
            let frame = 0;
            const schedule = () => {
                cancelAnimationFrame(frame);
                frame = requestAnimationFrame(emit);
            };
            const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
            observer?.observe(container);
            frame = requestAnimationFrame(emit);
            return () => {
                cancelAnimationFrame(frame);
                observer?.disconnect();
            };
        },
        onFrame: (listener: (timestamp: number) => void) => {
            let frame = 0;
            const tick = (timestamp: number) => { listener(timestamp); frame = requestAnimationFrame(tick); };
            frame = requestAnimationFrame(tick);
            return () => cancelAnimationFrame(frame);
        },
        every: (ms: number, listener: () => void) => {
            const timer = window.setInterval(listener, ms);
            return () => window.clearInterval(timer);
        },
        onDispose: (disposer: () => void) => { disposers.push(disposer); },
        audio: {
            getPower: () => normalizeAudio(audioPower.get()),
            getBands: () => ({
                bass: normalizeAudio(audioBands.bass.get()),
                lowMid: normalizeAudio(audioBands.lowMid.get()),
                mid: normalizeAudio(audioBands.mid.get()),
                vocal: normalizeAudio(audioBands.vocal.get()),
                treble: normalizeAudio(audioBands.treble.get()),
            }),
            getSpectrum: () => {
                const spectrum = audioBands.spectrum.get();
                return spectrum.length > 0 ? spectrum : null;
            },
        },
    };
    return { context, dispose: stopSettings };
};

const ModStyleStage = ({ registration, props }: { registration: LiteModRegistration; props: VisualizerSharedProps }) => {
    const ref = useRef<HTMLDivElement | null>(null);
    // 上下文里的 getter 必须读最新 props：mount 只跑一次，闭包捕获的旧 props 会让 getLineIndex
    // 永远停在挂载时那一句（很多模组表现为「当前句唱完不动了，拖动才恢复」）。
    const propsRef = useRef(props);
    propsRef.current = props;
    const emitChangeRef = useRef<(() => void) | null>(null);
    const staticLineIndex = props.currentLineIndex;
    useEffect(() => {
        const container = ref.current;
        if (!container) return undefined;
        let cleanup: (() => void) | null = null;
        const fields = Array.isArray(registration.def.settings)
            ? registration.def.settings as LiteModSettingField[]
            : [];
        const changeListeners = new Set<() => void>();
        const disposeListeners: Array<() => void> = [];
        const notifyChange = () => changeListeners.forEach(listener => {
            try {
                listener();
            } catch (error) {
                console.warn('[LiteMod] onChange failed', error);
            }
        });
        emitChangeRef.current = notifyChange;
        const stopSettings = subscribeLiteModSettings(notifyChange);
        const timeOn = (listener: (time: number) => void) => propsRef.current.currentTime.on('change', listener);
        const ctx = {
            lines: propsRef.current.lines,
            song: {
                id: propsRef.current.seed == null ? '' : String(propsRef.current.seed),
                title: propsRef.current.songTitle ?? '',
                artist: propsRef.current.songArtist ?? '',
                album: propsRef.current.songAlbum ?? '',
            },
            staticMode: Boolean(propsRef.current.staticMode),
            staticLineIndex,
            lyricTime: { get: () => propsRef.current.currentTime.get(), on: (_e: string, f: (time: number) => void) => timeOn(f), onLyricTime: timeOn },
            currentTime: { get: () => propsRef.current.currentTime.get(), on: (_e: string, f: (time: number) => void) => timeOn(f) },
            onLyricTime: timeOn,
            getLineIndex: () => propsRef.current.currentLineIndex,
            getDuration: () => propsRef.current.duration ?? 0,
            isPaused: () => Boolean(propsRef.current.paused),
            getTheme: () => propsRef.current.theme,
            getSubtitleTheme: () => propsRef.current.subtitleTheme ?? propsRef.current.theme,
            getCoverUrl: () => propsRef.current.coverUrl ?? null,
            getSettings: () => getLiteModValues(registration.mode, fields),
            getSurface: () => ({ hostBackground: true, transparent: false }),
            getLayout: () => null,
            getDisplay: () => ({
                showText: propsRef.current.showText !== false,
                lyricsFontScale: propsRef.current.lyricsFontScale ?? 1,
                subtitleFontScale: propsRef.current.subtitleFontScale ?? 1,
                subtitleOverlayOpacity: propsRef.current.subtitleOverlayOpacity ?? 0.8,
                subtitleOverlayBackground: Boolean(propsRef.current.subtitleOverlayBackground),
                subtitleUpcomingLyricsBlur: Boolean(propsRef.current.subtitleUpcomingLyricsBlur),
                showHarmonySubtitle: false,
                harmonySubtitleBackground: false,
                showSubtitleTranslation: propsRef.current.showSubtitleTranslation !== false,
                hideTranslationSubtitle: Boolean(propsRef.current.hideTranslationSubtitle),
                subtitleContentMode: propsRef.current.subtitleContentMode ?? 'translation',
                isPlayerChromeHidden: Boolean(propsRef.current.isPlayerChromeHidden),
                isPanelOpen: Boolean(propsRef.current.isPanelOpen),
                visualizerOpacity: propsRef.current.visualizerOpacity ?? 1,
            }),
            onChange: (listener: () => void) => { changeListeners.add(listener); return () => { changeListeners.delete(listener); }; },
            subscribe: (listener: () => void) => { changeListeners.add(listener); return () => { changeListeners.delete(listener); }; },
            onResize: (listener: (size: { width: number; height: number }) => void) => {
                const emit = () => listener({ width: container.clientWidth, height: container.clientHeight });
                let frame = 0;
                const schedule = () => {
                    cancelAnimationFrame(frame);
                    frame = requestAnimationFrame(emit);
                };
                const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
                observer?.observe(container);
                // The contract promises a size once the container is laid out, not only on later changes.
                frame = requestAnimationFrame(emit);
                return () => {
                    cancelAnimationFrame(frame);
                    observer?.disconnect();
                };
            },
            onFrame: (listener: (timestamp: number) => void) => {
                let frame = 0;
                const tick = (timestamp: number) => { listener(timestamp); frame = requestAnimationFrame(tick); };
                frame = requestAnimationFrame(tick);
                return () => cancelAnimationFrame(frame);
            },
            every: (ms: number, listener: () => void) => {
                const timer = window.setInterval(listener, ms);
                return () => window.clearInterval(timer);
            },
            onDispose: (disposer: () => void) => { disposeListeners.push(disposer); },
            audio: {
                getPower: () => normalizeAudio(props.audioPower.get()),
                getBands: () => ({
                    bass: normalizeAudio(props.audioBands.bass.get()),
                    lowMid: normalizeAudio(props.audioBands.lowMid.get()),
                    mid: normalizeAudio(props.audioBands.mid.get()),
                    vocal: normalizeAudio(props.audioBands.vocal.get()),
                    treble: normalizeAudio(props.audioBands.treble.get()),
                }),
                getSpectrum: () => {
                    const spectrum = props.audioBands.spectrum?.get();
                    return spectrum && spectrum.length > 0 ? spectrum : null;
                },
            },
        };
        try {
            const result = registration.def.mount as (c: HTMLElement, x: unknown) => unknown;
            const value = result(container, ctx);
            if (typeof value === 'function') cleanup = value as () => void;
        } catch (error) {
            console.warn('[LiteMod] registry mount failed', error);
        }
        return () => {
            stopSettings();
            if (emitChangeRef.current === notifyChange) emitChangeRef.current = null;
            changeListeners.clear();
            disposeListeners.splice(0).forEach(disposer => {
                try {
                    disposer();
                } catch (error) {
                    console.warn('[LiteMod] registry dispose failed', error);
                }
            });
            try {
                cleanup?.();
            } catch (error) {
                console.warn('[LiteMod] registry cleanup failed', error);
            }
            container.replaceChildren();
        };
    }, [registration.mode, props.lines, props.seed, props.staticMode, props.staticMode ? props.currentLineIndex : null]);
    useEffect(() => {
        // 契约：行索引、暂停、主题、封面、显示设置变化都要通知模组（包括暂停时行索引的变化）。
        emitChangeRef.current?.();
    }, [
        props.currentLineIndex,
        props.paused,
        props.theme,
        props.subtitleTheme,
        props.coverUrl,
        props.duration,
        props.showText,
        props.lyricsFontScale,
        props.hideTranslationSubtitle,
        props.showSubtitleTranslation,
        props.isPlayerChromeHidden,
        props.isPanelOpen,
        props.visualizerOpacity,
    ]);
    return <div ref={ref} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
};

/** 把模组动画/背景补进原版注册表：预览、随机池、切换提示都走同一套。 */
export const useLiteModRegistry = (registrations: LiteModRegistration[]) => {
    useEffect(() => {
        const modes: string[] = [];
        const backgroundModes: string[] = [];
        registrations.filter(item => item.kind === 'visualizer').forEach((item, index) => {
            const ok = appendVisualizerEntry({
                mode: item.mode as never,
                order: 1000 + index,
                // i18next 默认 nsSeparator 是 ':'：labelKey 里带 `mod:` 会被当成命名空间，t() 返回
                // 被截断的 mode id（于是选择器里显示英文 id）。用点号，缺失翻译时才会落到中文 labelFallback。
                labelKey: `liteMod.${item.mode.split(':').join('.')}`,
                labelFallback: item.label,
                previewSeed: item.mode,
                previewStartOffset: 0,
                render: props => <ModStyleStage registration={item} props={props} />,
            });
            if (ok) modes.push(item.mode);
        });
        // 背景模组也要进背景注册表，否则背景选择器里根本看不到它；实际绘制由 ModBackgroundHost 负责。
        registrations.filter(item => item.kind === 'background').forEach((item, index) => {
            const ok = appendVisualizerBackgroundEntry({
                mode: item.mode as never,
                order: 1000 + index,
                labelKey: `liteMod.${item.mode.split(':').join('.')}`,
                labelFallback: item.label,
                render: () => null,
            });
            if (ok) backgroundModes.push(item.mode);
        });
        return () => {
            modes.forEach(mode => removeVisualizerEntry(mode as never));
            backgroundModes.forEach(mode => removeVisualizerBackgroundEntry(mode as never));
        };
    }, [registrations]);
};

const useMount = (model: LiteModel, registration: LiteModRegistration, withTime: boolean) => {
    const ref = useRef<HTMLDivElement | null>(null);
    const modelRef = useRef(model);
    const [error, setError] = useState('');
    modelRef.current = model;
    useEffect(() => {
        const container = ref.current;
        if (!container) return undefined;
        let disposed = false;
        let cleanup: (() => void) | null = null;
        const { context, dispose } = baseContext(model, modelRef, registration, container);
        const mount = registration.def.mount as (container: HTMLElement, ctx: unknown) => unknown;
        setError('');
        try {
            const result = mount(container, withTime ? context : { ...context, lyricTime: undefined });
            if (typeof result === 'function') {
                cleanup = result as () => void;
            } else if (result && typeof (result as Promise<unknown>).then === 'function') {
                (result as Promise<unknown>)
                    .then(value => {
                        if (!disposed && typeof value === 'function') cleanup = value as () => void;
                    })
                    .catch(reason => {
                        console.warn(`[LiteMod] ${registration.mode} mount rejected`, reason);
                        if (!disposed) setError(lt("auto.d022700fb0", "模组加载失败"));
                    });
            }
        } catch (reason) {
            console.warn(`[LiteMod] ${registration.mode} mount failed`, reason);
            setError(lt("auto.96a165efb4", "模组显示出错"));
        }
        return () => {
            disposed = true;
            try {
                cleanup?.();
            } catch (reason) {
                console.warn(`[LiteMod] ${registration.mode} cleanup failed`, reason);
            }
            dispose();
            container.replaceChildren();
        };
    }, [model.song?.id, model.lines.length, registration.mode, withTime]);
    return { ref, error };
};

export const ModVisualizerHost = ({ model, registration }: HostProps) => {
    const { ref, error } = useMount(model, registration, true);
    return (
        <div className="absolute inset-0 z-0 overflow-hidden" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', background: 'var(--bg-color)' }}>
            {/* Mods must never swallow player clicks or gestures. They are a
                visual layer only; the Lite shell owns all input. */}
            <style>{'[data-lite-mod], [data-lite-mod] * { pointer-events: none !important; }'}</style>
            <div ref={ref} data-lite-mod={registration.mode} className="absolute inset-0" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
            {error && (
                <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-[12px] text-white/55">
                    {error}：{registration.label}
                </div>
            )}
        </div>
    );
};

export const ModBackgroundHost = ({ model, registration }: HostProps) => {
    const { ref, error } = useMount(model, registration, false);
    return (
        <div data-lite-mod-background={registration.mode} className="pointer-events-none absolute inset-0 z-0 overflow-hidden" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
            <div ref={ref} className="absolute inset-0" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
            {error && <div className="absolute inset-x-0 bottom-6 text-center text-[10px] text-white/35">{error}</div>}
        </div>
    );
};

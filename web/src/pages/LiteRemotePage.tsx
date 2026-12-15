import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import RemoteControlApp from '@/components/remote/RemoteControlApp';
import '../app/remoteShim';
import { installRemoteShim, refreshRemoteSnapshot } from '../app/remoteShim';
import { readNativeThemeCache, setRemoteDragBlocked } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';

type Props = {
    model: LiteModel;
};

const DESIGN_WIDTH = 594;
const DESIGN_HEIGHT = 176;

/** Hosts the upstream remote window unchanged, scaled into the Android overlay. */
export default function LiteRemotePage({ model }: Props) {
    // Must only install the Electron shim on the remote page; a global window.electron makes the
    // player VisualizerShell think it is running in the desktop app and crash.
    installRemoteShim();
    const stageRef = useRef<HTMLDivElement | null>(null);
    const [scale, setScale] = useState(1);
    const [remoteRev, setRemoteRev] = useState(0);
    const locked = Boolean(model.state.remoteWindowLocked);
    const designHeight = DESIGN_HEIGHT;
    const backgroundMode = model.state.remoteWindowBackground || 'default';
    const cardColor = model.state.remoteWindowColor || '#111114';
    const cardOpacity = Math.min(1, Math.max(0.2, Number(model.state.remoteWindowOpacity) || 0.95));
    const cardBackground = (() => {
        const match = /^#([0-9a-f]{6})$/i.exec(cardColor);
        if (!match) return `rgba(17, 17, 20, ${cardOpacity})`;
        const value = parseInt(match[1], 16);
        return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${cardOpacity})`;
    })();

    useEffect(() => {
        // RemoteControlApp reads these on mount; remount when the native settings change.
        try {
            localStorage.setItem('remote_background_mode', backgroundMode);
        } catch {
            // ignore
        }
        setRemoteRev(value => value + 1);
    }, [
        backgroundMode,
        model.state.remoteExpandCover,
        model.state.remoteTextShade,
        model.state.remoteLyricPairs,
    ]);

    useEffect(() => {
        // 原生把妙控窗拉起来时会调它：后台 WebView 可能被冻结，先主动重读一次状态。
        (window as unknown as { __foliaRemoteRefresh?: () => void }).__foliaRemoteRefresh = () => {
            refreshRemoteSnapshot();
            model.refresh();
            setRemoteRev(value => value + 1);
        };
        return () => {
            delete (window as unknown as { __foliaRemoteRefresh?: () => void }).__foliaRemoteRefresh;
        };
    }, [model.refresh]);

    useEffect(() => {
        document.documentElement.classList.add('lite-remote');
        document.documentElement.style.background = 'transparent';
        document.body.style.background = 'transparent';
        document.body.style.margin = '0';
        document.body.style.overflow = 'hidden';
        return () => {
            document.documentElement.classList.remove('lite-remote');
            document.body.style.background = '';
        };
    }, []);

    useLayoutEffect(() => {
        const update = () => {
            const width = stageRef.current?.clientWidth ?? window.innerWidth;
            const height = stageRef.current?.clientHeight ?? window.innerHeight;
            setScale(Math.max(0.2, height / designHeight));
        };
        update();
        const observer = new ResizeObserver(update);
        if (stageRef.current) observer.observe(stageRef.current);
        window.addEventListener('resize', update);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', update);
        };
    }, [designHeight]);

    // The remote window keeps its own word-by-word fill; only the theme's keyword colours are applied.
    useEffect(() => {
        let timer: number | undefined;
        const block = (event: PointerEvent) => {
            const target = event.target as HTMLElement | null;
            if (!target) return;
            // Slider/buttons/progress: dragging the control must not move the whole window.
            if (target.closest('input, button, .remote-line, .remote-deck, .remote-cover, .remote-song, .remote-song__title, .remote-song__cardtitle')) {
                if (timer) window.clearTimeout(timer);
                setRemoteDragBlocked(true);
            }
        };
        const release = () => {
            if (timer) window.clearTimeout(timer);
            timer = window.setTimeout(() => setRemoteDragBlocked(false), 260);
        };
        document.addEventListener('pointerdown', block, true);
        window.addEventListener('pointerup', release, true);
        window.addEventListener('pointercancel', release, true);
        return () => {
            document.removeEventListener('pointerdown', block, true);
            window.removeEventListener('pointerup', release, true);
            window.removeEventListener('pointercancel', release, true);
            if (timer) window.clearTimeout(timer);
        };
    }, []);

    useEffect(() => {
        // If the broadcast was missed (window opened later), ask Kotlin for the active theme.
        const raw = readNativeThemeCache();
        if (raw) {
            (window as unknown as { __foliaThemePushed?: (json: string) => void })
                .__foliaThemePushed?.(raw);
        }
    }, []);

    useEffect(() => {
        const root = document.querySelector<HTMLElement>('.remote-window');
        if (!root) return undefined;
        const theme = model.theme;
        if (theme.accentColor) root.style.setProperty('--remote-sung', theme.accentColor);
        const colors = theme.wordColors ?? [];
        const paint = () => {
            const lines = root.querySelectorAll<HTMLElement>('.remote-lyric__hero');
            lines.forEach(line => {
                const nodes = Array.from(line.querySelectorAll<HTMLElement>('.remote-lyric__word, .remote-lyric__gap'));
                const ranges: Array<{ node: HTMLElement; start: number; end: number }> = [];
                let text = '';
                nodes.forEach(node => {
                    const value = node.textContent ?? '';
                    ranges.push({ node, start: text.length, end: text.length + value.length });
                    text += value;
                });
                nodes.forEach(node => {
                    node.style.removeProperty('--remote-sung');
                    node.style.removeProperty('--remote-unsung');
                });
                colors.forEach(entry => {
                    if (!entry.word || !entry.color) return;
                    const needle = entry.word.toLowerCase();
                    const haystack = text.toLowerCase();
                    let from = 0;
                    while (from <= haystack.length - needle.length) {
                        const start = haystack.indexOf(needle, from);
                        if (start < 0) break;
                        const end = start + needle.length;
                        // 中文关键词可能被拆到多个逐字 span 里：按整行字符范围给重叠的 span 上色。
                        ranges.forEach(range => {
                            if (range.start < end && range.end > start && range.node.textContent) {
                                // 只改“已唱”的颜色；未唱部分保持原本灰色，扫到歌词时才显出关键词色。
                                range.node.style.setProperty('--remote-sung', entry.color);
                            }
                        });
                        from = start + Math.max(1, needle.length);
                    }
                });
            });
        };
        paint();
        const observer = new MutationObserver(paint);
        observer.observe(root, { childList: true, subtree: true, characterData: true });
        return () => observer.disconnect();
    }, [model.theme, remoteRev]);

    return (
        <div
            ref={stageRef}
            className="lite-remote-stage fixed inset-0"
            style={{ background: 'transparent' }}
        >
            <div
                className={`lite-remote-design${locked ? ' lite-remote-locked' : ''}`}
                data-remote-bg={backgroundMode}
                style={{
                    width: DESIGN_WIDTH,
                    height: designHeight,
                    transform: `scale(${scale})`,
                    '--lite-remote-bg': cardBackground,
                    '--lite-remote-width': `${DESIGN_WIDTH}px`,
                    '--lite-remote-opacity': cardOpacity,
                } as CSSProperties}
            >
                <RemoteControlApp key={remoteRev} />
            </div>
        </div>
    );
}
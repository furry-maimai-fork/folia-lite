import { useMemo } from 'react';
import { LayoutGrid, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { PictureGrid } from '@/components/modal/settings/kit/PictureGrid';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import { kitMotionTokens, useKitReducedMotion } from '@/components/modal/settings/kit/motion';
import { panelMakesImages } from '@/components/panelTab/controls/panelPictures';
import { LyricPreviewProvider } from '@/components/visualizer/preview/LyricPreviewContext';
import { usePreviewClock } from '@/components/visualizer/preview/usePreviewClock';
import { drawLyricStyleChoice } from '@/components/visualizer/random/lyricStyleChoices';
import { VISUALIZER_REGISTRY, getVisualizerModeLabel } from '@/components/visualizer/registry';
import { useVisualizerBackgroundConfig } from '@/components/visualizer/useVisualizerBackgroundConfig';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import { selectDisplayPlayerState, usePlaybackStore } from '@/stores/usePlaybackStore';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { PlayerState, type Theme, type VisualizerMode } from '@/types';
import { useLiteModRegistrations } from '../app/LiteModHost';

import { lt } from '../i18n/liteT';
// src/panel/LiteVisualizerPicker.tsx
// 胶囊快捷行「歌词动画」按钮打开的切换器：原版的 PictureGrid + 原版的歌词样式缩略图
// （LyricPreviewProvider / drawLyricStyleChoice），点一张就换，和面板「控制」页里的是同一套。

type Props = {
    theme: Theme;
    onClose: () => void;
};

export default function LiteVisualizerPicker({ theme, onClose }: Props) {
    const { closing, close } = useLiteOverlayClose(onClose);
    useAndroidBack(true, close);
    const { t } = useTranslation();
    const reduced = useKitReducedMotion();
    const mode = useVisualizerSettingsStore(state => state.visualizerMode);
    const setMode = useVisualizerSettingsStore(state => state.handleSetVisualizerMode);
    // 模组异步注册完成后要重算选项，否则先开选择器会漏掉模组样式。
    const mods = useLiteModRegistrations();
    const tunings = useVisualizerTunings();
    const background = useVisualizerBackgroundConfig();
    const lyricsFontScale = useTypographySettingsStore(state => state.lyricsFontScale);
    const playing = usePlaybackStore(state => selectDisplayPlayerState(state) === PlayerState.PLAYING);

    const options = useMemo(
        () => VISUALIZER_REGISTRY.map(entry => ({
            value: entry.mode,
            label: getVisualizerModeLabel(entry.mode, key => t(key)),
        })),
        [t, mods],
    );
    const look = useMemo(() => ({ visualizerTunings: tunings, lyricsFontScale }), [tunings, lyricsFontScale]);
    const clock = usePreviewClock({ mode, paused: false });
    const making = panelMakesImages({ playing, pickerOpen: true });

    return (
        <div
            className={`lite-overlay fixed inset-0 z-[200] flex items-center justify-center bg-black/30 p-4${closing ? ' lite-overlay-out' : ''}`}
            onClick={close}
        >
            <div
                className="st-window lite-ui-zoom flex max-h-[82vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl backdrop-blur-md"
                style={{ ...settingsTokens(false, theme), ...kitMotionTokens(reduced) }}
                onClick={event => event.stopPropagation()}
            >
                <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                        <LayoutGrid size={15} />
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold">{lt("auto.75528744f7", "歌词动画")}</div>
                        <div className="truncate text-[11px] text-[color:var(--st-t3)]">
                            {getVisualizerModeLabel(mode, key => t(key))}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={close}
                        aria-label={lt("auto.418b4e8cf8", "关掉歌词动画")}
                        className="st-t-fast rounded-lg p-1.5 text-[color:var(--st-t3)] transition-colors hover:bg-[var(--st-fill)] hover:text-[color:var(--st-t1)]"
                    >
                        <X size={18} />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    <LyricPreviewProvider
                        clock={clock}
                        theme={theme}
                        isDaylight={false}
                        look={look}
                        background={background}
                        making={making}
                    >
                        <PictureGrid<VisualizerMode>
                            value={mode}
                            options={options}
                            picture={drawLyricStyleChoice}
                            columns={3}
                            onChange={next => setMode(next)}
                            label={lt("auto.75528744f7", "歌词动画")}
                            maxHeight={420}
                        />
                    </LyricPreviewProvider>
                </div>
                <div className="shrink-0 px-4 pb-3 pt-1 text-center text-[11px] text-[color:var(--st-t3)]">{lt("auto.a0583f03e8", "点一个就能切，预览会跟着变")}</div>
            </div>
        </div>
    );
}

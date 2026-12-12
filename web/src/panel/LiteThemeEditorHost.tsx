import React, { Suspense, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useShallow } from 'zustand/react/shallow';
import ThemeQuickEditorHost from '@/components/panelTab/ThemeQuickEditor';
import { backgroundTuningConfig } from '@/components/visualizer/tuningRegistry';
import { useVisualizerTunings } from '@/components/visualizer/useVisualizerTunings';
import { useThemeQuickEditorStore } from '@/stores/useThemeQuickEditorStore';
import { selectThemeSettingsSnapshot, useThemeSettingsStore } from '@/stores/useThemeSettingsStore';
import { selectTypographySettingsSnapshot, useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { selectVisualizerAssetSnapshot, useVisualizerAssetStore } from '@/stores/useVisualizerAssetStore';
import { selectVisualizerSettingsSnapshot, useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { FALLBACK_AI_DUAL_THEME } from '@/services/themeSanitizer';
import type { DualTheme, SongResult } from '@/types';
import type { ThemeCacheSongKey } from '@/services/themeCache';
import { useAndroidBack } from '../app/androidBack';

// src/panel/LiteThemeEditorHost.tsx
// 主题编辑器的宿主：AI 主题开**上游的主题乐园**（完整编辑器：配色 / 信息 / 内容 / AI 四页），
// 自定义主题仍然用原版的快速编辑器（就是主题乐园配色页的小尺寸版）。
//
// 为什么不自己再写一套 AI 编辑器：主题乐园本来就有 AI 页（复制提示词 / 粘回 JSON），
// 而且亮暗两套、关键词色、名称描述全都在里面；Lite 的 AI 主题缓存也最终落到同一个
// `DualTheme` 上，两个入口用同一份编辑器才不会出现「快速编辑改不了某些字段」。
//
// 窗口本身是 `fixed inset-0` 的 StudioWindow，必须挂到 body：Lite 的界面缩放是在根节点
// 上加 transform 的，留在里面会被裁小、也会被面板的层级压住。

const ThemePark = React.lazy(() => import('@/components/modal/ThemePark'));

type Props = {
    onSaveAiTheme: (theme: DualTheme, song: SongResult | null, songKey: ThemeCacheSongKey | null) => void;
    onSaveCustomTheme: (theme: DualTheme) => void;
};

export default function LiteThemeEditorHost({ onSaveAiTheme, onSaveCustomTheme }: Props) {
    const { isOpen, editorKind, aiTheme, song, songKey, closeEditor } = useThemeQuickEditorStore(useShallow(state => ({
        isOpen: state.isOpen,
        editorKind: state.editorKind,
        aiTheme: state.aiTheme,
        song: state.song,
        songKey: state.songKey,
        closeEditor: state.closeEditor,
    })));
    const themeSettings = useThemeSettingsStore(useShallow(selectThemeSettingsSnapshot));
    const typography = useTypographySettingsStore(useShallow(selectTypographySettingsSnapshot));
    const visualizer = useVisualizerSettingsStore(useShallow(selectVisualizerSettingsSnapshot));
    const assets = useVisualizerAssetStore(useShallow(selectVisualizerAssetSnapshot));
    const visualizerTunings = useVisualizerTunings();

    // Android 返回键：主题乐园和快速编辑器都是盖住整页的窗口，返回要先关它们，
    // 不能落到原生那边直接退页/退后台。
    useAndroidBack(Boolean(isOpen), closeEditor);

    const backgroundConfig = useMemo(() => ({
        mode: visualizer.visualizerBackgroundMode,
        common: {
            useCoverColorBg: themeSettings.useCoverColorBg,
            opacity: visualizer.backgroundOpacity,
            disableVignette: visualizer.disableVisualizerVignette,
            disableGeometricBackground: visualizer.disableVisualizerGeometricBackground,
        },
        customImage: assets.monetBackgroundImage,
        ...backgroundTuningConfig(visualizer),
        url: {
            items: visualizer.urlBackgroundList,
            selectedId: visualizer.urlBackgroundSelectedId,
        },
    }), [
        assets.monetBackgroundImage,
        themeSettings.useCoverColorBg,
        visualizer,
    ]);

    const aiEditorOpen = Boolean(isOpen) && editorKind === 'ai';

    return (
        <>
            {aiEditorOpen && createPortal(
                <div className="fixed inset-0 z-[700]">
                    <Suspense fallback={null}>
                        <ThemePark
                            initialTheme={aiTheme ?? FALLBACK_AI_DUAL_THEME}
                            isDaylight={themeSettings.isDaylight}
                            visualizerMode={visualizer.visualizerMode}
                            visualizerTunings={visualizerTunings}
                            staticMode={themeSettings.staticMode}
                            visualizerOpacity={visualizer.visualizerOpacity}
                            backgroundConfig={backgroundConfig}
                            cappellaCustomEmojiImages={assets.cappellaCustomEmojiImages}
                            cappellaCustomAvatarImages={assets.cappellaCustomAvatarImages}
                            monetPortraitImage={assets.monetPortraitImage}
                            showSubtitleTranslation={typography.showSubtitleTranslation}
                            subtitleContentMode={typography.subtitleContentMode}
                            subtitleOverlayLayout={typography.subtitleOverlayLayout}
                            lyricsFontStyle={typography.lyricsFontStyle}
                            lyricsFontScale={typography.lyricsFontScale}
                            lyricsFontWeight={typography.lyricsFontWeight}
                            lyricsCustomFontFamily={typography.lyricsCustomFontFamily}
                            onSaveCustomTheme={(theme) => {
                                onSaveCustomTheme(theme);
                                closeEditor();
                            }}
                            onSaveAiTheme={(theme, editedSong, editedKey) => {
                                onSaveAiTheme(theme, editedSong, editedKey);
                                closeEditor();
                            }}
                            onClose={closeEditor}
                        />
                    </Suspense>
                </div>,
                document.body,
            )}
            {/* 自定义主题走原版快速编辑器；它自己按 store 状态决定是否渲染。 */}
            {!aiEditorOpen && (
                <ThemeQuickEditorHost
                    onSaveAiTheme={onSaveAiTheme}
                    onSaveCustomTheme={onSaveCustomTheme}
                />
            )}
        </>
    );
}

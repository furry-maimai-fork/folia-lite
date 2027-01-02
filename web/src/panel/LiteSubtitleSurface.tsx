import React from 'react';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import type { SubtitleContentMode, Theme } from '@/types';
import { useTypographySettingsStore } from '@/stores/useTypographySettingsStore';
import { Reveal, Row, Segmented, Select, Toggle } from '@/components/modal/settings/kit';
import { GROUP_CARD_CLASS } from '@/components/modal/settings/kit/Group';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import { kitMotionTokens, useKitReducedMotion } from '@/components/modal/settings/kit/motion';
import { percent, SliderRow } from '@/components/visualizer/panelRows';

type Props = { isDaylight: boolean; theme: Theme; onOpenMoreSettings: () => void };
type RowSource = 'current' | 'next' | 'translation' | 'romanization';

const STORAGE_KEY = 'lite_subtitle_rows_v2';
const ROW_KEYS = ['options.subtitleOverlayRow1', 'options.subtitleOverlayRow2', 'options.subtitleOverlayRow3'];
const SOURCE_KEYS: Record<RowSource, string> = {
    current: 'options.subtitleOverlaySourceCurrent',
    next: 'options.subtitleOverlaySourceNext',
    translation: 'options.subtitleContentTranslation',
    romanization: 'options.subtitleContentRomanization',
};

const rowsOf = (layout: string): RowSource[] =>
    layout.replace('|only', '').split('+').filter(Boolean) as RowSource[];

/** 原版字幕行设置，仅解除「第 2/3 行不能选当前句」的限制；UI 组件与布局保持不变。 */
const RowsSetting = ({ t, layout }: { t: (key: string) => string; layout: string }) => {
    const rows = rowsOf(layout);
    const count = rows.length;
    const apply = (next: RowSource[]) => {
        const value = next.join('+');
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        window.localStorage.setItem('subtitle_overlay_layout', value);
        useTypographySettingsStore.setState({ subtitleOverlayLayout: value as never });
    };
    const options = (Object.keys(SOURCE_KEYS) as RowSource[]).map(value => ({ value, label: t(SOURCE_KEYS[value]) }));
    const setCount = (next: number) => {
        const result = rows.slice(0, next);
        while (result.length < next) result.push(next === 2 ? 'translation' : 'romanization');
        apply(result);
    };
    return (
        <>
            <Row label={t('options.subtitleOverlayRows')} note={t('options.subtitleOverlayRowsDesc')}>
                <Segmented<string>
                    value={String(count)}
                    options={[1, 2, 3].map(value => ({ value: String(value), label: t(`options.subtitleOverlayRows${value === 1 ? 'One' : value === 2 ? 'Two' : 'Three'}`) }))}
                    onChange={value => setCount(Number(value))}
                />
            </Row>
            {rows.map((source, index) => (
                <Row key={index} sub label={t(ROW_KEYS[index])}>
                    <Select<RowSource>
                        value={source}
                        options={options}
                        onChange={next => apply(rows.map((row, at) => at === index ? next : row))}
                    />
                </Row>
            ))}
        </>
    );
};

/** 原版字幕设置页的 Lite 版：布局、配色、控件全部沿用 settings kit。 */
export default function LiteSubtitleSurface({ isDaylight, theme, onOpenMoreSettings }: Props) {
    const { t } = useTranslation();
    const reducedMotion = useKitReducedMotion();
    const subtitles = useTypographySettingsStore(useShallow(state => ({
        isOverlayHidden: state.hidePlayerTranslationSubtitle,
        layout: state.subtitleOverlayLayout,
        opacity: state.subtitleOverlayOpacity,
        hasBackground: state.subtitleOverlayBackground,
        contentMode: state.subtitleContentMode,
        fontScale: state.subtitleFontScale,
        blursUpcoming: state.subtitleUpcomingLyricsBlur,
        setOverlayHidden: state.handleToggleHidePlayerTranslationSubtitle,
        setOpacity: state.handleSetSubtitleOverlayOpacity,
        setBackground: state.handleToggleSubtitleOverlayBackground,
        setContentMode: state.handleSetSubtitleContentMode,
        setFontScale: state.handleSetSubtitleFontScale,
        setBlursUpcoming: state.handleToggleSubtitleUpcomingLyricsBlur,
    })));
    return (
        <div
            className="st-window flex h-full justify-center overflow-y-auto px-4 py-6 text-[color:var(--st-t1)]"
            style={{ ...settingsTokens(isDaylight, theme), ...kitMotionTokens(reducedMotion) }}
            data-testid="subtitle-settings-surface"
        >
            <div className="w-full max-w-lg self-start">
                <div className={GROUP_CARD_CLASS}>
                    <Row label={t('options.hidePlayerTranslationSubtitle')} note={t('options.hidePlayerTranslationSubtitleDesc')}>
                        <Toggle checked={subtitles.isOverlayHidden} onChange={subtitles.setOverlayHidden} />
                    </Row>
                    <Reveal when={!subtitles.isOverlayHidden}>
                        <RowsSetting t={t} layout={subtitles.layout} />
                        <SliderRow label={t('options.subtitleOverlayOpacity')} value={subtitles.opacity} min={0.2} max={1} step={0.05} format={percent} onChange={subtitles.setOpacity} />
                        <Row label={t('options.subtitleOverlayBackground')} note={t('options.subtitleOverlayBackgroundDesc')}>
                            <Toggle checked={subtitles.hasBackground} onChange={subtitles.setBackground} />
                        </Row>
                        <Row label={t('options.subtitleUpcomingLyricsBlur')}>
                            <Toggle checked={subtitles.blursUpcoming} onChange={subtitles.setBlursUpcoming} />
                        </Row>
                    </Reveal>
                    <SliderRow label={t('options.subtitleFontScale')} value={subtitles.fontScale} min={0.85} max={1.4} step={0.05} format={percent} onChange={subtitles.setFontScale} />
                    <Row label={t('options.subtitleContentMode')} note={t('options.subtitleContentModeDesc')}>
                        <Select<SubtitleContentMode>
                            value={subtitles.contentMode}
                            options={[
                                { label: t('options.subtitleContentTranslation'), value: 'translation' },
                                { label: t('options.subtitleContentRomanization'), value: 'romanization' },
                                { label: t('options.subtitleContentBoth'), value: 'both' },
                                { label: t('options.subtitleContentNone'), value: 'none' },
                            ]}
                            onChange={subtitles.setContentMode}
                        />
                    </Row>
                </div>
                <div className="mt-2 flex justify-end">
                    <button type="button" onClick={onOpenMoreSettings} className="st-t-fast inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-xs text-[color:var(--st-t3)] transition-colors hover:text-[color:var(--st-t1)]">
                        {t('commandPalette.subtitleSettingsMore')}
                        <ChevronRight size={14} />
                    </button>
                </div>
            </div>
        </div>
    );
}

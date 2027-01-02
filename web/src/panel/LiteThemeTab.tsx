import React from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Theme } from '@/types';
import { Button, Group, Reveal, Row, Toggle, Value, type SettingsGroupDef } from '@/components/modal/settings/kit';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import { kitMotionTokens, useKitReducedMotion } from '@/components/modal/settings/kit/motion';
import { QuickMelaninSettings } from '@/components/panelTab/QuickMelaninSettings';
import type { LiteThemeController } from '../app/useLiteTheme';
import { lt } from '../i18n/liteT';

type Props = {
    controller: LiteThemeController;
    theme: Theme;
};

const SONG_THEME: SettingsGroupDef = { id: 'liteSongTheme', titleKey: 'options.settingsHeadingSongTheme' };

/**
 * 播放页面板的「主题」页。
 *
 * 视觉与交互全部沿用上游 settings kit 和 QuickMelaninSettings：同样的分组卡片、Row、
 * 开关、滑杆、按钮和说明折叠方式。这里只负责本地 Melanin 的入口、自动主题开关和本机缓存状态，
 * 不再另画一套 Lite 专属控件。
 */
export default function LiteThemeTab({ controller, theme }: Props) {
    const { t } = useTranslation();
    const reducedMotion = useKitReducedMotion();
    const wordsOnly = controller.dualTheme.extensions?.melanin?.selection?.dark === 'words';

    return (
        <div
            className="st-window px-1 pb-4 text-[color:var(--st-t1)]"
            style={{ ...settingsTokens(false, theme), ...kitMotionTokens(reducedMotion) }}
        >
            <Group def={SONG_THEME} foot={lt('theme.localOnly', '生成的主题只保存在本机，悬浮窗和主界面共用同一份歌曲主题缓存。')}>
                {controller.themeError && <Row notice={controller.themeError} />}
                <Row
                    label={t('options.themeGenerationSourceFusion')}
                    note={t('options.themeGenerationSourceFusionDesc')}
                >
                    <Button
                        variant="primary"
                        icon={controller.generating ? Loader2 : Sparkles}
                        disabled={controller.generating}
                        onClick={() => void controller.generateTheme()}
                    >
                        {controller.generating
                            ? lt('theme.generating', '正在用本地模型配色…')
                            : controller.hasTheme
                                ? lt('theme.regenerate', '用本地模型换一版')
                                : lt('theme.generate', '用本地模型生成主题')}
                    </Button>
                </Row>
                <Row label={t('options.openThemePark')} onClick={controller.openEditor} />
                <Row label={lt('theme.current', '当前主题')}>
                    <Value>{controller.hasTheme
                        ? controller.cachedName || lt('theme.applied', '已应用')
                        : lt('theme.none', '无')}</Value>
                </Row>
                <Row
                    label={t('options.autoSwitchSongTheme')}
                    note={t('options.autoSwitchSongThemeDesc')}
                >
                    <Toggle checked={controller.autoSwitchEnabled} onChange={controller.changeAutoSwitch} />
                </Row>
                <Reveal when={controller.autoSwitchEnabled}>
                    <Row
                        sub
                        label={t('options.autoGenerateSongTheme')}
                        note={t('options.autoGenerateSongThemeFusionDesc')}
                    >
                        <Toggle checked={controller.autoGenerateEnabled} onChange={controller.changeAutoGenerate} />
                    </Row>
                </Reveal>
                <Row
                    sub
                    label={t('options.aiThemeLyricsIcons')}
                    note={t('options.aiThemeLyricsIconsDesc')}
                >
                    <Toggle
                        checked={controller.themeLyricsIconsEnabled}
                        onChange={controller.changeThemeLyricsIcons}
                    />
                </Row>
                <div className="px-4 pb-4">
                    <QuickMelaninSettings supplement={false} wordsOnly={wordsOnly} />
                </div>
            </Group>
        </div>
    );
}

import React, { useState } from 'react';
import { Boxes, Disc, FileText, Info, ListMusic, Settings, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PanelShell from '@/components/panelTab/shell/PanelShell';
import PanelHandle from '@/components/panelTab/shell/PanelHandle';
import SongHeader from '@/components/panelTab/shell/SongHeader';
import SongCredits from '@/components/panelTab/shell/SongCredits';
import TabDock from '@/components/panelTab/shell/TabDock';
import type { SongLike } from '@/components/panelTab/shell/LikeButton';
import type { LiteModel } from '../app/useLiteModel';
import LiteSettingsTab from './LiteSettingsTab';
import LiteLyricsTab from './LiteLyricsTab';
import LiteAboutTab from './LiteAboutTab';
import LiteThemeTab from './LiteThemeTab';
import { useAndroidBack } from '../app/androidBack';
import LiteModsTab from './LiteModsTab';
import LiteQueueTab from './LiteQueueTab';
import LiteErrorBoundary from './LiteErrorBoundary';
import { lt } from '../i18n/liteT';

// src/panel/LitePanel.tsx
// 播放页右下那块面板：外壳、歌曲头、页签行、圆形把手全部是原版 panelTab/shell 的组件，
// 页签是封面 / 主题 / 设置 / 歌词 / 队列 / 模组 / 关于。「控制」页里的设置全部搬进了「设置」页。

export type LitePanelTab = 'cover' | 'theme' | 'settings' | 'lyrics' | 'queue' | 'about' | 'mods';

type Props = {
    model: LiteModel;
    isOpen: boolean;
    onToggle: () => void;
    /** 「设置」页里的字幕设置入口：和胶囊快捷行打开的是同一个面板。 */
    onOpenSubtitleSettings: () => void;
    /** 「设置」页里的 HUD 投影入口。 */
    onStartHud: () => void;
    /** 「设置」页里的睡眠定时完整设置入口。 */
    onOpenSleepTimer: () => void;
    onClosePanel: () => void;
    hidePanelHandle?: boolean;
};

export default function LitePanel({ model, isOpen, onToggle, onOpenSubtitleSettings, onStartHud, onOpenSleepTimer, onClosePanel, hidePanelHandle = false }: Props) {
    const { t } = useTranslation();
    useAndroidBack(isOpen, onClosePanel);
    const [tab, setTab] = useState<LitePanelTab>('cover');
    const isCover = tab === 'cover';

    const like: SongLike = {
        isLiked: false,
        onLike: () => {},
        disabled: true,
    };

    const tabs = [
        { id: 'cover' as const, label: t('lite.tab.cover'), icon: Disc },
        { id: 'theme' as const, label: lt('lite.tab.theme', '主题'), icon: Sparkles },
        { id: 'settings' as const, label: t('lite.tab.settings'), icon: Settings },
        { id: 'lyrics' as const, label: t('lite.tab.lyrics'), icon: FileText },
        { id: 'queue' as const, label: t('lite.tab.queue'), icon: ListMusic },
        { id: 'mods' as const, label: t('lite.tab.mods'), icon: Boxes },
        { id: 'about' as const, label: t('lite.tab.about'), icon: Info },
    ];

    return (
        <div className={`lite-panel lite-ui-zoom lite-panel--${tab}${isOpen ? ' lite-panel--open' : ''}`}>
            <PanelShell
                isOpen={isOpen}
                hasHandle
                isCover={isCover}
                tabKey={tab}
                theme={model.theme}
                isDaylight={false}
                header={(
                    <div className="lite-panel-header">
                        <SongHeader
                            isBig={isCover}
                            currentSong={model.song}
                            coverUrl={model.coverUrl}
                            like={like}
                            onShowCover={() => setTab('cover')}
                        >
                            <SongCredits
                                currentSong={model.song}
                                onAlbumSelect={() => {}}
                                onSelectArtist={() => {}}
                                onOpenCurrentLocalAlbum={() => {}}
                                onOpenCurrentLocalArtist={() => {}}
                                onOpenCurrentNavidromeAlbum={() => {}}
                                onOpenCurrentNavidromeArtist={() => {}}
                                onCopySongInfoSuccess={() => {}}
                            />
                        </SongHeader>
                        {/* 横屏矮窗口里面板改成整高抽屉，原先把手的关闭按钮会被面板盖住，这里补一颗。 */}
                        <button
                            type="button"
                            className="lite-panel-close"
                            aria-label={lt('auto.6c14bd7f6f', '关闭')}
                            onClick={onClosePanel}
                        >
                            <X size={16} />
                        </button>
                    </div>
                )}
                dock={<TabDock tabs={tabs} currentTab={tab} onTabChange={setTab} />}
                handle={(
                    <PanelHandle
                        isOpen={isOpen}
                        onToggle={onToggle}
                        theme={model.theme}
                        isDaylight={false}
                        showOpenPanelCloseButton
                        isPanelGuideHotspotActive={false}
                        hideToggleButton={hidePanelHandle}
                        isCommandPaletteOpen={false}
                    />
                )}
            >
                <div key={tab} className="lite-tab-enter">
                    {tab === 'theme' && <LiteThemeTab controller={model.themeController} theme={model.theme} />}
                    {tab === 'settings' && (
                        <LiteErrorBoundary>
                            <LiteSettingsTab
                                model={model}
                                onOpenSubtitleSettings={onOpenSubtitleSettings}
                                onStartHud={onStartHud}
                                onOpenSleepTimer={onOpenSleepTimer}
                                onClosePanel={onClosePanel}
                            />
                        </LiteErrorBoundary>
                    )}
                    {tab === 'lyrics' && <LiteLyricsTab model={model} />}
                    {tab === 'queue' && <LiteQueueTab model={model} />}
                    {tab === 'about' && <LiteAboutTab model={model} />}
                    {tab === 'mods' && <LiteModsTab theme={model.theme} />}
                </div>
            </PanelShell>
        </div>
    );
}

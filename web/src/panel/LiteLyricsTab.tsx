import { useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, RotateCcw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import LyricTimelineOffsetControl from '@/components/panelTab/LyricTimelineOffsetControl';
import { EditLyricsButton } from '@/components/fiaEditor/EditLyricsButton';
import { FiaEditorContext } from '@/components/fiaEditor/FiaEditorHost';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelButton } from '@/components/panelTab/shell/PanelButton';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { clearMatch, setPref } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';
import { applyFiaLyric } from '../app/liteFia';
import LiteLyricMatch from './LiteLyricMatch';

import { lt } from '../i18n/liteT';
// src/panel/LiteLyricsTab.tsx
// 面板的「歌词」页：现在用的是哪份歌词、时间轴偏移、手动匹配。手动匹配打开原版歌词匹配窗口
// （LiteLyricMatch），不再自己画一套搜索列表。

type Props = {
    model: LiteModel;
};

export default function LiteLyricsTab({ model }: Props) {
    const { t } = useTranslation();
    const [matchOpen, setMatchOpen] = useState(false);
    const openFiaEditor = useContext(FiaEditorContext);

    const rawSource = model.nativeLyric.source;
    // 原生有时把「来源 · 逐字」拼成一条 status；拆掉后缀后再按语言映射来源名。
    const sourceName = rawSource.split(' · ')[0];
    const sourceKey = sourceName.includes('汽水')
        ? 'qishui'
        : sourceName.includes('网易')
            ? 'netease'
            : /QQ/i.test(sourceName)
                ? 'qq'
                : sourceName.includes('酷狗')
                    ? 'kugou'
                    : /LRCLIB/i.test(sourceName)
                        ? 'lrclib'
                        : null;
    // 被控端传来的歌词：旧原生叫「电脑」，v2 可能叫「被控端/host」；统一显示当前角色名。
    const sourceLabel = (sourceName === '电脑' || sourceName === '被控端' || sourceName === 'host')
        ? t('lite.link.host')
        : (sourceName === '控制端' || sourceName === 'control')
            ? t('lite.link.control')
            : sourceName === '未找到歌词'
                ? lt('toast.noLyrics', '没找到歌词')
                : sourceKey
                    ? t(`liteLyrics.${sourceKey}`)
                    : (sourceName || t('localMusic.statusNone'));
    const wordLevel = model.nativeLyric.wordLevel || rawSource.includes('逐字');
    const hasTranslation = rawSource.includes('翻译')
        || (model.nativeLyric.lines ?? []).some(line => Boolean(line.tr));
    const formatBadges = [
        wordLevel ? lt('lyric.wordByWord', '逐字') : '',
        hasTranslation ? lt('lyric.hasTranslation', '翻译') : '',
    ].filter(Boolean).join(' · ');
    const manual = model.nativeLyric.manual;
    const matching = model.nativeLyric.matching;
    const lyricApiMode = model.state.lyricApiMode || '';
    const receivingMode = Boolean(model.state.lyricApiEnabled)
        && (lyricApiMode === 'recv_lyricon' || lyricApiMode === 'recv_superlyric' || lyricApiMode === 'recv_lyricinfo');
    const receiving = receivingMode && !model.nativeLyric.apiFallback;
    const receiveModeLabel = lyricApiMode === 'recv_superlyric'
        ? 'lite.settings.lyricApiRecvSuperLyric'
        : lyricApiMode === 'recv_lyricon'
            ? 'lite.settings.lyricApiRecvLyricon'
            : 'lite.settings.lyricApiRecvLyricInfo';

    return (
        <div>
            <PanelRow
                label={t('localMusic.lyrics')}
                hint={receiving && matching
                    ? lt('lyricApi.receiveWait', '等待 API 发送歌词…')
                    : matching
                        ? t('localMusic.matching')
                        : `${sourceLabel}${formatBadges ? ` · ${formatBadges}` : ''}${manual ? lt("auto.7733eb541b", "· 手动") : ''}`}
            >
                {!receiving && (
                    <EditLyricsButton
                        apply={async (content, _name) => applyFiaLyric(model.state.track?.key ?? '', content)}
                    />
                )}
                {!receiving && (
                    <PanelIconButton
                        size="s"
                        label={lt("auto.c28214a1b6", "恢复自动匹配")}
                        onClick={() => clearMatch()}
                    >
                        <RotateCcw size={15} />
                    </PanelIconButton>
                )}
            </PanelRow>

            <LyricTimelineOffsetControl
                offsetMs={model.state.offset}
                onOffsetChange={offsetMs => setPref('offset', offsetMs)}
            />

            {receiving ? (
                <div className="px-1 py-2 text-[11px] leading-5 text-[color:var(--st-t3)]">
                    {matching ? lt('lyricApi.receiveWait', '等待 API 发送歌词…') : sourceLabel}
                    <br />
                    {t('lite.settings.lyricApiMode')} · {t(receiveModeLabel)}
                </div>
            ) : (
                <>
                    <div className="flex flex-wrap gap-2 px-1 py-2">
                        <PanelButton grow icon={Search} onClick={() => setMatchOpen(true)}>{lt("auto.c764ec09d8", "手动匹配歌词")}</PanelButton>
                        {openFiaEditor && (
                            <PanelButton icon={FileText} onClick={() => openFiaEditor('file')}>{t('fia.external')}</PanelButton>
                        )}
                    </div>

                    <GroupLine />

                    <div className="px-1 py-2 text-[11px] leading-5 text-[color:var(--st-t3)]">{lt("auto.8b49167beb", "在线搜歌：网易云音乐 · QQ 音乐 · 酷狗音乐 · 酷我音乐 · 汽水音乐")}<br />{lt("auto.68702daae7", "优先匹配逐字歌词，没有就用逐行")}</div>
                </>
            )}

            {/* 原版窗口是 fixed 的：面板的玻璃层带 transform/filter，会把它困在面板里，所以挂到 body。 */}
            {matchOpen && createPortal(
                <LiteLyricMatch model={model} onClose={() => setMatchOpen(false)} />,
                document.body,
            )}
        </div>
    );
}

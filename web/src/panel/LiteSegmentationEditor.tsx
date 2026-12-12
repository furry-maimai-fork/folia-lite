import { Suspense, lazy, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { WholeWord, X } from 'lucide-react';
import type { Theme } from '@/types';
import type { LyricSegmentationSource } from '@/types/lyricSegmentation';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import {
    createLyricSegmentationRecord,
    parseSegmentationImport,
    type SegmentationImportResult,
} from '@/utils/lyrics/lyricSegmentationRecord';
import { deleteSongSegmentation, saveSongSegmentation } from '@/services/lyricSegmentation';
import {
    setLyricSegmentationRecord,
    useLyricSegmentationStore,
} from '@/stores/useLyricSegmentationStore';
import { setStatusMessage } from '@/stores/useStatusMessageStore';
import type { LiteModel } from '../app/useLiteModel';
import { useAndroidBack } from '../app/androidBack';

const SurfaceView = lazy(() => import('@/components/command-palette/surfaces/LyricSegmentationSurfaceView'));

// src/panel/LiteSegmentationEditor.tsx
// 面板里「拆词」按钮打开的窗口：复用原版的歌词分词预览/编辑面板（行 + 每个词），
// 没有命令面板输入框，所以在下面补一个粘贴导入区。

type Props = {
    model: LiteModel;
    theme: Theme;
    onClose: () => void;
};

export default function LiteSegmentationEditor({ model, theme, onClose }: Props) {
    useAndroidBack(true, onClose);
    const { t } = useTranslation();
    const record = useLyricSegmentationStore(state => state.record);
    const [importText, setImportText] = useState('');
    const [importError, setImportError] = useState('');
    const [saving, setSaving] = useState(false);
    const songKey = model.song ? getPlaybackSongKey(model.song) : null;

    const save = async (lines: Record<string, string[]>, source: LyricSegmentationSource) => {
        if (!model.song || !songKey) return;
        const next = createLyricSegmentationRecord(songKey, source, lines);
        await saveSongSegmentation(model.song, next);
        setLyricSegmentationRecord(songKey, next);
        setStatusMessage({ type: 'info', text: '歌词分词已保存' });
    };

    const reset = async () => {
        if (!model.song || !songKey) return;
        await deleteSongSegmentation(model.song);
        setLyricSegmentationRecord(songKey, null);
        setStatusMessage({ type: 'info', text: '已恢复默认分词' });
    };

    const importNow = async () => {
        if (!model.lyrics) return;
        setImportError('');
        let parsed: SegmentationImportResult;
        try {
            parsed = parseSegmentationImport(importText, model.lyrics);
        } catch (error) {
            setImportError(error instanceof Error ? error.message : '导入失败');
            return;
        }
        setSaving(true);
        try {
            await save(parsed.lines, 'manual');
            setImportText('');
        } catch (error) {
            setImportError(error instanceof Error ? error.message : '保存失败');
        } finally {
            setSaving(false);
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[600] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div
                className="lite-ui-zoom flex h-[82vh] w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 text-zinc-100 shadow-2xl backdrop-blur-md"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-white/80"><WholeWord size={15} /></span>
                    <div className="min-w-0 flex-1">
                        <div className="text-sm font-semibold">歌词分词</div>
                        <div className="truncate text-[11px] text-white/50">
                            {model.song ? `${model.song.name} · ${record ? '已保存自定义分词' : '默认 icu-folia 分词'}` : '没有正在播放的歌曲'}
                        </div>
                    </div>
                    <button type="button" onClick={onClose} aria-label="关闭歌词分词" className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white">
                        <X size={18} />
                    </button>
                </div>
                <div className="flex min-h-0 flex-1 flex-col">
                    {model.lyrics ? (
                        <Suspense fallback={<div className="p-4 text-[12px] text-white/50">正在加载分词面板…</div>}>
                            <SurfaceView
                                isDaylight={false}
                                theme={theme}
                                t={(key, fallback) => {
                                    const value = t(key);
                                    return value === key ? (fallback ?? key) : value;
                                }}
                                lyrics={model.lyrics}
                                setStatusMsg={() => {}}
                                record={record}
                                isAiAvailable={false}
                                onSave={save}
                                onReset={reset}
                                onClose={onClose}
                            />
                        </Suspense>
                    ) : (
                        <div className="p-4 text-[12px] text-white/50">当前没有歌词，先播放一首歌。</div>
                    )}
                </div>
                <div className="shrink-0 border-t border-white/10 px-4 py-2">
                    <textarea
                        value={importText}
                        onChange={event => setImportText(event.target.value)}
                        placeholder="粘贴用 / 分隔的分词结果，每行一句歌词"
                        rows={2}
                        className="w-full resize-none rounded-lg bg-white/5 px-2 py-1.5 text-[11px] text-white/85 outline-none placeholder:text-white/30"
                    />
                    {importError && <div className="mt-1 text-[10px] text-red-300">{importError}</div>}
                    <div className="mt-1 flex justify-end">
                        <button
                            type="button"
                            disabled={saving || !importText.trim()}
                            onClick={() => void importNow()}
                            className="rounded-lg bg-white/15 px-3 py-1 text-[11px] text-white/85 disabled:opacity-40"
                        >
                            {saving ? '保存中…' : '导入并保存'}
                        </button>
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
}

import { useEffect, useMemo, useState } from 'react';
import type { Line, LyricData, SongResult } from '@/types';
import { getPlaybackSongKey } from '@/utils/appPlaybackGuards';
import { applyLyricWordSegmentation } from '@/utils/lyrics/lyricSegmentationRecord';
import { loadSegmentationBySongKey } from '@/services/lyricSegmentation';
import {
    clearLyricSegmentationRecord,
    setLyricSegmentationRecord,
    useLyricSegmentationStore,
} from '@/stores/useLyricSegmentationStore';

// src/app/useLiteSegmentation.ts
// Lite 的歌词来自原生桥，不经过原版歌词 setter。自动分词改由原生 NativeLyricSegmentation
// 用同一套 icu-folia 数据在后台算好，随 docJson 的 autoWordSegments 下发，并广播
// window.__foliaNativeWordSegments；这里只负责：
//   1. 接收原生广播，把 autoWordSegments 烘到行上（WebView 冻结后恢复也能从 docJson 补回）；
//   2. 按播放 key 读取用户保存的自定义分词，烘成 wordSegments 覆盖默认分词。
// 模组的 folium.lyrics.segmentWords(line) 和内置样式、Live Update 都读这份数据。

type NativeSegments = { rev: number; lines: string[][] };

const sameSegments = (left: string[] | undefined, right: string[]): boolean => (
    Array.isArray(left)
    && left.length === right.length
    && left.every((segment, index) => segment === right[index])
);

export function useLiteSegmentation(lyrics: LyricData | null, rev: number, song: SongResult | null): Line[] {
    const base = useMemo(() => lyrics?.lines ?? [], [lyrics]);
    const [native, setNative] = useState<NativeSegments | null>(null);
    const record = useLyricSegmentationStore(state => state.record);
    const songKey = song ? getPlaybackSongKey(song) : null;

    // 换歌先清掉上一首的记录，避免它套到新歌词上；再异步读这一首的。
    useEffect(() => {
        clearLyricSegmentationRecord();
        if (!songKey) return undefined;
        let cancelled = false;
        void loadSegmentationBySongKey(songKey).then(saved => {
            if (!cancelled) setLyricSegmentationRecord(songKey, saved);
        });
        return () => {
            cancelled = true;
        };
    }, [songKey]);

    // 原生拆好词后主动广播；广播只带当前文档版本的边界，旧版本到了也不会覆盖新歌词。
    useEffect(() => {
        const host = window as unknown as {
            __foliaNativeWordSegments?: (payload: unknown) => void;
        };
        const previous = host.__foliaNativeWordSegments;
        const onNative = (payload: unknown) => {
            let raw: unknown = payload;
            if (typeof raw === 'string') {
                try {
                    raw = JSON.parse(raw);
                } catch {
                    return;
                }
            }
            if (!raw || typeof raw !== 'object') return;
            const message = raw as { rev?: unknown; lines?: unknown };
            if (typeof message.rev !== 'number' || !Array.isArray(message.lines)) return;
            const lines = message.lines.map(item => (
                Array.isArray(item) ? item.filter((segment): segment is string => typeof segment === 'string') : []
            ));
            setNative({ rev: message.rev, lines });
        };
        host.__foliaNativeWordSegments = onNative;
        return () => {
            if (host.__foliaNativeWordSegments === onNative) host.__foliaNativeWordSegments = previous;
        };
    }, []);

    const withAuto = useMemo(() => {
        if (!lyrics || !native || native.rev !== rev) return base;
        let changed = false;
        const next = base.map((line, index) => {
            const segments = native.lines[index];
            if (!Array.isArray(segments) || segments.length === 0) return line;
            if (segments.join('') !== line.fullText) return line;
            if (sameSegments(line.autoWordSegments, segments)) return line;
            changed = true;
            return { ...line, autoWordSegments: segments };
        });
        return changed ? next : base;
    }, [base, lyrics, native, rev]);

    return useMemo(() => {
        let next = withAuto;
        if (lyrics && record) {
            const applied = applyLyricWordSegmentation({ ...lyrics, lines: next }, record);
            next = applied?.lines ?? next;
        }
        // 模组只拿得到 wordSegments（FoliumLine 没有 autoWordSegments）；没有用户记录时把
        // 原生 icu-folia 的默认切分当作 wordSegments 提供，提示词这类模组才不会退回逐字。
        let changed = false;
        const effective = next.map(line => {
            if (line.wordSegments || !line.autoWordSegments?.length) return line;
            changed = true;
            return { ...line, wordSegments: line.autoWordSegments };
        });
        return changed ? effective : next;
    }, [lyrics, record, withAuto]);
}

import { useEffect, useMemo } from 'react';
import type { Line, Word } from '@/types';
import { segmentLyricWords } from '@/utils/lyrics/wordSegmentation';
import { setLiveUpdateLyricsTimeline } from '../bridge';

type LiveUpdateSegment = { t: string; s: number; e: number };
type LiveUpdateLine = { s: number; e: number; t: string; segs: LiveUpdateSegment[] };

function clamp(value: number, minimum: number, maximum: number): number {
    return Math.min(maximum, Math.max(minimum, value));
}

function linearTimes(textLength: number, startMs: number, endMs: number): number[] {
    const result: number[] = [];
    for (let index = 0; index <= textLength; index += 1) {
        result.push(startMs + (endMs - startMs) * (index / Math.max(1, textLength)));
    }
    return result;
}

/**
 * 把一行的每个字符边界映射到毫秒时间。
 *
 * line.words 可能是带逐字时间的原词，也可能是 buildTimedWords 按空白切出的词（不含空格）。
 * 这里按顺序在原文里定位每个 word，词内按字符线性插值；词与词之间的空格/标点
 * 在前一个词的结束时间与下一个词的开始时间之间插值。对不上时退回整行均分。
 */
function boundaryTimes(line: Line, text: string, startMs: number, endMs: number): number[] {
    const textLength = text.length;
    const linear = () => linearTimes(textLength, startMs, endMs);
    const words: Word[] = line.words ?? [];
    if (!words.length) return linear();
    const times = new Array<number>(textLength + 1).fill(Number.NaN);
    let cursor = 0;
    let previous = startMs;
    for (const word of words) {
        const token = word.text ?? '';
        if (!token) continue;
        const at = text.indexOf(token, cursor);
        if (at < 0) return linear();
        const rawStart = Number.isFinite(word.startTime) ? word.startTime * 1000 : startMs;
        const rawEnd = Number.isFinite(word.endTime) ? word.endTime * 1000 : rawStart;
        const wordStart = clamp(rawStart, startMs, endMs);
        const wordEnd = clamp(Math.max(wordStart, rawEnd), wordStart, endMs);
        if (at > cursor) {
            const gap = at - cursor;
            for (let index = cursor; index <= at; index += 1) {
                times[index] = previous + (wordStart - previous) * ((index - cursor) / gap);
            }
        }
        for (let index = 0; index <= token.length; index += 1) {
            times[at + index] = wordStart + (wordEnd - wordStart) * (index / Math.max(1, token.length));
        }
        cursor = at + token.length;
        previous = wordEnd;
    }
    if (cursor < textLength) {
        const gap = textLength - cursor;
        for (let index = cursor; index <= textLength; index += 1) {
            times[index] = previous + (endMs - previous) * ((index - cursor) / gap);
        }
    }
    const fallback = linear();
    for (let index = 0; index <= textLength; index += 1) {
        if (!Number.isFinite(times[index])) times[index] = fallback[index];
    }
    return times;
}

/**
 * 用应用里的分词系统（用户保存的分词 > icu-folia 自动分词 > Intl.Segmenter）
 * 把当前歌词算成逐词时间轴，供原生 Live Update 通知按播放位置直接查表。
 */
export function buildLiveUpdateTimeline(trackKey: string, lyricRev: number, lines: readonly Line[]): string {
    const output: LiveUpdateLine[] = [];
    for (const line of lines) {
        const text = line.fullText ?? '';
        if (!text.trim()) continue;
        const lineStartMs = Math.max(0, Math.round(line.startTime * 1000));
        const lineEndMs = Math.max(lineStartMs + 1, Math.round(line.endTime * 1000));
        const boundaries = boundaryTimes(line, text, lineStartMs, lineEndMs);
        const parts = segmentLyricWords(line).filter(part => part.isWordLike && part.segment.trim().length > 0);
        const segments: LiveUpdateSegment[] = [];
        for (const part of parts) {
            const from = clamp(part.index, 0, text.length);
            const to = clamp(part.index + part.segment.length, from, text.length);
            if (to <= from) continue;
            const start = clamp(Math.round(boundaries[from]), lineStartMs, lineEndMs);
            let end = clamp(Math.round(boundaries[to]), lineStartMs, lineEndMs);
            if (end <= start) end = Math.min(lineEndMs, start + 1);
            if (end <= start) continue;
            segments.push({ t: part.segment, s: start, e: end });
        }
        if (!segments.length) {
            segments.push({ t: text, s: lineStartMs, e: lineEndMs });
        }
        output.push({ s: lineStartMs, e: lineEndMs, t: text, segs: segments });
    }
    return JSON.stringify({ trackKey, lyricRev, lines: output });
}

/**
 * 只在 Live Update 歌词通知开着时把时间轴推给原生；分词结果变化（换歌、歌词版本、
 * 保存自定义分词、过滤规则）都会自动重推。原生服务负责在后台高频查表并更新通知。
 */
export function useLiteLiveUpdate(
    trackKey: string | undefined,
    lyricRev: number,
    lines: readonly Line[],
    enabled: boolean,
): void {
    const payload = useMemo(
        () => (enabled ? buildLiveUpdateTimeline(trackKey ?? '', lyricRev, lines) : ''),
        [enabled, lyricRev, lines, trackKey],
    );
    useEffect(() => {
        if (!enabled || !payload) return;
        setLiveUpdateLyricsTimeline(payload);
    }, [enabled, payload]);
}

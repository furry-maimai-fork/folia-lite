import { parseFoliaLyricDocument } from '@/utils/lyrics/foliaLyricDocument';
import { applyEditedLyric as applyNativeEditedLyric } from '../bridge';

// FIA's document uses seconds and keeps estimated words on line-level lyrics. The native wire shape
// is the same clock; only send words when the editor actually marks the lyric as word-timed.
export function buildNativeEditedPayload(trackKey: string, documentText: string): string | null {
    const lyrics = parseFoliaLyricDocument(documentText);
    if (!lyrics || lyrics.lines.length === 0) return null;
    const lines = lyrics.lines.map(line => {
        const row: Record<string, unknown> = {
            s: line.startTime,
            e: line.endTime,
            t: line.fullText,
        };
        if (line.translation?.trim()) row.tr = line.translation;
        if (line.romanization?.trim()) row.ro = line.romanization;
        if (lyrics.isWordByWord !== false && line.words.length > 1) {
            row.w = line.words.map(word => ({ t: word.text, s: word.startTime, e: word.endTime }));
        }
        return row;
    });
    return JSON.stringify({
        trackKey,
        title: lyrics.title ?? '',
        artist: lyrics.artist ?? '',
        lines,
    });
}

export async function applyFiaLyric(trackKey: string, documentText: string): Promise<boolean> {
    if (!trackKey) return false;
    const payload = buildNativeEditedPayload(trackKey, documentText);
    if (!payload) return false;
    return applyNativeEditedLyric(trackKey, payload);
}

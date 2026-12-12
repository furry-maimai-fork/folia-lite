// src/lite/musicEnvelope.ts
// Lite's local implementation of the upstream music-envelope store. The
// private folia-major checkout used by some builds does not contain the
// analysis module yet; the native bridge still supplies the curves, so keep
// the same small API without pulling in separation/model dependencies.

export const MUSIC_ENVELOPE_KINDS = [
    'bass', 'vocals', 'other', 'energy',
    'bassSub', 'vocalAir', 'brightness', 'kick', 'snare', 'hat',
    'drums', 'vocalBody', 'harmony', 'pad',
    'vocalVoicing', 'vocalPitch', 'chordRoot', 'chordMinor',
] as const;

export type MusicEnvelopeKind = typeof MUSIC_ENVELOPE_KINDS[number];

export type MusicEnvelope = {
    fps: number;
    until?: number;
    refined?: number[];
    chromaMean?: Float32Array;
    bass: Float32Array;
} & Partial<Record<MusicEnvelopeKind, Float32Array>>;

const envelopes = new Map<string, MusicEnvelope>();

export type MusicEnvelopeChunk = {
    fps: number;
    fromSec: number;
    untilSec: number;
} & Partial<Record<MusicEnvelopeKind, Float32Array>>;

export function ingestMusicEnvelope(
    key: string,
    chunk: MusicEnvelopeChunk,
    options?: { refine?: boolean },
): void {
    const previous = envelopes.get(key);
    const next: MusicEnvelope = {
        ...(previous ?? {}),
        fps: chunk.fps,
        until: previous?.until ?? chunk.untilSec,
        bass: chunk.bass ?? previous?.bass ?? new Float32Array(0),
    };
    for (const kind of MUSIC_ENVELOPE_KINDS) {
        const values = chunk[kind];
        if (values) next[kind] = values;
    }
    if (options?.refine || !previous) envelopes.set(key, next);
}

export function getMusicEnvelope(key: string | null | undefined): MusicEnvelope | null {
    if (!key) return null;
    return envelopes.get(key) ?? null;
}

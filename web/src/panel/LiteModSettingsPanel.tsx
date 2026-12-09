import { useEffect, useRef } from 'react';
import { getLiteModValues, liteModFieldLabel, setLiteModValue, subscribeLiteModSettings, useLiteModValues, type LiteModSettingField } from '../app/liteModSettings';
import type { LiteModRegistration } from '../app/liteMods';

type Props = { registration: LiteModRegistration };

/** Minimal renderer for a mod's declared settings schema (number / boolean / select / text). */
export default function LiteModSettingsPanel({ registration }: Props) {
    const rawFields = registration.def.settings;
    const fields = Array.isArray(rawFields) ? rawFields as LiteModSettingField[] : [];
    const values = useLiteModValues(registration.mode, fields);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const customPanel = typeof registration.def.settingsPanel === 'function';
    const resetAll = () => fields.forEach(field => setLiteModValue(registration.mode, fields, field.key, field.defaultValue));
    useEffect(() => {
        const container = panelRef.current;
        if (!customPanel || !container) return undefined;
        container.replaceChildren();
        let dispose: void | (() => void);
        try {
        dispose = (registration.def.settingsPanel as (container: HTMLElement, ctx: unknown) => void | (() => void))(
            container,
            {
                settings: {
                    get: () => getLiteModValues(registration.mode, fields),
                    set: (key: string, value: unknown) => setLiteModValue(registration.mode, fields, key, value),
                    reset: () => fields.forEach(field => setLiteModValue(registration.mode, fields, field.key, field.defaultValue)),
                    onChange: (listener: () => void) => subscribeLiteModSettings(listener),
                },
                t: (key: string) => key,
                theme: {},
                isDaylight: false,
            },
        );
        } catch (error) {
            console.warn('[LiteMod] settingsPanel failed', error);
            container.textContent = '模组设置加载失败';
        }
        return () => { container.replaceChildren(); if (typeof dispose === 'function') dispose(); };
    }, [customPanel, registration.mode, fields.length]);
    if (customPanel) {
        return (
            <div className="mt-2 rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] px-3 py-2">
                {fields.length > 0 && (
                    <div className="mb-1 flex items-center justify-between">
                        <div className="text-[10px] text-[color:var(--st-t2)]">{registration.label} 设置</div>
                        <button type="button" onClick={resetAll} className="text-[10px] text-[color:var(--st-t3)] hover:text-[color:var(--st-t1)]">恢复默认</button>
                    </div>
                )}
                <div ref={panelRef} />
            </div>
        );
    }
    if (fields.length === 0) return null;
    return (
        <div className="mt-2 rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] px-3 py-2">
            <div className="mb-1 flex items-center justify-between gap-2">
                <div className="text-[10px] text-[color:var(--st-t2)]">{registration.label} 设置</div>
                <button type="button" onClick={resetAll} className="text-[10px] text-[color:var(--st-t3)] hover:text-[color:var(--st-t1)]">恢复默认</button>
            </div>
            {fields.map(field => {
                const value = values[field.key];
                const label = liteModFieldLabel(field.label, field.key);
                return (
                    <div key={field.key} className="flex items-center justify-between gap-2 py-1.5">
                        <div className="min-w-0 truncate text-[11px] text-[color:var(--st-t1)]">{label}</div>
                        {field.type === 'boolean' ? (
                            <button
                                type="button"
                                aria-pressed={Boolean(value)}
                                onClick={() => setLiteModValue(registration.mode, fields, field.key, !value)}
                                className={`h-5 w-9 shrink-0 rounded-full ${value ? 'bg-[var(--st-accent)]' : 'bg-[var(--st-track)]'}`}
                            >
                                <span className={`block h-3.5 w-3.5 rounded-full bg-[var(--st-knob)] transition-transform ${value ? 'translate-x-[18px]' : 'translate-x-[3px]'}`} />
                            </button>
                        ) : field.type === 'number' ? (
                            <input
                                type="range"
                                min={field.min ?? 0}
                                max={field.max ?? 1}
                                step={field.step ?? 0.01}
                                value={Number(value) || 0}
                                onChange={event => setLiteModValue(registration.mode, fields, field.key, Number(event.target.value))}
                                className="w-[130px] shrink-0 accent-[var(--st-accent)]"
                            />
                        ) : field.options?.length ? (
                            <select
                                value={String(value ?? '')}
                                onChange={event => setLiteModValue(registration.mode, fields, field.key, event.target.value)}
                                className="max-w-[150px] shrink-0 rounded-md bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)]"
                            >
                                {field.options.map(option => (
                                    <option key={String(option.value)} value={String(option.value)}>
                                        {liteModFieldLabel(option.label, String(option.value))}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            <input
                                value={String(value ?? '')}
                                onChange={event => setLiteModValue(registration.mode, fields, field.key, event.target.value)}
                                className="w-[150px] shrink-0 rounded-md bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t1)]"
                            />
                        )}
                    </div>
                );
            })}
        </div>
    );
}

import React, { useId } from 'react';
import { Check } from 'lucide-react';

// src/panel/LiteCheckRow.tsx
//
// 设置页里的方形勾选行（多端同步的开关、性能与歌词的「限帧」共用）：
// 沿用设置 kit 里 Chips 的勾选视觉（16px 方框 + 勾，选中填主题色 --st-accent），
// 整行可点，role=checkbox / aria-checked，保留 PanelRow 的 role=group + aria-labelledby，
// 这样设置搜索的行定位仍然有效。pending 时只做轻提示，仍可再次点击改目标值。

export type LiteCheckRowProps = {
    label: React.ReactNode;
    hint?: React.ReactNode;
    checked: boolean;
    pending?: boolean;
    disabled?: boolean;
    onChange: (next: boolean) => void;
    /** 测试/自动化定位用（写到 data-lite-check）。 */
    checkKey?: string;
};

export default function LiteCheckRow({ label, hint, checked, pending = false, disabled = false, onChange, checkKey }: LiteCheckRowProps) {
    const labelId = useId();
    return (
        <div role="group" aria-labelledby={labelId} className="flex min-h-11 items-center px-1 py-1">
            <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                aria-labelledby={labelId}
                aria-busy={pending || undefined}
                disabled={disabled}
                data-lite-check={checkKey}
                onClick={() => onChange(!checked)}
                className={`st-focus-inside group flex min-h-10 w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors ${disabled ? 'cursor-not-allowed opacity-45' : 'hover:bg-[var(--st-fill)] active:bg-[var(--st-fill2)]'}`}
            >
                <span className="min-w-0 flex-1">
                    <span id={labelId} className="block text-sm leading-5 text-[color:var(--st-t1)]">{label}</span>
                    {hint && <span className="mt-0.5 block text-xs leading-4 text-[color:var(--st-t3)]">{hint}</span>}
                </span>
                <span className="grid h-10 w-10 shrink-0 place-items-center">
                    <span
                        className={`st-t-fast grid h-[18px] w-[18px] place-items-center rounded-[5px] transition-[background-color,box-shadow] ${checked ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]' : 'bg-transparent shadow-[inset_0_0_0_1.5px_var(--st-t3)] group-hover:shadow-[inset_0_0_0_1.5px_var(--st-t2)]'}${pending ? ' opacity-70' : ''}`}
                    >
                        <Check size={13} strokeWidth={3} className={`st-t-move transition-[opacity,scale] ${checked ? '' : 'scale-50 opacity-0'}`} />
                    </span>
                </span>
            </button>
        </div>
    );
}

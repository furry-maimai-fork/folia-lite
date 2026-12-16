import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Activity, FileAudio, Mic, Radio, RefreshCw, Shuffle, X } from 'lucide-react';
import {
    pickSpectrumAudio,
    setSpectrumSettings,
    useSpectrumSettings,
    type SpectrumSource,
} from '../app/spectrum';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt } from '../i18n/liteT';
// src/panel/LiteSpectrumSettings.tsx
// 频谱设置：开关 + 四种来源（音频文件 / 麦克风 / 系统音频 / 内置模拟）。

export default function LiteSpectrumSettings({ onClose }: { onClose: () => void }) {
    const { closing, close } = useLiteOverlayClose(onClose);
    useAndroidBack(true, close);
    const { settings, state, message, linked } = useSpectrumSettings();
    const sources: Array<{ value: SpectrumSource; label: string; icon: typeof Activity }> = [
        { value: 'file', label: lt("auto.1ccf2e3ef0", "音频文件"), icon: FileAudio },
        { value: 'mic', label: lt("auto.bbefc72e6f", "麦克风"), icon: Mic },
        { value: 'system', label: lt("auto.d77225a504", "系统音频"), icon: Radio },
        { value: 'random', label: lt("auto.d8f1d6b3a0", "内置模拟"), icon: Shuffle },
    ];

    const choose = (source: SpectrumSource) => {
        setSpectrumSettings({ source, enabled: true });
        if (source === 'file') pickSpectrumAudio();
    };
    const gainFill = Math.min(100, Math.max(0, ((settings.gain - 0.5) / 2.5) * 100));

    return createPortal(
        <div className={`lite-overlay fixed inset-0 z-[320] flex items-center justify-center bg-black/60 p-4${closing ? ' lite-overlay-out' : ''}`} onClick={close}>
            <div
                className="lite-ui-zoom w-full max-w-[460px] overflow-hidden rounded-2xl border border-white/10 bg-[#17171a] text-white shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
                    <Activity size={16} className="text-white/70" />
                    <div className="flex-1 text-[14px] font-semibold">{lt("auto.75c6d62b5d", "频谱")}</div>
                    <button type="button" aria-label={lt("auto.6c14bd7f6f", "关闭")} onClick={close} className="rounded-lg p-1.5 text-white/50 hover:bg-white/10 hover:text-white">
                        <X size={16} />
                    </button>
                </div>
                <div className="space-y-3 px-4 py-4 text-[12px]">
                    {linked && (
                        <div className="rounded-lg border border-emerald-400/25 bg-emerald-400/10 px-3 py-2 text-[11px] leading-relaxed text-emerald-200/90">{lt("auto.61ac65caef", "已连上 Folia，频谱改用实时音频，本地音频已暂停")}</div>
                    )}

                    <div className="flex items-center justify-between">
                        <div>
                            <div className="text-white/85">{lt("auto.7e0a1903b2", "启用频谱")}</div>
                            <div className="mt-0.5 text-[11px] text-white/45">{lt("auto.7f3ebc2698", "关掉后，模组和内置样式拿到的频谱值都是 0")}</div>
                        </div>
                        <button
                            type="button"
                            role="switch"
                            aria-checked={settings.enabled}
                            onClick={() => setSpectrumSettings({ enabled: !settings.enabled })}
                            className={`relative h-6 w-11 rounded-full transition-colors ${settings.enabled ? 'bg-[var(--text-accent)]' : 'bg-white/15'}`}
                        >
                            <span
                                className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${settings.enabled ? 'left-[22px]' : 'left-0.5'}`}
                            />
                        </button>
                    </div>

                    <div>
                        <div className="mb-2 text-[11px] text-white/45">
                            {linked ? lt("auto.8d005743dd", "音源（联动时走 Folia，本地先暂停）") : lt("auto.dae2e94cda", "音源（随便挑一种）")}
                        </div>
                        <div className={`grid grid-cols-2 gap-2 ${linked ? 'pointer-events-none opacity-40' : ''}`}>
                            {sources.map(item => {
                                const Icon = item.icon;
                                const active = settings.source === item.value;
                                return (
                                    <button
                                        key={item.value}
                                        type="button"
                                        onClick={() => choose(item.value)}
                                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-[12px] transition-colors ${
                                            active
                                                ? 'border-[var(--text-accent)] bg-[var(--text-accent)]/15 text-white'
                                                : 'border-white/10 bg-white/5 text-white/70 hover:bg-white/10'
                                        }`}
                                    >
                                        <Icon size={14} />
                                        {item.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {settings.source === 'file' && (
                        <div className="rounded-xl bg-white/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="truncate text-white/80">{settings.fileName || lt('settings.spectrum.noFile', '还没有选择音频文件')}</div>
                                    <div className="mt-0.5 text-[10px] text-white/40">{lt("auto.c50f5661d9", "音频只做本地分析，不会外放")}</div>
                                </div>
                                <button type="button" onClick={() => pickSpectrumAudio()} className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] text-white/85">{lt("auto.21a6f5a8d9", "选文件")}</button>
                            </div>
                        </div>
                    )}

                    {settings.source === 'mic' && (
                        <div className="rounded-xl bg-white/5 p-3 text-[11px] text-white/55">{lt("auto.82b7aa3636", "第一次用要授权麦克风，部分手机外放时可能有回声")}</div>
                    )}

                    {settings.source === 'system' && (
                        <div className="rounded-xl bg-white/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                                <div className="text-[11px] text-white/55">{lt("auto.7d75e4fa6d", "需要录屏/投屏授权，只抓取其他应用允许录制的声音")}</div>
                                <button
                                    type="button"
                                    onClick={() => { setSpectrumSettings({ source: 'system', enabled: true }); }}
                                    className="flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] text-white/85"
                                >
                                    <RefreshCw size={12} />{lt("auto.203ccc8c45", "重新授权")}</button>
                            </div>
                        </div>
                    )}

                    <div>
                        <div className="mb-2 flex items-center justify-between text-[11px] text-white/55">
                            <span>{lt("auto.b8793a3e9f", "频谱增益")}</span>
                            <span className="font-mono text-white/80">×{settings.gain.toFixed(2)}</span>
                        </div>
                        <input
                            type="range"
                            aria-label={lt("auto.b8793a3e9f", "频谱增益")}
                            min={0.5}
                            max={3}
                            step={0.05}
                            value={settings.gain}
                            onChange={event => setSpectrumSettings({ gain: Number(event.target.value) })}
                            className="lite-spectrum-gain w-full cursor-pointer"
                            style={{ '--lite-gain-fill': `${gainFill}%` } as CSSProperties}
                        />
                        <div className="mt-1 flex justify-between text-[10px] text-white/35">
                            <span>×0.5</span>
                            <span>×3</span>
                        </div>
                    </div>

                    <div className="rounded-lg bg-white/5 px-3 py-2 text-[11px] text-white/55">{lt("auto.bf0ac89783", "状态：")}{state === 'running' ? (message || lt('settings.spectrum.running', '运行中')) : state === 'error' ? message : state === 'starting' ? (message || lt('settings.spectrum.starting', '启动中…')) : lt("auto.75dddf524e", "已停用")}
                    </div>
                </div>
            </div>
        </div>,
        document.querySelector('.lite-app') ?? document.body,
    );
}

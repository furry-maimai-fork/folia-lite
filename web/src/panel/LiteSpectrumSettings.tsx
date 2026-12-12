import { createPortal } from 'react-dom';
import { Activity, FileAudio, Mic, Radio, RefreshCw, Shuffle, X } from 'lucide-react';
import {
    pickSpectrumAudio,
    setSpectrumSettings,
    useSpectrumSettings,
    type SpectrumSource,
} from '../app/spectrum';
import { useAndroidBack } from '../app/androidBack';

// src/panel/LiteSpectrumSettings.tsx
// 频谱设置：开关 + 四种来源（音频文件 / 麦克风 / 系统音频 / 内置模拟）。

const SOURCES: Array<{ value: SpectrumSource; label: string; icon: typeof Activity }> = [
    { value: 'file', label: '音频文件', icon: FileAudio },
    { value: 'mic', label: '麦克风', icon: Mic },
    { value: 'system', label: '系统音频', icon: Radio },
    { value: 'random', label: '内置模拟', icon: Shuffle },
];

export default function LiteSpectrumSettings({ onClose }: { onClose: () => void }) {
    useAndroidBack(true, onClose);
    const { settings, state, message, linked } = useSpectrumSettings();

    const choose = (source: SpectrumSource) => {
        setSpectrumSettings({ source, enabled: true });
        if (source === 'file') pickSpectrumAudio();
    };

    return createPortal(
        <div className="fixed inset-0 z-[320] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div
                className="lite-ui-zoom w-full max-w-[460px] overflow-hidden rounded-2xl border border-white/10 bg-[#17171a] text-white shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
                    <Activity size={16} className="text-white/70" />
                    <div className="flex-1 text-[14px] font-semibold">频谱</div>
                    <button type="button" aria-label="关闭" onClick={onClose} className="rounded-lg p-1.5 text-white/50 hover:bg-white/10 hover:text-white">
                        <X size={16} />
                    </button>
                </div>
                <div className="space-y-3 px-4 py-4 text-[12px]">
                    {linked && (
                        <div className="rounded-lg border border-emerald-400/25 bg-emerald-400/10 px-3 py-2 text-[11px] leading-relaxed text-emerald-200/90">
                            已连接 Folia，频谱正在读取实时音频（12 段）。此时本地的音频文件 / 麦克风 / 模拟源都已暂停，断开联动后自动恢复。
                        </div>
                    )}

                    <div className="flex items-center justify-between">
                        <div>
                            <div className="text-white/85">启用频谱</div>
                            <div className="mt-0.5 text-[11px] text-white/45">关闭后模组和内置样式读到的频谱为 0</div>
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
                            {linked ? '来源（联动时由 Folia 提供，本地源暂停）' : '来源（任选一种）'}
                        </div>
                        <div className={`grid grid-cols-2 gap-2 ${linked ? 'pointer-events-none opacity-40' : ''}`}>
                            {SOURCES.map(item => {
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
                                    <div className="truncate text-white/80">{settings.fileName || '还没有选择音频文件'}</div>
                                    <div className="mt-0.5 text-[10px] text-white/40">音频只用于分析，不会外放</div>
                                </div>
                                <button type="button" onClick={() => pickSpectrumAudio()} className="shrink-0 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] text-white/85">
                                    选择文件
                                </button>
                            </div>
                        </div>
                    )}

                    {settings.source === 'mic' && (
                        <div className="rounded-xl bg-white/5 p-3 text-[11px] text-white/55">
                            首次使用会请求录音权限。部分设备上麦克风与扬声器同时工作可能产生回声。
                        </div>
                    )}

                    {settings.source === 'system' && (
                        <div className="rounded-xl bg-white/5 p-3">
                            <div className="flex items-center justify-between gap-2">
                                <div className="text-[11px] text-white/55">
                                    需要系统投屏授权。只捕获其他应用且允许被捕获的媒体音频；本应用自己播放的声音不会出现在这里。
                                </div>
                                <button
                                    type="button"
                                    onClick={() => { setSpectrumSettings({ source: 'system', enabled: true }); }}
                                    className="flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 text-[11px] text-white/85"
                                >
                                    <RefreshCw size={12} /> 重新授权
                                </button>
                            </div>
                        </div>
                    )}

                    <div>
                        <div className="mb-2 flex items-center justify-between text-[11px] text-white/55">
                            <span>频谱增益</span>
                            <span className="font-mono text-white/80">×{settings.gain.toFixed(2)}</span>
                        </div>
                        <input
                            type="range"
                            min={0.5}
                            max={3}
                            step={0.05}
                            value={settings.gain}
                            onChange={event => setSpectrumSettings({ gain: Number(event.target.value) })}
                            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-[var(--text-accent)]"
                        />
                        <div className="mt-1 flex justify-between text-[10px] text-white/35">
                            <span>×0.5</span>
                            <span>×3</span>
                        </div>
                    </div>

                    <div className="rounded-lg bg-white/5 px-3 py-2 text-[11px] text-white/55">
                        状态：{state === 'running' ? (message || '运行中') : state === 'error' ? message : state === 'starting' ? (message || '启动中…') : '已停止'}
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
}

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Database, Gauge, Loader2, Settings2, Sparkles, Wand2, X } from 'lucide-react';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { Toggle } from '@/components/modal/settings/kit/Toggle';
import { Segmented } from '@/components/modal/settings/kit';
import type { LiteThemeController } from '../app/useLiteTheme';
import type { LiteModel } from '../app/useLiteModel';
import type { ThemeGenerationSource } from '@/services/themePreferences';
import { aiSettings, setAiSettings, setAiLyricMatch, aiCloudPingNative } from '../bridge';
import { CLOUD_CACHE_TOGGLE_KEY, isCloudCacheEnabled } from '../app/useLiteTheme';

type Props = {
    controller: LiteThemeController;
    model: LiteModel;
};

// 播放页面板的 AI 页：AI 主题编辑器入口、主题缓存、自动切换/生成设置。
export default function LiteAiTab({ controller, model }: Props) {
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [cloudEnabled, setCloudEnabled] = useState(isCloudCacheEnabled);
    const [pingBusy, setPingBusy] = useState(false);
    const [pingText, setPingText] = useState('');

    /* 云缓存开关：写 localStorage，useLiteTheme 每次查询前读一次，关掉就完全不碰网络。 */
    const changeCloudEnabled = (value: boolean) => {
        setCloudEnabled(value);
        try {
            window.localStorage.setItem(CLOUD_CACHE_TOGGLE_KEY, value ? '1' : '0');
        } catch {
            // ignore
        }
    };

    const runPing = async () => {
        setPingBusy(true);
        setPingText('');
        const result = await aiCloudPingNative();
        setPingBusy(false);
        setPingText(result.ok ? `${result.ms} ms` : '连不上（超时或被拦）');
    };
    const [aiLyricEnabled, setAiLyricEnabled] = useState(Boolean(model.state.aiLyricMatchEnabled));
    const [aiLyricPackages, setAiLyricPackages] = useState<string[]>(() => {
        try {
            const parsed = JSON.parse(model.state.aiLyricPackages ?? '[]');
            return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
        } catch {
            return [];
        }
    });
    useEffect(() => {
        setAiLyricEnabled(Boolean(model.state.aiLyricMatchEnabled));
        try {
            const parsed = JSON.parse(model.state.aiLyricPackages ?? '[]');
            if (Array.isArray(parsed)) {
                setAiLyricPackages(parsed.filter((item): item is string => typeof item === 'string'));
            }
        } catch {
            // keep current
        }
    }, [model.state.aiLyricMatchEnabled, model.state.aiLyricPackages]);
    const sourceOptions = [
        { value: 'ai', label: 'AI 主题' },
        { value: 'cover', label: '封面取色' },
    ];
    const apps = model.state.knownMusicApps ?? [];
    const applyAiLyric = (enabled: boolean, packages: string[]) => {
        setAiLyricEnabled(enabled);
        setAiLyricPackages(packages);
        setAiLyricMatch(enabled, packages);
    };

    return (
        <div className="px-1 pb-3">
            <div className="mb-3 rounded-2xl border border-[var(--st-line)] bg-[var(--st-fill)] px-4 py-4">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[color:var(--st-t1)]">
                    <Sparkles size={15} />
                    AI 主题
                </div>
                <div className="mt-1 text-[11px] leading-5 text-[color:var(--st-t2)]">
                    打开主题乐园：亮暗两套配色、名称与描述、关键词色都能直接改；AI 页可以复制提示词、把返回的 JSON 粘回来。
                    主题按歌曲缓存，悬浮窗共用同一份缓存。
                </div>
                <button
                    type="button"
                    onClick={controller.openEditor}
                    className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--st-accent)] text-[13px] font-medium text-[color:var(--st-on-accent)] active:scale-[0.99]"
                >
                    <Wand2 size={15} />
                    打开主题乐园
                </button>
                <div className="mt-2 flex gap-2">
                    <button
                        type="button"
                        disabled={controller.generating}
                        onClick={() => void controller.generateTheme()}
                        className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--st-fill2)] text-[12px] text-[color:var(--st-t1)] disabled:opacity-50"
                    >
                        {controller.generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                        {controller.generating ? '生成中…' : '用 AI 生成主题'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        aria-label="AI 请求设置"
                        className="flex h-9 w-10 items-center justify-center rounded-xl bg-[var(--st-fill2)] text-[color:var(--st-t2)]"
                    >
                        <Settings2 size={15} />
                    </button>
                </div>
                {controller.aiError && (
                    <div className="mt-2 rounded-lg bg-red-500/15 px-2.5 py-2 text-[10px] leading-4 text-red-300">
                        {controller.aiError}
                    </div>
                )}
            </div>

            <div className="mb-3 rounded-2xl border border-[var(--st-line)] bg-[var(--st-fill)] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[color:var(--st-t1)]">AI 歌词匹配</div>
                        <div className="mt-0.5 text-[10px] leading-4 text-[color:var(--st-t2)]">
                            只对勾选的媒体/视频平台生效；AI 会清洗标题并挑选歌词。
                        </div>
                    </div>
                    <Toggle
                        checked={aiLyricEnabled}
                        onChange={value => applyAiLyric(value, aiLyricPackages)}
                    />
                </div>
                {aiLyricEnabled && (
                    <div className="mt-3 border-t border-[var(--st-line)] pt-2">
                        <div className="mb-1.5 text-[10px] text-[color:var(--st-t2)]">生效平台（通知来源）</div>
                        {apps.length === 0 ? (
                            <div className="text-[10px] text-[color:var(--st-t3)]">还没有记录到媒体应用，先播放一次。</div>
                        ) : (
                            <div className="flex flex-wrap gap-1.5">
                                {apps.map(app => {
                                    const selected = aiLyricPackages.includes(app.package);
                                    return (
                                        <button
                                            key={app.package}
                                            type="button"
                                            onClick={() => {
                                                const next = selected
                                                    ? aiLyricPackages.filter(pkg => pkg !== app.package)
                                                    : [...aiLyricPackages, app.package];
                                                applyAiLyric(true, next);
                                            }}
                                            className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                                                selected
                                                    ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'
                                                    : 'bg-[var(--st-fill2)] text-[color:var(--st-t2)]'
                                            }`}
                                        >
                                            {app.label || app.package}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>

            <div className="mb-3 rounded-2xl border border-[var(--st-line)] bg-[var(--st-fill)] px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[color:var(--st-t1)]">云缓存</div>
                        <div className="mt-0.5 text-[10px] leading-4 text-[color:var(--st-t2)]">
                            生成前先查云端（api.folia-ce.cn）：别人生成过就直接用，没填密钥也照样生效。
                        </div>
                    </div>
                    <Toggle checked={cloudEnabled} onChange={changeCloudEnabled} />
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--st-line)] pt-2">
                    <div className="text-[10px] text-[color:var(--st-t2)]">
                        延迟检测{pingText ? `：${pingText}` : '（一次云端往返）'}
                    </div>
                    <button
                        type="button"
                        disabled={pingBusy || !cloudEnabled}
                        onClick={() => void runPing()}
                        className="flex h-8 items-center gap-1.5 rounded-lg bg-[var(--st-fill2)] px-3 text-[11px] text-[color:var(--st-t2)] disabled:opacity-50"
                    >
                        {pingBusy ? <Loader2 size={13} className="animate-spin" /> : <Gauge size={13} />}
                        {pingBusy ? '检测中…' : '检测'}
                    </button>
                </div>
            </div>

            <GroupLine />
            <PanelRow
                label="当前主题"                hint={controller.hasTheme ? controller.cachedName || '已应用' : '暂无主题，沿用上次缓存 / 默认主题'}
            >
                <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--st-t2)]">
                    <Database size={13} />
                    {controller.hasTheme ? '已缓存' : '无'}
                </div>
            </PanelRow>
            <PanelRow label="自动切换主题" hint="切歌时优先恢复这首歌的 AI 主题缓存">
                <Toggle checked={controller.autoSwitchEnabled} onChange={controller.changeAutoSwitch} />
            </PanelRow>
            <PanelRow label="自动生成主题" hint="需要原版 AI 服务；当前先保留设置与缓存链路">
                <Toggle checked={controller.autoGenerateEnabled} onChange={controller.changeAutoGenerate} />
            </PanelRow>
            <PanelRow label="生成来源" hint="自动生成时使用的主题来源">
                <Segmented
                    value={controller.generationSource}
                    options={sourceOptions}
                    onChange={value => controller.changeGenerationSource(value as ThemeGenerationSource)}
                />
            </PanelRow>
            <div className="mt-2 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">
                主题缓存会写入本机缓存；悬浮窗没有主题时读取最后一次缓存，不会退回默认色造成主界面和悬浮窗不一致。
            </div>
            {settingsOpen && <AiSettingsModal onClose={() => setSettingsOpen(false)} />}
        </div>
    );
}

function AiSettingsModal({ onClose }: { onClose: () => void }) {
    const initial = aiSettings();
    const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? 'https://api.openai.com/v1');
    const [model, setModel] = useState(initial?.model ?? 'gpt-4o-mini');
    const [apiKey, setApiKey] = useState('');
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        setSaved(false);
    }, [baseUrl, model, apiKey]);

    return createPortal(
        <div className="fixed inset-0 z-[250] flex items-center justify-center bg-black/55 px-5" onClick={onClose}>
            <div
                className="w-full max-w-[360px] rounded-2xl border border-white/10 bg-[#17171a] p-5 text-white shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-center justify-between">
                    <div className="text-[15px] font-semibold">AI 请求设置</div>
                    <button type="button" aria-label="关闭" onClick={onClose} className="rounded-lg p-1 text-white/45 hover:bg-white/10">
                        <X size={16} />
                    </button>
                </div>
                <label className="mt-4 block text-[11px] text-white/55">
                    Base URL（OpenAI 兼容）
                    <input
                        value={baseUrl}
                        onChange={event => setBaseUrl(event.target.value)}
                        placeholder="https://api.openai.com/v1"
                        className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-[12px] text-white outline-none focus:border-white/30"
                    />
                </label>
                <label className="mt-3 block text-[11px] text-white/55">
                    模型
                    <input
                        value={model}
                        onChange={event => setModel(event.target.value)}
                        placeholder="gpt-4o-mini"
                        className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-[12px] text-white outline-none focus:border-white/30"
                    />
                </label>
                <label className="mt-3 block text-[11px] text-white/55">
                    API Key {initial?.hasKey ? '（留空则保留已保存的 Key）' : ''}
                    <input
                        value={apiKey}
                        onChange={event => setApiKey(event.target.value)}
                        type="password"
                        autoComplete="off"
                        placeholder={initial?.hasKey ? '••••••••' : 'sk-...'}
                        className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-[12px] text-white outline-none focus:border-white/30"
                    />
                </label>
                <button
                    type="button"
                    onClick={() => {
                        setAiSettings(baseUrl, apiKey, model);
                        setSaved(true);
                        onClose();
                    }}
                    className="mt-4 h-10 w-full rounded-xl bg-white text-[13px] font-medium text-black"
                >
                    保存请求设置
                </button>
                {saved && <div className="mt-2 text-center text-[10px] text-emerald-300">已保存</div>}
                <p className="mt-3 text-[10px] leading-4 text-white/35">
                    请求由 Kotlin 原生发出，同一 prompt 在请求中或已完成时不会重复发送。
                </p>
            </div>
        </div>,
        document.body,
    );
}

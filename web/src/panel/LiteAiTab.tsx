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
import { useLiteOverlayClose } from './useLiteOverlayClose';
import { LiteAiLyricWarning, acknowledgeAiLyricWarning } from '../app/LiteAiLyricWarning';

import { lt } from '../i18n/liteT';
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
    // 每次打开面板/改完设置都从原生读一次，避免「填过但界面不知道」。
    const [hasKey, setHasKey] = useState(() => aiSettings()?.hasKey === true);
    useEffect(() => {
        setHasKey(aiSettings()?.hasKey === true);
    }, [settingsOpen]);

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
        setPingText(result.ok ? `${result.ms} ms` : lt("auto.77948ab816", "连不上（超时或被拦住了）"));
    };
    const [aiLyricEnabled, setAiLyricEnabled] = useState(Boolean(model.state.aiLyricMatchEnabled));
    const [aiWarningOpen, setAiWarningOpen] = useState(false);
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
        { value: 'ai', label: lt("auto.cf2ef064bd", "AI 主题") },
        { value: 'cover', label: lt("auto.592202ca11", "按封面取色") },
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
                    <Sparkles size={15} />{lt("auto.cf2ef064bd", "AI 主题")}</div>
                <div className="mt-1 text-[11px] leading-5 text-[color:var(--st-t2)]">{lt("auto.a267bb6f4f", "主题乐园能改配色、名称和关键词颜色；AI 页能复制提示词、再贴回 JSON")}</div>
                <button
                    type="button"
                    onClick={controller.openEditor}
                    className="mt-3 flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[var(--st-accent)] text-[13px] font-medium text-[color:var(--st-on-accent)] active:scale-[0.99]"
                >
                    <Wand2 size={15} />{lt("auto.8e4883d644", "打开主题乐园")}</button>
                <div className="mt-2 flex gap-2">
                    <button
                        type="button"
                        disabled={controller.generating}
                        onClick={() => void controller.generateTheme()}
                        className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--st-fill2)] text-[12px] text-[color:var(--st-t1)] disabled:opacity-50"
                    >
                        {controller.generating ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                        {controller.generating ? lt("auto.3a98deb05d", "正在生成…") : lt("auto.cce21adc16", "用 AI 生成主题")}
                    </button>
                    <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        aria-label={lt("auto.9b372a2f5c", "AI 请求设置")}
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
                        <div className="text-[13px] font-semibold text-[color:var(--st-t1)]">{lt("auto.143903b881", "AI 搜歌词")}</div>
                        <div className="mt-0.5 text-[10px] leading-4 text-[color:var(--st-t2)]">{lt("auto.ab237aefd7", "只对勾上的平台生效，AI 会先清理歌名再挑歌词")}</div>
                    </div>
                    <Toggle
                        checked={aiLyricEnabled}
                        onChange={value => {
                            if (value) {
                                setAiWarningOpen(true);
                                return;
                            }
                            applyAiLyric(false, aiLyricPackages);
                        }}
                    />
                </div>
                {aiLyricEnabled && (
                    <div className="mt-3 border-t border-[var(--st-line)] pt-2">
                        <div className="mb-1.5 text-[10px] text-[color:var(--st-t2)]">{lt("auto.1f67852396", "生效平台")}</div>
                        {apps.length === 0 ? (
                            <div className="text-[10px] text-[color:var(--st-t3)]">{lt("auto.8782ddfee6", "还没检测到音乐 App，先放首歌试试")}</div>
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
                        <div className="text-[13px] font-semibold text-[color:var(--st-t1)]">{lt("auto.eec8625aee", "云缓存")}</div>
                        <div className="mt-0.5 text-[10px] leading-4 text-[color:var(--st-t2)]">{lt("auto.34f260df0a", "先查云端缓存；别人生成过就直接用，不填密钥也能用")}</div>
                    </div>
                    <Toggle checked={cloudEnabled} onChange={changeCloudEnabled} />
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--st-line)] pt-2">
                    <div className="text-[10px] text-[color:var(--st-t2)]">{lt("auto.06fa982ca5", "测延迟")}{pingText ? `：${pingText}` : lt("auto.b37a56a93d", "（走一次云端）")}
                    </div>
                    <button
                        type="button"
                        disabled={pingBusy || !cloudEnabled}
                        onClick={() => void runPing()}
                        className="flex h-8 items-center gap-1.5 rounded-lg bg-[var(--st-fill2)] px-3 text-[11px] text-[color:var(--st-t2)] disabled:opacity-50"
                    >
                        {pingBusy ? <Loader2 size={13} className="animate-spin" /> : <Gauge size={13} />}
                        {pingBusy ? lt("auto.f2f55d7401", "正在检测…") : lt("auto.b3ff0c7392", "检测")}
                    </button>
                </div>
            </div>

            <GroupLine />
            {/* 密钥状态：之前只在生成失败时才提「没填密钥」，用户明明填过也看不出到底存没存进去。 */}
            <PanelRow
                label={lt("auto.4b09e00091", "AI 密钥")}
                hint={hasKey ? lt("auto.545ec6a112", "已保存，以后生成主题会用这个配置") : lt("auto.f4b1eae255", "还没填；云端没命中时没法现算")}
            >
                <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]">
                        {hasKey ? lt("auto.cdfab96f75", "已保存") : lt("auto.287a1d1034", "还没填")}
                    </span>
                    <button
                        type="button"
                        onClick={() => setSettingsOpen(true)}
                        className="rounded-lg bg-[var(--st-fill2)] px-2 py-1 text-[10px] text-[color:var(--st-t2)]"
                    >
                        {hasKey ? lt("auto.c9c77517fe", "改一下") : lt("auto.a2272f4d48", "去填")}
                    </button>
                </div>
            </PanelRow>
            <PanelRow
                label={lt("auto.c3b14cfbae", "当前主题")}                hint={controller.hasTheme ? controller.cachedName || '已应用' : lt("auto.e0ab802e10", "还没有主题，先用上次缓存或默认主题")}
            >
                <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--st-t2)]">
                    <Database size={13} />
                    {controller.hasTheme ? lt("auto.d59b2c34aa", "已缓存") : lt("auto.72077749f7", "无")}
                </div>
            </PanelRow>
            <PanelRow label={lt("auto.f073390a24", "自动换主题")} hint={lt("auto.2619695cd1", "切歌时优先用这首歌上次缓存的 AI 主题")}>
                <Toggle checked={controller.autoSwitchEnabled} onChange={controller.changeAutoSwitch} />
            </PanelRow>
            <PanelRow label={lt("auto.288a487ad2", "自动生成主题")} hint={lt("auto.258fe030b6", "需要先配置 AI 服务")}>
                <Toggle checked={controller.autoGenerateEnabled} onChange={controller.changeAutoGenerate} />
            </PanelRow>
            <PanelRow label={lt("auto.12ad86925c", "来源")} hint={lt("auto.66e5449417", "自动生成主题时用哪个来源")}>
                <Segmented
                    value={controller.generationSource}
                    options={sourceOptions}
                    onChange={value => controller.changeGenerationSource(value as ThemeGenerationSource)}
                />
            </PanelRow>
            <div className="mt-2 rounded-xl bg-[var(--st-fill)] px-3 py-2 text-[10px] leading-4 text-[color:var(--st-t2)]">{lt("auto.8d0a67227f", "主题会缓存在本机，悬浮窗没主题时就用上次的缓存")}</div>
            {settingsOpen && <AiSettingsModal onClose={() => setSettingsOpen(false)} />}
            {aiWarningOpen && (
                <LiteAiLyricWarning
                    mode="enable"
                    onCancel={() => setAiWarningOpen(false)}
                    onConfirm={() => {
                        acknowledgeAiLyricWarning();
                        setAiWarningOpen(false);
                        applyAiLyric(true, aiLyricPackages);
                    }}
                />
            )}
        </div>
    );
}

function AiSettingsModal({ onClose }: { onClose: () => void }) {
    const { closing, close } = useLiteOverlayClose(onClose);
    const initial = aiSettings();
    const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? 'https://api.openai.com/v1');
    const [model, setModel] = useState(initial?.model ?? 'gpt-4o-mini');
    const [apiKey, setApiKey] = useState('');
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        setSaved(false);
    }, [baseUrl, model, apiKey]);

    return createPortal(
        <div className={`lite-overlay fixed inset-0 z-[250] flex items-center justify-center bg-black/55 px-5${closing ? ' lite-overlay-out' : ''}`} onClick={close}>
            <div
                className="w-full max-w-[360px] rounded-2xl border border-white/10 bg-[#17171a] p-5 text-white shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-center justify-between">
                    <div className="text-[15px] font-semibold">{lt("auto.9b372a2f5c", "AI 请求设置")}</div>
                    <button type="button" aria-label={lt("auto.6c14bd7f6f", "关闭")} onClick={close} className="rounded-lg p-1 text-white/45 hover:bg-white/10">
                        <X size={16} />
                    </button>
                </div>
                <label className="mt-4 block text-[11px] text-white/55">{lt("auto.a01993ff68", "Base URL（兼容 OpenAI）")}<input
                        value={baseUrl}
                        onChange={event => setBaseUrl(event.target.value)}
                        placeholder="https://api.openai.com/v1"
                        className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-[12px] text-white outline-none focus:border-white/30"
                    />
                </label>
                <label className="mt-3 block text-[11px] text-white/55">{lt("auto.98fd0cbd9c", "模型")}<input
                        value={model}
                        onChange={event => setModel(event.target.value)}
                        placeholder="gpt-4o-mini"
                        className="mt-1.5 h-10 w-full rounded-xl border border-white/10 bg-black/30 px-3 text-[12px] text-white outline-none focus:border-white/30"
                    />
                </label>
                <label className="mt-3 block text-[11px] text-white/55">
                    API Key {initial?.hasKey ? lt("auto.888cf50b3e", "（留空就接着用已存的 Key）") : ''}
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
                        close();
                    }}
                    className="mt-4 h-10 w-full rounded-xl bg-white text-[13px] font-medium text-black"
                >{lt("auto.3e4d78d551", "保存请求设置")}</button>
                {saved && <div className="mt-2 text-center text-[10px] text-emerald-300">{lt("auto.cdfab96f75", "已保存")}</div>}
                <p className="mt-3 text-[10px] leading-4 text-white/35">{lt("auto.c8a1f27ea2", "请求由 App 发出，同样的 prompt 只发一次")}</p>
            </div>
        </div>,
        document.body,
    );
}

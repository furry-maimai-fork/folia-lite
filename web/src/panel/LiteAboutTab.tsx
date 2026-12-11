import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Disc3, Download, GitBranch, Loader2, RefreshCw, Users, X } from 'lucide-react';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { checkForUpdate, copyText, openDownloadPage, openUrl } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';
import { useAndroidBack } from '../app/androidBack';

// src/panel/LiteAboutTab.tsx
// 面板的「关于」页：版本、这个版本的仓库地址、QQ 群号。仓库点图标用系统浏览器打开，
// 群号点一下复制（原生 ClipboardManager，WebView 里也能用）。

const REPO_URL = 'https://github.com/furry-maimai-fork/folia-lite';
const REPO_LABEL = 'github.com/furry-maimai-fork/folia-lite';
const QQ_GROUP = '1050229473';
const GROUP_API = 'https://qq.folia-ce.cn/folia/groups';

type GroupInfo = {
    id: string;
    name: string;
    count: number;
    capacity: number;
    remaining?: number;
    capacityLabel?: string;
    full: boolean;
    ok: boolean;
};

function GroupJoinModal({ open, onClose }: { open: boolean; onClose: () => void }) {
    useAndroidBack(open, onClose);
    const [groups, setGroups] = useState<GroupInfo[]>([]);
    const [selectedId, setSelectedId] = useState('');
    const [loading, setLoading] = useState(false);
    const [failed, setFailed] = useState(false);
    const [copied, setCopied] = useState(false);

    useEffect(() => {
        if (!open) return undefined;
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 5500);
        setLoading(true);
        setFailed(false);
        setCopied(false);
        fetch(`${GROUP_API}${GROUP_API.includes('?') ? '&' : '?'}_=${Date.now()}`, { signal: controller.signal, cache: 'no-store' })
            .then(response => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
            .then((data: { ok?: boolean; groups?: GroupInfo[]; recommended?: GroupInfo | null }) => {
                const list = Array.isArray(data?.groups) ? data.groups : [];
                if (!data?.ok || list.length === 0 || !list.some(group => group.ok)) throw new Error('no groups');
                setGroups(list);
                const auto = data.recommended
                    ?? list.find(group => group.ok && !group.full)
                    ?? list.find(group => group.ok)
                    ?? list[0];
                setSelectedId(String(auto?.id ?? list[0].id));
            })
            .catch(() => {
                setFailed(true);
                setGroups([{
                    id: QQ_GROUP,
                    name: 'Folia 交流群',
                    count: 0,
                    capacity: 1000,
                    full: false,
                    ok: false,
                }]);
                setSelectedId(QQ_GROUP);
            })
            .finally(() => {
                window.clearTimeout(timer);
                setLoading(false);
            });
        return () => {
            window.clearTimeout(timer);
            controller.abort();
        };
    }, [open]);

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;
    const selected = groups.find(group => group.id === selectedId) ?? groups[0];
    const copySelected = () => {
        if (!selected) return;
        copyText(selected.id);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    };

    return createPortal(
        <div className="fixed inset-0 z-[260] flex items-end justify-center bg-black/55 p-3 sm:items-center" onClick={onClose}>
            <div
                className="w-full max-w-[460px] overflow-hidden rounded-3xl bg-[var(--st-surface,#19191c)] text-[var(--st-t1,#fff)] shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-start justify-between gap-4 px-5 pb-2 pt-5">
                    <div>
                        <div className="text-[14px] font-semibold">加入 Folia 交流群</div>
                        <div className="mt-1 text-[11px] leading-5 text-[color:var(--st-t3)]">
                            正在自动检测群人数，优先选择最靠前的未满群
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="rounded-full p-1.5 opacity-60 hover:bg-white/10 hover:opacity-100" aria-label="关闭">
                        <X size={17} />
                    </button>
                </div>
                <div className="max-h-[52vh] overflow-y-auto px-3 pb-2">
                    {loading ? (
                        <div className="flex items-center justify-center gap-2 py-10 text-[12px] text-[color:var(--st-t2)]">
                            <Loader2 size={16} className="animate-spin" />
                            正在检测群人数…
                        </div>
                    ) : (
                        <>
                            {failed && (
                                <div className="mx-1 mb-2 rounded-xl bg-amber-400/10 px-3 py-2 text-[10px] leading-4 text-amber-200/80">
                                    暂时无法检测群人数，已使用默认群。仍可复制群号后到 QQ 搜索加入。
                                </div>
                            )}
                            <div className="space-y-1.5">
                                {groups.map((group, index) => {
                                    const active = group.id === selected?.id;
                                    return (
                                        <button
                                            key={group.id}
                                            type="button"
                                            onClick={() => setSelectedId(group.id)}
                                            className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors ${active ? 'bg-[var(--st-fill,#2a2a2e)]' : 'hover:bg-white/5'}`}
                                        >
                                            <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-medium ${active ? 'bg-[var(--st-accent,#8ab4ff)] text-[#111]' : 'bg-white/10 text-[color:var(--st-t2)]'}`}>
                                                {String(index + 1).padStart(2, '0')}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="truncate text-[12px] font-medium">{group.name || `群 ${group.id}`}</span>
                                                    {group.full && <span className="shrink-0 rounded bg-red-400/15 px-1.5 py-0.5 text-[9px] text-red-300">已满</span>}
                                                </div>
                                                <div className="mt-0.5 text-[10px] text-[color:var(--st-t3)]">
                                                    {group.id}
                                                    {group.ok ? ` · ${group.count}/${group.capacity} 人` : ' · 人数未知'}
                                                </div>
                                            </div>
                                            {active && <Check size={16} className="shrink-0 text-[var(--st-accent,#8ab4ff)]" />}
                                        </button>
                                    );
                                })}
                            </div>
                        </>
                    )}
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
                    <div className="min-w-0 text-[11px] text-[color:var(--st-t3)]">
                        {selected?.ok
                            ? `${selected.capacityLabel ?? (selected.capacity === 2000 ? '2000人群' : '1000人群')} · 剩余 ${Math.max(0, selected.capacity - selected.count)}`
                            : '复制群号后到 QQ 搜索加入'}
                    </div>
                    <button
                        type="button"
                        onClick={copySelected}
                        disabled={!selected}
                        className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--st-accent,#8ab4ff)] px-4 py-2 text-[11px] font-medium text-[#111] disabled:opacity-40"
                    >
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        {copied ? '已复制' : '复制群号'}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

type Props = {
    model: LiteModel;
};

export default function LiteAboutTab({ model }: Props) {
    const [copied, setCopied] = useState(false);
    const [groupOpen, setGroupOpen] = useState(false);
    const version = model.state.version;
    const geckoBuild = Boolean((model.state as { geckoBuild?: boolean }).geckoBuild);
    const checking = Boolean(model.state.updateChecking);
    const available = Boolean(model.state.updateAvailable);
    const latestVersion = model.state.latestVersion ?? '';
    const updateUrl = model.state.updateUrl ?? '';
    const updateError = model.state.updateError ?? '';
    const ignoredVersion = model.state.ignoredUpdateVersion ?? '';

    // 进「关于」页检查一次；原生自己 5 分钟内不重复请求。
    useEffect(() => {
        checkForUpdate(false);
    }, []);

    const updateHint = checking
        ? '正在检查新版本…'
        : available
            ? `发现新版本 v${latestVersion}`
            : ignoredVersion && latestVersion && ignoredVersion === latestVersion
                ? `已忽略 v${latestVersion}`
                : updateError
                    ? '检查失败（仓库需公开或配置清单）'
                    : '已是最新版本';

    const copyGroup = () => {
        copyText(QQ_GROUP);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
    };

    return (
        <div>
            <div className="flex flex-col items-center gap-2 px-2 pb-4 pt-3 text-center">
                <div className="flex flex-col items-center gap-1">
                    <div
                        className="flex h-14 w-14 items-center justify-center rounded-2xl text-[color:var(--st-on-accent)]"
                        style={{ background: 'var(--st-accent)' }}
                    >
                        <Disc3 size={28} />
                    </div>
                    <div className="text-[11px] leading-4 tracking-[0.08em] text-[color:var(--st-t2)]">by maimai</div>
                </div>
                <div>
                    <div className="text-base font-semibold leading-6">Folia-Lite</div>
                    <div className="mt-0.5 text-xs text-[color:var(--st-t3)]">
                        {version ? `v${version}` : 'v1.0.7'} · {geckoBuild ? 'Gecko 内核版' : 'Android 精简版'}
                    </div>
                </div>
            </div>

            <GroupLine />

            <PanelRow label="检查更新" hint={updateHint}>
                {available && updateUrl ? (
                    <PanelIconButton label="下载新版本" onClick={() => openDownloadPage()}>
                        <Download size={15} />
                    </PanelIconButton>
                ) : (
                    <PanelIconButton label="检查更新" onClick={() => checkForUpdate(true)}>
                        <RefreshCw size={15} className={checking ? 'animate-spin' : ''} />
                    </PanelIconButton>
                )}
            </PanelRow>

            <PanelRow label="下载页" hint="内嵌下载站 · 线路测速 · 自动安装">
                <PanelIconButton label="打开下载页" onClick={() => openDownloadPage()}>
                    <Download size={15} />
                </PanelIconButton>
            </PanelRow>

            <PanelRow label="本版本仓库" hint={REPO_LABEL}>
                <PanelIconButton label="打开仓库" onClick={() => openUrl(REPO_URL)}>
                    <GitBranch size={15} />
                </PanelIconButton>
            </PanelRow>

            <PanelRow
                label="加入群"
                hint="自动检测人数 · 优先最靠前的未满群"
            >
                <PanelIconButton label="加入群" onClick={() => setGroupOpen(true)} filled>
                    <Users size={15} />
                </PanelIconButton>
            </PanelRow>

            <PanelRow
                label="QQ 群"
                hint={copied ? '已复制群号' : `${QQ_GROUP}（点右边复制）`}
            >
                <PanelIconButton label={copied ? '已复制' : '复制群号'} onClick={copyGroup} filled={copied}>
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                </PanelIconButton>
            </PanelRow>

            <GroupJoinModal open={groupOpen} onClose={() => setGroupOpen(false)} />

            <div className="px-1 pb-2 pt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                界面组件来自 Folia 原版
                <br />
                by maimai · 开源协议 AGPL-3.0
            </div>
        </div>
    );
}

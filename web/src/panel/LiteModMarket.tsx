import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Boxes, RefreshCw, Search } from 'lucide-react';
import { settingsTokens } from '@/components/modal/settings/kit/kitTheme';
import type { Theme } from '@/types';
import { fetchModMarketCatalogAsync, installMarketMod, listMods, removeMod, type InstalledMod, type ModInstallProgress } from '../bridge';
import { loadLiteMods } from '../app/liteMods';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt, ltp } from '../i18n/liteT';
export type MarketMod = {
    id: string;
    name: string;
    version: string;
    author?: string | null;
    description?: string | null;
    category?: string | null;
    tags?: string[];
    hasMain?: boolean;
    download?: { url: string; sha256: string; size?: number | null };
    preview?: { url: string; width?: number | null; height?: number | null } | null;
    delisted?: { reason?: string | null } | null;
};

/** 原生下架校验返回的稳定错误码，以及它们给用户看的本地化说明。 */
export function marketErrorText(code?: string): string {
    if (code === 'market-mod-delisted') return lt('modMarket.delistedError', '该模组已从模组市场下架，无法通过市场安装或更新');
    if (code === 'market-mod-not-found') return lt('modMarket.modNotFound', '模组市场里没有这个模组');
    return code || lt('modMarket.installFailed', '安装失败');
}

const WANTED = new Set([
    'visualizer', 'visualizer-mode', 'lyrics-animation', 'lyric-animation',
    'background', 'backgrounds', 'wallpaper', lt("auto.75528744f7", "歌词动画"), lt("auto.b13d33a528", "背景"), lt("auto.88173e68bf", "壁纸"), lt("auto.135f634fed", "动画"),
]);

// Second pass after the existing visualizer/background whitelist. These mods
// carry visualizer tags but are tools (tuning, auto-switching, anti-aliasing),
// not lyric animations. Keep this hardcoded so a missing API cannot leak them.
const HARDCODED_BLACKLIST = new Set([
    'k3panel',
    'bpm-style-director',
    'lyric-style-switcher',
    'antialias-ssaa-msaa',
    'random-pool-plus',
    'huajian',
    'lyric-ai-director-plus',
    'all-mode-director',
]);
const BLACKLIST_API = 'https://dl.folia-ce.cn/mods-blacklist.json';

const MARKET_ORIGIN = 'https://folium-compound.cielaniska.top';
const previewUrl = (mod: MarketMod, assetBase: string) => {
    const url = mod.preview?.url ?? '';
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    return `${assetBase.replace(/\/+$/, '')}${url.startsWith('/') ? '' : '/'}${url}`;
};

const versionParts = (value: string): number[] => value
    .split(/[^\d]+/)
    .filter(Boolean)
    .map(part => Number(part) || 0);

/** Market versions are plain dotted numbers; anything missing counts as 0. */
export const isNewerVersion = (candidate: string, current: string): boolean => {
    const next = versionParts(candidate);
    const held = versionParts(current);
    const length = Math.max(next.length, held.length);
    for (let index = 0; index < length; index += 1) {
        const left = next[index] ?? 0;
        const right = held[index] ?? 0;
        if (left !== right) return left > right;
    }
    return false;
};

const isWanted = (mod: MarketMod) => {
    if (mod.hasMain) return false;
    const tags = (mod.tags ?? []).map(tag => tag.trim().toLowerCase());
    const category = (mod.category ?? '').trim().toLowerCase();
    return tags.some(tag => WANTED.has(tag)) || WANTED.has(category);
};

const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${Math.round(bytes)} B`;
};

export function InstallProgressBar({ progress }: { progress: ModInstallProgress }) {
    const total = progress.total ?? 0;
    const received = progress.received ?? 0;
    const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
    const label = progress.phase === 'install'
        ? lt('modMarket.installing', '正在安装…')
        : progress.phase === 'verify'
            ? lt('modMarket.verifying', '正在校验…')
            : progress.phase === 'error'
                ? (progress.error || lt('modMarket.installFailed', '安装失败'))
                : lt('modMarket.downloading', '正在下载…');
    const detail = progress.phase === 'download'
        ? (percent != null ? `${percent}% · ${formatBytes(received)} / ${formatBytes(total)}` : formatBytes(received))
        : '';
    return (
        <div className="rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">
            <div className="flex items-center justify-between gap-2">
                <span>{label}</span>
                {detail && <span className="tabular-nums">{detail}</span>}
            </div>
            {progress.phase === 'download' && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--st-track)]">
                    <div
                        className={`h-full rounded-full bg-[var(--st-accent)] transition-[width] duration-150${percent == null ? ' animate-pulse' : ''}`}
                        style={{ width: percent != null ? `${percent}%` : '100%' }}
                    />
                </div>
            )}
        </div>
    );
}

type Props = { onClose: () => void; theme?: Theme };
type MarketStatusFilter = 'all' | 'installed' | 'uninstalled' | 'updates';

/** 独立模组市场页：目录、详情、安装/卸载。 */
export default function LiteModMarket({ onClose, theme }: Props) {
    const tokens = useMemo(() => settingsTokens(false, theme), [theme]);
    const [query, setQuery] = useState('');
    const [statusFilter, setStatusFilter] = useState<MarketStatusFilter>('all');
    const [categoryFilter, setCategoryFilter] = useState('all');
    const { closing, close } = useLiteOverlayClose(onClose);
    useAndroidBack(true, close);
    const [mods, setMods] = useState<MarketMod[]>([]);
    const [delisted, setDelisted] = useState<Record<string, string | null>>({});
    const [assetBase, setAssetBase] = useState(MARKET_ORIGIN);
    const [apiBlacklist, setApiBlacklist] = useState<Set<string>>(new Set());
    const [installed, setInstalled] = useState<InstalledMod[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState<MarketMod | null>(null);
    const [installing, setInstalling] = useState('');
    const [installProgress, setInstallProgress] = useState<ModInstallProgress | null>(null);
    const [notice, setNotice] = useState('');
    const loadSeq = useRef(0);
    // 详情弹层也要退场动画；它和整页的关闭互不影响。
    const detail = useLiteOverlayClose(() => setSelected(null));

    const refreshInstalled = async (force = false) => {
        setInstalled(listMods());
        // 打开市场本身不重载已注册的模组，安装/卸载后才需要强制刷新。
        await loadLiteMods(force);
    };

    const load = async () => {
        const seq = ++loadSeq.current;
        setLoading(true);
        setError('');
        const answer = await fetchModMarketCatalogAsync();
        if (seq !== loadSeq.current) return;
        if (!answer.ok) {
            setError(answer.error || '市场读取失败');
            setLoading(false);
            return;
        }
        setAssetBase((answer.assetBase || answer.origin || MARKET_ORIGIN).replace(/\/+$/, ''));
        try {
            const parsed = JSON.parse(answer.body) as {
                mods?: MarketMod[];
                delisted?: Array<{ id?: unknown; reason?: unknown }>;
            };
            const nextDelisted: Record<string, string | null> = {};
            for (const entry of Array.isArray(parsed.delisted) ? parsed.delisted : []) {
                if (typeof entry?.id === 'string' && entry.id && !(entry.id in nextDelisted)) {
                    nextDelisted[entry.id] = typeof entry.reason === 'string' && entry.reason.trim()
                        ? entry.reason.trim()
                        : null;
                }
            }
            setDelisted(nextDelisted);
            // 新原生会从 mods/awesome 中剔除下架项；仍过滤一次，兼容尚未更新的原生桥。
            setMods(Array.isArray(parsed.mods) ? parsed.mods.filter(mod => !(mod.id in nextDelisted)) : []);
        } catch {
            setError(lt("auto.ebfefe63f0", "市场数据格式不对"));
        }
        setLoading(false);
    };

    useEffect(() => {
        void refreshInstalled();
        void load();
        fetch(`${BLACKLIST_API}?_=${Date.now()}`, { cache: 'no-store' })
            .then(response => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
            .then((data: { ids?: unknown[] }) => {
                setApiBlacklist(new Set((Array.isArray(data?.ids) ? data.ids : []).map(String)));
            })
            .catch(() => {
                // The hardcoded second pass still applies.
            });
        return () => {
            // 关了市场页之后，迟到的后台目录请求不要再改状态。
            loadSeq.current += 1;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const installedById = useMemo(() => new Map(installed.map(item => [item.id, item])), [installed]);
    const visible = useMemo(() => {
        const byId = new Map(mods.filter(isWanted).map(mod => [mod.id, mod]));
        // 下架项不再出现在市场目录里；只有已安装且原生确认仍是市场副本的，才作为提示保留在列表。
        for (const [id, reason] of Object.entries(delisted)) {
            const installedCopy = installedById.get(id);
            if (!installedCopy?.marketOrigin || byId.has(id)) continue;
            byId.set(id, {
                id,
                name: installedCopy.name,
                version: installedCopy.version,
                author: installedCopy.author,
                description: installedCopy.description,
                delisted: { reason },
            });
        }
        return [...byId.values()].filter(mod => !HARDCODED_BLACKLIST.has(mod.id) && !apiBlacklist.has(mod.id));
    }, [mods, delisted, installedById, apiBlacklist]);
    const categoryKeys = useMemo(() => Array.from(new Set(
        visible.map(mod => (mod.category ?? '').trim()).filter(Boolean),
    )).sort(), [visible]);
    const categoryLabel = (category: string): string => {
        if (category === 'visualizer') return lt('modMarket.categoryVisualizer', '歌词动画');
        if (category === 'background') return lt('modMarket.categoryBackground', '背景');
        return category === 'ai' ? 'AI' : category;
    };
    const searched = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return visible.filter(mod => {
            if (categoryFilter !== 'all' && (mod.category ?? '').trim() !== categoryFilter) return false;
            const entry = installedById.get(mod.id);
            if (statusFilter === 'installed' && !entry) return false;
            if (statusFilter === 'uninstalled' && entry) return false;
            if (statusFilter === 'updates' && !(entry && isNewerVersion(mod.version, entry.version))) return false;
            if (!needle) return true;
            return [
                mod.name, mod.id, mod.author, mod.description, mod.category, ...(mod.tags ?? []),
            ].some(value => String(value ?? '').toLowerCase().includes(needle));
        });
    }, [visible, query, categoryFilter, statusFilter, installedById]);
    const statusOptions: Array<{ id: MarketStatusFilter; label: string }> = [
        { id: 'all', label: lt('modMarket.filterAll', '全部') },
        { id: 'installed', label: lt('modMarket.filterInstalled', '已装') },
        { id: 'uninstalled', label: lt('modMarket.filterUninstalled', '未装') },
        { id: 'updates', label: lt('modMarket.filterUpdates', '更新') },
    ];
    const selectedInstalled = selected ? installed.find(item => item.id === selected.id) : undefined;
    const selectedCanUpdate = Boolean(selected && !selected.delisted && selectedInstalled && isNewerVersion(selected.version, selectedInstalled.version));

    const installOrUpdate = async (mod: MarketMod, update: boolean) => {
        if (mod.delisted) {
            setNotice(marketErrorText('market-mod-delisted'));
            return;
        }
        if (!mod.download) {
            setNotice(lt("auto.2bc8a39d91", "这个模组没有下载地址"));
            return;
        }
        setInstalling(mod.id);
        setNotice(update
            ? ltp('modMarket.updatingTo', '正在更新 {{name}} 到 v{{version}}…', { name: mod.name, version: mod.version })
            : lt("auto.e0ce99ef5b", "正在安装…"));
        setInstallProgress({ phase: 'download', received: 0, total: mod.download.size ?? undefined });
        const result = await installMarketMod(mod.download.url, mod.download.sha256, progress => {
            setInstallProgress(previous => ({
                ...previous,
                ...progress,
                total: progress.total ?? previous?.total,
            }));
        }, mod.id);
        setInstalling('');
        setInstallProgress(null);
        setNotice(result.ok
            ? (update
                ? ltp('modMarket.updatedTo', '已更新到 v{{version}}', { version: mod.version })
                : lt("auto.f423573349", "装好了"))
            : marketErrorText(result.error));
        // 目录在页面停留期间可能变化（刚下架或恢复上架）：原生要求刷新时重新取目录。
        if (!result.ok && result.error === 'market-mod-delisted') void load();
        await refreshInstalled(true);
    };

    return (
        <div
            className={`lite-page st-window fixed inset-0 z-[500] flex flex-col bg-[var(--st-win)] text-[color:var(--st-t1)]${closing ? ' lite-page-out' : ''}`}
            style={{
                ...tokens,
                paddingTop: 'max(16px, var(--lite-safe-top, env(safe-area-inset-top, 0px)))',
                paddingRight: 'max(16px, var(--lite-safe-right, env(safe-area-inset-right, 0px)))',
                paddingBottom: 'max(16px, var(--lite-safe-bottom, env(safe-area-inset-bottom, 0px)))',
                paddingLeft: 'max(16px, var(--lite-safe-left, env(safe-area-inset-left, 0px)))',
            }}
        >
            <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
                <button type="button" onClick={close} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]" aria-label={lt("auto.3000dda0db", "回到模组")}>
                    <ArrowLeft size={15} />
                </button>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[color:var(--st-t1)]"><Boxes size={15} />{lt("auto.b068ec5449", "模组市场")}</div>
                    <div className="text-[10px] text-[color:var(--st-t2)]">{lt("auto.19b1e01b44", "背景与歌词动画模组")}</div>
                </div>
                <button type="button" aria-label={lt("auto.968f198d53", "刷新模组市场")} onClick={() => void load()} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>
            <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[10px] leading-4 text-amber-200/90">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                <span>{lt("auto.46260d6bf3", "只支持歌词动画和背景模组，装别的可能让播放页闪退")}</span>
            </div>
            <div className="mb-2 flex shrink-0 items-center gap-2 rounded-xl bg-[var(--st-fill)] px-3 py-2">
                <Search size={14} className="shrink-0 text-[color:var(--st-t3)]" />
                <input
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                    placeholder={lt('modMarket.search', '搜模组：名称 / 作者 / 标签')}
                    aria-label={lt('modMarket.search', '搜模组：名称 / 作者 / 标签')}
                    className="min-w-0 flex-1 bg-transparent text-[12px] text-[color:var(--st-t1)] outline-none placeholder:text-[color:var(--st-t3)]"
                />
                {query && (
                    <button type="button" onClick={() => setQuery('')} aria-label={lt('auto.6c14bd7f6f', '关闭')} className="shrink-0 text-[color:var(--st-t3)]">✕</button>
                )}
                <span className="shrink-0 text-[10px] text-[color:var(--st-t3)]">{searched.length}/{visible.length}</span>
            </div>
            <div className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5">
                {statusOptions.map(option => (
                    <button
                        key={option.id}
                        type="button"
                        aria-pressed={statusFilter === option.id}
                        onClick={() => setStatusFilter(option.id)}
                        className={`rounded-lg px-2.5 py-1.5 text-[10px] transition-colors ${statusFilter === option.id ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]' : 'bg-[var(--st-fill)] text-[color:var(--st-t2)]'}`}
                    >
                        {option.label}
                    </button>
                ))}
            </div>
            {categoryKeys.length > 0 && (
                <div className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-[color:var(--st-t3)]">{lt('modMarket.category', '分类')}</span>
                    <button
                        type="button"
                        aria-pressed={categoryFilter === 'all'}
                        onClick={() => setCategoryFilter('all')}
                        className={`rounded-lg px-2 py-1 text-[10px] ${categoryFilter === 'all' ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]' : 'bg-[var(--st-fill)] text-[color:var(--st-t2)]'}`}
                    >
                        {lt('modMarket.filterAll', '全部')}
                    </button>
                    {categoryKeys.map(category => (
                        <button
                            key={category}
                            type="button"
                            aria-pressed={categoryFilter === category}
                            onClick={() => setCategoryFilter(category)}
                            className={`rounded-lg px-2 py-1 text-[10px] ${categoryFilter === category ? 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]' : 'bg-[var(--st-fill)] text-[color:var(--st-t2)]'}`}
                        >
                            {categoryLabel(category)}
                        </button>
                    ))}
                </div>
            )}
            {loading && <div className="mb-2 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">{lt("auto.b08776cffc", "正在拉取模组…")}</div>}
            {installing && installProgress && <div className="mb-2"><InstallProgressBar progress={installProgress} /></div>}
            {notice && <div className="mb-2 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">{notice}</div>}
            {error && <div className="mb-2 rounded-lg bg-red-500/15 px-3 py-2 text-[11px] text-red-300">{error}</div>}
            <div className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 auto-rows-min grid-cols-1 gap-2 overflow-y-auto pb-2 sm:grid-cols-2 lg:grid-cols-3">
                {!loading && !error && searched.length === 0 && (
                    <div className="rounded-xl bg-[var(--st-fill)] px-3 py-4 text-[11px] text-[color:var(--st-t2)]">
                        {visible.length === 0 ? lt("auto.e46fdd0511", "还没有能用的模组") : lt('modMarket.noResult', '没找到匹配的模组')}
                    </div>
                )}
                {searched.map(mod => (
                    <button key={mod.id} type="button" onClick={() => { detail.reset(); setSelected(mod); setNotice(''); }} className="w-full overflow-hidden rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] text-left">
                        <div className="relative aspect-[16/9] w-full overflow-hidden bg-[var(--st-fill2)]">
                            {previewUrl(mod, assetBase) ? (
                                <img src={previewUrl(mod, assetBase)} alt={mod.name} loading="lazy" className="h-full w-full object-cover" />
                            ) : (
                                <div className="flex h-full items-center justify-center text-[color:var(--st-t3)]"><Boxes size={24} /></div>
                            )}
                        </div>
                        <div className="p-3">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <div className="truncate text-[12px] font-medium text-[color:var(--st-t1)]">{mod.name}</div>
                                <div className="truncate text-[10px] text-[color:var(--st-t2)]">{mod.author || mod.id} · v{mod.version}</div>
                            </div>
                            {(() => {
                                const entry = installed.find(item => item.id === mod.id);
                                if (!entry) return null;
                                const canUpdate = isNewerVersion(mod.version, entry.version);
                                return (
                                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[9px] ${canUpdate ? 'bg-amber-400/25 text-amber-200' : 'bg-[var(--st-accent)] text-[color:var(--st-on-accent)]'}`}>
                                        {canUpdate ? `${lt('modMarket.updateAvailable', '可更新')} v${mod.version}` : lt("auto.eb88ff57c9", "已装")}
                                    </span>
                                );
                            })()}
                        </div>
                        {mod.description && <div className="mt-1.5 line-clamp-2 text-[10px] leading-4 text-[color:var(--st-t2)]">{mod.description}</div>}
                        {mod.delisted && (
                            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-[10px] leading-4 text-amber-200/90">
                                <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                                <span className="min-w-0">
                                    <span className="block font-medium">{lt('modMarket.delistedTitle', '该模组已从模组市场下架')}</span>
                                    {mod.delisted.reason && <span className="block break-words">{mod.delisted.reason}</span>}
                                    <span className="block opacity-80">{lt('modMarket.delistedHint', '不再提供市场安装或更新；已安装的副本仍可正常停用或卸载。')}</span>
                                </span>
                            </div>
                        )}
                        </div>
                    </button>
                ))}
            </div>
            {selected && (
                <div className={`lite-overlay fixed inset-0 z-[330] flex items-center justify-center bg-black/60 p-4${detail.closing ? ' lite-overlay-out' : ''}`} onClick={detail.close}>
                    <div className="flex max-h-[calc(100vh-32px)] w-full max-w-[520px] flex-col overflow-hidden rounded-2xl border border-[var(--st-line2)] bg-[var(--st-win)]" onClick={event => event.stopPropagation()}>
                        <div className="flex items-start justify-between gap-2 border-b border-[var(--st-line)] px-4 py-3">
                            <div>
                                <div className="text-[15px] font-semibold text-[color:var(--st-t1)]">{selected.name}</div>
                                <div className="text-[10px] text-[color:var(--st-t2)]">{selected.author || selected.id} · v{selected.version}</div>
                            </div>
                            <button type="button" onClick={detail.close} className="text-[color:var(--st-t2)]">✕</button>
                        </div>
                        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-[11px] leading-5 text-[color:var(--st-t2)]">
                            {previewUrl(selected, assetBase) && <img src={previewUrl(selected, assetBase)} alt={selected.name} className="mb-3 aspect-[16/9] w-full rounded-lg object-cover" />}
                            {selected.delisted && (
                                <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[11px] leading-5 text-amber-200/90">
                                    <AlertTriangle size={13} className="mt-1 shrink-0" />
                                    <div className="min-w-0">
                                        <div className="font-medium">{lt('modMarket.delistedTitle', '该模组已从模组市场下架')}</div>
                                        {selected.delisted.reason && <div className="break-words">{selected.delisted.reason}</div>}
                                        <div className="opacity-80">{lt('modMarket.delistedHint', '不再提供市场安装或更新；已安装的副本仍可正常停用或卸载。')}</div>
                                    </div>
                                </div>
                            )}
                            {selected.description || '暂无简介'}
                            <div className="mt-2 flex flex-wrap gap-1">
                                {(selected.tags ?? []).map(tag => <span key={tag} className="rounded-full bg-[var(--st-fill2)] px-2 py-0.5 text-[9px]">{tag}</span>)}
                            </div>
                        </div>
                        {installing === selected.id && installProgress && (
                            <div className="border-t border-[var(--st-line)] px-4 py-2">
                                <InstallProgressBar progress={installProgress} />
                            </div>
                        )}
                        <div className="flex items-center justify-end gap-2 border-t border-[var(--st-line)] px-4 py-3">
                            {selectedInstalled && (
                                <span className="mr-auto text-[10px] text-[color:var(--st-t2)]">{lt("auto.bebe3e97c1", "已装 v")}{selectedInstalled.version}
                                    {selectedCanUpdate ? ` · ${ltp('modMarket.updateAvailableTo', '可更新到 v{{version}}', { version: selected.version })}` : ''}
                                </span>
                            )}
                            {selectedInstalled ? (
                                <>
                                    {selectedCanUpdate && (
                                        <button
                                            type="button"
                                            disabled={!selected.download || installing === selected.id}
                                            onClick={() => void installOrUpdate(selected, true)}
                                            className="rounded-lg bg-[var(--st-accent)] px-3 py-1.5 text-[11px] text-[color:var(--st-on-accent)] disabled:opacity-50"
                                        >
                                            {installing === selected.id ? lt("auto.711389be2e", "正在更新…") : ltp('modMarket.updateTo', '更新到 v{{version}}', { version: selected.version })}
                                        </button>
                                    )}
                                    <button type="button" onClick={() => { removeMod(selected.id); void refreshInstalled(true); setNotice(lt("auto.c2ad33781c", "已卸载")); }} className="rounded-lg bg-red-500/20 px-3 py-1.5 text-[11px] text-red-300">{lt("auto.200cf1550d", "卸载")}</button>
                                </>
                            ) : (
                                <button
                                    type="button"
                                    disabled={!selected.download || installing === selected.id}
                                    onClick={() => void installOrUpdate(selected, false)}
                                    className="rounded-lg bg-[var(--st-accent)] px-3 py-1.5 text-[11px] text-[color:var(--st-on-accent)] disabled:opacity-50"
                                >
                                    {installing === selected.id ? lt("auto.b2c6913616", "正在安装…") : lt("auto.087db63ab1", "安装")}
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Boxes, RefreshCw } from 'lucide-react';
import { fetchModMarketCatalog, installMarketMod, listMods, removeMod, type InstalledMod } from '../bridge';
import { loadLiteMods } from '../app/liteMods';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt } from '../i18n/liteT';
type MarketMod = {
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
};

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
const previewUrl = (mod: MarketMod) => {
    const url = mod.preview?.url ?? '';
    if (!url) return '';
    return url.startsWith('/') ? `${MARKET_ORIGIN}${url}` : url;
};

const versionParts = (value: string): number[] => value
    .split(/[^\d]+/)
    .filter(Boolean)
    .map(part => Number(part) || 0);

/** Market versions are plain dotted numbers; anything missing counts as 0. */
const isNewerVersion = (candidate: string, current: string): boolean => {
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

type Props = { onClose: () => void };

/** 独立模组市场页：目录、详情、安装/卸载。 */
export default function LiteModMarket({ onClose }: Props) {
    const { closing, close } = useLiteOverlayClose(onClose);
    useAndroidBack(true, close);
    const [mods, setMods] = useState<MarketMod[]>([]);
    const [apiBlacklist, setApiBlacklist] = useState<Set<string>>(new Set());
    const [installed, setInstalled] = useState<InstalledMod[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [selected, setSelected] = useState<MarketMod | null>(null);
    const [installing, setInstalling] = useState('');
    const [notice, setNotice] = useState('');
    // 详情弹层也要退场动画；它和整页的关闭互不影响。
    const detail = useLiteOverlayClose(() => setSelected(null));

    const refreshInstalled = async (force = false) => {
        setInstalled(listMods());
        // 打开市场本身不重载已注册的模组，安装/卸载后才需要强制刷新。
        await loadLiteMods(force);
    };

    const load = () => {
        setLoading(true);
        setError('');
        window.setTimeout(() => {
            const answer = fetchModMarketCatalog();
            if (!answer.ok) {
                setError(answer.error || '市场读取失败');
                setLoading(false);
                return;
            }
            try {
                const parsed = JSON.parse(answer.body) as { mods?: MarketMod[] };
                setMods(Array.isArray(parsed.mods) ? parsed.mods : []);
            } catch {
                setError(lt("auto.ebfefe63f0", "市场数据格式不对"));
            }
            setLoading(false);
        }, 0);
    };

    useEffect(() => {
        void refreshInstalled();
        load();
        fetch(`${BLACKLIST_API}?_=${Date.now()}`, { cache: 'no-store' })
            .then(response => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
            .then((data: { ids?: unknown[] }) => {
                setApiBlacklist(new Set((Array.isArray(data?.ids) ? data.ids : []).map(String)));
            })
            .catch(() => {
                // The hardcoded second pass still applies.
            });
    }, []);
    const visible = useMemo(() => {
        const wanted = mods.filter(isWanted);
        return wanted.filter(mod => !HARDCODED_BLACKLIST.has(mod.id) && !apiBlacklist.has(mod.id));
    }, [mods, apiBlacklist]);
    const selectedInstalled = selected ? installed.find(item => item.id === selected.id) : undefined;
    const selectedCanUpdate = Boolean(selected && selectedInstalled && isNewerVersion(selected.version, selectedInstalled.version));

    const installOrUpdate = async (mod: MarketMod, update: boolean) => {
        if (!mod.download) {
            setNotice(lt("auto.2bc8a39d91", "这个模组没有下载地址"));
            return;
        }
        setInstalling(mod.id);
        setNotice(update ? `正在更新到 v${mod.version}…` : lt("auto.e0ce99ef5b", "正在安装…"));
        const result = await installMarketMod(mod.download.url, mod.download.sha256);
        setInstalling('');
        setNotice(result.ok
            ? (update ? `已更新到 v${mod.version}` : lt("auto.f423573349", "装好了"))
            : (result.error || '安装失败'));
        await refreshInstalled(true);
    };

    return (
        <div
            className={`lite-page fixed inset-0 z-[500] flex flex-col bg-[var(--st-win)] text-[color:var(--st-t1)]${closing ? ' lite-page-out' : ''}`}
            style={{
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
                <button type="button" aria-label={lt("auto.968f198d53", "刷新模组市场")} onClick={load} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>
            <div className="mb-2 flex items-start gap-2 rounded-lg border border-amber-400/20 bg-amber-400/10 px-3 py-2 text-[10px] leading-4 text-amber-200/90">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                <span>{lt("auto.46260d6bf3", "只支持歌词动画和背景模组，装别的可能让播放页闪退")}</span>
            </div>
            {loading && <div className="mb-2 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">{lt("auto.b08776cffc", "正在拉取模组…")}</div>}
            {notice && <div className="mb-2 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[11px] text-[color:var(--st-t2)]">{notice}</div>}
            {error && <div className="mb-2 rounded-lg bg-red-500/15 px-3 py-2 text-[11px] text-red-300">{error}</div>}
            <div className="mx-auto grid min-h-0 w-full max-w-6xl flex-1 auto-rows-min grid-cols-1 gap-2 overflow-y-auto pb-2 sm:grid-cols-2 lg:grid-cols-3">
                {!loading && !error && visible.length === 0 && (
                    <div className="rounded-xl bg-[var(--st-fill)] px-3 py-4 text-[11px] text-[color:var(--st-t2)]">{lt("auto.e46fdd0511", "还没有能用的模组")}</div>
                )}
                {visible.map(mod => (
                    <button key={mod.id} type="button" onClick={() => { detail.reset(); setSelected(mod); setNotice(''); }} className="w-full overflow-hidden rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] text-left">
                        <div className="relative aspect-[16/9] w-full overflow-hidden bg-[var(--st-fill2)]">
                            {previewUrl(mod) ? (
                                <img src={previewUrl(mod)} alt={mod.name} loading="lazy" className="h-full w-full object-cover" />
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
                                        {canUpdate ? `可更新 v${mod.version}` : lt("auto.eb88ff57c9", "已装")}
                                    </span>
                                );
                            })()}
                        </div>
                        {mod.description && <div className="mt-1.5 line-clamp-2 text-[10px] leading-4 text-[color:var(--st-t2)]">{mod.description}</div>}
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
                            {previewUrl(selected) && <img src={previewUrl(selected)} alt={selected.name} className="mb-3 aspect-[16/9] w-full rounded-lg object-cover" />}
                            {selected.description || '暂无简介'}
                            <div className="mt-2 flex flex-wrap gap-1">
                                {(selected.tags ?? []).map(tag => <span key={tag} className="rounded-full bg-[var(--st-fill2)] px-2 py-0.5 text-[9px]">{tag}</span>)}
                            </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 border-t border-[var(--st-line)] px-4 py-3">
                            {selectedInstalled && (
                                <span className="mr-auto text-[10px] text-[color:var(--st-t2)]">{lt("auto.bebe3e97c1", "已装 v")}{selectedInstalled.version}
                                    {selectedCanUpdate ? ` · 可更新到 v${selected.version}` : ''}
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
                                            {installing === selected.id ? lt("auto.711389be2e", "正在更新…") : `更新到 v${selected.version}`}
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

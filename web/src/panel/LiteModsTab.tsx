import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Boxes, FolderTree, Upload } from 'lucide-react';
import { fetchModMarketCatalogAsync, installMarketMod, listMods, modsPath, pickModZip, removeMod, setModEnabled, type InstalledMod, type ModInstallProgress } from '../bridge';
import { getLiteModRegistrations, loadLiteMods } from '../app/liteMods';
import LiteModMarket, { InstallProgressBar, isNewerVersion, marketErrorText, type MarketMod } from './LiteModMarket';
import LiteFileManager from './LiteFileManager';

import type { Theme } from '@/types';
import { lt, ltp } from '../i18n/liteT';
/** 模组页只显示已安装模组；市场是单独页面。 */
export default function LiteModsTab({ theme }: { theme?: Theme }) {
    const [installed, setInstalled] = useState<InstalledMod[]>([]);
    const [marketOpen, setMarketOpen] = useState(false);
    const [fileManagerOpen, setFileManagerOpen] = useState(false);
    const [importing, setImporting] = useState(false);
    const [notice, setNotice] = useState('');
    const [registrations, setRegistrations] = useState(getLiteModRegistrations());
    const [updates, setUpdates] = useState<Record<string, MarketMod>>({});
    const [delisted, setDelisted] = useState<Record<string, string | null>>({});
    const [updatingId, setUpdatingId] = useState('');
    const [updateProgress, setUpdateProgress] = useState<ModInstallProgress | null>(null);
    const updateCheckSeq = useRef(0);

    const refresh = async (force = false) => {
        setInstalled(listMods());
        // 只是打开模组页时不用重载模组；重载会重跑模组注册，打断正在播放的模组动画。
        await loadLiteMods(force);
        setRegistrations(getLiteModRegistrations());
    };

    /** 页面打开时顺手在后台比一遍市场里的最新版：有更新就在列表上高亮，不用先点进市场。 */
    const checkUpdates = async () => {
        const seq = ++updateCheckSeq.current;
        const answer = await fetchModMarketCatalogAsync();
        if (seq !== updateCheckSeq.current || !answer.ok) return;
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
            const latestById = new Map((parsed.mods ?? [])
                .filter(item => !(item.id in nextDelisted))
                .map(item => [item.id, item]));
            const found: Record<string, MarketMod> = {};
            for (const mod of listMods()) {
                const latest = latestById.get(mod.id);
                if (latest && isNewerVersion(latest.version, mod.version)) found[mod.id] = latest;
            }
            setUpdates(found);
        } catch {
            // 市场数据坏了就保持现状，不影响模组页本身。
        }
    };

    useEffect(() => {
        void refresh();
        void checkUpdates();
        return () => {
            // 关掉模组页后，还在路上的后台目录请求回来也不用再更新状态。
            updateCheckSeq.current += 1;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const updateMod = async (mod: MarketMod) => {
        if (!mod.download || updatingId) return;
        setUpdatingId(mod.id);
        setUpdates(previous => {
            const next = { ...previous };
            delete next[mod.id];
            return next;
        });
        setNotice(ltp('modMarket.updatingTo', '正在更新 {{name}} 到 v{{version}}…', { name: mod.name, version: mod.version }));
        setUpdateProgress({ phase: 'download', received: 0, total: mod.download.size ?? undefined });
        const result = await installMarketMod(mod.download.url, mod.download.sha256, progress => {
            setUpdateProgress(previous => ({
                ...previous,
                ...progress,
                total: progress.total ?? previous?.total,
            }));
        }, mod.id);
        setUpdatingId('');
        setUpdateProgress(null);
        setNotice(result.ok
            ? ltp('modMarket.updatedTo', '已更新到 v{{version}}', { version: mod.version })
            : marketErrorText(result.error));
        await refresh(true);
        void checkUpdates();
    };

    if (marketOpen) return createPortal(
        <LiteModMarket theme={theme} onClose={() => { setMarketOpen(false); void refresh(); void checkUpdates(); }} />,
        document.body,
    );

    if (fileManagerOpen) return createPortal(
        <LiteFileManager onClose={() => { setFileManagerOpen(false); void refresh(true); void checkUpdates(); }} />,
        document.body,
    );

    // 仍然按原来的 hasMain 过滤显示；但已装的模组如果市场里有更新，仍要出现在模组页里并高亮。
    const shownInstalled = installed.filter(mod => !mod.hasMain || Boolean(updates[mod.id]));
    const updateCount = Object.keys(updates).length;

    return (
        <div className="flex h-full min-h-0 flex-col px-1 pb-3">
            <div className="mb-2 flex items-center justify-between gap-2">
                <div>
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[color:var(--st-t1)]"><Boxes size={15} />{lt("auto.fb98f1331b", "已装模组")}</div>
                    <div className="text-[10px] text-[color:var(--st-t2)]">{lt("auto.ba2abe5434", "背景与歌词动画")}</div>
                </div>
                <div className="flex items-center gap-1">
                    <button type="button" onClick={() => setFileManagerOpen(true)} className="inline-flex items-center gap-1 rounded-lg bg-[var(--st-fill)] px-2 py-1.5 text-[10px] text-[color:var(--st-t1)]"><FolderTree size={12} />{lt("auto.3f2244c98f", "文件管理")}</button>
                    <button type="button" onClick={() => setMarketOpen(true)} className="rounded-lg bg-[var(--st-fill)] px-2.5 py-1.5 text-[10px] text-[color:var(--st-t1)]">{lt("auto.b068ec5449", "模组市场")}</button>
                </div>
            </div>
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-[var(--st-fill)] px-2 py-1.5 text-[9px] text-[color:var(--st-t2)]">
                <span className="truncate" title={modsPath()}>{modsPath() || lt('settings.modDirectory', '模组目录')}</span>
                <button
                    type="button"
                    disabled={importing}
                    onClick={async () => {
                        setImporting(true);
                        try {
                            await pickModZip();
                            await refresh(true);
                            setNotice(lt("auto.425516b373", "导入成功"));
                            void checkUpdates();
                        } catch (error) {
                            setNotice(error instanceof Error ? error.message : lt("auto.a01a8d5393", "导入失败"));
                        } finally {
                            setImporting(false);
                        }
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[var(--st-fill2)] px-2 py-1 disabled:opacity-50"
                >
                    <Upload size={10} /> {importing ? lt("auto.de56a0bf71", "正在导入…") : lt("auto.1838167ae8", "导入 zip")}
                </button>
            </div>
            {updateCount > 0 && (
                <div className="mb-2 rounded-lg border border-amber-400/40 bg-amber-400/15 px-3 py-2 text-[10px] font-medium text-amber-200">
                    {ltp('modMarket.updatesAvailable', '{{count}} 个模组有更新', { count: updateCount })}
                </div>
            )}
            {notice && <div className="mb-2 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[10px] text-[color:var(--st-t2)]">{notice}</div>}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                {shownInstalled.length === 0 && (
                    <div className="rounded-xl bg-[var(--st-fill)] px-3 py-4 text-[11px] text-[color:var(--st-t2)]">{lt("auto.0e95bbf746", "还没装模组")}</div>
                )}
                {shownInstalled.map(mod => {
                    const latest = updates[mod.id];
                    const updating = updatingId === mod.id;
                    return (
                        <div key={mod.id} className={`rounded-xl border p-3 ${latest ? 'border-amber-400/60 bg-amber-400/10 shadow-[0_0_0_1px_rgba(251,191,36,0.25)]' : 'border-[var(--st-line)] bg-[var(--st-fill)]'}`}>
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="truncate text-[12px] font-medium text-[color:var(--st-t1)]">{mod.name}</span>
                                        {latest && <span className="shrink-0 rounded-full bg-amber-400/25 px-2 py-0.5 text-[9px] font-medium text-amber-200">{lt('modMarket.updateAvailable', '可更新')} v{latest.version}</span>}
                                    </div>
                                    <div className="truncate text-[10px] text-[color:var(--st-t2)]">{mod.author || mod.id} · v{mod.version}</div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    {latest && latest.download && (
                                        <button
                                            type="button"
                                            disabled={Boolean(updatingId)}
                                            onClick={() => void updateMod(latest)}
                                            className="rounded-md bg-amber-400/25 px-2 py-1 text-[9px] font-medium text-amber-200 disabled:opacity-50"
                                        >
                                            {updating ? lt('modMarket.updating', '更新中…') : lt('modMarket.update', '更新')}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        aria-pressed={mod.enabled !== false}
                                        onClick={() => { setModEnabled(mod.id, mod.enabled === false); void refresh(true); }}
                                        className={`h-5 w-9 rounded-full ${mod.enabled === false ? 'bg-[var(--st-track)]' : 'bg-[var(--st-accent)]'}`}
                                    >
                                        <span className={`block h-3.5 w-3.5 rounded-full bg-[var(--st-knob)] transition-transform ${mod.enabled === false ? 'translate-x-[3px]' : 'translate-x-[18px]'}`} />
                                    </button>
                                    <button type="button" onClick={() => { removeMod(mod.id); void refresh(true); setUpdates(previous => { const next = { ...previous }; delete next[mod.id]; return next; }); setNotice(lt("auto.c2ad33781c", "已卸载")); }} className="rounded-md bg-red-500/15 px-2 py-1 text-[9px] text-red-300">{lt("auto.200cf1550d", "卸载")}</button>
                                </div>
                            </div>
                            {mod.description && <div className="mt-1.5 line-clamp-2 text-[10px] leading-4 text-[color:var(--st-t2)]">{mod.description}</div>}
                            {mod.marketOrigin && Object.prototype.hasOwnProperty.call(delisted, mod.id) && (
                                <div className="mt-2 rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-2 text-[10px] leading-4 text-amber-200/90">
                                    <div className="font-medium">{lt('modMarket.delistedTitle', '该模组已从模组市场下架')}</div>
                                    {delisted[mod.id] && <div className="break-words">{delisted[mod.id]}</div>}
                                    <div className="opacity-80">{lt('modMarket.delistedHint', '不再提供市场安装或更新；已安装的副本仍可正常停用或卸载。')}</div>
                                </div>
                            )}
                            {updating && updateProgress && <div className="mt-2"><InstallProgressBar progress={updateProgress} /></div>}
                        </div>
                    );
                })}
            </div>
            <div className="mt-2 shrink-0 text-[9px] text-[color:var(--st-t2)]">{lt("auto.21c257d744", "已启用歌词动画")}{registrations.filter(item => item.kind === 'visualizer').length}{lt("auto.7aa383b53f", "/ 背景")}{registrations.filter(item => item.kind === 'background').length}</div>
        </div>
    );
}

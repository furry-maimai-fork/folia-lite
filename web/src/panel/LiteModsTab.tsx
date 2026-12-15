import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Boxes, FolderTree, Upload } from 'lucide-react';
import { listMods, modsPath, pickModZip, removeMod, setModEnabled, type InstalledMod } from '../bridge';
import { getLiteModRegistrations, loadLiteMods } from '../app/liteMods';
import LiteModMarket from './LiteModMarket';
import LiteFileManager from './LiteFileManager';

import { lt } from '../i18n/liteT';
/** 模组页只显示已安装模组；市场是单独页面。 */
export default function LiteModsTab() {
    const [installed, setInstalled] = useState<InstalledMod[]>([]);
    const [marketOpen, setMarketOpen] = useState(false);
    const [fileManagerOpen, setFileManagerOpen] = useState(false);
    const [importing, setImporting] = useState(false);
    const [notice, setNotice] = useState('');
    const [registrations, setRegistrations] = useState(getLiteModRegistrations());

    const refresh = async (force = false) => {
        setInstalled(listMods());
        // 只是打开模组页时不用重载模组；重载会重跑模组注册，打断正在播放的模组动画。
        await loadLiteMods(force);
        setRegistrations(getLiteModRegistrations());
    };

    useEffect(() => { void refresh(); }, []);

    if (marketOpen) return createPortal(
        <LiteModMarket onClose={() => { setMarketOpen(false); void refresh(); }} />,
        document.body,
    );

    if (fileManagerOpen) return createPortal(
        <LiteFileManager onClose={() => { setFileManagerOpen(false); void refresh(true); }} />,
        document.body,
    );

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
            {notice && <div className="mb-2 rounded-lg bg-[var(--st-fill)] px-3 py-2 text-[10px] text-[color:var(--st-t2)]">{notice}</div>}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                {installed.filter(mod => !mod.hasMain).length === 0 && (
                    <div className="rounded-xl bg-[var(--st-fill)] px-3 py-4 text-[11px] text-[color:var(--st-t2)]">{lt("auto.0e95bbf746", "还没装模组")}</div>
                )}
                {installed.filter(mod => !mod.hasMain).map(mod => (
                    <div key={mod.id} className="rounded-xl border border-[var(--st-line)] bg-[var(--st-fill)] p-3">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <div className="truncate text-[12px] font-medium text-[color:var(--st-t1)]">{mod.name}</div>
                                <div className="truncate text-[10px] text-[color:var(--st-t2)]">{mod.author || mod.id} · v{mod.version}</div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                                <button
                                    type="button"
                                    aria-pressed={mod.enabled !== false}
                                    onClick={() => { setModEnabled(mod.id, mod.enabled === false); void refresh(true); }}
                                    className={`h-5 w-9 rounded-full ${mod.enabled === false ? 'bg-[var(--st-track)]' : 'bg-[var(--st-accent)]'}`}
                                >
                                    <span className={`block h-3.5 w-3.5 rounded-full bg-[var(--st-knob)] transition-transform ${mod.enabled === false ? 'translate-x-[3px]' : 'translate-x-[18px]'}`} />
                                </button>
                                <button type="button" onClick={() => { removeMod(mod.id); void refresh(true); setNotice(lt("auto.c2ad33781c", "已卸载")); }} className="rounded-md bg-red-500/15 px-2 py-1 text-[9px] text-red-300">{lt("auto.200cf1550d", "卸载")}</button>
                            </div>
                        </div>
                        {mod.description && <div className="mt-1.5 line-clamp-2 text-[10px] leading-4 text-[color:var(--st-t2)]">{mod.description}</div>}
                    </div>
                ))}
            </div>
            <div className="mt-2 shrink-0 text-[9px] text-[color:var(--st-t2)]">{lt("auto.21c257d744", "已启用歌词动画")}{registrations.filter(item => item.kind === 'visualizer').length}{lt("auto.7aa383b53f", "/ 背景")}{registrations.filter(item => item.kind === 'background').length}</div>
        </div>
    );
}

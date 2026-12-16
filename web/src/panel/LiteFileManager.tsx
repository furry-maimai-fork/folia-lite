import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    ArrowLeft, ChevronRight, Copy, Download, File, FileArchive, Folder, MoveRight,
    PackageOpen, RefreshCw, ShieldAlert, Trash2, X,
} from 'lucide-react';
import {
    fsCopy, fsDelete, fsExtractMod, fsHasAllFilesAccess, fsInspectModZip, fsList,
    fsRequestAllFilesAccess, fsZipMod, modsPath, type FsEntry, type FsListing,
} from '../bridge';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt, ltp } from '../i18n/liteT';
type Side = 'left' | 'right';

// src/panel/LiteFileManager.tsx
// Two-pane file manager for the mods screen. The left pane is always the
// installed-mods folder; the right pane can browse shared storage. Copy and
// move validate the source as a real mod before touching anything.

const emptyListing = (path: string): FsListing => ({ ok: false, path, parent: path, entries: [] });

/** 原生的失败：优先按 code 翻译，老包/未收录的 code 退回原生中文兜底。 */
const fsErrorText = (result: { code?: string; error?: string; name?: string }, fallbackKey: string): string => {
    if (result.code === 'dest_exists' && result.name) {
        return ltp('fs.error.dest_exists', '已经有了：{{name}}', { name: result.name });
    }
    if (result.code) {
        return lt(`fs.error.${result.code}`, result.error || lt(fallbackKey, '操作失败'));
    }
    return result.error || lt(fallbackKey, '操作失败');
};


const formatSize = (size: number): string => {
    if (!size) return '';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

export default function LiteFileManager({ onClose }: { onClose: () => void }) {
    const { closing, close } = useLiteOverlayClose(onClose);
    useAndroidBack(true, close);
    const root = modsPath();
    const [left, setLeft] = useState<FsListing>(emptyListing(root));
    const [right, setRight] = useState<FsListing>(emptyListing(''));
    const [active, setActive] = useState<Side>('left');
    const [menu, setMenu] = useState<{ side: Side; entry: FsEntry } | null>(null);
    const [zipCheck, setZipCheck] = useState<{ status: 'idle' | 'checking' | 'valid' | 'invalid'; code?: string; error?: string }>({ status: 'idle' });
    const zipCheckToken = useRef(0);
    const longPressTimer = useRef(0);
    const longPressFired = useRef(false);
    const [allowed, setAllowed] = useState(fsHasAllFilesAccess());
    const [loading, setLoading] = useState(false);
    const [notice, setNotice] = useState('');

    const load = useCallback(async (side: Side, path: string) => {
        setLoading(true);
        const listing = fsList(path);
        if (listing.ok) {
            if (side === 'left') setLeft(listing);
            else setRight(listing);
        } else {
            /*
             * 失败的路径不能当成当前目录：原生回的失败项 `parent == path`，一 adopt 就会让
             * 「上一级」永久变灰，卡在那个目录里出不来（例如从 /storage/emulated 再往上到
             * /storage 被拒绝之后）。这里只提示错误，目录停在原处。
             */
            setNotice(fsErrorText(listing, 'fs.error.read_failed'));
        }
        setMenu(null);
        setLoading(false);
    }, []);

    const reload = useCallback(() => {
        // The app's own external-files mods directory is readable without
        // MANAGE_EXTERNAL_STORAGE; only the free-storage pane needs it.
        void load('left', root);
        if (allowed) void load('right', right.path || '');
    }, [allowed, load, right.path, root]);

    useEffect(() => {
        void load('left', root);
        if (allowed) void load('right', '');
    }, [allowed, load, root]);

    useEffect(() => {
        const check = () => {
            const next = fsHasAllFilesAccess();
            if (next === allowed) return;
            setAllowed(next);
            if (next) reload();
        };
        const onVisibility = () => {
            if (document.visibilityState === 'visible') check();
        };
        // WebView does not reliably emit window focus after returning from the
        // Android all-files permission screen. Poll while the manager is open.
        const timer = window.setInterval(check, 1000);
        window.addEventListener('focus', check);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', check);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [allowed, reload]);

    const setPathFor = (side: Side, path: string) => {
        setActive(side);
        void load(side, path);
    };

    const transfer = (move: boolean) => {
        if (!menu) {
            setNotice(lt("auto.5799ff6f9e", "先长按选一个模组文件夹"));
            return;
        }
        if (!menu.entry.dir || !menu.entry.mod) {
            setNotice(lt("auto.9cbc3532f3", "只能复制或移动带 mod.json 的模组文件夹"));
            return;
        }
        const target = menu.side === 'left' ? right.path : left.path;
        if (!target) {
            setNotice(lt("auto.e9b7d91fe2", "目标目录用不了"));
            return;
        }
        const result = fsCopy(menu.entry.path, target, move);
        if (!result.ok) {
            setNotice(fsErrorText(result, 'fs.error.copy_failed'));
            return;
        }
        setNotice(move
            ? ltp('fs.moved', '已移到 {{path}}', { path: result.target ?? '' })
            : ltp('fs.copied', '已复制到 {{path}}', { path: result.target ?? '' }));
        setMenu(null);
        reload();
    };

    const exportZip = () => {
        if (!menu || !menu.entry.dir || !menu.entry.mod) {
            setNotice(lt("auto.b6b375f233", "只能把有效模组文件夹导出成 zip"));
            return;
        }
        const target = menu.side === 'left' ? right.path : left.path;
        if (!target) {
            setNotice(lt("auto.e9b7d91fe2", "目标目录用不了"));
            return;
        }
        const result = fsZipMod(menu.entry.path, target);
        if (!result.ok) {
            setNotice(fsErrorText(result, 'fs.error.export_failed'));
            return;
        }
        setNotice(ltp('fs.exported', '已导出到 {{path}}', { path: result.target ?? '' }));
        setMenu(null);
    };

    const remove = () => {
        if (!menu) return;
        if (!window.confirm(ltp('fs.confirmDelete', '确定删掉「{{name}}」吗？', { name: menu.entry.name }))) return;
        const result = fsDelete(menu.entry.path);
        if (!result.ok) {
            setNotice(fsErrorText(result, 'fs.error.delete_failed'));
            return;
        }
        setNotice(ltp('fs.deleted', '已删掉 {{name}}', { name: menu.entry.name }));
        setMenu(null);
        reload();
    };

    const extract = () => {
        if (!menu || menu.entry.dir || !menu.entry.zip) {
            setNotice(lt("auto.cbab202b52", "请长按选一个模组 zip 包"));
            return;
        }
        if (zipCheck.status !== 'valid') {
            setNotice(zipCheck.status === 'checking'
                ? lt("auto.1a48d84fab", "正在检查压缩包…")
                : fsErrorText(zipCheck, 'fs.error.zip_no_manifest'));
            return;
        }
        const result = fsExtractMod(menu.entry.path);
        if (!result.ok) {
            setNotice(fsErrorText(result, 'fs.error.extract_failed'));
            return;
        }
        setNotice(ltp('fs.extracted', '已解压模组：{{id}}', { id: result.id ?? '' }));
        setMenu(null);
        void load('left', root);
    };

    const showMenu = (side: Side, entry: FsEntry) => {
        const token = ++zipCheckToken.current;
        setActive(side);
        setMenu({ side, entry });
        if (!entry.zip) {
            setZipCheck({ status: 'idle' });
            return;
        }
        setZipCheck({ status: 'checking' });
        const result = fsInspectModZip(entry.path);
        if (token !== zipCheckToken.current) return;
        setZipCheck(result.ok ? { status: 'valid' } : { status: 'invalid', code: result.code, error: result.error });
    };

    const startPress = (side: Side, entry: FsEntry) => {
        window.clearTimeout(longPressTimer.current);
        longPressFired.current = false;
        longPressTimer.current = window.setTimeout(() => {
            longPressFired.current = true;
            showMenu(side, entry);
        }, 450);
    };
    const cancelPress = () => window.clearTimeout(longPressTimer.current);

    const pane = (side: Side, listing: FsListing, title: string, fixed: boolean) => {
        const entries = listing.entries;
        return (
            <div
                className={`flex min-h-0 flex-col overflow-hidden rounded-xl border ${active === side ? 'border-[var(--st-accent)]' : 'border-[var(--st-line)]'} bg-[var(--st-card)]`}
                onClick={() => setActive(side)}
            >
                <div className="flex items-center gap-1 border-b border-[var(--st-line)] px-2 py-1.5">
                    <button
                        type="button"
                        disabled={(fixed && listing.path === root) || !listing.parent || listing.parent === listing.path
                            // /storage 和 /storage/emulated 是存储的「零级」目录，再往上必然没有读取权限，
                            // 直接禁用「上一级」，而不是让人点一次吃一次错。
                            || listing.path === '/storage' || listing.path === '/storage/emulated'}
                        onClick={() => setPathFor(side, listing.parent)}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[color:var(--st-t2)] disabled:opacity-25"
                        aria-label={lt("auto.53addb32d4", "上一级")}
                    >
                        <ArrowLeft size={13} />
                    </button>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-[10px] font-medium text-[color:var(--st-t1)]">{title}</div>
                        <div className="truncate font-mono text-[8px] text-[color:var(--st-t3)]">{listing.path || root}</div>
                    </div>
                    {!fixed && (
                        <button type="button" onClick={() => setPathFor(side, listing.path)} className="grid h-7 w-7 place-items-center rounded-md text-[color:var(--st-t2)]" aria-label={lt("auto.38108eaa1d", "刷新")}>
                            <RefreshCw size={12} />
                        </button>
                    )}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto py-1">
                    {entries.length === 0 && <div className="px-3 py-5 text-center text-[10px] text-[color:var(--st-t3)]">{lt("auto.e878e3c87b", "空文件夹")}</div>}
                    {entries.map(entry => {
                        const on = menu?.side === side && menu.entry.path === entry.path;
                        return (
                            <div
                                key={entry.path}
                                onPointerDown={event => {
                                    if (event.pointerType === 'mouse' && event.button !== 0) return;
                                    startPress(side, entry);
                                }}
                                onPointerUp={cancelPress}
                                onPointerLeave={cancelPress}
                                onPointerCancel={cancelPress}
                                onContextMenu={event => {
                                    event.preventDefault();
                                    cancelPress();
                                    showMenu(side, entry);
                                }}
                                onClick={() => {
                                    if (longPressFired.current) {
                                        longPressFired.current = false;
                                        return;
                                    }
                                    setActive(side);
                                    if (entry.dir) setPathFor(side, entry.path);
                                }}
                                className={`flex items-center gap-2 px-2 py-1.5 select-none ${on ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill)]'}`}
                            >
                                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-[var(--st-fill)] text-[color:var(--st-t2)]">
                                    {entry.dir ? <Folder size={14} /> : entry.zip ? <FileArchive size={14} /> : <File size={14} />}
                                </span>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                        <span className="truncate text-[10px] text-[color:var(--st-t1)]">{entry.name}</span>
                                        {entry.mod && <span className="shrink-0 rounded bg-emerald-400/15 px-1 py-0.5 text-[7px] text-emerald-300">{lt("auto.da121cbcd9", "模组")}</span>}
                                    </div>
                                    <div className="text-[8px] text-[color:var(--st-t3)]">
                                        {entry.dir ? lt("auto.46ecac2910", "文件夹") : formatSize(entry.size)}
                                    </div>
                                </div>
                                {entry.dir && (
                                    <button
                                        type="button"
                                        onClick={event => {
                                            event.stopPropagation();
                                            setPathFor(side, entry.path);
                                        }}
                                        className="grid h-6 w-6 place-items-center rounded text-[color:var(--st-t3)]"
                                        aria-label={lt("auto.ef2100558c", "进文件夹")}
                                    >
                                        <ChevronRight size={13} />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
                <div className="border-t border-[var(--st-line)] px-2 py-1 text-[8px] text-[color:var(--st-t3)]">
                    {fixed ? lt("auto.d450e5d590", "固定到模组目录") : lt("auto.ab61e67fef", "随时可切换")}
                </div>
            </div>
        );
    };

    return createPortal(
        <div
            className={`lite-page fixed inset-0 z-[320] flex flex-col bg-[var(--st-bg,#111214)] text-[var(--st-t1)]${closing ? ' lite-page-out' : ''}`}
            // 全屏页，四周要避开刘海/状态栏/手势区，否则顶栏会被状态栏压住、底部提示贴到导航条。
            style={{
                paddingTop: 'var(--lite-safe-top, env(safe-area-inset-top, 0px))',
                paddingRight: 'var(--lite-safe-right, env(safe-area-inset-right, 0px))',
                paddingBottom: 'var(--lite-safe-bottom, env(safe-area-inset-bottom, 0px))',
                paddingLeft: 'var(--lite-safe-left, env(safe-area-inset-left, 0px))',
            }}
        >
            <div className="flex items-center gap-2 border-b border-[var(--st-line)] px-3 py-2">
                <button type="button" onClick={close} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)]" aria-label={lt("auto.6c14bd7f6f", "关闭")}>
                    <X size={16} />
                </button>
                <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold">{lt("auto.3f2244c98f", "文件管理")}</div>
                    <div className="truncate text-[9px] text-[color:var(--st-t3)]">{lt("auto.4971a76d17", "左边固定模组 · 右边自由逛")}</div>
                </div>
                <button type="button" onClick={() => reload()} disabled={!allowed} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] disabled:opacity-40" aria-label={lt("auto.38108eaa1d", "刷新")}>
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>

            {!allowed && (
                <div className="m-3 flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[10px] leading-4 text-amber-200">
                    <ShieldAlert size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1">{lt("auto.02c1b175b0", "需要「文件访问权限」才能查看和复制模组")}</span>
                    <button type="button" onClick={fsRequestAllFilesAccess} className="shrink-0 rounded-full bg-amber-300 px-2.5 py-1 text-[9px] font-medium text-black">{lt("auto.762ec4b3a1", "去授权")}</button>
                </div>
            )}

            {notice && (
                <div className="mx-3 mt-2 rounded-lg bg-[var(--st-fill)] px-3 py-1.5 text-[9px] text-[color:var(--st-t2)]">{notice}</div>
            )}

            <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 p-2">
                {pane('left', left, lt("auto.27a9695b68", "模组目录"), true)}
                {pane('right', right, lt("auto.89266e3edc", "存储空间"), false)}
            </div>

            <div className="px-3 pb-2 text-[8px] text-[color:var(--st-t3)]">{lt("auto.5781315333", "点文件夹进去，长按可操作")}</div>

            {menu && (
                <div
                    className="fixed inset-0 z-[340] flex items-end justify-center bg-black/45 px-3 pt-3"
                    style={{ paddingBottom: 'max(12px, var(--lite-safe-bottom, env(safe-area-inset-bottom, 0px)))' }}
                    onClick={() => setMenu(null)}
                >
                    <div
                        className="w-full max-w-[420px] overflow-hidden rounded-2xl bg-[var(--st-card)] shadow-2xl ring-1 ring-[var(--st-line)]"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="border-b border-[var(--st-line)] px-4 py-3">
                            <div className="truncate text-[12px] font-medium">{menu.entry.name}</div>
                            <div className="mt-0.5 truncate font-mono text-[8px] text-[color:var(--st-t3)]">{menu.entry.path}</div>
                            {!menu.entry.mod && !menu.entry.zip && (
                                <div className="mt-1 text-[9px] text-amber-300">{lt("auto.9df98a398e", "不是有效模组，复制或移动会被拒收")}</div>
                            )}
                            {menu.entry.zip && (
                                <div className={`mt-1 text-[9px] ${zipCheck.status === 'valid' ? 'text-emerald-300' : zipCheck.status === 'invalid' ? 'text-red-300' : 'text-[color:var(--st-t3)]'}`}>
                                    {zipCheck.status === 'checking' ? lt("auto.068e7d5cf3", "正在查 mod.json…") : zipCheck.status === 'valid' ? lt("auto.b96797d256", "有效模组压缩包") : zipCheck.status === 'invalid' ? fsErrorText(zipCheck, 'fs.error.zip_no_manifest') : ''}
                                </div>
                            )}
                        </div>
                        <div className="grid grid-cols-2 gap-1 p-2">
                            {menu.entry.dir && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => transfer(false)}
                                        className="flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] hover:bg-[var(--st-fill)]"
                                    >
                                        <Copy size={15} />{lt("auto.5aaea46c43", "复制到另一边")}</button>
                                    <button
                                        type="button"
                                        onClick={() => transfer(true)}
                                        className="flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] hover:bg-[var(--st-fill)]"
                                    >
                                        <MoveRight size={15} />{lt("auto.f32ed3aae7", "移到另一边")}</button>
                                </>
                            )}
                            {menu.entry.mod && (
                                <button
                                    type="button"
                                    onClick={exportZip}
                                    className="col-span-2 flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] hover:bg-[var(--st-fill)]"
                                >
                                    <Download size={15} />{lt("auto.cbb4a8c211", "导出 ZIP 到另一边")}</button>
                            )}
                            <button
                                type="button"
                                onClick={remove}
                                className="col-span-2 flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] text-red-300 hover:bg-red-400/10"
                            >
                                <Trash2 size={15} />{lt("auto.3755f56f2f", "删除")}</button>
                            {menu.entry.zip && (
                                <button
                                    type="button"
                                    onClick={extract}
                                    disabled={zipCheck.status !== 'valid'}
                                    className="col-span-2 flex items-center gap-2 rounded-lg bg-[var(--st-accent)] px-3 py-3 text-left text-[11px] text-[var(--st-on-accent)] disabled:opacity-40"
                                >
                                    <PackageOpen size={15} />{lt("auto.8fe8a1ec62", "解压到模组目录")}</button>
                            )}
                        </div>
                        <button type="button" onClick={() => setMenu(null)} className="w-full border-t border-[var(--st-line)] py-3 text-[10px] text-[color:var(--st-t2)]">{lt("auto.4d0b4688c7", "取消")}</button>
                    </div>
                </div>
            )}
        </div>,
        document.body,
    );
}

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

type Side = 'left' | 'right';

// src/panel/LiteFileManager.tsx
// Two-pane file manager for the mods screen. The left pane is always the
// installed-mods folder; the right pane can browse shared storage. Copy and
// move validate the source as a real mod before touching anything.

const emptyListing = (path: string): FsListing => ({ ok: false, path, parent: path, entries: [] });

const formatSize = (size: number): string => {
    if (!size) return '';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / 1024 / 1024).toFixed(1)} MB`;
};

export default function LiteFileManager({ onClose }: { onClose: () => void }) {
    useAndroidBack(true, onClose);
    const root = modsPath();
    const [left, setLeft] = useState<FsListing>(emptyListing(root));
    const [right, setRight] = useState<FsListing>(emptyListing(''));
    const [active, setActive] = useState<Side>('left');
    const [menu, setMenu] = useState<{ side: Side; entry: FsEntry } | null>(null);
    const [zipCheck, setZipCheck] = useState<{ status: 'idle' | 'checking' | 'valid' | 'invalid'; error?: string }>({ status: 'idle' });
    const zipCheckToken = useRef(0);
    const longPressTimer = useRef(0);
    const longPressFired = useRef(false);
    const [allowed, setAllowed] = useState(fsHasAllFilesAccess());
    const [loading, setLoading] = useState(false);
    const [notice, setNotice] = useState('');

    const load = useCallback(async (side: Side, path: string) => {
        setLoading(true);
        const listing = fsList(path);
        if (side === 'left') setLeft(listing);
        else setRight(listing);
        setMenu(null);
        if (!listing.ok && listing.error) setNotice(listing.error);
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
            setNotice('先长按选择一个模组文件夹');
            return;
        }
        if (!menu.entry.dir || !menu.entry.mod) {
            setNotice('只能复制或移动有效模组文件夹（含 mod.json）');
            return;
        }
        const target = menu.side === 'left' ? right.path : left.path;
        if (!target) {
            setNotice('目标目录不可用');
            return;
        }
        const result = fsCopy(menu.entry.path, target, move);
        if (!result.ok) {
            setNotice(result.error || '操作失败');
            return;
        }
        setNotice(move ? `已移动到 ${result.target}` : `已复制到 ${result.target}`);
        setMenu(null);
        reload();
    };

    const exportZip = () => {
        if (!menu || !menu.entry.dir || !menu.entry.mod) {
            setNotice('只能把有效模组文件夹导出为 zip');
            return;
        }
        const target = menu.side === 'left' ? right.path : left.path;
        if (!target) {
            setNotice('目标目录不可用');
            return;
        }
        const result = fsZipMod(menu.entry.path, target);
        if (!result.ok) {
            setNotice(result.error || '导出失败');
            return;
        }
        setNotice(`已导出：${result.target}`);
        setMenu(null);
    };

    const remove = () => {
        if (!menu) return;
        if (!window.confirm(`删除「${menu.entry.name}」？`)) return;
        const result = fsDelete(menu.entry.path);
        if (!result.ok) {
            setNotice(result.error || '删除失败');
            return;
        }
        setNotice(`已删除：${menu.entry.name}`);
        setMenu(null);
        reload();
    };

    const extract = () => {
        if (!menu || menu.entry.dir || !menu.entry.zip) {
            setNotice('请长按选择一个模组 zip 文件');
            return;
        }
        if (zipCheck.status !== 'valid') {
            setNotice(zipCheck.status === 'checking' ? '正在检测压缩包…' : (zipCheck.error || '压缩包缺少 mod.json，不能解压'));
            return;
        }
        const result = fsExtractMod(menu.entry.path);
        if (!result.ok) {
            setNotice(result.error || '解压失败');
            return;
        }
        setNotice(`已解压模组：${result.id}`);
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
        setZipCheck(result.ok ? { status: 'valid' } : { status: 'invalid', error: result.error });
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
                        disabled={(fixed && listing.path === root) || !listing.parent || listing.parent === listing.path}
                        onClick={() => setPathFor(side, listing.parent)}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-[color:var(--st-t2)] disabled:opacity-25"
                        aria-label="上一级"
                    >
                        <ArrowLeft size={13} />
                    </button>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-[10px] font-medium text-[color:var(--st-t1)]">{title}</div>
                        <div className="truncate font-mono text-[8px] text-[color:var(--st-t3)]">{listing.path || root}</div>
                    </div>
                    {!fixed && (
                        <button type="button" onClick={() => setPathFor(side, listing.path)} className="grid h-7 w-7 place-items-center rounded-md text-[color:var(--st-t2)]" aria-label="刷新">
                            <RefreshCw size={12} />
                        </button>
                    )}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto py-1">
                    {entries.length === 0 && <div className="px-3 py-5 text-center text-[10px] text-[color:var(--st-t3)]">空目录</div>}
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
                                        {entry.mod && <span className="shrink-0 rounded bg-emerald-400/15 px-1 py-0.5 text-[7px] text-emerald-300">模组</span>}
                                    </div>
                                    <div className="text-[8px] text-[color:var(--st-t3)]">
                                        {entry.dir ? '文件夹' : formatSize(entry.size)}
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
                                        aria-label="进入文件夹"
                                    >
                                        <ChevronRight size={13} />
                                    </button>
                                )}
                            </div>
                        );
                    })}
                </div>
                <div className="border-t border-[var(--st-line)] px-2 py-1 text-[8px] text-[color:var(--st-t3)]">
                    {fixed ? '固定为模组目录' : '可自由切换'}
                </div>
            </div>
        );
    };

    return createPortal(
        <div className="fixed inset-0 z-[320] flex flex-col bg-[var(--st-bg,#111214)] text-[var(--st-t1)]">
            <div className="flex items-center gap-2 border-b border-[var(--st-line)] px-3 py-2">
                <button type="button" onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)]" aria-label="关闭">
                    <X size={16} />
                </button>
                <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold">文件管理</div>
                    <div className="truncate text-[9px] text-[color:var(--st-t3)]">左侧固定模组 · 右侧自由浏览</div>
                </div>
                <button type="button" onClick={() => reload()} disabled={!allowed} className="grid h-8 w-8 place-items-center rounded-lg bg-[var(--st-fill)] disabled:opacity-40" aria-label="刷新">
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>

            {!allowed && (
                <div className="m-3 flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[10px] leading-4 text-amber-200">
                    <ShieldAlert size={16} className="shrink-0" />
                    <span className="min-w-0 flex-1">需要「所有文件访问权限」才能浏览和复制模组。</span>
                    <button type="button" onClick={fsRequestAllFilesAccess} className="shrink-0 rounded-full bg-amber-300 px-2.5 py-1 text-[9px] font-medium text-black">去授权</button>
                </div>
            )}

            {notice && (
                <div className="mx-3 mt-2 rounded-lg bg-[var(--st-fill)] px-3 py-1.5 text-[9px] text-[color:var(--st-t2)]">{notice}</div>
            )}

            <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 p-2">
                {pane('left', left, '模组目录', true)}
                {pane('right', right, '存储空间', false)}
            </div>

            <div className="px-3 pb-2 text-[8px] text-[color:var(--st-t3)]">
                单击文件夹直接进入 · 长按文件或文件夹进行操作
            </div>

            {menu && (
                <div className="fixed inset-0 z-[340] flex items-end justify-center bg-black/45 p-3" onClick={() => setMenu(null)}>
                    <div
                        className="w-full max-w-[420px] overflow-hidden rounded-2xl bg-[var(--st-card)] shadow-2xl ring-1 ring-[var(--st-line)]"
                        onClick={event => event.stopPropagation()}
                    >
                        <div className="border-b border-[var(--st-line)] px-4 py-3">
                            <div className="truncate text-[12px] font-medium">{menu.entry.name}</div>
                            <div className="mt-0.5 truncate font-mono text-[8px] text-[color:var(--st-t3)]">{menu.entry.path}</div>
                            {!menu.entry.mod && !menu.entry.zip && (
                                <div className="mt-1 text-[9px] text-amber-300">不是有效模组结构，复制/移动会被拒绝</div>
                            )}
                            {menu.entry.zip && (
                                <div className={`mt-1 text-[9px] ${zipCheck.status === 'valid' ? 'text-emerald-300' : zipCheck.status === 'invalid' ? 'text-red-300' : 'text-[color:var(--st-t3)]'}`}>
                                    {zipCheck.status === 'checking' ? '正在检测 mod.json…' : zipCheck.status === 'valid' ? '有效模组压缩包' : zipCheck.status === 'invalid' ? (zipCheck.error || '缺少 mod.json') : ''}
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
                                        <Copy size={15} /> 复制到对面
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => transfer(true)}
                                        className="flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] hover:bg-[var(--st-fill)]"
                                    >
                                        <MoveRight size={15} /> 移动到对面
                                    </button>
                                </>
                            )}
                            {menu.entry.mod && (
                                <button
                                    type="button"
                                    onClick={exportZip}
                                    className="col-span-2 flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] hover:bg-[var(--st-fill)]"
                                >
                                    <Download size={15} /> 导出 ZIP 到对面
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={remove}
                                className="col-span-2 flex items-center gap-2 rounded-lg px-3 py-3 text-left text-[11px] text-red-300 hover:bg-red-400/10"
                            >
                                <Trash2 size={15} /> 删除
                            </button>
                            {menu.entry.zip && (
                                <button
                                    type="button"
                                    onClick={extract}
                                    disabled={zipCheck.status !== 'valid'}
                                    className="col-span-2 flex items-center gap-2 rounded-lg bg-[var(--st-accent)] px-3 py-3 text-left text-[11px] text-[var(--st-on-accent)] disabled:opacity-40"
                                >
                                    <PackageOpen size={15} /> 解压到模组目录
                                </button>
                            )}
                        </div>
                        <button type="button" onClick={() => setMenu(null)} className="w-full border-t border-[var(--st-line)] py-3 text-[10px] text-[color:var(--st-t2)]">取消</button>
                    </div>
                </div>
            )}
        </div>,
        document.body,
    );
}

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    ArrowLeft, ChevronRight, Copy, File, FileArchive, Folder, MoveRight,
    PackageOpen, RefreshCw, ShieldAlert, X,
} from 'lucide-react';
import {
    fsCopy, fsExtractMod, fsHasAllFilesAccess, fsList, fsRequestAllFilesAccess,
    modsPath, type FsEntry, type FsListing,
} from '../bridge';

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
    const root = modsPath();
    const [left, setLeft] = useState<FsListing>(emptyListing(root));
    const [right, setRight] = useState<FsListing>(emptyListing(''));
    const [active, setActive] = useState<Side>('left');
    const [selected, setSelected] = useState<{ side: Side; entry: FsEntry } | null>(null);
    const [allowed, setAllowed] = useState(fsHasAllFilesAccess());
    const [loading, setLoading] = useState(false);
    const [notice, setNotice] = useState('');

    const load = useCallback(async (side: Side, path: string) => {
        setLoading(true);
        const listing = fsList(path);
        if (side === 'left') setLeft(listing);
        else setRight(listing);
        setSelected(null);
        if (!listing.ok && listing.error) setNotice(listing.error);
        setLoading(false);
    }, []);

    const reload = useCallback(() => {
        if (!allowed) return;
        void load('left', root);
        void load('right', right.path || '');
    }, [allowed, load, right.path, root]);

    useEffect(() => {
        if (allowed) {
            void load('left', root);
            void load('right', '');
        }
    }, [allowed, load, root]);

    useEffect(() => {
        const onFocus = () => {
            const next = fsHasAllFilesAccess();
            setAllowed(next);
            if (next) reload();
        };
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [reload]);

    const other = active === 'left' ? right : left;
    const setPathFor = (side: Side, path: string) => {
        setActive(side);
        void load(side, path);
    };

    const transfer = (move: boolean) => {
        if (!selected) {
            setNotice('先选择一个模组文件夹');
            return;
        }
        if (!selected.entry.dir || !selected.entry.mod) {
            setNotice('只能复制或移动有效模组文件夹（含 mod.json）');
            return;
        }
        const target = active === 'left' ? right.path : left.path;
        if (!target) {
            setNotice('目标目录不可用');
            return;
        }
        const result = fsCopy(selected.entry.path, target, move);
        if (!result.ok) {
            setNotice(result.error || '操作失败');
            return;
        }
        setNotice(move ? `已移动到 ${result.target}` : `已复制到 ${result.target}`);
        reload();
    };

    const extract = () => {
        if (!selected || selected.entry.dir || !selected.entry.zip) {
            setNotice('请选择一个模组 zip 文件');
            return;
        }
        const result = fsExtractMod(selected.entry.path);
        if (!result.ok) {
            setNotice(result.error || '解压失败');
            return;
        }
        setNotice(`已解压模组：${result.id}`);
        void load('left', root);
    };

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
                        disabled={fixed || !listing.parent || listing.parent === listing.path}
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
                        const on = selected?.side === side && selected.entry.path === entry.path;
                        return (
                            <div
                                key={entry.path}
                                onClick={() => { setActive(side); setSelected({ side, entry }); }}
                                className={`flex items-center gap-2 px-2 py-1.5 ${on ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill)]'}`}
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

            <div className="flex items-center gap-1.5 border-t border-[var(--st-line)] px-2 py-2">
                <button type="button" onClick={() => transfer(false)} disabled={!allowed} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--st-fill)] py-2 text-[10px] disabled:opacity-40">
                    <Copy size={13} /> 复制到对面
                </button>
                <button type="button" onClick={() => transfer(true)} disabled={!allowed} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--st-fill)] py-2 text-[10px] disabled:opacity-40">
                    <MoveRight size={13} /> 移动到对面
                </button>
                <button type="button" onClick={extract} disabled={!allowed} className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--st-accent)] py-2 text-[10px] text-[var(--st-on-accent)] disabled:opacity-40">
                    <PackageOpen size={13} /> 解压模组
                </button>
            </div>
            <div className="px-3 pb-2 text-[8px] text-[color:var(--st-t3)]">
                {active === 'left' ? '当前操作：左侧' : '当前操作：右侧'} · 目标为另一侧当前目录
                {other.path ? ` · ${other.path}` : ''}
            </div>
        </div>,
        document.body,
    );
}

import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { getAppFilter, listInstalledApps, setAppFilter } from '../bridge';
import { useAndroidBack } from '../app/androidBack';

type Props = {
    kind: 'overlay' | 'remote';
    title: string;
    onClose: () => void;
};

/** 悬浮窗/妙控窗的“仅在指定应用显示”应用选择器。 */
export default function LiteAppFilter({ kind, title, onClose }: Props) {
    // 盖住整页的选择器：返回键先关它，不要落到原生那边退页/退后台。
    useAndroidBack(true, onClose);
    const [apps, setApps] = useState<Array<{ package: string; label: string }>>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [query, setQuery] = useState('');
    const [loading, setLoading] = useState(true);
    const [mode, setMode] = useState<'allow' | 'deny'>('allow');

    useEffect(() => {
        setApps(listInstalledApps());
        const current = getAppFilter(kind);
        setSelected(new Set(current.packages.split(',').map(item => item.trim()).filter(Boolean)));
        setMode(current.mode === 'deny' ? 'deny' : 'allow');
        setLoading(false);
    }, [kind]);

    const save = () => {
        setAppFilter(kind, true, Array.from(selected).join(','), mode);
        onClose();
    };
    const list = apps.filter(app => !query || app.label.toLowerCase().includes(query.toLowerCase()) || app.package.includes(query));

    return (
        <div className="fixed inset-0 z-[350] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
            <div className="lite-ui-zoom flex h-[70vh] w-full max-w-[480px] flex-col overflow-hidden rounded-2xl border border-[var(--st-line2)] bg-[var(--st-win)]" onClick={event => event.stopPropagation()}>
                <div className="flex shrink-0 items-center justify-between border-b border-[var(--st-line)] px-4 py-3">
                    <div className="text-[14px] font-semibold text-[color:var(--st-t1)]">{title} · 选择应用</div>
                    <button type="button" onClick={onClose} aria-label="关闭" className="text-[color:var(--st-t2)]"><X size={18} /></button>
                </div>
                <div className="shrink-0 px-3 pt-2">
                    <button
                        type="button"
                        onClick={() => setMode(value => value === 'allow' ? 'deny' : 'allow')}
                        className="mb-2 w-full rounded-lg bg-[var(--st-fill2)] py-1.5 text-[11px] text-[color:var(--st-t2)]"
                    >
                        {mode === 'allow' ? '白名单：仅勾选的应用显示' : '黑名单：勾选的应用不显示'}
                    </button>
                </div>
                <div className="shrink-0 px-3 py-2">
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--st-fill)] px-2 py-1.5">
                        <Search size={14} className="text-[color:var(--st-t2)]" />
                        <input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索应用" className="w-full bg-transparent text-[12px] text-[color:var(--st-t1)] outline-none" />
                    </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2">
                    {loading && <div className="p-3 text-[11px] text-[color:var(--st-t2)]">正在获取应用列表…</div>}
                    {!loading && list.length === 0 && <div className="p-3 text-[11px] text-[color:var(--st-t2)]">没有找到应用</div>}
                    {list.map(app => (
                        <button
                            key={app.package}
                            type="button"
                            onClick={() => setSelected(prev => {
                                const next = new Set(prev);
                                if (next.has(app.package)) next.delete(app.package); else next.add(app.package);
                                return next;
                            })}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-[var(--st-fill)]"
                        >
                            <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${selected.has(app.package) ? 'border-[var(--st-accent)] bg-[var(--st-accent)]' : 'border-[var(--st-line2)]'}`}>
                                {selected.has(app.package) && <span className="text-[10px] text-[color:var(--st-on-accent)]">✓</span>}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12px] text-[color:var(--st-t1)]">{app.label}</span>
                                <span className="block truncate text-[9px] text-[color:var(--st-t2)]">{app.package}</span>
                            </span>
                        </button>
                    ))}
                </div>
                <div className="shrink-0 border-t border-[var(--st-line)] px-4 py-3">
                    <button type="button" onClick={save} className="w-full rounded-lg bg-[var(--st-accent)] py-2 text-[12px] text-[color:var(--st-on-accent)]">保存</button>
                </div>
            </div>
        </div>
    );
}

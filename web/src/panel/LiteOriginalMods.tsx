import React, { Component, useEffect, useState, type ReactNode } from 'react';
import LiteModMarket from './LiteModMarket';
import { loadLiteMods } from '../app/liteMods';
import { fetchModMarketCatalogAsync, fetchModMarketReadme, installMarketMod, listMods, modsPath, openModsFolder, removeMod, setModEnabled } from '../bridge';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt } from '../i18n/liteT';
/** 用原版 ModsWindow + 一个只覆盖本页生命周期的 electron.mods 桥。 */
const runtime = (mods: ReturnType<typeof listMods>) => mods.map(mod => ({
    id: mod.id,
    name: mod.name,
    version: mod.version || null,
    author: mod.author || null,
    description: mod.description || null,
    permissions: [],
    status: 'ready',
    error: null,
    enabled: mod.enabled !== false,
    trustStale: false,
    // 原生确认“从市场安装且文件未被改写”的副本，按上游的市场来源签名副本处理下架提示；
    // 手动导入、改写过的本地副本、内置/开发来源永远不会得到这个状态。
    signature: mod.marketOrigin
        ? { status: 'verified' as const, keyId: null, keyLabel: null, signedAt: null }
        : { status: 'unsigned' as const, keyId: null, keyLabel: null, signedAt: null },
    devSource: false,
    experimental: [],
    embedOrigins: [],
    folia: null,
    hasMain: false,
    clientUrl: null,
    tier: 'user',
}));

const payload = () => {
    const mods = runtime(listMods());
    return { mods, ffmpeg: { available: false, path: null, version: null, candidates: [] }, directories: [modsPath()], startSkipped: false };
};

const api = {
    listMods: async () => payload(),
    setModEnabled: async (id: string, enabled: boolean) => {
        setModEnabled(id, enabled);
        await loadLiteMods(true);
        return { ok: true, mods: payload().mods };
    },
    uninstallMod: async (id: string) => {
        removeMod(id);
        return { ok: true, mods: payload().mods };
    },
    openModsDirectory: async () => {
        openModsFolder();
        return { ok: true, directory: modsPath() };
    },
    getMarketCatalog: async () => {
        const answer = await fetchModMarketCatalogAsync();
        if (!answer.ok) return { ok: false, error: answer.error || 'market-error' };
        try {
            return { ok: true, catalog: JSON.parse(answer.body) };
        } catch {
            return { ok: false, error: 'market-format' };
        }
    },
    getMarketReadme: async (url: string) => {
        const answer = fetchModMarketReadme(url);
        return answer.ok ? { ok: true, text: answer.body } : { ok: false, error: answer.error || 'readme-error' };
    },
    installFromMarket: async (id: string) => {
        const answer = await fetchModMarketCatalogAsync();
        if (!answer.ok) return { ok: false, error: answer.error || 'market-error' };
        const catalog = JSON.parse(answer.body) as {
            mods?: Array<{ id: string; download?: { url: string; sha256: string } }>;
            delisted?: Array<{ id: string; reason?: string | null }>;
        };
        if (catalog.delisted?.some(entry => entry.id === id)) return { ok: false, error: 'market-mod-delisted' };
        const entry = catalog.mods?.find(item => item.id === id);
        if (!entry?.download) return { ok: false, error: 'market-mod-not-found' };
        const result = await installMarketMod(entry.download.url, entry.download.sha256, undefined, id);
        return { ...result, mods: payload().mods };
    },
    getModStorageUsage: async () => ({ ok: false }),
    clearModCache: async () => ({ ok: false }),
    getFfmpegStatus: async () => ({ available: false, path: null, version: null, candidates: [] }),
    subscribeModsState: () => () => {},
    subscribeModLogs: () => () => {},
    subscribeExportProgress: () => () => {},
    subscribeMarketProgress: () => () => {},
};

type Props = { theme: unknown; onClose: () => void };

class ModsErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export default function LiteOriginalMods({ theme, onClose }: Props) {
    const { closing, close } = useLiteOverlayClose(onClose);
    // 原版模组窗口整页盖住播放页：返回键先关它。
    useAndroidBack(true, close);
    const [ModsWindow, setModsWindow] = useState<React.ComponentType<{ isDaylight: boolean; theme: never; onClose: () => void }> | null>(null);
    const [failed, setFailed] = useState(false);
    const previous = (window as unknown as { electron?: unknown }).electron;
    (window as unknown as { electron: unknown }).electron = { ...(previous as object | undefined), mods: api };
    useEffect(() => {
        let alive = true;
        import('@/mods/market/ModsWindow')
            .then(module => { if (alive) setModsWindow(() => module.default); })
            .catch(() => { if (alive) setFailed(true); });
        return () => {
            alive = false;
            (window as unknown as { electron: unknown }).electron = previous;
        };
    }, [previous]);
    const fallback = <LiteModMarket onClose={close} />;
    if (failed) return <div className={`lite-overlay fixed inset-0 z-[400] bg-[var(--st-win)] p-3${closing ? ' lite-overlay-out' : ''}`}>{fallback}</div>;
    return (
        <div className={`lite-overlay fixed inset-0 z-[400] flex items-center justify-center bg-black/50 p-2${closing ? ' lite-overlay-out' : ''}`}>
            {ModsWindow ? (
                <ModsErrorBoundary fallback={<div className="fixed inset-0 z-[401] bg-[var(--st-win)] p-3">{fallback}</div>}>
                    <ModsWindow isDaylight={false} theme={theme as never} onClose={close} />
                </ModsErrorBoundary>
            ) : (
                <div className="rounded-xl bg-[var(--st-win)] px-4 py-3 text-[12px] text-[color:var(--st-t2)]">{lt("auto.18fe018fe8", "正在打开模组市场…")}</div>
            )}
        </div>
    );
}

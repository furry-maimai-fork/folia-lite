import { useEffect, useState } from 'react';
import { Check, Copy, Disc3, Download, GitBranch, RefreshCw } from 'lucide-react';
import { PanelIconButton } from '@/components/panelTab/shell/PanelIconButton';
import { PanelRow } from '@/components/panelTab/shell/PanelRow';
import { GroupLine } from '@/components/panelTab/shell/GroupLine';
import { checkForUpdate, copyText, openDownloadPage, openUrl } from '../bridge';
import type { LiteModel } from '../app/useLiteModel';

// src/panel/LiteAboutTab.tsx
// 面板的「关于」页：版本、这个版本的仓库地址、QQ 群号。仓库点图标用系统浏览器打开，
// 群号点一下复制（原生 ClipboardManager，WebView 里也能用）。

const REPO_URL = 'https://github.com/furry-maimai-fork/folia-lite';
const REPO_LABEL = 'github.com/furry-maimai-fork/folia-lite';
const QQ_GROUP = '1050229473';

type Props = {
    model: LiteModel;
};

export default function LiteAboutTab({ model }: Props) {
    const [copied, setCopied] = useState(false);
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
                label="QQ 群"
                hint={copied ? '已复制群号' : `${QQ_GROUP}（点右边复制）`}
            >
                <PanelIconButton label={copied ? '已复制' : '复制群号'} onClick={copyGroup} filled={copied}>
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                </PanelIconButton>
            </PanelRow>

            <div className="px-1 pb-2 pt-3 text-center text-[11px] leading-5 text-[color:var(--st-t3)]">
                界面组件来自 Folia 原版
                <br />
                by maimai · 开源协议 AGPL-3.0
            </div>
        </div>
    );
}

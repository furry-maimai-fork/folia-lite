import { createPortal } from 'react-dom';
import { BellOff, Download, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { openDownloadPage } from '../bridge';
import { useLiteOverlayClose } from '../panel/useLiteOverlayClose';

import { lt } from '../i18n/liteT';
type Props = {
    version: string;
    url: string;
    notes?: string;
    onLater: () => void;
    onIgnore: () => void;
};

// Release 正文按语言分段（2.3.x 起一直这么写）。弹窗只挑当前界面语言那一段，
// 没有分段（比如只有一段中文）或还没加这个语言时，就把整份正文显示出来。
const NOTES_HEADING_BY_LANGUAGE: Record<string, string> = {
    'zh-CN': '简体中文',
    'zh-TW': '繁體中文',
    en: 'English',
    in: 'Bahasa Indonesia',
    vi: 'Tiếng Việt',
    miao: '简体喵文',
};
const NOTES_HEADINGS = new Set(Object.values(NOTES_HEADING_BY_LANGUAGE));
const plainHeading = (line: string) => line.replace(/^[\s#>*_-]+/, '').replace(/[\s#*]+$/, '').trim();

const pickReleaseNotes = (body: string, language: string): string => {
    const wanted = NOTES_HEADING_BY_LANGUAGE[language];
    if (!wanted || !body) return body;
    const lines = body.split('\n');
    const start = lines.findIndex(line => plainHeading(line) === wanted);
    if (start < 0) return body;
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index += 1) {
        if (NOTES_HEADINGS.has(plainHeading(lines[index]))) {
            end = index;
            break;
        }
    }
    return lines.slice(start + 1, end).join('\n').trim() || body;
};

// src/app/LiteUpdateDialog.tsx
// 启动检查到新版本时的弹窗；「此版本不再提示」只忽略这一个版本。
export default function LiteUpdateDialog({ version, url, notes = '', onLater, onIgnore }: Props) {
    const { i18n } = useTranslation();
    const later = useLiteOverlayClose(onLater);
    const ignore = useLiteOverlayClose(onIgnore);
    const closing = later.closing || ignore.closing;
    const releaseNotes = pickReleaseNotes(notes.replace(/\r\n/g, '\n').trim(), i18n.language);
    return createPortal(
        <div
            className={`lite-overlay fixed inset-0 z-[260] flex items-center justify-center bg-black/55 px-5 backdrop-blur-[2px]${closing ? ' lite-overlay-out' : ''}`}
            onClick={later.close}
        >
            <div
                className="w-full max-w-[340px] overflow-hidden rounded-2xl border border-white/10 bg-[#17171a] p-5 text-[#f4f4f5] shadow-2xl"
                onClick={event => event.stopPropagation()}
            >
                <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
                        <Sparkles size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="text-[16px] font-semibold leading-6">{lt("auto.01047404ef", "有新版本了")}</div>
                        <div className="mt-0.5 text-[12px] text-white/55">Folia-Lite v{version}</div>
                    </div>
                    <button
                        type="button"
                        aria-label={lt("auto.52b7c8fada", "稍后再说")}
                        onClick={later.close}
                        className="rounded-lg p-1 text-white/45 transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <X size={16} />
                    </button>
                </div>

                <p className="mt-4 text-[12px] leading-5 text-white/60">{lt("auto.6b553772bd", "有新版本，下载后覆盖安装就行，数据和设置会留着")}</p>

                {releaseNotes ? (
                    <div className="mt-4">
                        <div className="mb-1.5 text-[11px] font-medium text-white/45">
                            {lt("update.changelog", "更新日志")}
                        </div>
                        <div className="max-h-[220px] select-text overflow-y-auto overscroll-contain whitespace-pre-wrap break-words rounded-xl border border-white/[0.06] bg-white/[0.05] px-3 py-2.5 text-[11.5px] leading-[1.7] text-white/70">
                            {releaseNotes}
                        </div>
                    </div>
                ) : null}

                <button
                    type="button"
                    disabled={!url}
                    onClick={() => {
                        openDownloadPage();
                        later.close();
                    }}
                    className="mt-4 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-white text-[13px] font-medium text-black transition-transform active:scale-[0.98] disabled:opacity-40"
                >
                    <Download size={15} />{lt("auto.c1f18f4e0a", "下载更新")}</button>

                <div className="mt-2 flex items-center gap-2">
                    <button
                        type="button"
                        onClick={later.close}
                        className="h-9 flex-1 rounded-xl text-[12px] text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                    >{lt("auto.479fcc1cc0", "稍后")}</button>
                    <button
                        type="button"
                        onClick={ignore.close}
                        className="flex h-9 flex-1 items-center justify-center gap-1 rounded-xl text-[12px] text-white/45 transition-colors hover:bg-white/10 hover:text-white/80"
                    >
                        <BellOff size={13} />{lt("auto.5c957afe1d", "这个版本不再提示")}</button>
                </div>
            </div>
        </div>,
        document.body,
    );
}

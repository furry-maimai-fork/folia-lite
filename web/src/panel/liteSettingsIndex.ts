// 设置搜索：静态索引（liteSettingsStatic.ts）+ 按路径展开分区后定位。
//
// 索引里每一项都写好了「点哪几下行才能到它」，这里只按路径重放点击：
//   · 目标已经在页面上（用户自己展开过）→ 一次都不点，直接滚过去闪一下；
//   · 目标当前不显示（比如「妙控窗」关着）→ 退而高亮那个把关的开关，并告诉用户先打开它。
// 以前按 DOM 文案猜分区、再「顺手点一下入口」的做法会重复点击：入口开了又被点关，
// 表现就是分区闪一下、什么都没留下。

import i18n from 'i18next';
import { LITE_SETTINGS, type SettingStep, type StaticSettingEntry } from './liteSettingsStatic';

export type LiteSettingEntry = StaticSettingEntry & {
    keywords: string[];
    displayLabel: string;
    displaySection: string;
};

export type OpenResult = {
    status: 'opened' | 'gated' | 'missing';
    /** 没直接找到时，实际高亮的是哪个开关。 */
    gateLabel?: string;
};

const LANGUAGES = ['en', 'zh-CN', 'miao', 'zh-TW', 'in', 'vi'];
const FLASH_CLASS = 'lite-setting-flash';
const wait = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

type Translate = (key: string, fallback: string) => string;

const norm = (value: string) => (value || '').replace(/\s+/g, ' ').trim();

const text = (entry: StaticSettingEntry, translate: Translate) => (
    entry.labelKey ? translate(entry.labelKey, entry.label) : entry.label
);

const keywords = (entry: StaticSettingEntry, translate: Translate): string[] => {
    /*
     * 只收这一项自己的文案 + 五种语言。分区名不再算关键词：以前把 path 里的「妙控窗与显示」
     * 也算进去，搜「妙控窗」会连白名单、时长、强制横屏一起列出来，前 12 条全是噪音。
     */
    const values = new Set<string>([text(entry, translate), entry.label]);
    if (entry.labelKey) {
        for (const language of LANGUAGES) {
            const value = i18n.getResource(language, 'translation', entry.labelKey);
            if (typeof value === 'string' && value.trim()) values.add(value);
        }
    }
    return [...values].filter(Boolean);
};

const sectionLabel = (entry: StaticSettingEntry) => {
    const last = [...entry.path].reverse().find(step => step.row || step.tab);
    return last?.row ?? last?.tab ?? '';
};

export function searchSettings(query: string, translate: Translate): LiteSettingEntry[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return LITE_SETTINGS
        .map(entry => ({
            ...entry,
            keywords: keywords(entry, translate),
            displayLabel: text(entry, translate),
            displaySection: sectionLabel(entry),
        }))
        .filter(entry => entry.keywords.some(value => value.toLowerCase().includes(needle)))
        .sort((a, b) => {
            const aStart = a.displayLabel.toLowerCase().startsWith(needle) ? 0 : 1;
            const bStart = b.displayLabel.toLowerCase().startsWith(needle) ? 0 : 1;
            return aStart - bStart || a.displayLabel.localeCompare(b.displayLabel);
        })
        .slice(0, 12);
}

// ── DOM 定位 ─────────────────────────────────────────────────────────────

const settingsPanel = () => document.querySelector<HTMLElement>('.lite-panel');
const isVisible = (element: HTMLElement) => element.getClientRects().length > 0;
/** 搜索结果下拉本身就是一堆同名按钮，定位时要把它排除掉。 */
const inSearchBox = (element: HTMLElement) => Boolean(element.closest('[data-lite-search]'));

/** 最上层的设置弹层（含 portal 到 body / .lite-app 的那些）。 */
const topOverlay = (): HTMLElement | null => {
    const overlays = Array.from(document.querySelectorAll<HTMLElement>('.lite-overlay:not(.lite-overlay-out)'))
        .filter(isVisible);
    return overlays[overlays.length - 1] ?? null;
};

/** 一行的标题文字：优先读 aria-labelledby 指到的那个元素。 */
const rowLabel = (row: HTMLElement): string => {
    const id = row.getAttribute('aria-labelledby');
    if (id) {
        const labelEl = document.getElementById(id);
        if (labelEl) return norm(labelEl.textContent || '');
    }
    return norm((row.innerText || '').split('\n')[0] || '');
};

/** 在给定范围内找一条设置行。 */
const findRow = (root: ParentNode, label: string): HTMLElement | null => {
    const wanted = norm(label);
    for (const row of Array.from(root.querySelectorAll<HTMLElement>('[role="group"][aria-labelledby]'))) {
        if (rowLabel(row) === wanted && isVisible(row)) return row;
    }
    return null;
};

const buttonText = (button: HTMLElement) => norm(button.innerText || button.textContent || '');

const findRowAction = (row: HTMLElement): HTMLElement | null => {
    const buttons = Array.from(row.querySelectorAll<HTMLElement>('button'));
    return buttons.find(button => /^(打开|查看|调整|时长|设置)$/.test(buttonText(button)))
        ?? buttons.find(button => /^(打开|进入)/.test(button.getAttribute('aria-label') || ''))
        ?? null;
};

const findRowButton = (row: HTMLElement, action: string): HTMLElement | null => {
    const wanted = norm(action);
    const buttons = Array.from(row.querySelectorAll<HTMLElement>('button'));
    return buttons.find(button => buttonText(button) === wanted)
        ?? buttons.find(button => norm(button.getAttribute('aria-label') || '') === wanted)
        ?? null;
};

const findButtonByText = (root: ParentNode, pattern: RegExp): HTMLElement | null => (
    Array.from(root.querySelectorAll<HTMLElement>('button'))
        .find(button => pattern.test(buttonText(button)) && isVisible(button)) ?? null
);

const findTabButton = (root: ParentNode, tab: string): HTMLElement | null => {
    const wanted = norm(tab);
    const dock = root.querySelector<HTMLElement>('[data-ponder-panel-tab-button]')?.closest('[role="group"]');
    if (dock) {
        const inDock = Array.from(dock.querySelectorAll<HTMLElement>('button'))
            .find(button => buttonText(button) === wanted);
        if (inDock) return inDock;
    }
    return Array.from(root.querySelectorAll<HTMLElement>('button'))
        .find(button => buttonText(button) === wanted && isVisible(button)) ?? null;
};

/**
 * 找目标本身：先找设置行，再找按钮（文字或 aria-label），最后找文字正好等于它的最内层元素。
 * 字体弹层、频谱弹层这些不是 PanelRow 画的，只能靠文字命中。
 */
const findTarget = (root: ParentNode, label: string): HTMLElement | null => {
    const wanted = norm(label);
    if (!wanted) return null;
    const row = findRow(root, wanted);
    if (row) return row;
    const button = Array.from(root.querySelectorAll<HTMLElement>('button'))
        .find(item => isVisible(item) && !inSearchBox(item) && (buttonText(item) === wanted
            || norm(item.getAttribute('aria-label') || '') === wanted));
    if (button) return button;
    const leaves = Array.from(root.querySelectorAll<HTMLElement>('span, div, p, label, li'))
        .filter(element => isVisible(element) && !inSearchBox(element) && norm(element.textContent || '') === wanted);
    // 取最内层那个，避免闪到整块容器。
    return leaves.find(element => !leaves.some(other => other !== element && element.contains(other)))
        ?? leaves[0]
        ?? null;
};

/**
 * 高亮闪一下。
 *
 * 不能只 addClass 就完事：打开弹层/选择器、或者原生状态轮询引起的重画，都会把这一行换成
 * 新节点（旧节点脱离文档，类名跟着一起没了）。这里在 1.2 秒内反复补：节点掉了就按
 * `resolve` 重新找一次，保证用户一定能看到。
 */
const flash = (element: HTMLElement, resolve?: () => HTMLElement | null) => {
    let current = element;
    current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const startedAt = performance.now();
    const tick = () => {
        if (!current.isConnected) {
            const next = resolve?.();
            if (next) {
                current = next;
                current.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
        }
        current.classList.add(FLASH_CLASS);
        if (performance.now() - startedAt < 1200) {
            window.setTimeout(tick, 90);
        } else {
            current.classList.remove(FLASH_CLASS);
        }
    };
    tick();
};

/** 重放一条路径，返回最后所在的范围（最后打开的弹层 / 设置面板 / document）。 */
const walkPath = async (steps: SettingStep[]): Promise<ParentNode | null> => {
    let root: ParentNode = settingsPanel() ?? document;
    for (const step of steps) {
        if (step.tab) {
            const tab = findTabButton(settingsPanel() ?? document, step.tab);
            if (!tab) return null;
            tab.click();
            await wait(280);
            root = settingsPanel() ?? document;
            continue;
        }
        if (step.trigger) {
            const trigger = document.querySelector<HTMLElement>(
                `button[aria-label="${step.trigger.trim()}"][aria-haspopup="true"]`,
            );
            if (!trigger) return null;
            if (trigger.getAttribute('aria-expanded') !== 'true') {
                trigger.click();
                await wait(280);
            }
            root = document;
            continue;
        }
        if (step.more) {
            const more = findButtonByText(document, /^(更多设置|更多設定|more settings)$/i);
            if (!more) return null;
            more.click();
            await wait(320);
            root = document;
            continue;
        }
        if (step.row) {
            const row = findRow(root, step.row) ?? findRow(document, step.row);
            if (!row) return null;
            const button = step.action ? findRowButton(row, step.action) : findRowAction(row);
            if (!button) return null;
            button.click();
            await wait(340);
            root = topOverlay() ?? settingsPanel() ?? document;
            continue;
        }
    }
    return root;
};

/** 打开所属分区并定位、高亮。 */
export async function openSetting(entry: LiteSettingEntry, translate: Translate): Promise<OpenResult> {
    try {
        const result = await openSettingInner(entry, translate);
        (window as unknown as { __liteLastOpen?: unknown }).__liteLastOpen = { id: entry.id, ...result };
        return result;
    } catch (error) {
        console.warn('[lite-settings] openSetting failed', error);
        (window as unknown as { __liteLastOpen?: unknown }).__liteLastOpen = { id: entry.id, status: 'threw', error: String(error) };
        return { status: 'missing' };
    }
}

async function openSettingInner(entry: LiteSettingEntry, translate: Translate): Promise<OpenResult> {
    const label = entry.labelKey ? translate(entry.labelKey, entry.label) : entry.label;
    const gateLabel = entry.gateKey ? translate(entry.gateKey, entry.gate || '') : entry.gate;

    /*
     * 0. 已经展开过就别再点：只在「目标该在的那个容器」里查一遍。
     *    以前直接在整页里找，会把页签按钮（歌词）或背后分区里的同名行当成目标，
     *    结果既没切页签也没打开分区——表现就是点了没反应。
     */
    const lastStep = entry.path[entry.path.length - 1];
    const precheck = (): HTMLElement | null => {
        if (entry.path.length === 0) {
            // 顶层弹层入口（设置分区/字幕设置）：只有弹层真开着才算已经到位；
            // 否则会先找到那行入口本身，误以为已打开，结果点了搜索什么也没弹。
            if (entry.kind === 'modal') {
                const overlay = topOverlay();
                return overlay ? findTarget(overlay, label) : null;
            }
            return findTarget(document, label);
        }
        if (lastStep?.row) {
            const overlay = topOverlay();
            return overlay ? findTarget(overlay, label) : null;
        }
        if (lastStep?.more) {
            for (const collapse of Array.from(document.querySelectorAll<HTMLElement>('.lite-panel [data-lite-collapse]'))) {
                const found = findTarget(collapse, label);
                if (found) return found;
            }
        }
        return null;
    };
    let target = precheck();

    // 1. 按路径展开。顶层「打开这一项」的入口自己也要点一下。
    if (!target) {
        if (entry.kind === 'modal' && entry.path.length === 0) {
            const row = findRow(settingsPanel() ?? document, label);
            if (row) {
                const action = findRowAction(row);
                if (action) {
                    action.click();
                    await wait(360);
                    target = row;
                }
            }
        } else {
            const root = await walkPath(entry.path);
            if (root) {
                await wait(160);
                target = findTarget(root, label)
                    ?? findTarget(topOverlay() ?? document, label)
                    ?? findTarget(document, label);
            }
        }
    }

    // 2. 行内按钮：先找这一行，再找行里的那个按钮（扫描 / 断开 / 拆词 / 选择文件…）。
    if (!target && entry.inRow) {
        const root = topOverlay() ?? settingsPanel() ?? document;
        const row = findRow(root, entry.inRow) ?? findRow(document, entry.inRow);
        if (row) target = findRowButton(row, entry.action ?? label);
    }

    if (target) {
        // 分区里的独立窗口（比如歌词过滤）：定位到那一行后，把行内入口真正点开，
        // 而不是只闪一下行；否则从搜索进来会以为没打开。
        if (entry.kind === 'modal' && entry.path.length > 0) {
            const action = findRowButton(target, entry.action ?? label) ?? findRowAction(target);
            if (action) {
                action.click();
                await wait(340);
                return { status: 'opened' };
            }
        }
        // 样式/背景这种「步进行」：先把选择器打开，再高亮。
        // 反过来的话，打开选择器会让这一行重画、className 被 React 覆盖掉，高亮就闪没了。
        if (entry.kind === 'stepper' && entry.path.length === 0) {
            const trigger = target.closest<HTMLElement>('button[aria-haspopup="true"]')
                ?? (target.matches('[aria-haspopup="true"]') ? target : null);
            if (trigger && trigger.getAttribute('aria-expanded') !== 'true') {
                trigger.click();
                await wait(160);
                // 行会被重画成新节点，旧节点已经脱离文档，高亮要加在新节点上。
                target = findTarget(document, label) ?? target;
            }
        }
        flash(target, () => findTarget(document, label));
        return { status: 'opened' };
    }

    // 3. 没找到：如果知道把关的开关，就高亮它，让用户知道先要打开什么。
    if (gateLabel) {
        const gate = findTarget(topOverlay() ?? document, gateLabel) ?? findTarget(document, gateLabel);
        if (gate) {
            flash(gate, () => findTarget(document, gateLabel));
            return { status: 'gated', gateLabel };
        }
    }
    return { status: 'missing' };
}

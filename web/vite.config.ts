import { cpSync, createReadStream, existsSync, statSync } from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';
import { pathToFileURL, fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import packageInfo from './package.json' with { type: 'json' };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appVersion = process.env.FOLIA_VERSION_NAME || packageInfo.version;

/**
 * 原版基座只认上游 `chthollyphile/folia-major` 的 `main`：
 * CI 直接检出上游；本地把上游克隆到 Lite 的同级目录 `../folia-major`，
 * 或用 `FOLIA_MAJOR_PATH` 指向一份上游工作树。不再回退 folia-sonnet，也不读取任何 fork 分支。
 *
 * Lite 与上游不同的行为全部留在 Lite 仓库里，由本配置在构建期通过
 * `resolveId` 替换模块路径，或对少量上游源码做补丁；上游工作树保持只读，不提交任何分支。
 */
const folia = path.resolve(
    process.env.FOLIA_MAJOR_PATH || path.join(__dirname, '../../folia-major'),
);

if (!existsSync(folia)) {
    throw new Error(
        `[lite] 找不到上游基座：${folia}\n` +
        '请克隆上游 chthollyphile/folia-major（main）到 Lite 的同级目录，或用 FOLIA_MAJOR_PATH 指向它。',
    );
}

// 「只拉上游、不再分支」不是口头约定：构建前确认基座是 chthollyphile/folia-major 的 main，
// 且工作树没有改动。fork 的同步分支（带额外提交）、本地改过的基座都会在这里直接失败。
{
    const git = (args: string[]) => execFileSync('git', ['-C', folia, ...args], { encoding: 'utf8' }).trim();
    let origin = '';
    let head = '';
    let upstreamMain = '';
    try {
        origin = git(['remote', 'get-url', 'origin']).replace(/\/$/, '').replace(/\.git$/, '');
        head = git(['rev-parse', 'HEAD']);
        upstreamMain = git(['rev-parse', 'refs/remotes/origin/main']);
    } catch {
        throw new Error(`[lite] 上游基座 ${folia} 不是可用的 git 工作树，或缺少 origin/main。`);
    }
    const upstreamOrigins = [
        'https://github.com/chthollyphile/folia-major',
        'git@github.com:chthollyphile/folia-major',
        'ssh://git@github.com/chthollyphile/folia-major',
    ];
    if (!upstreamOrigins.includes(origin)) {
        throw new Error(
            `[lite] 基座 origin 必须指向上游 chthollyphile/folia-major，当前是 ${origin || '(空)'}。` +
            '不要使用 fork 分支。',
        );
    }
    if (head !== upstreamMain) {
        throw new Error(
            `[lite] 基座必须是上游 main（${upstreamMain.slice(0, 12)}），当前 HEAD 是 ${head.slice(0, 12)}。` +
            '请切换到 main 并 git pull --ff-only，不要使用 fork 分支或本地提交。',
        );
    }
    if (git(['status', '--porcelain', '--untracked-files=no'])) {
        throw new Error(`[lite] 上游基座 ${folia} 有未提交的改动；基座必须保持只读，Lite 的差异请放进本仓库。`);
    }
}

// CONTRIBUTORS.md 是贡献者名单的唯一来源；旧版上游没有这份文件时它为空，不阻断精简版构建。
const contributorsScript = path.join(folia, 'dev/build/contributors.mjs');
const contributorsFile = path.join(folia, 'CONTRIBUTORS.md');
const projectContributors = existsSync(contributorsScript) && existsSync(contributorsFile)
    ? (await import(pathToFileURL(contributorsScript).href)).readContributors(contributorsFile)
    : [];

const { icuFoliaDataPlugin } = await import(
    pathToFileURL(path.join(folia, 'dev/icuFolia/icuFoliaDataPlugin.mjs')).href
);

/**
 * 命令面板的拼音字典是构建期虚拟模块（`virtual:folia-command-pinyin`），由基座的插件生成。
 * 原版仓库自己挂了这个插件，Lite 的配置里没有，命令面板一被引用就报
 * 「failed to resolve import」。插件内部按自身文件位置解析源码，跟 cwd 无关。
 */
const { commandPinyinPlugin } = await import(
    pathToFileURL(path.join(folia, 'dev/pinyin/commandPinyinPlugin.mjs')).href
);

/** 繁体中文由宿主的 zh-CN 在构建期转换，和宿主自己的做法一致。 */
const { traditionalLocalePlugin } = await import(
    pathToFileURL(path.join(folia, 'dev/i18n/traditionalLocalePlugin.mjs')).href
);

/**
 * 原版仓库只读，Lite 需要的几处行为差异靠构建时改源码。Vite 8 的 normal transform 拿到的是
 * 已经过 TS/JSX 转换的代码（括号、缩进、引号都和源码不同），所以这里用容忍格式的正则。
 *
 * `optional`：这条补丁针对的是旧版上游还没有的行为。上游后来把随机池的模组支持、
 * 播放页安全区做进去后，同一条补丁匹配不到是正常的——跳过并留一行日志，不要阻断构建。
 * 非 optional 的补丁仍然匹配不到就失败：以前裸字符串 replace 在 Vite 8 下全部静默失效，
 * 随机池/持久化的模组支持因此一直没真正生效。
 */
const patchCode = (
    code: string,
    rules: Array<[RegExp, string, string]>,
    label: string,
    optional = false,
): string => {
    let next = code;
    for (const [pattern, replacement, name] of rules) {
        const before = next;
        next = next.replace(pattern, replacement);
        if (next === before) {
            if (optional) {
                console.warn(`[lite-patch] ${label}: "${name}" 未匹配（上游已内建？），已跳过`);
                continue;
            }
            throw new Error(
                `[lite-patch] ${label}: "${name}" did not match the transformed source. ` +
                'Update the pattern in web/vite.config.ts.',
            );
        }
    }
    return next;
};

/**
 * Folia-Lite 的 WebView 前端：界面完全复用原版 Folia 的组件（电台墙、播放页、播放胶囊、面板），
 * 数据来自原生 Kotlin 桥。原版仓库保持只读，不改动任何文件；这里只补原版构建时用到的东西
 * （@ 别名、音源共用包、繁体语言虚拟模块）。
 */
export default defineConfig({
    root: path.resolve(__dirname, 'src'),
    base: './',
    plugins: [
        react(),
        {
            /**
             * 分析结果写入口的 Lite 适配层（见 `src/lite/drumHitsSink.ts`、`src/lite/vocalEnvelopeSink.ts`）。
             *
             * 原版这两个模块只导出读口（`getDrumHits` / `getVocalEnvelope`），写入靠它自己的
             * 分轨流程；Lite 的音频在原生侧，鼓点和人声包络来自 Folia，必须能写进去。
             * 与其在构建时用正则往上游源码里塞函数，不如把这一个模块指到 Lite 自己的文件
             * ——上游按原样 import，多出来的只是 Lite 的一个 Map。
             *
             * 认的是「解析前的说明符」，所以 `@/services/...` 和 `../../services/...`
             * 都会命中；带 `?upstream` 的那条（适配层自己引原文件）放行。
             */
            name: 'lite-analysis-sinks',
            enforce: 'pre',
            resolveId(source) {
                if (source.includes('?upstream')) return null;
                const sinks: Array<[RegExp, string]> = [
                    [/(^|\/)services\/analysis\/drumHits$/, 'drumHitsSink.ts'],
                    [/(^|\/)services\/analysis\/vocalEnvelope$/, 'vocalEnvelopeSink.ts'],
                ];
                for (const [pattern, file] of sinks) {
                    if (pattern.test(source)) return path.join(__dirname, 'src/lite', file);
                }
                return null;
            },
        },
        /**
         * 样式入口 `src/tw.css` 里用相对路径 `@import` 原版的 index.css，Tailwind 的
         * `@source` 也指向同一个目录。这两行按同级 `folia-major` 写死，但 CI 把上游检出在
         * 仓库内，`FOLIA_MAJOR_PATH` 也可能指向别的位置，路径不存在时构建直接报 ENOENT。
         * 这里在 CSS 管线之前把前缀改成实际上游基座的相对路径。
         */
        {
            name: 'folia-lite-css-base',
            enforce: 'pre',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('/src/tw.css')) return null;
                const rel = path.relative(path.dirname(id), folia).split(path.sep).join('/');
                const next = code.replace(/\.\.\/\.\.\/\.\.\/folia-(?:major|sonnet)\/src/g, `${rel}/src`);
                return next === code ? null : { code: next, map: null };
            },
        },
        /**
         * 歌词来源注册 API 的兼容层。
         *
         * Lite 自己的 `LiteLyricMatch.tsx` 依赖上游 `lyricSources.ts` / `lyricMatchSources.ts` 的：
         *  - `registerLyricSource`：把 Lite 支持的来源（lrclib / all 等）补进页签表；
         *  - `registerLyricSourceAccess`：把「预览取词」接到原生桥（在线取歌词）。
         *
         * 当前上游已经自带这两个导出，下面会直接跳过；旧版上游只有内部表
         * `ENTRIES` / `accessBySource`、没有写入口时，这里补两个等价的最小函数，
         * 保证 Lite 能构建、手动匹配的预览也能走原生。
         */
        {
            name: 'folia-lite-lyric-source-compat',
            transform(code: string, id: string) {
                const file = id.replace(/\\/g, '/');
                if (file.endsWith('utils/lyrics/lyricSources.ts')) {
                    if (code.includes('__liteLyricSourceCompat') || code.includes('export const registerLyricSource')) return null;
                    return {
                        code: code
                            + '\n\n// __liteLyricSourceCompat：旧版上游缺的注册入口。'
                            + '\nexport const registerLyricSource = (entry) => {'
                            + '\n    if (!entry || sourcesById.has(entry.id)) return;'
                            + '\n    ENTRIES.push(entry);'
                            + '\n    sourcesById.set(entry.id, { ...entry });'
                            + '\n};'
                            // access 表在原版另一个模块里，用 globalThis 桥过去：
                            // 两边模块谁先求值都不影响调用时（渲染后）才发生的注册。
                            + '\nexport const registerLyricSourceAccess = (source, access) => {'
                            + '\n    globalThis.__liteRegisterLyricAccess?.(source, access);'
                            + '\n};\n',
                        map: null,
                    };
                }
                if (file.endsWith('utils/lyrics/lyricMatchSources.ts')) {
                    if (code.includes('__liteLyricAccessCompat')) return null;
                    return {
                        code: code
                            + '\n\n// __liteLyricAccessCompat：把 Lite 注册的取词入口接到原版的 access 表。'
                            + '\nglobalThis.__liteRegisterLyricAccess = (source, access) => {'
                            + '\n    accessBySource.set(source, { ...(accessBySource.get(source) || {}), ...access });'
                            + '\n};\n',
                        map: null,
                    };
                }
                if (file.endsWith('services/themeCache.ts')) {
                    if (code.includes('__liteThemeCacheCompat') || /export\s+(async\s+)?(?:function|const)\s+getCachedThemeStateForSong/.test(code)) return null;
                    return {
                        code: code
                            // 旧版上游把生成结果的缓存搬到了云端，没有「按歌曲读本地缓存」这一层。
                            // Lite 的原生 AiThemeStore 仍优先（cachedAiTheme），这里只补齐兜底接口。
                            + '\n\n// __liteThemeCacheCompat'
                            + '\nexport const getCachedThemeStateForSong = async () => ({ kind: \'none\' });\n',
                        map: null,
                    };
                }
                return null;
            },
        },
        // 拆词系统：真实接入原版的 jieba + BudouX 数据（以前 Lite 用空字典把 icu-folia 阉割了，
        // 模组拿到的分词和原版不一致，中文还会退化成逐字）。
        icuFoliaDataPlugin(),
        commandPinyinPlugin(),
        {
            /**
             * 把原生播放位置接进原版节拍时钟（上游 `tickBeatFx` 只认 `<audio>` 元素）。
             *
             * **必须 `enforce: 'pre'`。** Vite 8 的普通 transform 拿到的是已经剥掉类型标注的
             * JS（`(audioElement, context) =>` 变成 `(e, t) =>`），这里的两条替换都按带标注的
             * TS 写，在那一层永远匹配不到；以前匹配不到就 `return null`，构建照常成功，
             * 补丁静默失效。Lite 的 WebView 里没有 `<audio>`，第三个参数被忽略后
             * `heardTime` 恒为 `null`：拍点一次都不触发，`beatImpact` / `downbeatImpact`
             * 永远是 0——表现就是「Folia 的动感数据都拿到了，歌词画面完全不动」。
             *
             * `enforce: 'pre'` 让我们看到原始 TS；两条替换任何一条不命中都让构建失败，
             * 不把问题留到运行时（上游以后内建了 positionSec 时第一条会自然跳过）。
             */
            name: 'folia-lite-beat-position-compat',
            enforce: 'pre',
            transform(code: string, id: string) {
                const file = id.replace(/\\/g, '/');
                if (!file.endsWith('services/beatFx/beatFxLive.ts')) return null;
                if (code.includes('positionSec?: number | null')) return null;
                const signature = 'export const tickBeatFx = (audioElement: HTMLMediaElement | null, context: BaseAudioContext | null | undefined) =>';
                if (!code.includes(signature)) {
                    throw new Error(
                        '[lite-patch] beatFxLive.ts: tickBeatFx 的签名变了，`folia-lite-beat-position-compat` 匹配不到。' +
                        '更新 web/vite.config.ts 里的签名，否则智能动感拿不到播放位置。',
                    );
                }
                const next = code.replace(
                    signature,
                    'export const tickBeatFx = (audioElement: HTMLMediaElement | null, context: BaseAudioContext | null | undefined, positionSec?: number | null) =>',
                );
                const patched = next.replace(
                    /let heardTime: number \| null = null;\s*if \(audioElement && !audioElement\.paused && !audioElement\.ended\) \{/,
                    'let heardTime: number | null = positionSec != null && Number.isFinite(positionSec) ? positionSec : null;\n    if (heardTime === null && audioElement && !audioElement.paused && !audioElement.ended) {',
                );
                if (patched === next) {
                    throw new Error(
                        '[lite-patch] beatFxLive.ts: `let heardTime ... audioElement.paused` 这段变了，' +
                        '播放位置补丁没有落进去。更新 web/vite.config.ts。',
                    );
                }
                return { code: patched, map: null };
            },
        },
        {
            name: 'folia-lite-motion-compat',
            transform(code: string, id: string) {
                const file = id.replace(/\\/g, '/');
                if (!file.endsWith('stores/motionSignals.ts')) return null;
                if (code.includes('export const musicBody')) return null;
                return {
                    code: code
                        + '\n\n// __liteMotionCompat: upstream without smart-beat signals.'
                        + '\nexport const musicVocals = motionValue(0);'
                        + '\nexport const musicBody = motionValue(0);'
                        + '\nexport const musicSway = motionValue(0);'
                        + '\nexport const musicVoicing = motionValue(0);\n',
                    map: null,
                };
            },
        },
        {
            name: 'folia-lite-random-pool-ui',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('random/useRandomPool.ts')) return null;
                const patched = patchCode(code, [
                    [
                        /\.filter\(\(?entry\)?\s*=>\s*BUILTIN_MODES\.has\(entry\.mode\)\)/,
                        ".filter(entry => BUILTIN_MODES.has(entry.mode) || entry.mode.startsWith('mod:'))",
                        'options filter',
                    ],
                    [
                        /modes\.length === BUILTIN_VISUALIZER_MODES\.length/,
                        'modes.length === options.length',
                        'allOn',
                    ],
                    [
                        /setModes\(BUILTIN_VISUALIZER_MODES\)/,
                        "setModes(VISUALIZER_REGISTRY.filter(entry => BUILTIN_MODES.has(entry.mode) || entry.mode.startsWith('mod:')).map(entry => entry.mode))",
                        'selectAll',
                    ],
                    [
                        /total:\s*BUILTIN_VISUALIZER_MODES\.length/,
                        'total: options.length',
                        'countLabel',
                    ],
                ], 'useRandomPool.ts', true);
                return { code: patched, map: null };
            },
        },
        {
            name: 'folia-lite-random-mod-modes',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('randomVisualizerModes.ts')) return null;
                const patched = patchCode(code, [
                    [
                        /const modes = BUILTIN_VISUALIZER_MODES\.filter\(\(?mode\)?\s*=>\s*selected\.has\(mode\)\);/,
                        "const modes = [...BUILTIN_VISUALIZER_MODES.filter(mode => selected.has(mode)), ...Array.from(selected).filter(mode => typeof mode === 'string' && mode.startsWith('mod:'))];",
                        'normalize modes',
                    ],
                ], 'randomVisualizerModes.ts', true);
                return { code: patched, map: null };
            },
        },
        {
            name: 'folia-lite-mod-mode-persist',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('visualizerSettingsPersistence.ts')) return null;
                const patched = patchCode(code, [
                    [
                        /return isBuiltinVisualizerMode\(saved\)\s*\?\s*saved\s*:\s*DEFAULT_VISUALIZER_MODE;/,
                        "return typeof saved === 'string' && (saved.startsWith('mod:') || isBuiltinVisualizerMode(saved)) ? saved : DEFAULT_VISUALIZER_MODE;",
                        'readStoredVisualizerMode',
                    ],
                    [
                        /return isBuiltinVisualizerBackgroundMode\(saved\)\s*\?\s*saved\s*:\s*null;/,
                        "return typeof saved === 'string' && (saved.startsWith('mod:') || isBuiltinVisualizerBackgroundMode(saved)) ? saved : null;",
                        'readStoredVisualizerBackgroundMode',
                    ],
                ], 'visualizerSettingsPersistence.ts');
                return { code: patched, map: null };
            },
        },
        {
            name: 'folia-lite-sonnet-safe-area',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('sonnet/sonnetSceneBuilder.ts')) return null;
                const patched = patchCode(code, [
                    [
                        /descText\.position\.set\(width - 20, 20\);/,
                        "descText.position.set(width - 20 - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lite-safe-right')) || 0), 20 + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lite-safe-top')) || 0));",
                        'safe area inset',
                    ],
                ], 'sonnetSceneBuilder.ts', true);
                return { code: patched, map: null };
            },
        },
        {
            // 低帧率挡位只给 Lite：在 60/90/120 下补最低 30 FPS，方便省电。
            name: 'folia-lite-low-frame-rates',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('utils/frameRateLimiter.ts')) return null;
                const patched = patchCode(code, [
                    // 新版上游已经有 30 档；旧版没有。两条都试，命中哪条算哪条。
                    [
                        /VISUALIZER_FRAME_RATE_OPTIONS = \[\s*30,\s*60,\s*90,\s*120\s*\]/,
                        'VISUALIZER_FRAME_RATE_OPTIONS = [30, 60, 90, 120]',
                        'frame rate options (with 30)',
                    ],
                    [
                        /VISUALIZER_FRAME_RATE_OPTIONS = \[\s*60,\s*90,\s*120\s*\]/,
                        'VISUALIZER_FRAME_RATE_OPTIONS = [30, 60, 90, 120]',
                        'frame rate options (without 30)',
                    ],
                    [
                        /isVisualizerFrameRate = \(value\) => value ===/,
                        'isVisualizerFrameRate = (value) => value === 30 || value ===',
                        'frame rate validation',
                    ],
                    // 「关」也保留 rAF 包装器：pixi/framer-motion 在模块加载时就缓存了当时的
                    // rAF，如果关着时不装、运行中再装，它们拿到的还是原生 rAF，上限永远不生效。
                    [
                        /if \(frameRate === [`"']off[`"']\) \{\s*restoreGlobalVisualizerFrameRateLimiter\(\);\s*return;\s*\}/,
                        "if (frameRate === 'off' && installedLimiter) { installedLimiter.setFrameRate('off'); return; }",
                        'setGlobalVisualizerFrameRate off',
                    ],
                    [
                        /if \(initialFrameRate === [`"']off[`"']\) \{\s*restoreGlobalVisualizerFrameRateLimiter\(\);\s*return;\s*\}/,
                        '',
                        'installGlobalVisualizerFrameRateLimiter off',
                    ],
                    // 模块一被求值就装上限流器。只把安装放在 main.tsx 的 body 里不够：
                    // 打包后入口的静态 import 全部先于入口 body 求值，motion-dom
                    // （framer-motion 的帧循环）在模块求值时就缓存了 requestAnimationFrame，
                    // 等 body 再装，面板、胶囊、卡片这些界面动画永远不受上限约束。
                    // frameRateLimiter 是入口第一个 import 的 chunk，在这里安装能先于所有库；
                    // 主界面、悬浮窗、妙控窗、锁屏都是同一个入口，四块 WebView 都会装上。
                    [
                        /window\.requestAnimationFrame = installedLimiter\.requestAnimationFrame;\s*window\.cancelAnimationFrame = installedLimiter\.cancelAnimationFrame;\s*\};/,
                        'window.requestAnimationFrame = installedLimiter.requestAnimationFrame;\n' +
                        '    window.cancelAnimationFrame = installedLimiter.cancelAnimationFrame;\n' +
                        '};\n\n' +
                        'try {\n' +
                        '    installGlobalVisualizerFrameRateLimiter();\n' +
                        '} catch (error) {\n' +
                        "    console.warn('[frame-rate] 安装全局限流器失败', error);\n" +
                        '}',
                        'install at module load',
                    ],
                ], 'frameRateLimiter.ts', true);
                return { code: patched, map: null };
            },
        },
        {
            // 纯音乐（没有歌词）时随机切换歌词样式，样式过渡偶尔会把两层的离场回调前后脚都跑完，
            // layers 变空后 nextShownLayers 读 top.leaving 会崩整个页面。这里让已重新上屏的层忽略旧回调，
            // 并给空数组兜底；上游源码只读，按既有方式用构建期补丁改。
            name: 'folia-lite-style-transition-guard',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('styleTransition/layerTransition.ts')) return null;
                const patched = patchCode(code, [
                    [
                        /const top = layers\[layers\.length - 1\];/,
                        'const top = layers[layers.length - 1] ?? { key: 0, value, leaving: false, comesIn: false, waits: false };',
                        'empty layers guard',
                    ],
                    [
                        /layer\.key !== key/,
                        '(layer.key !== key || !layer.leaving)',
                        'stale onLeft guard',
                    ],
                ], 'layerTransition.ts');
                return { code: patched, map: null };
            },
        },
        {
            /**
             * 本地主题模型（Melanin-Fusion-5 / Malvi-Nano-6）在上游 public/folia-models，
             * 而 Lite 的 Vite root 是自己的 web/src，不会自动拷贝上游 public。
             * 运行时 worker 用稳定的相对文件名动态 import，因此必须原样保留目录名与文件名：
             * 不能走 Vite 的哈希资源管线。构建结束时只复制这块模型目录及许可文件。
             */
            name: 'folia-lite-local-theme-models',
            configureServer(server) {
                const modelRoot = path.join(folia, 'public', 'folia-models');
                server.middlewares.use((request, response, next) => {
                    const urlPath = decodeURIComponent((request.url ?? '').split('?')[0]);
                    if (!urlPath.startsWith('/folia-models/')) return next();
                    const file = path.resolve(modelRoot, urlPath.slice('/folia-models/'.length));
                    if (!file.startsWith(modelRoot + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
                        return next();
                    }
                    const extension = path.extname(file).toLowerCase();
                    response.setHeader('Content-Type', extension === '.mjs'
                        ? 'text/javascript; charset=utf-8'
                        : extension === '.bin' ? 'application/octet-stream' : 'text/plain; charset=utf-8');
                    response.setHeader('Cache-Control', 'no-cache');
                    createReadStream(file).pipe(response);
                });
            },
            closeBundle() {
                const modelRoot = path.join(folia, 'public', 'folia-models');
                if (!existsSync(modelRoot)) {
                    throw new Error(`[lite] 上游缺少本地主题模型目录：${modelRoot}`);
                }
                cpSync(modelRoot, path.resolve(__dirname, '../app/src/main/assets/webui/folia-models'), {
                    recursive: true,
                    force: true,
                });
            },
        },
        {
            /**
             * 精简版不提供生成式 AI。上游主题乐园是只读复用组件，其中仍带一个「AI」页签
             * （复制提示词 / 粘贴模型返回的 JSON）。这里只在 Lite 构建时摘掉该页签并禁用
             * 对应面板的渲染，保留配色、信息、内容（含本地 Malvi 选词）三页和保存逻辑。
             */
            name: 'folia-lite-hide-upstream-ai-tab',
            enforce: 'pre',
            transform(code: string, id: string) {
                const file = id.replace(/\\/g, '/').split('?')[0];
                if (!file.endsWith('/components/modal/theme-park/ThemeParkColumn.tsx')) return null;
                const patched = patchCode(code, [
                    [/\{ id: 'ai', labelKey: 'theme\.tabAi' \},?\s*/, '', 'remove AI tab'],
                    [/\{activeTab === 'ai' && \(/, '{false && (', 'disable AI panel'],
                ], 'ThemeParkColumn.tsx');
                return { code: patched, map: null };
            },
        },
        {
            /**
             * 绘光主歌词把一整行画进一张 canvas 再交给 WebGL 做纹理。上游按 8192px 封顶，
             * 但 MAX_TEXTURE_SIZE=4096 的设备上，长行（竖屏大字号）画出来的宽度仍超过 4096，
             * 纹理上传失败，Pixi 会把每个字形画成黑块。
             *
             * 只在调用方没传 maxCanvasPx 时按设备上限封顶，并留 5% 给取整和驱动的边界。
             * 4096 → 3891；高分屏仍保留上游原来的 8192px 上限。lyricEcho 显式传的 4096
             * 是它自己的降采样策略，不能被这里覆盖。
             */
            name: 'folia-lite-lumiere-glyph-canvas-limit',
            enforce: 'pre',
            transform(code: string, id: string) {
                const file = id.replace(/\\/g, '/').split('?')[0];
                if (!file.endsWith('/components/visualizer/lumiere/text/glyphLine.ts')) return null;
                if (code.includes('__liteLumiereGlyphCanvasLimit')) return null;
                const patched = patchCode(code, [
                    [
                        /const limit = options\.maxCanvasPx \?\? \(8192 \+ LUMIERE_NEUTRAL_OFFSET\);/,
                        'const limit = options.maxCanvasPx ?? liteLumiereGlyphCanvasLimit();',
                        'default glyph canvas limit',
                    ],
                ], 'glyphLine.ts');
                return {
                    code: patched
                        + '\n\n// __liteLumiereGlyphCanvasLimit：默认上限跟随设备 GPU；显式 maxCanvasPx 不经过这里。'
                        + '\nconst LITE_LUMIERE_GLYPH_HEADROOM = 0.95;'
                        + '\nconst LITE_LUMIERE_GLYPH_MAX_PX = 8192;'
                        + '\nconst LITE_LUMIERE_GLYPH_FALLBACK_PX = 4096;'
                        + '\nlet liteLumiereGlyphLimitPx: number | null = null;'
                        + '\nconst liteLumiereGlyphCanvasLimit = (): number => {'
                        + '\n    if (liteLumiereGlyphLimitPx !== null) return liteLumiereGlyphLimitPx;'
                        + '\n    let maxTextureSize = 0;'
                        + '\n    for (const kind of [\'webgl2\', \'webgl\'] as const) {'
                        + '\n        try {'
                        + '\n            const gl = document.createElement(\'canvas\').getContext(kind) as WebGLRenderingContext | WebGL2RenderingContext | null;'
                        + '\n            if (!gl) continue;'
                        + '\n            const value = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));'
                        + '\n            gl.getExtension(\'WEBGL_lose_context\')?.loseContext();'
                        + '\n            if (Number.isFinite(value) && value > 0) {'
                        + '\n                maxTextureSize = value;'
                        + '\n                break;'
                        + '\n            }'
                        + '\n        } catch {'
                        + '\n            // 这个上下文不可用就试下一个；拿不到 GPU 上限时按常见的 4096 保守封顶。'
                        + '\n        }'
                        + '\n    }'
                        + '\n    const gpuLimit = Math.floor((maxTextureSize || LITE_LUMIERE_GLYPH_FALLBACK_PX) * LITE_LUMIERE_GLYPH_HEADROOM);'
                        + '\n    liteLumiereGlyphLimitPx = Math.max(1, Math.min(LITE_LUMIERE_GLYPH_MAX_PX, gpuLimit));'
                        + '\n    return liteLumiereGlyphLimitPx;'
                        + '\n};',
                    map: null,
                };
            },
        },
        {
            /**
             * 色卡把页眉印在画面最顶端，是按桌面窗口内容区设计的。Android 的 WebView 全屏铺到
             * 状态栏和挖孔下面，于是最上面的歌名/专辑行会与系统时间、图标叠在一起。
             *
             * 保留外层纸面铺满整屏，只把实际量尺寸、排版的内层从安全区顶部开始；内层也因此变矮，
             * sheetLayout 会按真正可用的高度重排。预览图所在的界面仍从 0 开始。原生已经在
             * documentElement 写入 --lite-safe-top（含状态栏与挖孔），这里不需要猜设备高度。
             */
            name: 'folia-lite-palette-safe-area',
            enforce: 'pre',
            transform(code: string, id: string) {
                const file = id.replace(/\\/g, '/').split('?')[0];
                if (!file.endsWith('/components/visualizer/palette/VisualizerPalette.tsx')) return null;
                if (code.includes('data-lite-palette-safe-area')) return null;
                const patched = patchCode(code, [
                    [
                        /<div\s+ref=\{pageRef\}\s+className="pointer-events-none absolute inset-0 select-none overflow-hidden transition-colors duration-700"\s+style=\{\{ background: transparent \? undefined : colors\.paper, color: colors\.ink \}\}\s+>/,
                        [
                            '<div',
                            '                className="pointer-events-none absolute inset-0 select-none overflow-hidden transition-colors duration-700"',
                            '                style={{ background: transparent ? undefined : colors.paper, color: colors.ink }}',
                            '            >',
                            '                <div',
                            '                    ref={pageRef}',
                            '                    data-lite-palette-safe-area=""',
                            '                    className="absolute inset-x-0 bottom-0"',
                            "                    style={{ top: isPreviewMode ? 0 : 'var(--lite-safe-top, env(safe-area-inset-top, 0px))' }}",
                            '                >',
                        ].join('\n'),
                        'measure inside the safe area, paint the paper full bleed',
                    ],
                    [
                        /                    <\/>\s+                \)\}\s+            <\/div>\s+        <\/VisualizerShell>/,
                        [
                            '                    </>',
                            '                )}',
                            '                </div>',
                            '            </div>',
                            '        </VisualizerShell>',
                        ].join('\n'),
                        'close the safe-area box',
                    ],
                ], 'VisualizerPalette.tsx');
                return { code: patched, map: null };
            },
        },
        traditionalLocalePlugin(),
    ],
    resolve: {
        // 原版源码在 ../folia-major 里，有自己的一份 react；web 这边也装了一份。
        // 不去重就会打进两个 React 实例，运行时 hooks 直接为 null（首屏黑屏）。
        dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
        alias: [
            { find: '@folia/folium-source-kit', replacement: path.join(folia, 'packages/folium-source-kit/src/index.ts') },
            { find: '@/services/analysis/musicEnvelope', replacement: path.join(__dirname, 'src/lite/musicEnvelope.ts') },
            { find: '@', replacement: path.join(folia, 'src') },
        ],
    },
    css: {
        postcss: path.join(folia, 'postcss.config.js'),
    },
    server: {
        // 原子保存会在文件旁建临时目录；监听它会让 dev 服务器的 watcher 直接崩掉。
        watch: { ignored: ['**/*.tmpdir/**'] },
    },
    define: {
        __APP_VERSION__: JSON.stringify(appVersion),
        __BUILD_COMMIT__: JSON.stringify('lite'),
        __BUILD_REPO__: JSON.stringify('folia-lite'),
        __BUILD_KIND__: JSON.stringify('lite'),
        __COMMIT_HASH__: JSON.stringify('lite'),
        __GIT_BRANCH__: JSON.stringify('lite'),
        __APP_VERSION_LABEL__: JSON.stringify(appVersion),
        __BUILD_HOST__: JSON.stringify(''),
        __CONTRIBUTORS__: JSON.stringify(projectContributors),
    },
    build: {
        outDir: path.resolve(__dirname, '../app/src/main/assets/webui'),
        emptyOutDir: true,
        target: 'es2020',
        cssCodeSplit: false,
        chunkSizeWarningLimit: 8192,
    },
});

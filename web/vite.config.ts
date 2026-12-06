import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { icuFoliaDataPlugin } from '../../folia-major/dev/icuFolia/icuFoliaDataPlugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const folia = path.resolve(
    process.env.FOLIA_MAJOR_PATH || path.join(__dirname, '../../folia-major'),
);

/**
 * 原版仓库只读，Lite 需要的几处行为差异靠构建时改源码。Vite 8 的 normal transform 拿到的是
 * 已经过 TS/JSX 转换的代码（括号、缩进、引号都和源码不同），所以这里用容忍格式的正则，并且
 * 匹配不到就直接让构建失败——以前的裸字符串 replace 在 Vite 8 下全部静默失效，随机池/持久化
 * 的模组支持因此一直没真正生效。
 */
const patchCode = (
    code: string,
    rules: Array<[RegExp, string, string]>,
    label: string,
): string => {
    let next = code;
    rules.forEach(([pattern, replacement, name]) => {
        const before = next;
        next = next.replace(pattern, replacement);
        if (next === before) {
            throw new Error(
                `[lite-patch] ${label}: "${name}" did not match the transformed source. ` +
                'Update the pattern in web/vite.config.ts.',
            );
        }
    });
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
        // 拆词系统：真实接入原版的 jieba + BudouX 数据（以前 Lite 用空字典把 icu-folia 阉割了，
        // 模组拿到的分词和原版不一致，中文还会退化成逐字）。
        icuFoliaDataPlugin(),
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
                ], 'useRandomPool.ts');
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
                ], 'randomVisualizerModes.ts');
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
                ], 'sonnetSceneBuilder.ts');
                return { code: patched, map: null };
            },
        },
        {
            // 低帧率挡位只给 Lite：10/30 FPS 方便验证全局限流真的生效，也方便省电。
            name: 'folia-lite-low-frame-rates',
            transform(code: string, id: string) {
                if (!id.replace(/\\/g, '/').endsWith('utils/frameRateLimiter.ts')) return null;
                const patched = patchCode(code, [
                    [
                        /VISUALIZER_FRAME_RATE_OPTIONS = \[\s*60,\s*90,\s*120\s*\]/,
                        'VISUALIZER_FRAME_RATE_OPTIONS = [10, 30, 60, 90, 120]',
                        'frame rate options',
                    ],
                    [
                        /isVisualizerFrameRate = \(value\) => value ===/,
                        'isVisualizerFrameRate = (value) => value === 10 || value === 30 || value ===',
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
                ], 'frameRateLimiter.ts');
                return { code: patched, map: null };
            },
        },
        {
            name: 'folia-lite-locale',
            resolveId(id: string) {
                if (id === 'virtual:folia-locale-zh-TW') return '\0folia-lite-locale';
                return null;
            },
            load(id: string) {
                if (id === '\0folia-lite-locale') return 'export default {};';
                return null;
            },
        },
    ],
    resolve: {
        // 原版源码在 ../folia-major 里，有自己的一份 react；web 这边也装了一份。
        // 不去重就会打进两个 React 实例，运行时 hooks 直接为 null（首屏黑屏）。
        dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
        alias: {
            '@': path.join(folia, 'src'),
            '@folia/folium-source-kit': path.join(folia, 'packages/folium-source-kit/src/index.ts'),
        },
    },
    css: {
        postcss: path.join(folia, 'postcss.config.js'),
    },
    server: {
        // 原子保存会在文件旁建临时目录；监听它会让 dev 服务器的 watcher 直接崩掉。
        watch: { ignored: ['**/*.tmpdir/**'] },
    },
    define: {
        __APP_VERSION__: JSON.stringify('1.2.2'),
        __BUILD_COMMIT__: JSON.stringify('lite'),
        __BUILD_REPO__: JSON.stringify('folia-lite'),
        __BUILD_KIND__: JSON.stringify('lite'),
        __COMMIT_HASH__: JSON.stringify('lite'),
        __GIT_BRANCH__: JSON.stringify('lite'),
        __APP_VERSION_LABEL__: JSON.stringify('1.2.2'),
        __BUILD_HOST__: JSON.stringify(''),
    },
    build: {
        outDir: path.resolve(__dirname, '../app/src/main/assets/webui'),
        emptyOutDir: true,
        target: 'es2020',
        cssCodeSplit: false,
        chunkSizeWarningLimit: 8192,
    },
});

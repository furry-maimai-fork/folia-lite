import { useEffect } from 'react';
import type { LiteModel } from './useLiteModel';
import { useLiteBeatFx } from './useLiteBeatFx';
import { setSpectrumLink } from './spectrum';

// src/app/useLiteFx.ts
//
// 每一块显示歌词的 WebView 都要接的「联动副作用」合集：
//   1. 智能动感搬运（原生 beat 数据 → 原版表现层，见 useLiteBeatFx）；
//   2. 频谱源跟随 Folia 联动（开 → 读真实 DSP，关 → 恢复本地源）；
//   3. 歌词匹配预览用的全局播放时钟。
//
// 主界面走 LiteApp、悬浮窗走 LiteOverlayApp、锁屏/妙控窗走 LiteApp 的不同 page。
// 以前这三段只写在 LiteApp 里，悬浮窗那块 WebView 因为渲染的是 LiteOverlayApp，
// 一段都没跑——表现就是「悬浮窗歌词没有智能动感」。收拢成一个 hook 后，
// 只要显示歌词的 App 调用它，就不会再漏掉其中任何一段。
export function useLiteFx(model: LiteModel) {
    useLiteBeatFx(model);

    // 频谱源跟随 Folia 联动：专属模式一开就停掉假的本地频谱、改读 Folia DSP 旁路；
    // 断开后恢复用户原来保存的本地源。setSpectrumLink 内部自带去重。
    const foliaExclusive = model.state.folia?.exclusive ?? false;
    useEffect(() => {
        setSpectrumLink(foliaExclusive);
    }, [foliaExclusive]);

    // 原版歌词匹配窗口的预览读这个全局时钟；Lite 也要挂上，预览才会停在当前播放位置。
    useEffect(() => {
        (window as any).__folia_current_time = model.currentTime;
    }, [model.currentTime]);
}

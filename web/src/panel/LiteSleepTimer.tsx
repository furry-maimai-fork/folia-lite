import { X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import SleepTimerControl from '@/components/command-palette/SleepTimerControl';
import { selectSleepTimerSnapshot, useSleepTimerStore } from '@/stores/useSleepTimerStore';
import type { Theme } from '@/types';
import { useAndroidBack } from '../app/androidBack';
import { useLiteOverlayClose } from './useLiteOverlayClose';

import { lt } from '../i18n/liteT';
// src/panel/LiteSleepTimer.tsx
// 胶囊快捷行的「睡眠定时」按钮打开的原版面板：时长输入、开关和倒计时都在原版 SleepTimerControl 里。
// 到点由 LiteApp 里的 useSleepTimer 调原生 pause；外部播放器只能暂停，不能关掉别的 App。

type Props = {
    theme: Theme;
    onClose: () => void;
};

export default function LiteSleepTimer({ theme, onClose }: Props) {
    const { closing, close } = useLiteOverlayClose(onClose);
    useAndroidBack(true, close);
    const sleep = useSleepTimerStore(useShallow(selectSleepTimerSnapshot));

    return (
        <div
            className={`lite-overlay fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4 backdrop-blur-xl${closing ? ' lite-overlay-out' : ''}`}
            onClick={close}
        >
            <div
                data-testid="sleep-timer-panel"
                className="lite-ui-zoom relative flex h-[46vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-900/95 shadow-2xl backdrop-blur-md"
                onClick={event => event.stopPropagation()}
            >
                <button
                    type="button"
                    onClick={close}
                    aria-label={lt("auto.7955b3ee1b", "关掉睡眠定时")}
                    className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-white/65 transition-colors hover:bg-white/10 hover:text-white"
                >
                    <X size={18} />
                </button>
                <div className="min-h-0 flex-1">
                    <SleepTimerControl
                        isDaylight={false}
                        theme={theme}
                        enabled={sleep.sleepTimerEnabled}
                        hours={sleep.sleepTimerHours}
                        minutes={sleep.sleepTimerMinutes}
                        deadlineMs={sleep.sleepTimerDeadlineMs}
                        queryFeedback={null}
                        onEnabledChange={sleep.handleToggleSleepTimer}
                        onHoursChange={sleep.handleSetSleepTimerHours}
                        onMinutesChange={sleep.handleSetSleepTimerMinutes}
                    />
                </div>
            </div>
        </div>
    );
}

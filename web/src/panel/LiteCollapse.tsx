import { AnimatePresence, motion } from 'framer-motion';
import React from 'react';

/** A settings block that slides open and closed instead of appearing instantly. */
export const LiteCollapse: React.FC<{ open: boolean; children: React.ReactNode; className?: string }> = ({ open, children, className = '' }) => (
    <AnimatePresence initial={false}>
        {open && (
            <motion.div
                data-lite-collapse=""
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                className={`overflow-hidden ${className}`}
            >
                {/* 子选项统一套一层 .lite-subsettings：缩进 + 左侧强调线 + 淡底 + 下间距，
                    这样「父开关 → 它的子选项」是一整块，和下一个无关选项分得开。 */}
                <div className="lite-subsettings">{children}</div>
            </motion.div>
        )}
    </AnimatePresence>
);

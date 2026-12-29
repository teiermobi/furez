import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { FADING } from '../lib/motion';

/** Over the whole view while files are held above it. */
export function DropHere({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/90"
          {...FADING}
        >
          <p className="text-xl font-medium text-chalk">{children}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

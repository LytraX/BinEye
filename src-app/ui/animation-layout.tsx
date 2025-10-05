import { AnimatePresence, motion } from 'framer-motion';

export function AnimationLayout({ children }: { children: React.ReactNode }) {
  return (
    <AnimatePresence mode="wait">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        style={{
          overflow: 'hidden',
          backgroundColor: '#282c34',
        }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

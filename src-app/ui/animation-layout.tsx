import { motion } from 'framer-motion';

export function AnimationLayout({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      style={{
        overflow: 'hidden',
        backgroundColor: '#21252b',
      }}
    >
      {children}
    </motion.div>
  );
}

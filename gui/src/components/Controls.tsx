import { motion, AnimatePresence } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import { Button } from "./ui/button";
export function Segment({
  value,
  options,
  onChange,
  id,
}: {
  value: string;
  options: Record<string, string>;
  onChange: (v: string) => void;
  id?: string;
}) {
  const keys = Object.keys(options);
  return (
    <div
      id={id}
      className="seg"
      style={
        { "--n": keys.length, "--i": keys.indexOf(value) } as CSSProperties
      }
    >
      {keys.map((key) => (
        <button
          type="button"
          key={key}
          aria-pressed={value === key}
          className={value === key ? "on" : ""}
          onClick={() => onChange(key)}
        >
          {options[key]}
        </button>
      ))}
    </div>
  );
}
export function Action({
  label,
  children,
  active,
  onClick,
  spin = false,
  id,
}: {
  label: string;
  children: ReactNode;
  active?: boolean;
  onClick: () => void;
  spin?: boolean;
  id?: string;
}) {
  return (
    <Button
      id={id}
      variant="icon"
      className={active ? "on" : ""}
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
    >
      <motion.span
        className="grid place-items-center"
        whileHover={spin ? { rotate: 55 } : { scale: 1.08 }}
        whileTap={{ scale: 0.9 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={String(active)}
            initial={{ scale: 0.7, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            {children}
          </motion.span>
        </AnimatePresence>
      </motion.span>
    </Button>
  );
}

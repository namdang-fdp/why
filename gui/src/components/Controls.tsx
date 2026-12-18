import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip";
import * as m from "motion/react-m";
import { AnimatePresence } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import { Button } from "./ui/button";
export function Segment({
  label,
  value,
  options,
  onChange,
  id,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (v: string) => void;
  id?: string;
}) {
  const keys = Object.keys(options);
  return (
    <ToggleGroup
      aria-label={label}
      type="single"
      value={value}
      onValueChange={(v) => {
        if (v) onChange(v);
      }}
      id={id}
      className="seg"
      style={
        { "--n": keys.length, "--i": keys.indexOf(value) } as CSSProperties
      }
    >
      {keys.map((key) => (
        <ToggleGroupItem
          value={key}
          key={key}

          className={value === key ? "on" : ""}
        >
          {options[key]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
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
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          id={id}
          variant="icon"
          className={active ? "on" : ""}
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
        >
          <m.span
            className="grid place-items-center"
            whileHover={spin ? { rotate: 55 } : { scale: 1.08 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            <AnimatePresence initial={false} mode="popLayout">
              <m.span
                key={String(active)}
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
              >
                {children}
              </m.span>
            </AnimatePresence>
          </m.span>
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}

import { Slot } from "@radix-ui/react-slot";
import type { ButtonHTMLAttributes } from "react";

import { cn } from "@/lib/utils";

const variantClasses = {
  default: "bg-yellow-300 text-stone-950 hover:bg-yellow-200",
  outline:
    "border border-white/15 bg-transparent text-stone-50 hover:bg-white/5",
};

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "outline";
  asChild?: boolean;
};

function Button({
  asChild = false,
  className,
  variant = "default",
  ...props
}: ButtonProps) {
  const Component = asChild ? Slot : "button";

  return (
    <Component
      className={cn(
        "inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-2xl px-4 py-2 text-center text-sm font-semibold wrap-anywhere select-none focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-70 motion-safe:transition motion-safe:active:scale-[0.98]",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}

export { Button };

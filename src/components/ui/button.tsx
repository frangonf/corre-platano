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
        "inline-flex min-h-11 items-center justify-center rounded-xl px-5 py-2 text-center text-sm font-semibold wrap-anywhere transition-colors select-none focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-70",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}

export { Button };

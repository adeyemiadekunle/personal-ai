import * as React from "react";
import { Input as UiInput } from "@ui-sdk/react/input";
import { cn } from "../../lib/utils";

export type InputProps = Omit<React.ComponentProps<typeof UiInput>, "className"> & {
  className?: string;
};

export function Input({ className, ...props }: InputProps) {
  return (
    <UiInput
      className={cn(
        "flex h-9 w-full rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

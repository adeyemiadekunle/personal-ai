import * as React from "react";
import { Textarea as UiTextarea } from "@ui-sdk/react/textarea";
import { cn } from "../../lib/utils";

export type TextareaProps = Omit<React.ComponentProps<typeof UiTextarea>, "className"> & {
  className?: string;
};

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <UiTextarea
      className={cn(
        "flex min-h-[72px] w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
}

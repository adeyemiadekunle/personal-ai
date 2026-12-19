import * as React from "react";
import { Label as UiLabel } from "@ui-sdk/react/label";
import { cn } from "../../lib/utils";

export type LabelProps = Omit<React.ComponentProps<typeof UiLabel>, "className"> & {
  className?: string;
};

export function Label({ className, ...props }: LabelProps) {
  return (
    <UiLabel
      className={cn(
        "block text-xs font-medium leading-none text-foreground peer-disabled:cursor-not-allowed peer-disabled:opacity-70",
        className
      )}
      {...props}
    />
  );
}

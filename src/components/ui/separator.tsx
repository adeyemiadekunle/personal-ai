import * as React from "react";
import { Separator as UiSeparator } from "@ui-sdk/react/separator";
import { cn } from "../../lib/utils";

export type SeparatorProps = Omit<React.ComponentProps<typeof UiSeparator>, "className"> & {
  className?: string;
};

export function Separator({
  className,
  orientation = "horizontal",
  decorative = true,
  ...props
}: SeparatorProps) {
  return (
    <UiSeparator
      decorative={decorative}
      orientation={orientation}
      className={cn(
        "shrink-0 bg-border",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className
      )}
      {...props}
    />
  );
}

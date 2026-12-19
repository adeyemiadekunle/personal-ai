import * as React from "react";
import {
  Collapsible as UiCollapsible,
  CollapsiblePanel as UiCollapsiblePanel,
  CollapsibleTrigger as UiCollapsibleTrigger
} from "@ui-sdk/react/collapsible";
import { cn } from "../../lib/utils";

export const Collapsible = UiCollapsible;

export function CollapsibleTrigger({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCollapsibleTrigger>, "className"> & {
  className?: string;
}) {
  return (
    <UiCollapsibleTrigger
      className={cn(
        "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      {...props}
    />
  );
}

export function CollapsibleContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCollapsiblePanel>, "className"> & {
  className?: string;
}) {
  return (
    <UiCollapsiblePanel
      className={cn("overflow-hidden animate-collapsible-in", className)}
      {...props}
    />
  );
}

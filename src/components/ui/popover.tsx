import * as React from "react";
import {
  Popover as UiPopover,
  PopoverClose,
  PopoverContent as UiPopoverContent,
  PopoverDescription as UiPopoverDescription,
  PopoverTitle as UiPopoverTitle,
  PopoverTrigger
} from "@ui-sdk/react/popover";
import { cn } from "../../lib/utils";

export const Popover = UiPopover;
export { PopoverClose, PopoverTrigger };

export function PopoverContent({
  className,
  sideOffset = 6,
  ...props
}: Omit<React.ComponentProps<typeof UiPopoverContent>, "className"> & {
  className?: string;
}) {
  return (
    <UiPopoverContent
      sideOffset={sideOffset}
      className={cn(
        "z-50 w-72 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl focus:outline-none animate-popover-in",
        className
      )}
      {...props}
    />
  );
}

export function PopoverTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiPopoverTitle>, "className"> & { className?: string }) {
  return (
    <UiPopoverTitle
      className={cn("text-xs font-semibold text-foreground", className)}
      {...props}
    />
  );
}

export function PopoverDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiPopoverDescription>, "className"> & {
  className?: string;
}) {
  return (
    <UiPopoverDescription
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

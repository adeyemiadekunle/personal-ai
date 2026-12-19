import * as React from "react";
import {
  Drawer as UiDrawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent as UiDrawerContent,
  DrawerDescription as UiDrawerDescription,
  DrawerTitle as UiDrawerTitle,
  DrawerTrigger
} from "@ui-sdk/react/drawer";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

export const Sheet = UiDrawer;
export { DrawerClose as SheetClose, DrawerTrigger as SheetTrigger };

export function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  ...props
}: Omit<React.ComponentProps<typeof UiDrawerContent>, "className" | "children"> & {
  className?: string;
  children?: React.ReactNode;
  side?: "right" | "left" | "bottom" | "top";
  showCloseButton?: boolean;
}) {
  const sideClasses = {
    right: "inset-y-0 right-0 h-full w-full max-w-md border-l animate-sheet-in-right",
    left: "inset-y-0 left-0 h-full w-full max-w-md border-r animate-sheet-in-left",
    bottom: "inset-x-0 bottom-0 max-h-[85dvh] w-full rounded-t-2xl border-t animate-sheet-in-bottom",
    top: "inset-x-0 top-0 max-h-[85dvh] w-full rounded-b-2xl border-b animate-sheet-in-top"
  }[side];

  return (
    <>
      <DrawerBackdrop className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[1px] animate-fade-in" />
      <UiDrawerContent
        className={cn(
          "fixed z-50 flex flex-col border-border bg-card text-card-foreground shadow-2xl focus:outline-none",
          sideClasses,
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DrawerClose
            aria-label="Close"
            className="absolute right-4 top-3.5 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
          >
            <X className="h-4 w-4" />
          </DrawerClose>
        )}
      </UiDrawerContent>
    </>
  );
}

export function SheetHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col gap-1 border-b border-border px-5 py-4 shrink-0", className)}
      {...props}
    />
  );
}

export function SheetFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("mt-auto flex items-center justify-end gap-2 border-t border-border px-5 py-3 shrink-0", className)}
      {...props}
    />
  );
}

export function SheetTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiDrawerTitle>, "className"> & { className?: string }) {
  return (
    <UiDrawerTitle
      className={cn("text-sm font-semibold text-foreground", className)}
      {...props}
    />
  );
}

export function SheetDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiDrawerDescription>, "className"> & {
  className?: string;
}) {
  return (
    <UiDrawerDescription
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

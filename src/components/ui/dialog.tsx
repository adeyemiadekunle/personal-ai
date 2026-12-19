import * as React from "react";
import {
  Dialog as UiDialog,
  DialogBackdrop,
  DialogClose,
  DialogContent as UiDialogContent,
  DialogDescription as UiDialogDescription,
  DialogTitle as UiDialogTitle,
  DialogTrigger,
  DialogViewport
} from "@ui-sdk/react/dialog";
import { X } from "lucide-react";
import { cn } from "../../lib/utils";

export const Dialog = UiDialog;
export { DialogClose, DialogTrigger };

export function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: Omit<React.ComponentProps<typeof UiDialogContent>, "className" | "children"> & {
  className?: string;
  children?: React.ReactNode;
  showCloseButton?: boolean;
}) {
  return (
    <>
      <DialogBackdrop className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] animate-fade-in" />
      <DialogViewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <UiDialogContent
          className={cn(
            "relative w-full max-w-lg rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-2xl focus:outline-none animate-dialog-in",
            className
          )}
          {...props}
        >
          {children}
          {showCloseButton && (
            <DialogClose
              aria-label="Close"
              className="absolute right-4 top-4 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <X className="h-4 w-4" />
            </DialogClose>
          )}
        </UiDialogContent>
      </DialogViewport>
    </>
  );
}

export function DialogHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col space-y-1.5 text-left", className)}
      {...props}
    />
  );
}

export function DialogFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:gap-2", className)}
      {...props}
    />
  );
}

export function DialogTitle({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiDialogTitle>, "className"> & { className?: string }) {
  return (
    <UiDialogTitle
      className={cn("text-base font-semibold leading-none tracking-tight text-foreground", className)}
      {...props}
    />
  );
}

export function DialogDescription({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiDialogDescription>, "className"> & {
  className?: string;
}) {
  return (
    <UiDialogDescription
      className={cn("text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

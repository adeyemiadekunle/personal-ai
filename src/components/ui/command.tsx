import * as React from "react";
import {
  Command as UiCommand,
  CommandEmpty as UiCommandEmpty,
  CommandGroup as UiCommandGroup,
  CommandGroupLabel as UiCommandGroupLabel,
  CommandInput as UiCommandInput,
  CommandItem as UiCommandItem,
  CommandList as UiCommandList,
  CommandSeparator as UiCommandSeparator,
  CommandShortcut as UiCommandShortcut
} from "@ui-sdk/react/command";
import { Search } from "lucide-react";
import { cn } from "../../lib/utils";

export function Command({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommand>, "className"> & { className?: string }) {
  return (
    <UiCommand
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-2xl bg-popover text-popover-foreground",
        className
      )}
      {...props}
    />
  );
}

export function CommandInput({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandInput>, "className"> & { className?: string }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
      <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
      <UiCommandInput
        className={cn(
          "flex h-6 w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        {...props}
      />
      <kbd className="font-mono text-[11px] text-muted-foreground shrink-0">ESC</kbd>
    </div>
  );
}

export function CommandList({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandList>, "className"> & { className?: string }) {
  return (
    <UiCommandList
      className={cn("max-h-80 overflow-y-auto overflow-x-hidden py-2", className)}
      {...props}
    />
  );
}

export function CommandEmpty({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandEmpty>, "className"> & { className?: string }) {
  return (
    <UiCommandEmpty
      className={cn("px-4 py-6 text-center text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export function CommandGroup({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandGroup>, "className"> & { className?: string }) {
  return (
    <UiCommandGroup
      className={cn("overflow-hidden px-1.5 py-1 text-foreground", className)}
      {...props}
    />
  );
}

export function CommandGroupLabel({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandGroupLabel>, "className"> & {
  className?: string;
}) {
  return (
    <UiCommandGroupLabel
      className={cn("px-2.5 py-1 text-[11px] font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}

export function CommandSeparator({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandSeparator>, "className"> & {
  className?: string;
}) {
  return <UiCommandSeparator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />;
}

export function CommandItem({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandItem>, "className"> & { className?: string }) {
  return (
    <UiCommandItem
      className={cn(
        "relative flex cursor-pointer select-none items-center justify-between gap-3 rounded-lg px-3 py-2 text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent data-[highlighted]:bg-primary data-[highlighted]:text-primary-foreground aria-selected:bg-primary aria-selected:text-primary-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export function CommandShortcut({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiCommandShortcut>, "className"> & {
  className?: string;
}) {
  return (
    <UiCommandShortcut
      className={cn("ml-auto font-mono text-[11px] opacity-70 shrink-0", className)}
      {...props}
    />
  );
}

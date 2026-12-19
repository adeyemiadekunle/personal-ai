import * as React from "react";
import {
  Tabs as UiTabs,
  TabsList as UiTabsList,
  TabsPanel as UiTabsPanel,
  TabsTab as UiTabsTab
} from "@ui-sdk/react/tabs";
import { cn } from "../../lib/utils";

export const Tabs = UiTabs;

export function TabsList({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiTabsList>, "className"> & { className?: string }) {
  return (
    <UiTabsList
      className={cn(
        "inline-flex items-center gap-1 rounded-lg bg-muted p-1 text-muted-foreground",
        className
      )}
      {...props}
    />
  );
}

export function TabsTrigger({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiTabsTab>, "className"> & { className?: string }) {
  return (
    <UiTabsTab
      className={cn(
        "inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[selected]:bg-primary data-[selected]:text-primary-foreground",
        className
      )}
      {...props}
    />
  );
}

export function TabsContent({
  className,
  ...props
}: Omit<React.ComponentProps<typeof UiTabsPanel>, "className"> & { className?: string }) {
  return (
    <UiTabsPanel
      className={cn("focus-visible:outline-none", className)}
      {...props}
    />
  );
}

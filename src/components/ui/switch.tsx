import * as React from "react";
import { Switch as UiSwitch, SwitchThumb } from "@ui-sdk/react/switch";
import { cn } from "../../lib/utils";

export type SwitchProps = Omit<React.ComponentProps<typeof UiSwitch>, "className"> & {
  className?: string;
};

export function Switch({ className, ...props }: SwitchProps) {
  return (
    <UiSwitch
      className={cn(
        "peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-input transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 aria-[checked=true]:bg-primary data-[checked]:bg-primary",
        className
      )}
      {...props}
    >
      <SwitchThumb className="pointer-events-none block h-4 w-4 rounded-full bg-background shadow-sm transition-transform translate-x-0 group-aria-[checked=true]:translate-x-4 data-[checked]:translate-x-4" />
    </UiSwitch>
  );
}

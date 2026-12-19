import * as React from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";

export function Toaster({ theme = "system", ...props }: ToasterProps) {
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      toastOptions={{
        classNames: {
          toast:
            "group toast bg-card text-card-foreground border border-border shadow-lg rounded-xl",
          description: "text-muted-foreground text-xs",
          actionButton:
            "bg-primary text-primary-foreground text-xs font-medium rounded-md px-2.5 py-1",
          cancelButton:
            "bg-muted text-muted-foreground text-xs font-medium rounded-md px-2.5 py-1"
        }
      }}
      {...props}
    />
  );
}

export { toast } from "sonner";

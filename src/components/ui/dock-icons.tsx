import * as React from "react";
import { cn } from "../../lib/utils";

export interface DockIconProps extends React.SVGProps<SVGSVGElement> {}

/**
 * Lucide Lab `square-padding-left` icon for left sidebar dock / collapse controls.
 */
export function SquarePaddingLeftIcon({ className, ...props }: DockIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("lucide lucide-square-padding-left", className)}
      {...props}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M7 16V8" />
    </svg>
  );
}

/**
 * Mirrored Lucide Lab `square-padding-right` icon for right panel dock / collapse controls.
 */
export function SquarePaddingRightIcon({ className, ...props }: DockIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("lucide lucide-square-padding-right", className)}
      {...props}
    >
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M17 16V8" />
    </svg>
  );
}

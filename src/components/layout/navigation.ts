import type React from "react";
import {
  CalendarClock,
  Database,
  LayoutDashboard,
  MessageSquare,
  Settings,
  ShieldAlert
} from "lucide-react";

export type NavKey = "today" | "chat" | "approvals" | "activity" | "memory" | "settings";

export interface NavItem {
  key: NavKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const DESKTOP_NAV_ITEMS: NavItem[] = [
  { key: "today", label: "Today", icon: LayoutDashboard },
  { key: "chat", label: "Chat", icon: MessageSquare },
  { key: "approvals", label: "Approvals", icon: ShieldAlert },
  { key: "activity", label: "Workflows", icon: CalendarClock },
  { key: "memory", label: "Memory", icon: Database }
];

export const MOBILE_TAB_ITEMS: NavItem[] = [
  { key: "today", label: "Today", icon: LayoutDashboard },
  { key: "chat", label: "Chat", icon: MessageSquare },
  { key: "approvals", label: "Queue", icon: ShieldAlert },
  { key: "activity", label: "Workflows", icon: CalendarClock },
  { key: "settings", label: "Settings", icon: Settings }
];

import { LogOut, Moon, Settings, Sun } from "lucide-react";
import { Button, SquarePaddingLeftIcon } from "../ui";
import { DESKTOP_NAV_ITEMS, type NavKey } from "./navigation";

interface SidebarProps {
  activeNav: NavKey;
  collapsed: boolean;
  darkMode: boolean;
  approvalsCount: number;
  onToggleCollapse: () => void;
  onSelectNav: (nav: NavKey) => void;
  onToggleDarkMode: () => void;
  onLogout: () => void;
}

export function Sidebar({
  activeNav,
  collapsed,
  darkMode,
  approvalsCount,
  onToggleCollapse,
  onSelectNav,
  onToggleDarkMode,
  onLogout
}: SidebarProps) {
  return (
    <aside
      data-collapsed={collapsed ? "true" : "false"}
      className={`hidden lg:flex shrink-0 flex-col border-r border-border bg-card transition-[width] duration-200 ease-out ${
        collapsed ? "w-16" : "w-56"
      }`}
    >
      <div
        className={`h-14 flex items-center border-b border-border shrink-0 ${
          collapsed ? "justify-center px-2" : "justify-between px-4"
        }`}
      >
        {!collapsed && (
          <span className="text-sm font-bold tracking-tight text-foreground whitespace-nowrap truncate pl-1">
            Personal AI
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onToggleCollapse}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar (⌘B)" : "Collapse sidebar (⌘B)"}
          className="text-muted-foreground hover:text-foreground"
        >
          <SquarePaddingLeftIcon className="w-4 h-4" />
        </Button>
      </div>

      <nav className={`flex-1 py-3 space-y-1 overflow-y-auto ${collapsed ? "px-2" : "px-3"}`}>
        {DESKTOP_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.key;
          return (
            <button
              key={item.key}
              type="button"
              title={collapsed ? item.label : undefined}
              aria-label={item.label}
              onClick={() => onSelectNav(item.key)}
              className={`relative w-full flex items-center text-sm font-medium rounded-lg transition-[color,background-color,transform] duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
                collapsed ? "justify-center px-0 py-2.5" : "justify-between gap-2.5 px-3 py-2"
              } ${
                active
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              }`}
            >
              <span className={`flex items-center ${collapsed ? "" : "gap-2.5 truncate"}`}>
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {item.key === "approvals" && approvalsCount > 0 && (
                <span
                  className={
                    collapsed
                      ? "absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center"
                      : `px-1.5 py-0.5 rounded text-[11px] font-mono tabular-nums font-semibold ${
                          active
                            ? "bg-red-500 text-white"
                            : "bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300"
                        }`
                  }
                >
                  {approvalsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div
        className={`py-2.5 border-t border-border flex flex-col shrink-0 gap-1.5 ${
          collapsed ? "px-2 items-center" : "px-3"
        }`}
      >
        <button
          type="button"
          title={collapsed ? "Settings" : undefined}
          aria-label="Settings"
          onClick={() => onSelectNav("settings")}
          className={`relative w-full flex items-center text-sm font-medium rounded-lg transition-[color,background-color,transform] duration-150 active:scale-[0.98] cursor-pointer whitespace-nowrap ${
            collapsed ? "justify-center px-0 py-2.5" : "justify-between gap-2.5 px-3 py-2"
          } ${
            activeNav === "settings"
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          }`}
        >
          <span className={`flex items-center ${collapsed ? "" : "gap-2.5 truncate"}`}>
            <Settings className="w-4 h-4 shrink-0" />
            {!collapsed && <span className="truncate">Settings</span>}
          </span>
        </button>

        <div
          className={`flex ${
            collapsed ? "flex-col items-center gap-1" : "items-center justify-between gap-2"
          }`}
        >
          <Button
            variant="ghost"
            size={collapsed ? "icon-sm" : "sm"}
            onClick={onToggleDarkMode}
            aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            title={darkMode ? "Light mode" : "Dark mode"}
            className="text-muted-foreground"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            {!collapsed && <span>{darkMode ? "Light" : "Dark"}</span>}
          </Button>
          <Button
            variant="ghost"
            size={collapsed ? "icon-sm" : "sm"}
            onClick={onLogout}
            aria-label="Lock"
            title="Lock"
            className="text-muted-foreground"
          >
            <LogOut className="w-3.5 h-3.5" />
            {!collapsed && <span>Lock</span>}
          </Button>
        </div>
      </div>
    </aside>
  );
}

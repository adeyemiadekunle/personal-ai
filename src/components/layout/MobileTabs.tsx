import { MOBILE_TAB_ITEMS, type NavKey } from "./navigation";

interface MobileTabsProps {
  activeNav: NavKey;
  approvalsCount: number;
  onSelectNav: (nav: NavKey) => void;
}

export function MobileTabs({ activeNav, approvalsCount, onSelectNav }: MobileTabsProps) {
  return (
    <nav
      aria-label="Mobile navigation"
      className="lg:hidden shrink-0 z-30 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-sm pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5">
        {MOBILE_TAB_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectNav(item.key)}
              className={`relative min-h-[54px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? "text-slate-900 dark:text-slate-100"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <span className="relative">
                <Icon className="w-5 h-5" />
                {item.key === "approvals" && approvalsCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono tabular-nums font-bold flex items-center justify-center">
                    {approvalsCount}
                  </span>
                )}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

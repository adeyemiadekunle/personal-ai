import { useEffect, useRef, useState } from "react";

export type ActivityPanelMode = "auto" | "keep" | "manual";

const DARK_MODE_STORAGE_KEY = "pab_dark_mode";
const SIDEBAR_COLLAPSED_STORAGE_KEY = "pab_sidebar_collapsed";
const DEFAULT_MODEL_STORAGE_KEY = "pab_default_model";
const DEFAULT_EFFORT_STORAGE_KEY = "pab_default_effort";
const ACTIVITY_PANEL_MODE_STORAGE_KEY = "pab_activity_panel_mode";

function readInitialDarkMode(): boolean {
  try {
    const stored = window.localStorage.getItem(DARK_MODE_STORAGE_KEY);
    if (stored === "true") return true;
    if (stored === "false") return false;
  } catch {
    // ignore storage errors
  }
  return false;
}

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function readInitialDefaultModel(): string {
  try {
    return window.localStorage.getItem(DEFAULT_MODEL_STORAGE_KEY) || "gemini-helium";
  } catch {
    return "gemini-helium";
  }
}

function readInitialDefaultEffort(): string {
  try {
    return window.localStorage.getItem(DEFAULT_EFFORT_STORAGE_KEY) || "default";
  } catch {
    return "default";
  }
}

function readInitialActivityPanelMode(): ActivityPanelMode {
  try {
    const stored = window.localStorage.getItem(ACTIVITY_PANEL_MODE_STORAGE_KEY);
    if (stored === "auto" || stored === "keep" || stored === "manual") return stored;
  } catch {
    // ignore
  }
  return "auto";
}

export function useAppPreferences() {
  const [darkMode, setDarkMode] = useState<boolean>(readInitialDarkMode);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [defaultModel, setDefaultModel] = useState<string>(readInitialDefaultModel);
  const [defaultEffort, setDefaultEffort] = useState<string>(readInitialDefaultEffort);
  const [activityPanelMode, setActivityPanelMode] = useState<ActivityPanelMode>(
    readInitialActivityPanelMode
  );
  const activityPanelModeRef = useRef<ActivityPanelMode>(activityPanelMode);

  useEffect(() => {
    activityPanelModeRef.current = activityPanelMode;
    try {
      window.localStorage.setItem(ACTIVITY_PANEL_MODE_STORAGE_KEY, activityPanelMode);
    } catch {
      // ignore
    }
  }, [activityPanelMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULT_MODEL_STORAGE_KEY, defaultModel);
    } catch {
      // ignore
    }
  }, [defaultModel]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULT_EFFORT_STORAGE_KEY, defaultEffort);
    } catch {
      // ignore
    }
  }, [defaultEffort]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", darkMode);
    try {
      window.localStorage.setItem(DARK_MODE_STORAGE_KEY, String(darkMode));
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(sidebarCollapsed));
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);

  return {
    darkMode,
    setDarkMode,
    sidebarCollapsed,
    setSidebarCollapsed,
    defaultModel,
    setDefaultModel,
    defaultEffort,
    setDefaultEffort,
    activityPanelMode,
    setActivityPanelMode,
    activityPanelModeRef
  };
}

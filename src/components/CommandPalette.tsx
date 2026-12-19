import React, { useMemo } from "react";
import {
  Compass,
  FileText,
  MessageSquare,
  Play,
  Square,
  Zap
} from "lucide-react";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogTitle
} from "./ui";

export type CommandPaletteIcon = "nav" | "action" | "chat" | "workflow" | "file" | "stop";

export interface CommandPaletteAction {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string[];
  icon?: CommandPaletteIcon;
  onSelect: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  actions: CommandPaletteAction[];
  onClose: () => void;
}

function renderIcon(icon?: CommandPaletteIcon) {
  const cls = "w-3.5 h-3.5 shrink-0 opacity-70";
  switch (icon) {
    case "chat":
      return <MessageSquare className={cls} />;
    case "workflow":
      return <Play className={cls} />;
    case "file":
      return <FileText className={cls} />;
    case "stop":
      return <Square className="w-3 h-3 shrink-0 fill-current text-destructive" />;
    case "action":
      return <Zap className={cls} />;
    case "nav":
    default:
      return <Compass className={cls} />;
  }
}

export function CommandPalette({ open, actions, onClose }: CommandPaletteProps) {
  const grouped = useMemo(() => {
    const map = new Map<string, CommandPaletteAction[]>();
    for (const action of actions) {
      const list = map.get(action.group) ?? [];
      list.push(action);
      map.set(action.group, list);
    }
    return Array.from(map.entries());
  }, [actions]);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="p-0 overflow-hidden max-w-lg"
      >
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <Command autoHighlight loop>
          <CommandInput
            placeholder="Search commands, chats, workflows, or files…"
            autoFocus
          />
          <CommandList>
            <CommandEmpty>No matching commands, chats, workflows, or files.</CommandEmpty>
            {grouped.map(([groupName, groupActions]) => (
              <CommandGroup key={groupName}>
                <CommandGroupLabel>{groupName}</CommandGroupLabel>
                {groupActions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={action.id}
                    label={action.label}
                    keywords={[
                      action.group,
                      action.hint ?? "",
                      ...(action.keywords ?? [])
                    ]}
                    onSelect={() => {
                      onClose();
                      action.onSelect();
                    }}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {renderIcon(action.icon)}
                      <span className="truncate">{action.label}</span>
                    </span>
                    {action.hint && (
                      <span className="font-mono text-[11px] opacity-70 shrink-0 ml-2">
                        {action.hint}
                      </span>
                    )}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

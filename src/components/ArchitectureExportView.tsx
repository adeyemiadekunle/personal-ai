import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Download, FileCode2 } from "lucide-react";
import { apiFetch, downloadStarterZip } from "../lib/api";
import {
  Button,
  Card,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger
} from "./ui";

interface StarterFileSummary {
  path: string;
  category: string;
  description: string;
  sizeBytes: number;
}

export function ArchitectureExportView() {
  const [files, setFiles] = useState<StarterFileSummary[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [fileContent, setFileContent] = useState<string>("");
  const [downloading, setDownloading] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<{ files: StarterFileSummary[] }>("/api/starter/files").then((data) => {
      setFiles(data.files);
      if (data.files[0]) {
        void selectFile(data.files[0].path);
      }
    });
  }, []);

  const selectFile = async (p: string) => {
    setSelectedPath(p);
    try {
      const res = await apiFetch<{ path: string; content: string }>(
        `/api/starter/file?path=${encodeURIComponent(p)}`
      );
      setFileContent(res.content);
    } catch (err) {
      setFileContent(err instanceof Error ? err.message : "Could not load file.");
    }
  };

  const handleDownload = async () => {
    setError(null);
    setDownloading(true);
    try {
      await downloadStarterZip();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto w-full px-5 sm:px-6 py-7 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-foreground">
          Export
        </h1>

        <Button
          size="sm"
          disabled={downloading}
          onClick={() => void handleDownload()}
          className="shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          {downloading ? "Preparing…" : "Download Archive"}
        </Button>
      </div>

      {error && <p className="text-xs text-destructive">{error}</p>}

      {/* Collapsible Self-Hosting Guide */}
      <Card className="overflow-hidden">
        <Collapsible open={showGuide} onOpenChange={setShowGuide}>
          <CollapsibleTrigger className="w-full px-5 py-3.5 flex items-center justify-between text-xs font-semibold text-foreground hover:bg-muted/30 transition-colors">
            <span>Self-hosting checklist</span>
            {showGuide ? (
              <ChevronDown className="w-4 h-4 text-muted-foreground" />
            ) : (
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            )}
          </CollapsibleTrigger>

          <CollapsibleContent>
            <div className="px-5 pb-5 pt-3 border-t border-border grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-muted-foreground leading-relaxed">
              <div>
                <div className="font-semibold text-foreground mb-1">
                  1. Localhost only
                </div>
                Run on <span className="font-mono text-foreground">127.0.0.1:8787</span> and share
                privately with <span className="font-mono text-foreground">tailscale serve 8787</span>.
              </div>
              <div>
                <div className="font-semibold text-foreground mb-1">
                  2. Passkey domain
                </div>
                Set <span className="font-mono text-foreground">WEBAUTHN_RP_ID</span> to your
                Tailscale <span className="font-mono text-foreground">.ts.net</span> hostname.
              </div>
              <div>
                <div className="font-semibold text-foreground mb-1">
                  3. Shell sandbox
                </div>
                Point <span className="font-mono text-foreground">OPENSHELL_GATEWAY</span> to your
                OpenShell instance.
              </div>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      {/* Source Explorer */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Card className="lg:col-span-4 divide-y divide-border max-h-[520px] overflow-y-auto">
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => void selectFile(f.path)}
              className={`w-full text-left px-3.5 py-2.5 transition-colors cursor-pointer ${
                selectedPath === f.path
                  ? "bg-accent text-accent-foreground"
                  : "hover:bg-muted/40"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono font-medium text-foreground truncate">
                  {f.path}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  {(f.sizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
            </button>
          ))}
        </Card>

        <Card className="lg:col-span-8 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-border flex items-center gap-2 text-xs font-mono text-foreground">
            <FileCode2 className="w-4 h-4 text-muted-foreground shrink-0" />
            <span className="truncate">{selectedPath || "Select a file"}</span>
          </div>
          <pre className="p-4 text-xs font-mono text-foreground/90 overflow-x-auto max-h-[480px] overflow-y-auto leading-relaxed">
            {fileContent}
          </pre>
        </Card>
      </section>
    </div>
  );
}

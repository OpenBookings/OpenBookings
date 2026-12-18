"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { CheckIcon, CopyIcon, DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SectionLabel } from "@/components/dashboard/page-header";
import { BACKUP_CODES_FILE_NAME, backupCodesFileText } from "@/lib/security/passkey-flow";
import { cn } from "@/lib/utils";

/**
 * A fresh set of backup codes, shown once: the codes card (Copy and Download
 * in its top bar, the codes in a mono grid) and "I've saved these codes".
 * The parent owns what comes next (Continue on the setup page, Done in the
 * Security page's dialog) and enables it once `saved` is ticked.
 */
export function BackupCodesReveal({
  codes,
  email,
  saved,
  onSavedChange,
  className,
}: {
  codes: string[];
  email: string;
  saved: boolean;
  onSavedChange: (saved: boolean) => void;
  className?: string;
}) {
  const checkboxId = useId();
  // Fixed when the codes are shown, so Copy and Download say the same date.
  const text = useMemo(() => backupCodesFileText({ email, codes, made: new Date() }), [email, codes]);

  return (
    <div className={cn("grid w-full gap-4", className)}>
      <div className="overflow-hidden rounded-xl border bg-surface-raised">
        <div className="flex items-center justify-between gap-3 border-b py-2.5 pr-3 pl-4">
          <SectionLabel>Backup codes</SectionLabel>
          <div className="flex gap-2">
            <CopyButton text={text} />
            <Button variant="outline" size="sm" onClick={() => download(text)}>
              <DownloadIcon aria-hidden />
              Download
            </Button>
          </div>
        </div>
        <ol
          aria-label="Your backup codes"
          className="grid gap-x-10 gap-y-3 bg-surface-canvas px-5 py-4.5 font-mono text-base tracking-[0.03em] sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-5"
        >
          {codes.map((code) => (
            <li key={code} className="select-all">
              {code}
            </li>
          ))}
        </ol>
      </div>
      <div className="flex items-center gap-2.5">
        <Checkbox id={checkboxId} checked={saved} onCheckedChange={(value) => onSavedChange(value === true)} />
        <label htmlFor={checkboxId} className="text-sm">
          I&apos;ve saved these codes
        </label>
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          // No clipboard (permission, old browser): Download and the codes on screen are still there.
        }
      }}
    >
      {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {copied ? "Copied" : "Copy"}
      <span className="sr-only" role="status">
        {copied ? "Backup codes copied" : ""}
      </span>
    </Button>
  );
}

function download(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = BACKUP_CODES_FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  // Later than the click: some browsers (Safari, Firefox) still read the blob
  // after click() returns, and a revoked URL saves an empty or failed file.
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

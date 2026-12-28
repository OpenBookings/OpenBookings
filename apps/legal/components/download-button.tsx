"use client";

/** The browser's own "Save as PDF". */
export function DownloadButton() {
  return (
    <button type="button" onClick={() => window.print()}>
      Download
    </button>
  );
}

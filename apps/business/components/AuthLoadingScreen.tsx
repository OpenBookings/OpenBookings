"use client";

import { BRAND_LOGO_URL, BRAND_NAME } from "@openbookings/site-config";
import Image from "next/image";

interface Props {
  /** Defaults to true so the component can be used directly as a Suspense/loading.tsx fallback. */
  visible?: boolean;
}

export function AuthLoadingScreen({ visible = true }: Props) {
  return (
    <div
      aria-hidden={!visible}
      className="fixed inset-0 z-200 bg-black flex items-center justify-center"
      style={{
        opacity: visible ? 1 : 0,
        visibility: visible ? "visible" : "hidden",
        transition: "opacity 0.5s ease, visibility 0.5s ease",
        pointerEvents: visible ? "auto" : "none",
      }}
    >
      <Image
        src={BRAND_LOGO_URL}
        width={128}
        height={96}
        preload
        alt={BRAND_NAME}
        draggable="false"
        className="h-16 sm:h-20 w-auto select-none pointer-events-none animate-pulse"
        style={{ userSelect: "none", WebkitUserSelect: "none" }}
      />
    </div>
  );
}

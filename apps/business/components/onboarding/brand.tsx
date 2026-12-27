import { BRAND_LOGO_URL, BRAND_NAME } from "@openbookings/site-config";
import Image from "next/image";
import { cn } from "@/lib/utils";

const OPENBOOKINGS_MARK = BRAND_LOGO_URL;

/** The OpenBookings mark and name, top left of every onboarding screen. */
export function OnboardingBrand({ className }: { className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5 font-semibold text-[15px] select-none", className)}>
      <Image
        src={OPENBOOKINGS_MARK}
        width={96}
        height={72}
        // Decorative: the name beside it says whose screen this is.
        alt=""
        className="pointer-events-none h-6 w-auto"
        draggable={false}
      />
      {BRAND_NAME}
    </div>
  );
}

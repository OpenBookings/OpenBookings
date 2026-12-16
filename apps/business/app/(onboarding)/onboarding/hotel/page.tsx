import type { Metadata } from "next";
import { STEP_HEADINGS } from "../steps";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { getOnboardingContext, rowProgress, stepRedirect } from "../_lib/status";
import { hotelData } from "../_lib/step-data";
import { hotelFormValues } from "../_lib/hotel-form";
import { HotelStep } from "./client";

export const metadata: Metadata = { title: STEP_HEADINGS.hotel };

/** Step 2 (screen C): the hotel's name, size, phone for guests and address. */
export default async function HotelPage() {
  const session = await getServerSession();
  const ctx = await getOnboardingContext(session!.user.id);
  const target = stepRedirect(ctx, "hotel");
  if (target) redirect(target === "no-access" ? "/onboarding" : target);
  const row = ctx.row!;

  return <HotelStep progress={rowProgress(row)} initial={hotelFormValues(hotelData(row.step_data))} />;
}

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { userOwnsProperty } from "@openbookings/authz";
import { query } from "@openbookings/db";
import { todayInZone } from "@openbookings/pricing";
import { PageHeader } from "@/components/dashboard/page-header";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { PageHold } from "@/components/dashboard/page-loaders";
import { SectionCards } from "@/components/dashboard/section-cards";
import { SiteHeader } from "@/components/dashboard/site-header";
import { CompanyDetailsNotice, SetupPanel } from "@/components/dashboard/setup-panel";
import { ReservationsTabs } from "@/components/dashboard/reservations-tabs";
import { NonRefundableNotice } from "@/components/dashboard/non-refundable-notice";
import {
  bucketReservations,
  type ReservationBuckets,
  type ReservationSummary,
} from "@/components/dashboard/reservation-types";
import { getServerSession } from "@/lib/auth";
import { currentPropertyPin } from "@/lib/current-property";
import { loadGoLiveState, loadPropertyFacts, type GoLiveState } from "@/lib/go-live/server";
import { pageAccess } from "@/lib/page-access";
import { loadHostReservations, loadPropertyTimezone } from "@/lib/reservations/query";
import { loadNonRefundableNights } from "../listings/rates-availability/_lib/non-refundable-query";
import type { NonRefundableNightsSummary } from "../listings/rates-availability/_lib/non-refundable-nights";

export const metadata: Metadata = { title: "Overview" };

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

function count(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * "Saturday, 21 November" for an ISO day. The same day the buckets below are
 * cut on (the hotel's own date), so the title and the counts agree on what
 * today is.
 */
function todayTitle(today: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).formatToParts(new Date(`${today}T12:00:00Z`));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")}, ${part("day")} ${part("month")}`;
}

/** "Two bookings check out and three check in today. Nine guests are staying with you." */
function daySummary(buckets: ReservationBuckets): string {
  const out = buckets.checkOuts.length;
  const into = buckets.checkIns.length;
  const staying = buckets.inHouse.reduce((sum, r) => sum + r.guests, 0);

  const leaving = `${count(out)} ${out === 1 ? "booking checks" : "bookings check"} out`;
  const arriving = (withNoun: boolean) =>
    `${count(into)}${withNoun ? (into === 1 ? " booking" : " bookings") : ""} ${into === 1 ? "checks" : "check"} in`;

  let movement: string;
  if (out === 0 && into === 0) movement = "nobody checks in or out today.";
  else if (into === 0) movement = `${leaving} today.`;
  else if (out === 0) movement = `${arriving(true)} today.`;
  else movement = `${leaving} and ${arriving(false)} today.`;

  const inHouse =
    staying === 0
      ? "No guests are staying with you right now."
      : `${capitalise(count(staying))} ${staying === 1 ? "guest is" : "guests are"} staying with you.`;

  return `${capitalise(movement)} ${inHouse}`;
}

/** The Overview gives Stripe this long; past it the panel says "Couldn't check". */
const STRIPE_TIMEOUT_MS = 2_500;

const globalDb = { query: async (text: string, values?: unknown[]) => ({ rows: await query(text, values) }) };

type Setup =
  | { kind: "live"; companyDetailsMissing: boolean; companyDetailsInvalid: boolean }
  | { kind: "setup"; state: GoLiveState; canGoLive: boolean }
  | { kind: "none" };

/**
 * Until the current hotel is live, Overview leads with its setup card
 * (screen F); once it is live the card is gone, and only a missing TIN or
 * registered address (Q5/P13), or company details that fail the current
 * rules, still show, as a notice.
 */
async function loadSetup(
  session: NonNullable<Awaited<ReturnType<typeof getServerSession>>>,
  propertyId: string | null,
): Promise<Setup> {
  if (!propertyId) return { kind: "none" };
  // pageAccess has checked the user can read the current hotel.
  const facts = await loadPropertyFacts(globalDb, propertyId);
  if (!facts) return { kind: "none" };
  if (facts.isActive) {
    return {
      kind: "live",
      companyDetailsMissing: facts.companyDetailsMissing,
      companyDetailsInvalid: facts.companyDetailsInvalid,
    };
  }
  const [state, canGoLive] = await Promise.all([
    loadGoLiveState(session, propertyId, { stripeTimeoutMs: STRIPE_TIMEOUT_MS }),
    userOwnsProperty(session, propertyId, await currentPropertyPin()),
  ]);
  return state ? { kind: "setup", state, canGoLive } : { kind: "none" };
}

/**
 * Non-refundable rates that aren't cheaper than their comparable refundable
 * rate on some night this coming year. A notice, so a failed query only loses
 * the notice, never the Overview.
 */
async function loadNonRefundableNotice(
  session: NonNullable<Awaited<ReturnType<typeof getServerSession>>>,
  propertyId: string | null,
  timezone: string | null,
): Promise<NonRefundableNightsSummary[]> {
  if (!propertyId) return [];
  try {
    return await loadNonRefundableNights(session, propertyId, timezone ?? "UTC");
  } catch (error) {
    console.error("[overview] could not check non-refundable prices", error);
    return [];
  }
}

export default async function DashboardPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const access = await pageAccess("overview");
  if (access.level === "none") {
    return (
      <>
        <SiteHeader title="Overview" />
        <div className="flex min-h-0 flex-1 flex-col py-4 md:py-6">
          <PageHold id="overview" fill>
            <NoAccessPage navKey="overview" current={access.current} />
          </PageHold>
        </div>
      </>
    );
  }
  const propertyId = access.current?.propertyId ?? null;
  const timezoneLoad = loadPropertyTimezone(session, propertyId);
  const [reservations, timezone, setup, nonRefundable] = await Promise.all([
    loadHostReservations(session, propertyId),
    timezoneLoad,
    loadSetup(session, propertyId),
    // The year it looks at starts on the hotel's own today.
    timezoneLoad.then((tz) => loadNonRefundableNotice(session, propertyId, tz)),
  ]);
  const today = todayInZone(timezone ?? "UTC");
  // Only what the strip and the tabs show goes to the client, not each
  // booking's timeline, refunds and actions.
  const summaries: ReservationSummary[] = reservations.map((r) => ({
    id: r.id,
    reference: r.reference,
    guestName: r.guestName,
    roomName: r.roomName,
    checkInDate: r.checkInDate,
    checkOutDate: r.checkOutDate,
    // Who is actually staying: cancelled rooms' guests are not counted in house.
    guests: r.activeGuests,
    status: r.status,
    departedEarlyOn: r.departedEarlyOn,
    totalCents: r.totalCents,
    extrasLabel: r.extrasLabel,
    atHotelCents: r.atHotelCents,
  }));
  const buckets = bucketReservations(summaries, today);

  return (
    <>
      <SiteHeader title="Overview" />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="@container/main flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-4 md:gap-6 md:py-6">
            <PageHold id="overview">
              {setup.kind === "setup" && summaries.length === 0 ? (
                // Not live and nothing booked yet: the checklist is the
                // Overview (on a phone, the whole of it).
                <>
                  <PageHeader title="Overview" className="px-4 max-md:hidden lg:px-6" />
                  <div className="px-4 lg:px-6">
                    <SetupPanel data={setupData(setup.state)} canGoLive={setup.canGoLive} hairline />
                  </div>
                </>
              ) : (
                <>
                  <PageHeader title={todayTitle(today)} description={daySummary(buckets)} className="px-4 lg:px-6" />
                  {setup.kind === "setup" ? (
                    // Taken offline after bookings came in: the card leads,
                    // and the strip below keeps the view's one hairline.
                    <div className="px-4 lg:px-6">
                      <SetupPanel data={setupData(setup.state)} canGoLive={setup.canGoLive} hairline={false} />
                    </div>
                  ) : null}
                  {setup.kind === "live" && (setup.companyDetailsMissing || setup.companyDetailsInvalid) ? (
                    <div className="px-4 lg:px-6">
                      <CompanyDetailsNotice check={!setup.companyDetailsMissing} />
                    </div>
                  ) : null}
                  {nonRefundable.length > 0 ? (
                    <div className="px-4 lg:px-6">
                      <NonRefundableNotice summaries={nonRefundable} />
                    </div>
                  ) : null}
                  <SectionCards buckets={buckets} today={today} />
                  <ReservationsTabs buckets={buckets} />
                </>
              )}
            </PageHold>
          </div>
        </div>
      </div>
    </>
  );
}

/** Only what the card shows goes to the client. */
function setupData(state: GoLiveState) {
  return {
    propertyId: state.propertyId,
    hotelName: state.hotelName,
    rows: state.rows,
    progress: state.progress,
    stripe: state.stripe,
    blockers: state.blockers,
  };
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import * as Sentry from "@sentry/nextjs";
import { getPool } from "@openbookings/db";
import { policyInForce } from "@openbookings/legal";
import { infantsPayTouristTax, isValidTimeZone, touristTaxOnUnstayedNights } from "@openbookings/pricing";
import { priceTonight, type TonightPrice } from "@/lib/booking/quote";
import { todayInZone } from "@/lib/booking/stay-input";
import { getHotelPage } from "@/lib/hotel-page-data";
import { withAllInPrices, withCancellationTerms } from "@/lib/listing-prices";
import { withFeaturedRates } from "@/lib/featured-rates";
import { getPropertyReviews } from "@/lib/property-reviews";
import type { DbAmenityCategory } from "./_components/constants";
import { JsonLd } from "@/components/JsonLd";
import { SITE_NAME, metaDescription, propertyPath } from "@/lib/seo/site";
import { hotelJsonLd, propertyBreadcrumbJsonLd } from "@/lib/seo/structured-data";
import { countryName } from "./_lib/reviews-view";

import { NavWrapper }       from "./_components/NavWrapper";
import { ScrollSpy }        from "./_components/ScrollSpy";
import { HeroSection }      from "./_components/HeroSection";
import { GalleryBar }       from "./_components/GalleryBar";
import { OverviewSection }  from "./_components/OverviewSection";
import { RoomsSection }     from "./_components/RoomsCarousel";
import { PoliciesSection }  from "./_components/PoliciesSection";
import { LocationSection }  from "./_components/LocationSection";
import { FootnoteSection }  from "./_components/FootnoteSection";
import { HotelPageSkeleton } from "./_components/HotelPageSkeleton";

// The page is the same for every visitor (the nav loads the session in the
// browser), so it is rendered once and cached, here and at Cloudflare.
// Host edits refresh it straight away through /api/revalidate; this is the
// backstop. Prices are tonight's at the property, and the cancellation rules are
// those in force, so a page cached just before midnight can show yesterday's: for
// five minutes, or for `expireTime` (next.config.ts) when nobody opened it since.
// Checkout has both live.
export const revalidate = 300;

// No slugs are rendered at build time (the build has no database). An empty
// list still makes the route cacheable: each slug is rendered on its first
// request and cached from then on.
export function generateStaticParams() {
  return [];
}

// The metadata and the page both need the listing; this makes it one load.
const loadHotelPage = cache((slug: string) => getHotelPage(slug));
type HotelPagePayload = NonNullable<Awaited<ReturnType<typeof loadHotelPage>>>;

type Props = { params: Promise<{ hotel_slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const slug = (await params).hotel_slug.toLowerCase();
  const page = await loadHotelPage(slug);
  if (!page) notFound();
  const { hotel } = page;

  // `country` is stored as an ISO code; a title reads "Saturnia, Italy".
  const place = [hotel.city, countryName(hotel.country)].filter(Boolean).join(", ");
  const title = place ? `${hotel.name}, ${place}` : hotel.name;
  const source = hotel.overview_description || hotel.subtitle || `Book ${hotel.name} direct on ${SITE_NAME}.`;
  const description = metaDescription(source);
  // The path alone: stay dates, guests and filters live in the query string
  // and must not split one listing into many URLs.
  const canonical = propertyPath(slug);
  const images = hotel.hero_image_url ? [{ url: hotel.hero_image_url, alt: hotel.name }] : undefined;

  return {
    title: `${title} | ${SITE_NAME}`,
    description,
    alternates: { canonical },
    openGraph: { type: "website", siteName: SITE_NAME, title, description, url: canonical, images },
    twitter: { card: "summary_large_image", title, description, images: images?.map((i) => i.url) },
  };
}

// The slug is checked before anything streams, so an unknown one answers
// HTTP 404 (a loading.tsx here would send 200 first). The listing load is
// cached, absences included (lib/hotel-page-data.ts), and shared with the
// body and the metadata; prices and reviews load inside the Suspense.
export default async function HotelPage({ params }: Props) {
  const { hotel_slug } = await params;
  const slug = hotel_slug.toLowerCase();

  const page = await loadHotelPage(slug);
  if (!page) notFound();

  return (
    <Suspense fallback={<HotelPageSkeleton />}>
      <HotelPageBody slug={slug} page={page} />
    </Suspense>
  );
}

async function HotelPageBody({ slug, page }: { slug: string; page: HotelPagePayload }) {
  const { hotel, amenities: rawAmenities } = page;
  // Cached for a day on its own (lib/property-reviews.ts); never throws.
  const reviews = await getPropertyReviews(hotel.id);
  // All-in per night, tourist tax included: tonight at the property, priced
  // as the stay quote prices it, or the base rate as "from" where tonight
  // can't be booked. Every active rate is shown, Non-refundable ones whatever
  // their price.
  const now = new Date();
  // Without a usable zone (pages cached before it was stored): the EU's
  // earliest today, as search uses.
  const timeZone = hotel.timezone && isValidTimeZone(hotel.timezone) ? hotel.timezone : "Atlantic/Azores";
  const today = todayInZone(timeZone, now);
  const tonight = await priceTonight(getPool(), { id: hotel.id, timezone: timeZone }, now).catch(
    (err): Record<string, TonightPrice> => {
      // The page still renders, at base rates shown as "from".
      Sentry.captureException(err, { tags: { area: "property-page", phase: "tonight-prices" } });
      return {};
    },
  );
  const policyVersion = await policyInForce(getPool());
  const rooms = withFeaturedRates(
    withCancellationTerms(
      withAllInPrices(page.rooms, page.touristTaxRules ?? [], today, tonight),
      hotel.cancellation_tier ?? "standard",
      policyVersion,
    ),
    today,
  );

  const gallery = hotel.gallery_images ?? [];

  const amenityCategories: DbAmenityCategory[] = [];
  for (const a of rawAmenities) {
    let cat = amenityCategories.find((c) => c.label === a.category);
    if (!cat) {
      cat = { label: a.category, items: [] };
      amenityCategories.push(cat);
    }
    cat.items.push({ label: a.label, icon: a.icon });
  }

  return (
    <div className="bg-[#0a0a0a] text-white">
      <JsonLd
        data={[
          hotelJsonLd({ slug, hotel, amenities: rawAmenities.map((a) => a.label), rooms, reviews }),
          propertyBreadcrumbJsonLd(slug, hotel.name),
        ]}
      />
      <NavWrapper />
      <ScrollSpy />

      <HeroSection hotel={hotel} />

      {gallery.length > 0 && (
        <div className="py-4 bg-[#0a0a0a]">
          <GalleryBar images={gallery} propertyName={hotel.name} />
        </div>
      )}

      <OverviewSection hotel={hotel} amenityCategories={amenityCategories} reviews={reviews} />
      <RoomsSection
        rooms={rooms}
        ratesConfirmed={hotel.rates_confirmed === true}
        childrenWelcome={hotel.children_welcome ?? true}
        slug={slug}
        propertyId={hotel.id}
        // The stay quote judges "in the past" itself.
        timeZone={timeZone}
      />
      <PoliciesSection
        hotel={hotel}
        policyVersion={policyVersion}
        hasNonRefundable={rooms.some((room) => room.rate_plans.some((plan) => !plan.is_refundable))}
        infantsPayTouristTax={infantsPayTouristTax(page.touristTaxRules ?? [], today)}
        taxesUnstayedNights={touristTaxOnUnstayedNights(page.touristTaxRules ?? [], today)}
        extras={{
          cots: rooms.some((room) => (room.cots_max ?? 0) > 0),
          extraBeds: rooms.some((room) => (room.extra_beds_max ?? 0) > 0),
        }}
      />
      <LocationSection hotel={hotel} />
      <FootnoteSection hotel={hotel} />

      <footer className="bg-[#0a0a0a] border-t border-white/6 px-4 sm:px-8 md:px-24 py-10 max-w-7xl mx-auto flex items-center justify-between text-white/50 text-sm">
        <span>{hotel.name}</span>
        <span>© {new Date().getFullYear()} OpenBookings</span>
      </footer>
    </div>
  );
}

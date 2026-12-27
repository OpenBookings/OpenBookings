"use client";

import { DOCS_URL } from "@openbookings/site-config";
import { CountBadge } from "@/components/ui/status-badge";
import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CircleCheck, Star, X } from "lucide-react";
import { REVIEW_BANDS, REVIEW_OPENS_AFTER_LABEL, type ReviewBand } from "@openbookings/pricing";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { filterHostReviews, initialTab, inTab, summarize, type HostReview, type HostReviewSort, type ReviewTab } from "@/lib/reviews/shape";
import { ReviewDetail } from "./review-detail";
import { ReviewsList } from "./reviews-list";
import { ReviewsSummary } from "./reviews-summary";
import { byline } from "./labels";

const DESKTOP_QUERY = "(min-width: 1024px)";

function useIsDesktop() {
  return React.useSyncExternalStore(
    (callback) => {
      const mql = window.matchMedia(DESKTOP_QUERY);
      mql.addEventListener("change", callback);
      return () => mql.removeEventListener("change", callback);
    },
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
}

const TABS: { value: ReviewTab; label: string; short: string }[] = [
  { value: "reply", label: "To reply", short: "To reply" },
  { value: "all", label: "All", short: "All" },
  { value: "checking", label: "Being checked", short: "Checking" },
];

const SORTS: { value: HostReviewSort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "highest", label: "Highest score" },
  { value: "lowest", label: "Lowest score" },
];

/**
 * Bookings › Reviews. A score strip on top (its score words are the score
 * filter), then the same shape as Messages: the list on the left, the open
 * review on the right with the reply docked at its foot, a sheet on phones.
 * It opens on To reply only when something waits. Selection lives in the URL
 * (?id=<reviewId>) so a review can be linked to.
 */
export function ReviewsView({ reviews }: { reviews: HostReview[] }) {
  const isDesktop = useIsDesktop();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [tab, setTab] = React.useState<ReviewTab>(() => initialTab(reviews));
  const [propertyId, setPropertyId] = React.useState<string>("all");
  const [band, setBand] = React.useState<ReviewBand | "all">("all");
  const [sort, setSort] = React.useState<HostReviewSort>("newest");

  const properties = React.useMemo(
    () => [...new Map(reviews.map((r) => [r.propertyId, r.propertyName])).entries()],
    [reviews],
  );
  const summary = React.useMemo(() => summarize(reviews, propertyId, new Date()), [reviews, propertyId]);
  const list = React.useMemo(
    () => filterHostReviews(reviews, { tab, propertyId, band, sort }),
    [reviews, tab, propertyId, band, sort],
  );
  const counts = React.useMemo(
    () =>
      Object.fromEntries(
        TABS.map((t) => [t.value, reviews.filter((r) => inTab(r, t.value) && (propertyId === "all" || r.propertyId === propertyId)).length]),
      ) as Record<ReviewTab, number>,
    [reviews, propertyId],
  );
  // Being checked is rare: the tab shows only while a review is held (or while it's open).
  const tabs = TABS.filter((t) => t.value !== "checking" || counts.checking > 0 || tab === "checking");
  const bandLabel = band === "all" ? null : REVIEW_BANDS.find((b) => b.id === band)?.label;

  const selectedId = searchParams.get("id");
  // The URL can point at a review in another tab (a link from elsewhere): it stays open.
  const selected = reviews.find((r) => r.id === selectedId) ?? (isDesktop ? (list[0] ?? null) : null);

  const select = (id: string | null) => {
    const params = new URLSearchParams(searchParams);
    if (id === null) params.delete("id");
    else params.set("id", id);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  if (reviews.length === 0) {
    return (
      <Empty className="mx-4 flex-1 border lg:mx-6">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Star />
          </EmptyMedia>
          <EmptyTitle>No reviews yet</EmptyTitle>
          <EmptyDescription>
            Guests get an invite about {REVIEW_OPENS_AFTER_LABEL} after check-out. Their reviews land here for you to reply to.
          </EmptyDescription>
        </EmptyHeader>
        {DOCS_URL && (
          <EmptyContent>
            <Button asChild variant="outline" size="sm">
              <a href={`${DOCS_URL}/business/reviews`} target="_blank" rel="noreferrer">
                How reviews work
              </a>
            </Button>
          </EmptyContent>
        )}
      </Empty>
    );
  }

  const empty =
    bandLabel
      ? {
          title: `No ${bandLabel} reviews here`,
          description: "Nothing in this tab matches the score you picked.",
          action: { label: "Show all scores", run: () => setBand("all") },
        }
      : tab === "reply"
        ? {
            title: "You're all caught up",
            description: `New reviews arrive from about ${REVIEW_OPENS_AFTER_LABEL} after check-out. You'll get an email when one needs a reply.`,
            action: { label: `See all ${counts.all} reviews`, run: () => setTab("all") },
          }
        : tab === "checking"
          ? {
              title: "Nothing is being checked",
              description: "Reviews our automatic check holds for a person show up here.",
              action: { label: "See all reviews", run: () => setTab("all") },
            }
          : {
              title: "No reviews here",
              description: "Published reviews show up in this list.",
              action: null,
            };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 pb-4 lg:pb-6">
      <ReviewsSummary summary={summary} band={band} onBand={setBand} />

      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 lg:px-6">
        <Tabs value={tab} onValueChange={(v) => setTab(v as ReviewTab)} className="w-full sm:w-auto">
          <TabsList className="w-full sm:w-auto">
            {tabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="flex-1 sm:flex-none">
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
                <CountBadge>{counts[t.value]}</CountBadge>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-2">
          {bandLabel ? (
            <span className="inline-flex h-8 items-center gap-1 rounded-lg border bg-accent pr-1 pl-3 text-sm">
              Score: {bandLabel}
              <Button variant="ghost" size="icon-xs" onClick={() => setBand("all")} aria-label="Clear the score filter">
                <X />
              </Button>
            </span>
          ) : null}
          {properties.length > 1 ? (
            <Select value={propertyId} onValueChange={setPropertyId}>
              <SelectTrigger size="sm" aria-label="Property">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All properties</SelectItem>
                {properties.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Select value={sort} onValueChange={(v) => setSort(v as HostReviewSort)}>
            <SelectTrigger size="sm" aria-label="Sort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {list.length === 0 && !(selected && selectedId) ? (
        <Empty className="mx-4 min-h-64 flex-1 border lg:mx-6">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {tab === "reply" && !bandLabel ? <CircleCheck /> : <Star />}
            </EmptyMedia>
            <EmptyTitle>{empty.title}</EmptyTitle>
            <EmptyDescription>{empty.description}</EmptyDescription>
          </EmptyHeader>
          {empty.action ? (
            <EmptyContent>
              <Button variant="outline" size="sm" onClick={empty.action.run}>
                {empty.action.label}
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <div className="flex min-h-0 flex-1 items-stretch px-4 lg:px-6">
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto rounded-xl border lg:max-w-sm">
            {list.length > 0 ? (
              <ReviewsList
                reviews={list}
                selectedId={selected?.id ?? null}
                showProperty={properties.length > 1}
                onSelect={(r) => select(r.id)}
              />
            ) : (
              <p className="p-6 text-center text-sm text-muted-foreground">{empty.title}.</p>
            )}
          </div>
          <div className="hidden min-w-0 flex-1 lg:ml-4 lg:flex lg:min-h-0 lg:flex-col">
            {/* Phones open the review in the sheet below; mounting it here too would double its state. */}
            {selected && isDesktop ? <ReviewDetail key={selected.id} review={selected} showProperty={properties.length > 1} /> : null}
          </div>
        </div>
      )}

      {!isDesktop && (
        <Sheet open={selectedId !== null && selected !== null} onOpenChange={(open) => !open && select(null)}>
          <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md [&>button]:hidden">
            <SheetHeader className="sr-only">
              <SheetTitle>{selected ? `Review by ${byline(selected)}` : "Review"}</SheetTitle>
            </SheetHeader>
            {selected ? (
              <ReviewDetail key={selected.id} review={selected} showProperty={properties.length > 1} onClose={() => select(null)} />
            ) : null}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

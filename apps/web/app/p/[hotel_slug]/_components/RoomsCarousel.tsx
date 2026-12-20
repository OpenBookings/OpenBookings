"use client";

import { useState, useEffect, useCallback, useMemo, useRef, Fragment, Suspense, type ReactNode } from "react";
import Image from "next/image";
import { usePathname, useSearchParams } from "next/navigation";
import {
  motion, AnimatePresence, MotionConfig, useAnimate, useReducedMotion,
  type Transition, type Variants,
} from "framer-motion";
import {
  ChevronLeft, ChevronRight, Calendar, Users, Minus, Plus, Heart, Check, Ban, Coffee, UtensilsCrossed, ArrowRight, Star,
} from "lucide-react";
import type { DbRoom, DbRatePlan } from "./constants";
import { TIER_SUMMARIES, type OpenNights } from "@openbookings/pricing";
import { formatCents } from "@openbookings/pricing/money";
import { useRoomLikes } from "./use-room-likes";
import { todayInZone } from "@/lib/booking/stay-input";
import {
  bookableLabel, guestsLabel, partyFromParams, stayDatesLabel, stayFromParams, withStay, type Stay, type StayDraft,
} from "../_lib/stay";
import { mergeQuote, pruneQuantities, type PricedRate, type QuoteState, type RoomView } from "../_lib/merge-quote";
import { useStayQuote } from "../_lib/useStayQuote";
import { fitAdvice } from "../_lib/fit-advice";
import { groupRates, type RateGroup, type RateLine as RateLineView } from "../_lib/rate-groups";
import type { RoomCapacity } from "@/components/plug-in/guest-limits";
import { StayPickers, type StayPanel } from "./StayPickers";
import { BookSignIn } from "./BookSignIn";
import { useBookNow } from "./useBookNow";
import { useMediaQuery } from "@/lib/use-media-query";
import { extrasLimits, suggestedExtras, type RoomExtras } from "../_lib/book";

type ViewMode = "images" | "rates";

// ── Motion ────────────────────────────────────────────────────────────────────
// One duration and one curve for everything that moves, so pieces that move
// together also finish together.
//
// Images → Rates: the photo blurs and the room panel glides left, together.
// Once the panel is past, the rate rows slide in one after another.
// Rates → Images: the same steps in reverse. Rows leave first, then the panel
// glides back and the blur clears.

const EASE = [0.32, 0.72, 0, 1] as const;
const DURATION = 0.45;
const MOVE: Transition = { type: "tween", duration: DURATION, ease: EASE };
const QUICK_DURATION = 0.16;
const QUICK: Transition = { type: "tween", duration: QUICK_DURATION, ease: "easeOut" };
/** How far the summary bar drops when it leaves. */
const BAR_DROP_PX = 16;
/** How long the rate rows take to leave before the panel starts moving back. */
const ROWS_OUT = 0.14;

/** The panel, the blur, and anything else that moves with them. */
function stageTransition(viewMode: ViewMode): Transition {
  return { ...MOVE, delay: viewMode === "images" ? ROWS_OUT : 0 };
}

const slideVariants: Variants = {
  enter:  (d: number) => ({ x: d > 0 ? "100%" : "-100%" }),
  center: { x: 0 },
  exit:   (d: number) => ({ x: d > 0 ? "-100%" : "100%" }),
};

const rowsVariants: Variants = {
  hidden: { transition: { staggerChildren: 0.03, staggerDirection: -1 } },
  shown:  { transition: { delayChildren: DURATION * 0.55, staggerChildren: 0.07 } },
};

const rowVariants: Variants = {
  hidden: { opacity: 0, x: 24, transition: QUICK },
  shown:  { opacity: 1, x: 0, transition: { ...MOVE, duration: 0.38 } },
};

// ── Formatting ────────────────────────────────────────────────────────────────

/**
 * The all-in price in cents for one night from today (tourist tax included,
 * see withAllInPrices), falling back to the host's rate where it was not worked out.
 * Null when there is no price to show (withAllInPrices set none).
 */
function nightlyPriceCents(plan: DbRatePlan): number | null {
  return plan.price_per_night_cents === undefined ? (plan.bar_cents ?? null) : plan.price_per_night_cents;
}

/** Without dates: tonight can't be booked on this rate, so its price is the base rate, shown as "from". */
function isFromPrice(plan: DbRatePlan): boolean {
  return plan.price_from === true || plan.price_per_night_cents === undefined;
}

/**
 * What a rate row's price per night includes, in the guest's words. Rates
 * include VAT; the quoted and today's all-in prices add tourist tax on top,
 * but a rate shown at the host's bare rate (not worked out) does not.
 */
function nightlyIncludes(plan: DbRatePlan, priced: PricedRate | null | undefined): string {
  return priced || plan.price_per_night_cents !== undefined ? "incl. VAT and tourist tax" : "incl. VAT";
}

function tierOf(rate: DbRatePlan) {
  return rate.cancellation_tier ?? (rate.is_refundable ? "standard" : "non_refundable");
}

/** "Free cancellation until 24 hours before check-in" — the summary's lead sentence. */
function cancellationLine(rate: DbRatePlan): string {
  return TIER_SUMMARIES[tierOf(rate)].split(". ")[0].replace(/\.$/, "");
}

/** The stay as the room panel's date and guest fields show it. */
type StayFields = {
  hasStay: boolean;
  datesLabel: string;
  guestsLabel: string;
  onOpenDates: () => void;
  onOpenGuests: () => void;
  /** A room's cots and extra beds: what is chosen (or suggested for an infant) and the most it can take. */
  extrasFor: (room: DbRoom) => RoomExtrasState;
  onExtrasChange: (roomId: string, next: RoomExtras) => void;
};

type RoomExtrasState = {
  value: RoomExtras;
  limits: RoomExtras;
  /** The cots are the infant suggestion, not yet the guest's own choice. */
  suggested: boolean;
};

// Panel geometry, shared by the panel itself and the rates area beside it.
const PANEL_WIDTH = "min(28%, 296px)";
const PANEL_MAX_PX = 296;
const PANEL_INSET_PX = 20; // top-5 / right-5

// ── Room navigation ───────────────────────────────────────────────────────────

function RoomNav({ activeIndex, count, onNavigate }: { activeIndex: number; count: number; onNavigate: (i: number) => void }) {
  return (
    <div className="flex items-center justify-center gap-6 py-6 shrink-0">
      <button
        type="button"
        aria-label="Previous room"
        onClick={() => onNavigate(activeIndex - 1)}
        disabled={activeIndex === 0}
        className="flex size-10 items-center justify-center rounded-full border border-white/15 bg-white/8 text-white/60 transition-colors hover:bg-white/16 hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"
      >
        <ChevronLeft className="size-5" strokeWidth={1.8} />
      </button>

      <div className="flex items-center gap-2.5">
        {Array.from({ length: count }).map((_, i) => (
          <button
            key={i}
            type="button"
            aria-label={`Go to room ${i + 1}`}
            aria-current={i === activeIndex ? "true" : undefined}
            onClick={() => onNavigate(i)}
            className="relative flex size-6 items-center justify-center"
          >
            <motion.span
              animate={{ width: i === activeIndex ? 20 : 6, opacity: i === activeIndex ? 1 : 0.35 }}
              initial={false}
              transition={MOVE}
              className="block h-1.5 rounded-full bg-white"
            />
          </button>
        ))}
      </div>

      <button
        type="button"
        aria-label="Next room"
        onClick={() => onNavigate(activeIndex + 1)}
        disabled={activeIndex === count - 1}
        className="flex size-10 items-center justify-center rounded-full border border-white/15 bg-white/8 text-white/60 transition-colors hover:bg-white/16 hover:text-white disabled:opacity-25 disabled:cursor-not-allowed"
      >
        <ChevronRight className="size-5" strokeWidth={1.8} />
      </button>
    </div>
  );
}

// ── Room panel ────────────────────────────────────────────────────────────────
// Sits on the right in "images" mode and glides to the left in "rates" mode.
// It is always anchored right and moved with a transform, so the glide is a
// plain tween on x rather than a layout animation.

type RoomPanelProps = {
  room: DbRoom;
  view: RoomView;
  stayFields: StayFields;
  viewMode: ViewMode;
  /** How far left the panel travels in rates mode, in px. */
  ratesOffset: number;
  liked: boolean;
  onToggleLike: () => void;
  onViewRates: () => void;
};

function RoomPanel({ room, view, stayFields, viewMode, ratesOffset, liked, onToggleLike, onViewRates }: RoomPanelProps) {
  return (
    <motion.div
      initial={false}
      animate={{ x: viewMode === "rates" ? -ratesOffset : 0 }}
      transition={stageTransition(viewMode)}
      className="absolute top-5 right-5 bottom-5 z-10 bg-black/50 backdrop-blur-2xl rounded-2xl border border-white/15 shadow-2xl flex flex-col overflow-hidden"
      style={{ width: PANEL_WIDTH }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex-1 min-h-0 overflow-y-auto p-6 flex flex-col gap-5 [&::-webkit-scrollbar]:w-px [&::-webkit-scrollbar-thumb]:bg-white/10">
        <PanelBody room={room} view={view} />
      </div>

      <div className="px-5 pt-4 pb-5 border-t border-white/10 shrink-0">
        <PanelFooter
          room={room}
          view={view}
          stayFields={stayFields}
          viewMode={viewMode}
          liked={liked}
          onToggleLike={onToggleLike}
          onViewRates={onViewRates}
        />
      </div>
    </motion.div>
  );
}

/** The room itself: name, size and bed, scarcity, description and tags. */
function PanelBody({ room, view }: { room: DbRoom; view: RoomView }) {
  return (
    <>
      <div className="flex flex-col items-center text-center">
        <h3 className="font-serif text-2xl sm:text-[1.7rem] text-white leading-snug">
          {room.name}
        </h3>
        <p className="text-sm text-white/60 mt-1">
          {/* How many it sleeps, unless the line under it already says so. The
              rate lines used to carry it; it is the room's, not a rate's. */}
          {[
            room.size_sqm != null ? `${room.size_sqm} m²` : null,
            room.bed_type,
            !occupancyLine(room, view) && room.max_occupancy != null ? `Sleeps ${room.max_occupancy}` : null,
          ]
            .filter(Boolean)
            .join(" · ") || "—"}
        </p>
        {occupancyLine(room, view) && <p className="text-xs text-white/60 mt-1.5">{occupancyLine(room, view)}</p>}
        <ScarcityCue view={view} />
      </div>

      {room.description && (
        <p className="text-sm text-white/90 leading-relaxed">{room.description}</p>
      )}

      {room.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-auto">
          {room.tags.map((tag) => (
            <span
              key={tag}
              className="px-2.5 py-1 text-xs rounded-full border border-white/15 bg-white/8 text-white/90 leading-none"
            >
              {tag}
            </span>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * Under the room: its "from" price, favourite and View Rates in images mode;
 * the stay's dates and guests, and the room's extras, in rates mode.
 */
function PanelFooter({ room, view, stayFields, viewMode, liked, onToggleLike, onViewRates }: Omit<RoomPanelProps, "ratesOffset">) {
  // With dates, the cheapest quoted night; without, today's prices as before.
  const quoted = Object.values(view.rates).filter((r): r is PricedRate => r !== null);
  const nightly = room.rate_plans.map(nightlyPriceCents).filter((c): c is number => c !== null);
  const fromPrice = stayFields.hasStay
    ? (quoted.length > 0 ? Math.min(...quoted.map((r) => r.perNightCents)) : null)
    : nightly.length > 0
      ? Math.min(...nightly)
      : null;

  return (
    <AnimatePresence mode="wait" initial={false}>
      {viewMode === "images" ? (
        <motion.div
          key="images"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={QUICK}
          className="flex flex-col gap-3"
        >
          <div>
            <p className="text-xs text-white/60">From</p>
            <div className="flex items-baseline gap-1.5">
              <span className="font-serif text-3xl text-white">{fromPrice != null ? formatCents(fromPrice) : "—"}</span>
              <span className="text-sm text-white/60">/ night</span>
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              aria-label={liked ? "Remove from favourites" : "Add to favourites"}
              aria-pressed={liked}
              onClick={onToggleLike}
              className={`size-11 flex items-center justify-center rounded-xl border transition-colors ${
                liked
                  ? "bg-red-500/15 border-red-500/25 text-red-400"
                  : "bg-white/5 border-white/15 text-white/60 hover:text-white"
              }`}
            >
              <Heart className={`size-4 ${liked ? "fill-current" : ""}`} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              onClick={onViewRates}
              className="flex-1 h-11 bg-white text-black font-semibold text-sm rounded-xl hover:bg-white/90 transition-colors"
            >
              View Rates
            </button>
          </div>
        </motion.div>
      ) : (
        <motion.div
          key="rates"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={QUICK}
          className="flex flex-col gap-3"
        >
          <button
            type="button"
            onClick={stayFields.onOpenDates}
            className="w-full h-10 rounded-xl border border-white/15 bg-white/5 px-3.5 flex items-center justify-between text-sm text-white/90 hover:bg-white/10 transition-colors"
          >
            <span>{stayFields.datesLabel}</span>
            <Calendar className="size-3.5 shrink-0 text-white/60" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            onClick={stayFields.onOpenGuests}
            className="w-full h-10 rounded-xl border border-white/15 bg-white/5 px-3.5 flex items-center justify-between text-sm text-white/90 hover:bg-white/10 transition-colors"
          >
            <span>{stayFields.guestsLabel}</span>
            <Users className="size-3.5 shrink-0 text-white/60" strokeWidth={1.8} />
          </button>
          <ExtrasControls room={room} state={stayFields.extrasFor(room)} onChange={(e) => stayFields.onExtrasChange(room.id, e)} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/**
 * "Last room for your dates", once per room, louder as it runs out (see
 * `Scarcity` in merge-quote), and "Someone else is booking this room now"
 * while another guest holds one in checkout. Both come from live stock and
 * holds, never from a guess: scarcity claims must be true.
 */
function ScarcityCue({ view }: { view: RoomView }) {
  const { scarcity, othersBooking } = view;
  if (!scarcity && !othersBooking) return null;
  const hot = scarcity !== null && scarcity.level !== "few";
  const beat = scarcity?.level === "last" || othersBooking;
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={QUICK}
      className="flex flex-col items-center gap-2 mt-3"
    >
      {scarcity && (
        <span
          className={`inline-flex items-center gap-2 pl-2.5 pr-3 py-1.5 text-xs leading-none rounded-full border ${
            hot ? "scarcity-pill-hot font-medium" : "border-white/15 bg-white/8 text-white/90"
          }`}
        >
          <span aria-hidden className="scarcity-dot" data-beat={beat} />
          {scarcity.label}
        </span>
      )}
      {othersBooking && (
        <p className="scarcity-live inline-flex items-center gap-2 text-xs leading-none">
          {!scarcity && <span aria-hidden className="scarcity-dot" data-beat />}
          Someone else is booking this room now
        </p>
      )}
    </motion.div>
  );
}

/**
 * "Sleeps 3 · price includes 2 guests": why a third guest moves the price.
 * Only said when the rate is for fewer guests than the room sleeps.
 */
function occupancyLine(room: DbRoom, view: RoomView): string | null {
  const sleeps = view.maxAdults !== null ? view.maxAdults + (view.maxChildren ?? 0) : room.max_occupancy;
  const base = room.base_occupancy;
  if (!sleeps || !base || base >= sleeps) return null;
  return `Sleeps ${sleeps} · price includes ${base} ${base === 1 ? "guest" : "guests"}`;
}

/** "Free" or "€25 / night". */
function extraFee(feeCents: number | null | undefined): string {
  return feeCents ? `${formatCents(feeCents)} / night` : "Free";
}

/**
 * Cots and extra beds for this room, paid at the hotel. Only what the room
 * offers is shown; where a unit takes one or the other, the other stepper
 * stops at what is left.
 */
function ExtrasControls({ room, state, onChange }: {
  room: DbRoom;
  state: RoomExtrasState;
  onChange: (next: RoomExtras) => void;
}) {
  const offersCots = (room.cots_max ?? 0) > 0;
  const offersBeds = (room.extra_beds_max ?? 0) > 0;
  if (!offersCots && !offersBeds) return null;
  const { value, limits } = state;
  const oneOrOther = room.cot_and_extra_bed_together === false && offersCots && offersBeds;
  const blockedBy = (mine: number, other: number, limit: number) => oneOrOther && other > 0 && mine >= limit;

  return (
    <div className="flex flex-col gap-2.5 border-t border-white/10 pt-3">
      {offersCots && (
        <ExtraStepper
          label="Cot"
          plural="cots"
          fee={extraFee(room.cot_fee_cents)}
          value={value.cots}
          max={limits.cots}
          onChange={(cots) => onChange({ ...value, cots })}
        />
      )}
      {offersCots && state.suggested && value.cots > 0 && (
        <p className="text-[11px] leading-snug text-amber-200/90">Added for your infant. You can remove it.</p>
      )}
      {offersBeds && (
        <ExtraStepper
          label="Extra bed"
          plural="extra beds"
          fee={extraFee(room.extra_bed_fee_cents)}
          value={value.extraBeds}
          max={limits.extraBeds}
          onChange={(extraBeds) => onChange({ ...value, extraBeds })}
        />
      )}
      {(blockedBy(value.extraBeds, value.cots, limits.extraBeds) || blockedBy(value.cots, value.extraBeds, limits.cots)) && (
        <p className="text-[11px] leading-snug text-white/60">This room takes a cot or an extra bed, not both.</p>
      )}
      <p className="text-[11px] leading-snug text-white/60">Paid at the hotel, not now.</p>
    </div>
  );
}

function ExtraStepper({ label, plural, fee, value, max, onChange }: {
  label: string;
  plural: string;
  fee: string;
  value: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-white/90 leading-tight">{label}</p>
        <p className="text-[11px] text-white/60 leading-tight mt-0.5">{fee}</p>
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`Fewer ${plural}`}
          onClick={() => onChange(Math.max(0, value - 1))}
          disabled={value === 0}
          className="size-7 rounded-full border border-white/20 bg-white/5 flex items-center justify-center text-white/90 hover:bg-white/15 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Minus className="size-3" strokeWidth={2} />
        </button>
        <span aria-live="polite" aria-label={`${value} ${plural}`} className="w-5 text-center text-sm font-medium text-white tabular-nums">
          {value}
        </span>
        <button
          type="button"
          aria-label={`More ${plural}`}
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          className="size-7 rounded-full border border-white/20 bg-white/5 flex items-center justify-center text-white/90 hover:bg-white/15 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Plus className="size-3" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}

// ── Rate cards ────────────────────────────────────────────────────────────────
// One glass card per set of meals, then one per package (rate-groups), and in
// each card one line per rate with its own price and stepper.

type RateLineProps = {
  line: RateLineView<DbRatePlan>;
  /** The stay's price, or null: today's price without a stay, "—" while a stay's price is missing. */
  priced: PricedRate | null;
  hasStay: boolean;
  /** False once the room's picks, all its rates together, reach the rooms left. */
  canAdd: boolean;
  /** This line took the room's last unit: say why + stopped. */
  lastOne: boolean;
  qty: number;
  onQtyChange: (v: number) => void;
  /** Under the price: "per night", plus what it includes when the card's footer doesn't say it. */
  priceNote: string;
};

/** "Until 24 hours before check-in": the free-cancellation window, the line's title already says the rest. */
function freeCancellationWindow(rate: DbRatePlan): string {
  return cancellationLine(rate).replace(/^Free cancellation until /, "Until ");
}

function RateLine({ line, priced, hasStay, canAdd, lastOne, qty, onQtyChange, priceNote }: RateLineProps) {
  const { rate, label, lessCents } = line;
  const tier = tierOf(rate);
  const nightly = nightlyPriceCents(rate);
  const price = priced ? formatCents(priced.perNightCents) : hasStay || nightly === null ? "—" : formatCents(nightly);
  // Without dates, a rate that can't be booked tonight shows its base rate.
  const from = !priced && !hasStay && isFromPrice(rate);

  return (
    <div
      className={`grid grid-cols-[minmax(0,1fr)_auto_auto] @max-[520px]:grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-[18px] pt-3 pb-4 border-t border-white/10 transition-colors ${
        qty > 0 ? "bg-white/5" : ""
      }`}
    >
      {/* What you get: the cancellation terms. */}
      <div className="flex flex-col gap-1 min-w-0" title={TIER_SUMMARIES[tier]}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="flex items-baseline gap-1.5 font-semibold text-white text-[15px] leading-snug">
            {rate.is_refundable ? (
              <Check className="size-3.5 shrink-0 self-center text-emerald-400" strokeWidth={2.4} />
            ) : (
              <Ban className="size-3.5 shrink-0 self-center text-amber-300" strokeWidth={2} />
            )}
            {rate.is_refundable ? "Free cancellation" : "Non-refundable"}
          </p>
          {label && <span className="text-xs text-white/60 truncate">{label}</span>}
          {/* Already in the price: says why it is lower for these dates. */}
          {priced?.discount && (
            <span className="px-2 py-0.5 text-xs font-medium rounded-full bg-emerald-400/15 border border-emerald-400/25 text-emerald-300 leading-tight">
              {priced.discount.label}
              {/* No percentage when the discount was cut short: it took off less than it says. */}
              {priced.discount.percent !== null && ` −${priced.discount.percent}%`}
            </span>
          )}
        </div>
        <p className="text-[13px] leading-snug text-white/65">
          {rate.is_refundable ? (
            freeCancellationWindow(rate)
          ) : lessCents !== null ? (
            <>
              <span className="text-emerald-300">{formatCents(lessCents)} less a night</span>
              {/* On a narrow card the ⊘ and "Non-refundable" carry it; checkout says it in full before payment. */}
              <span className="@max-[520px]:hidden"> · room price not refunded if you cancel</span>
            </>
          ) : (
            TIER_SUMMARIES.non_refundable.replace(/\.$/, "")
          )}
        </p>
      </div>

      {/* What it costs */}
      <div className="text-right">
        <p className="font-serif text-2xl text-white leading-none whitespace-nowrap">
          {from && <span className="font-sans text-sm text-white/60 mr-1.5">from</span>}
          {price}
        </p>
        <p className="text-[11px] text-white/60 mt-1.5 whitespace-nowrap">{priceNote}</p>
      </div>

      {/* Below 520px the stepper drops under the price, so the terms keep the width. */}
      <div className="relative flex items-center gap-1.5 @max-[520px]:col-start-2 @max-[520px]:justify-self-end">
        <button
          type="button"
          aria-label={`One fewer ${rate.name}`}
          onClick={() => onQtyChange(qty - 1)}
          disabled={qty === 0}
          className="size-8 rounded-full border border-white/20 bg-white/5 flex items-center justify-center text-white/90 hover:bg-white/15 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Minus className="size-3.5" strokeWidth={2} />
        </button>
        <span aria-live="polite" className="w-6 text-center text-sm font-medium text-white tabular-nums">{qty}</span>
        <button
          type="button"
          aria-label={`One more ${rate.name}`}
          onClick={() => onQtyChange(qty + 1)}
          disabled={!canAdd}
          className="size-8 rounded-full border border-white/20 bg-white/5 flex items-center justify-center text-white/90 hover:bg-white/15 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Plus className="size-3.5" strokeWidth={2} />
        </button>
        {/* Under the stepper without moving it, inside the line's padding. */}
        <p role="status" className="absolute top-full right-0 mt-1 whitespace-nowrap text-[11px] leading-none text-white/60">
          {lastOne ? "That's the last one" : ""}
        </p>
      </div>
    </div>
  );
}

type RateCardProps = Omit<RateLineProps, "line" | "priced" | "lastOne" | "qty" | "onQtyChange" | "priceNote"> & {
  group: RateGroup<DbRatePlan>;
  priceNoteFor: (rate: DbRatePlan) => string;
  rates: RoomView["rates"];
  lastOneRate: string | null;
  quantities: Record<string, number>;
  onQtyChange: (id: string, v: number) => void;
  /** The featured card only: the nights its rate can be booked, for the line shown before dates are chosen. */
  featuredOpen: OpenNights | null;
};

function InclusionTags({ tags, className = "" }: { tags: string[]; className?: string }) {
  return (
    <div className={`flex flex-wrap gap-1.5 px-[18px] pb-3 ${className}`}>
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center px-2.5 py-1 text-xs rounded-full border border-white/15 bg-white/8 text-white/90 leading-none"
        >
          {tag}
        </span>
      ))}
    </div>
  );
}

/**
 * The featured card's header: "★ Featured", the host's name for the rate and
 * the first two lines of its description. Before dates are chosen it says
 * when the rate can be booked (unless that is every night of the coming
 * year), so a guest who then picks February dates knows why it is gone. On a narrow card the inclusion tags fold away behind "Show
 * what's included": the description usually says the same.
 */
function FeaturedHeader({ group, open, hasStay }: { group: RateGroup<DbRatePlan>; open: OpenNights | null; hasStay: boolean }) {
  const [showIncluded, setShowIncluded] = useState(false);
  const when = !hasStay && open ? bookableLabel(open) : null;
  return (
    <>
      <div className="flex flex-col gap-1.5 px-[18px] pt-4 pb-3">
        <p className="featured-accent inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em]">
          <Star className="size-3 fill-current" strokeWidth={2} aria-hidden />
          Featured
        </p>
        <h4 className="font-serif text-2xl leading-tight text-white text-balance">{group.title}</h4>
        {group.description && (
          <p className="text-[13.5px] leading-snug text-white/65 max-w-[56ch] line-clamp-2">{group.description}</p>
        )}
        {when && (
          <p className="text-[12.5px] leading-snug text-white/90">
            <span className="featured-accent">{when}</span> · choose your dates to see the price
          </p>
        )}
        {group.inclusions.length > 0 && (
          <button
            type="button"
            aria-expanded={showIncluded}
            onClick={() => setShowIncluded((v) => !v)}
            className="hidden @max-[520px]:inline-flex self-start text-xs text-white/70 underline underline-offset-2 hover:text-white"
          >
            {showIncluded ? "Hide what's included" : "Show what's included"}
          </button>
        )}
      </div>
      {group.inclusions.length > 0 && (
        <InclusionTags tags={group.inclusions} className={showIncluded ? "" : "@max-[520px]:hidden"} />
      )}
    </>
  );
}

function RateCard({ group, rates, lastOneRate, quantities, onQtyChange, priceNoteFor, featuredOpen, ...lineProps }: RateCardProps) {
  const MealIcon = group.meals.lunch || group.meals.dinner ? UtensilsCrossed : group.meals.breakfast ? Coffee : null;
  const isFeatured = group.kind === "featured";
  return (
    <motion.div
      variants={rowVariants}
      // A card with a picked line gets the spectrum edge (globals.css), light
      // catching the glass; the featured card has its own warm edge until then.
      data-active={group.lines.some((l) => (quantities[l.rate.id] ?? 0) > 0)}
      className={`spectrum-border ${isFeatured ? "featured-border" : ""} bg-black/50 backdrop-blur-2xl rounded-2xl border border-white/15 shadow-xl overflow-hidden`}
    >
      {isFeatured ? (
        <FeaturedHeader group={group} open={featuredOpen} hasStay={lineProps.hasStay} />
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-3 px-[18px] pt-3.5 pb-2.5">
            <h4 className="flex items-center gap-2 font-semibold text-white text-[15px] leading-snug min-w-0">
              {group.kind === "meals" && MealIcon && <MealIcon className="size-4 shrink-0 text-white/70" strokeWidth={1.8} />}
              {group.title}
            </h4>
            {group.subtitle && <span className="text-xs text-white/60 shrink-0">{group.subtitle}</span>}
          </div>
          {group.inclusions.length > 0 && <InclusionTags tags={group.inclusions} />}
        </>
      )}
      {group.lines.map((line) => (
        <RateLine
          key={line.rate.id}
          line={line}
          priced={rates[line.rate.id] ?? null}
          lastOne={lastOneRate === line.rate.id}
          qty={quantities[line.rate.id] ?? 0}
          onQtyChange={(v) => onQtyChange(line.rate.id, v)}
          priceNote={priceNoteFor(line.rate)}
          {...lineProps}
        />
      ))}
    </motion.div>
  );
}

// ── Room slide ────────────────────────────────────────────────────────────────
// Photo, room panel and rate rows for one room. They live in one sliding unit,
// so a room change moves all of them together. On a wide screen they are
// layered on one stage (RoomSlide); on a phone they stack (CompactSlide).

type RoomSlideProps = {
  room: DbRoom;
  view: RoomView;
  stayFields: StayFields;
  /** The stay's prices could not be loaded. */
  quoteFailed: boolean;
  imageIndex: number;
  onImageIndex: (i: number) => void;
  viewMode: ViewMode;
  ratesOffset: number;
  liked: boolean;
  onToggleLike: () => void;
  onViewRates: () => void;
  quantities: Record<string, number>;
  onQtyChange: (id: string, v: number) => void;
  ratesConfirmed: boolean;
};

/**
 * The room's photos, cross-blending, with the image controls in images mode
 * and a blur over them in rates mode. Fills its (positioned) parent.
 */
function PhotoLayers({ room, imageIndex, onImageIndex, viewMode }: Pick<RoomSlideProps, "room" | "imageIndex" | "onImageIndex" | "viewMode">) {
  const imageCount = room.images.length;
  return (
    <>
      {/* Photos cross-blend: the new one fades in over the old, which stays put
          until it is covered, so there is no dip to black in between. */}
      <AnimatePresence initial={false}>
        <motion.div
          key={imageIndex}
          initial={{ opacity: 0, zIndex: 1 }}
          animate={{ opacity: 1, zIndex: 1 }}
          exit={{ opacity: 0, zIndex: 0, transition: { delay: 0.6, duration: 0 } }}
          transition={{ duration: 0.6, ease: "easeInOut" }}
          className="absolute inset-0"
        >
          {room.images[imageIndex] && (
            <Image
              src={room.images[imageIndex]}
              alt=""
              fill
              sizes="(min-width: 1152px) 1056px, 100vw"
              className="object-cover object-center"
              draggable={false}
            />
          )}
        </motion.div>
      </AnimatePresence>

      <div className="absolute inset-0 z-[2] bg-linear-to-r from-black/45 via-transparent to-transparent" />
      <div className="absolute inset-0 z-[2] bg-linear-to-t from-black/55 via-transparent to-black/15" />

      {/* Starts in the current state, so a new room never flashes a sharp
          photo while the rates are open. */}
      <motion.div
        className="absolute inset-0 z-[3] backdrop-blur-md bg-black/45 pointer-events-none"
        initial={false}
        animate={{ opacity: viewMode === "rates" ? 1 : 0 }}
        transition={stageTransition(viewMode)}
      />

      <AnimatePresence initial={false}>
        {imageCount > 1 && viewMode === "images" && (
          <motion.div
            key="image-controls"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { ...QUICK, delay: ROWS_OUT + DURATION * 0.6 } }}
            exit={{ opacity: 0, transition: QUICK }}
            className="absolute bottom-4 left-4 md:bottom-6 md:left-7 z-10 flex items-center gap-3"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Previous image"
              onClick={() => onImageIndex((imageIndex - 1 + imageCount) % imageCount)}
              className="flex size-7 items-center justify-center rounded-full bg-black/35 backdrop-blur-md border border-white/15 text-white/60 hover:text-white hover:bg-black/55 transition-colors"
            >
              <ChevronLeft className="size-3.5" strokeWidth={2} />
            </button>

            {/* The dot is drawn inside a 24px-tall button padded to at least
                24px wide: a tap target the size of the 6px dot is too small
                to hit, and neighbouring targets must not overlap. */}
            <div className="flex items-center">
              {room.images.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Image ${i + 1}`}
                  aria-current={i === imageIndex ? "true" : undefined}
                  onClick={() => onImageIndex(i)}
                  className="group flex h-6 items-center px-[9px]"
                >
                  <span
                    className={`block rounded-full transition-all duration-300 ${
                      i === imageIndex
                        ? "w-6 h-1.5 bg-white"
                        : "w-1.5 h-1.5 bg-white/40 group-hover:bg-white/70"
                    }`}
                  />
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-label="Next image"
              onClick={() => onImageIndex((imageIndex + 1) % imageCount)}
              className="flex size-7 items-center justify-center rounded-full bg-black/35 backdrop-blur-md border border-white/15 text-white/60 hover:text-white hover:bg-black/55 transition-colors"
            >
              <ChevronRight className="size-3.5" strokeWidth={2} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/**
 * The room's rate cards, grouped (featured, meals, packages), with what the
 * prices include said once underneath where it is the same for every line.
 * Lays out by the width of its container (`@container`), not the window's.
 */
function RateList({ room, view, stayFields, quoteFailed, viewMode, quantities, onQtyChange, ratesConfirmed, className = "" }: Pick<
  RoomSlideProps,
  "room" | "view" | "stayFields" | "quoteFailed" | "viewMode" | "quantities" | "onQtyChange" | "ratesConfirmed"
> & { className?: string }) {
  const shownRates = room.rate_plans.filter((rate) => rate.id in view.rates);
  // The host's featured rate opens the rates. With dates, groupRates shows it
  // only when the quote offers it; without, only while it has a night left
  // to book in the coming year.
  const featured = room.featured ?? null;
  const featuredId = featured && (stayFields.hasStay || featured.open) ? featured.rateId : null;
  // The price each line shows, where it can be compared: a "from" price is
  // only a lower bound, so no saving is worked out from it.
  const groups = groupRates(
    shownRates,
    (rate) => {
      const priced = view.rates[rate.id];
      if (priced) return priced.perNightCents;
      if (stayFields.hasStay || isFromPrice(rate)) return null;
      return nightlyPriceCents(rate);
    },
    { featuredId },
  );
  // The rates in the order the cards show them.
  const lineOrder = groups.flatMap((g) => g.lines.map((l) => l.rate));
  const picked = room.rate_plans.reduce((n, rate) => n + (quantities[rate.id] ?? 0), 0);
  const canAdd = view.unitsLeft === null || picked < view.unitsLeft;
  // "That's the last one" goes on the line the guest just added to; picks made
  // before this room was on screen fall back to the lowest picked line.
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const lastOneRate = canAdd
    ? null
    : lastAdded && (quantities[lastAdded] ?? 0) > 0 && shownRates.some((r) => r.id === lastAdded)
      ? lastAdded
      : ([...lineOrder].reverse().find((r) => (quantities[r.id] ?? 0) > 0)?.id ?? null);
  // What the prices include is said once, under the cards, when it is the
  // same for every line; otherwise each line says it, as it always has. Only
  // claimed once the host has confirmed, on record, that their rates include
  // VAT. Until then the property cannot be booked.
  const includes = new Set(shownRates.map((rate) => nightlyIncludes(rate, view.rates[rate.id])));
  const footer = ratesConfirmed && includes.size === 1 ? `All prices ${[...includes][0].replace(/^incl\. /, "include ")}.` : null;
  const priceNoteFor = (rate: DbRatePlan) =>
    !ratesConfirmed ? "per night · not bookable yet" : footer ? "per night" : `per night · ${nightlyIncludes(rate, view.rates[rate.id])}`;
  const packagesStart = groups.findIndex((g) => g.kind === "package");

  return (
    <motion.div
      variants={rowsVariants}
      initial={false}
      animate={viewMode === "rates" ? "shown" : "hidden"}
      className={`flex flex-col gap-3.5 ${className}`}
    >
      {room.rate_plans.length === 0 && (
        <motion.p
          variants={rowVariants}
          className="self-center px-5 py-3 rounded-2xl bg-black/50 backdrop-blur-2xl border border-white/15 text-sm text-white/90"
        >
          No rates available for this room yet.
        </motion.p>
      )}
      {groups.map((group, i) => (
        <Fragment key={group.key}>
          {i === packagesStart && (
            <motion.p variants={rowVariants} className="px-1 -mb-1 text-xs font-medium text-white/60">
              Packages
            </motion.p>
          )}
          <RateCard
            group={group}
            rates={view.rates}
            hasStay={stayFields.hasStay}
            canAdd={canAdd}
            lastOneRate={lastOneRate}
            quantities={quantities}
            onQtyChange={(id, v) => {
              if (v > (quantities[id] ?? 0)) setLastAdded(id);
              onQtyChange(id, v);
            }}
            priceNoteFor={priceNoteFor}
            featuredOpen={group.kind === "featured" ? (featured?.open ?? null) : null}
          />
        </Fragment>
      ))}
      {footer && groups.length > 0 && (
        <motion.p variants={rowVariants} className="px-1 text-xs text-white/60">
          {footer}
        </motion.p>
      )}
      {quoteFailed && (
        <motion.p
          variants={rowVariants}
          className="self-center px-5 py-3 rounded-2xl bg-black/50 backdrop-blur-2xl border border-white/15 text-sm text-white/90"
        >
          We couldn&apos;t load prices for these dates.
        </motion.p>
      )}
    </motion.div>
  );
}

function RoomSlide({
  room, view, stayFields, quoteFailed, imageIndex, onImageIndex, viewMode, ratesOffset, liked, onToggleLike, onViewRates,
  quantities, onQtyChange, ratesConfirmed,
}: RoomSlideProps) {
  return (
    <>
      <PhotoLayers room={room} imageIndex={imageIndex} onImageIndex={onImageIndex} viewMode={viewMode} />

      <RoomPanel
        room={room}
        view={view}
        stayFields={stayFields}
        viewMode={viewMode}
        ratesOffset={ratesOffset}
        liked={liked}
        onToggleLike={onToggleLike}
        onViewRates={onViewRates}
      />

      {/* Rate rows, to the right of where the panel lands in rates mode. Room
          for the summary bar is kept free at the bottom. */}
      <div
        // A container: the rate lines lay out by the width they get, not the window's.
        className="@container absolute z-10 overflow-y-auto overflow-x-hidden [&::-webkit-scrollbar]:w-px [&::-webkit-scrollbar-thumb]:bg-white/10"
        style={{
          top: PANEL_INSET_PX,
          bottom: PANEL_INSET_PX + 72,
          right: PANEL_INSET_PX,
          left: `calc(${PANEL_WIDTH} + ${PANEL_INSET_PX * 2}px)`,
          pointerEvents: viewMode === "rates" ? "auto" : "none",
        }}
        inert={viewMode !== "rates"}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <RateList
          room={room}
          view={view}
          stayFields={stayFields}
          quoteFailed={quoteFailed}
          viewMode={viewMode}
          quantities={quantities}
          onQtyChange={onQtyChange}
          ratesConfirmed={ratesConfirmed}
          className="min-h-full justify-center"
        />
      </div>
    </>
  );
}

/**
 * The same room on a phone, stacked in the page's flow: the photo (swipe it
 * for the next room), the room switcher, the room card, and in rates mode the
 * rate cards under it. Nothing is laid over the photo but its own controls,
 * so nothing is squeezed into a share of a narrow screen.
 */
function CompactSlide({
  room, view, stayFields, quoteFailed, imageIndex, onImageIndex, viewMode, liked, onToggleLike, onViewRates,
  quantities, onQtyChange, ratesConfirmed, nav, onSwipe,
}: Omit<RoomSlideProps, "ratesOffset"> & {
  /** The room switcher, shown under the photo. */
  nav: ReactNode;
  /** A swipe on the photo: 1 for the next room, -1 for the previous. */
  onSwipe: (step: 1 | -1) => void;
}) {
  return (
    <div className="flex flex-col">
      {/* Shorter in rates mode: there the photo is a reminder, the rates are the content. */}
      <motion.div
        className={`relative overflow-hidden rounded-2xl bg-white/4 transition-[aspect-ratio] duration-500 ${
          viewMode === "rates" ? "aspect-[2/1]" : "aspect-[4/3]"
        }`}
        // Sideways only: framer sets touch-action pan-y, so the page still scrolls.
        drag={viewMode === "images" ? "x" : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.12}
        dragMomentum={false}
        onDragEnd={(_, info) => {
          if (info.offset.x < -55) onSwipe(1);
          else if (info.offset.x > 55) onSwipe(-1);
        }}
      >
        <PhotoLayers room={room} imageIndex={imageIndex} onImageIndex={onImageIndex} viewMode={viewMode} />
      </motion.div>

      {nav}

      <div className="bg-black/50 backdrop-blur-2xl rounded-2xl border border-white/15 shadow-2xl overflow-hidden">
        <div className="p-5 flex flex-col gap-4">
          <PanelBody room={room} view={view} />
        </div>
        <div className="px-5 pt-4 pb-5 border-t border-white/10">
          <PanelFooter
            room={room}
            view={view}
            stayFields={stayFields}
            viewMode={viewMode}
            liked={liked}
            onToggleLike={onToggleLike}
            onViewRates={onViewRates}
          />
        </div>
      </div>

      {viewMode === "rates" && (
        <div className="@container mt-4">
          <RateList
            room={room}
            view={view}
            stayFields={stayFields}
            quoteFailed={quoteFailed}
            viewMode={viewMode}
            quantities={quantities}
            onQtyChange={onQtyChange}
            ratesConfirmed={ratesConfirmed}
          />
        </div>
      )}
    </div>
  );
}

// ── Selection summary ─────────────────────────────────────────────────────────
// Sits on the stage, not the slide: it counts rooms picked across every room
// type, so it stays put while the guest flips between rooms.

type Selection = {
  rateId: string;
  roomIndex: number;
  roomName: string;
  rateName: string;
  qty: number;
};

type RoomPicks = { roomIndex: number; picks: Selection[] };

/** Book now's state, worked out by the section. */
type BookBar = {
  /** Per rate picked: who sleeps in those rooms, "2 adults". */
  pickGuests: Record<string, string>;
  /** One line in place of the total's caption, or null. */
  message: string | null;
  /**
   * The stay's total for the picks, each room priced for the party it is
   * given (what booking charges); null when they can't be booked as they stand.
   */
  totalCents: number | null;
  /** The total, in cents, to show instead of the summed one, once the price changed. */
  totalOverrideCents: number | null;
  /** Keeps the bar up with nothing picked, so its message is still seen. */
  keepOpen: boolean;
  /** What the picked rooms' cots and extra beds cost, paid at the hotel; null when none are added. */
  atHotelCents: number | null;
  canBook: boolean;
  pending: boolean;
  onBook: () => void;
};

function SelectionSummary({ rooms, views, stay, bookBar, quantities, visible, ratesConfirmed, activeIndex, placement = "stage" }: {
  /** The rooms shown, and their views in the same order. */
  rooms: DbRoom[];
  views: RoomView[];
  stay: Stay | null;
  bookBar: BookBar;
  quantities: Record<string, number>;
  visible: boolean;
  ratesConfirmed: boolean;
  activeIndex: number;
  /**
   * "stage": along the bottom of the stage, beside the panel. "screen": pinned
   * to the bottom of a phone's screen, the picks over the total and Book now.
   */
  placement?: "stage" | "screen";
}) {
  // Picks grouped by room, in the order the rooms appear. The order never
  // changes with the room on screen, so tags don't swap places.
  const groups: RoomPicks[] = [];
  let nightlyTotal = 0;
  let quotedTotal = 0;
  let quotedRooms = 0;
  let perBookingTaxCents = 0;
  let allQuoted = true;
  rooms.forEach((room, roomIndex) => {
    const picks: Selection[] = [];
    for (const rate of room.rate_plans) {
      const qty = quantities[rate.id] ?? 0;
      if (qty === 0) continue;
      picks.push({ rateId: rate.id, roomIndex, roomName: room.name, rateName: rate.name, qty });
      nightlyTotal += qty * (nightlyPriceCents(rate) ?? 0);
      const priced = views[roomIndex]?.rates[rate.id];
      if (priced) {
        quotedTotal += qty * priced.totalCents;
        perBookingTaxCents = priced.perBookingTaxCents;
        quotedRooms += qty;
      } else allQuoted = false;
    }
    if (picks.length > 0) groups.push({ roomIndex, picks });
  });
  // Each room's price includes the tourist tax owed once per booking; count it once.
  if (quotedRooms > 1) quotedTotal -= (quotedRooms - 1) * perBookingTaxCents;
  // With dates, the stay's quoted total, each room for its own share of the
  // party (rooms × the largest share's price only while the picks can't be
  // booked); without, today's price for one night.
  const shownTotal = bookBar.totalOverrideCents ?? (stay
    ? (bookBar.totalCents ?? (allQuoted ? quotedTotal : null))
    : nightlyTotal);
  const groupsKey = groups.map((g) => g.roomIndex).join(",");

  // If the tags overflow, the room on screen is scrolled into view.
  const listRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const scrollToRoom = useCallback((room: number, behavior: ScrollBehavior) => {
    const list = listRef.current;
    const group = list?.querySelector<HTMLElement>(`[data-room="${room}"]`);
    if (!list || !group) return;
    const left = group.offsetLeft - (list.clientWidth - group.offsetWidth) / 2;
    list.scrollTo({ left: Math.max(0, left), behavior });
  }, []);

  // A pick added or removed: glide to the room on screen.
  useEffect(() => {
    scrollToRoom(activeIndex, reduceMotion ? "auto" : "smooth");
    // Only when the picks change; a room change is handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupsKey]);

  // A room change replays the bar's own exit and entry. It drops away as the
  // old room starts to leave, stays out of sight while the rooms slide, and
  // rises back in once the new room has landed, as if it loads onto that
  // room. Bar and Book move as one. While hidden, the tags jump to the new room.
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const lastRoom = useRef(activeIndex);
  useEffect(() => {
    if (lastRoom.current === activeIndex) return;
    lastRoom.current = activeIndex;
    if (!scope.current || reduceMotion) {
      scrollToRoom(activeIndex, "auto");
      return;
    }
    // Out with the exit timing, wait for the slide to land, in with the entry
    // timing. Starting from the current values (null) keeps quick clicks
    // through several rooms from flashing the bar back in between.
    const total = DURATION + DURATION;
    animate(
      scope.current,
      { y: [null, BAR_DROP_PX, BAR_DROP_PX, 0], opacity: [null, 0, 0, 1] },
      {
        duration: total,
        times: [0, QUICK_DURATION / total, DURATION / total, 1],
        ease: ["easeOut", "linear", EASE],
      },
    );
    const id = setTimeout(() => scrollToRoom(activeIndex, "auto"), QUICK_DURATION * 1000);
    return () => clearTimeout(id);
  }, [activeIndex, animate, scope, reduceMotion, scrollToRoom]);

  const screen = placement === "screen";

  const picksList = (
    <motion.div
      ref={listRef}
      layoutScroll
      className="relative flex-1 min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_calc(100%-24px),transparent)]"
    >
      {/* Each pick is set like the total on the right: bold line on top,
          small grey line under it. A hairline separates picks. */}
      <ul
        aria-label="Your selection"
        className="flex items-center gap-4 w-max pr-6 [&>li:first-child>div:first-child]:border-l-0 [&>li:first-child>div:first-child]:pl-0"
      >
        <AnimatePresence initial={false} mode="popLayout">
          {groups.map((g) => (
            <motion.li
              key={g.roomIndex}
              data-room={g.roomIndex}
              layout="position"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={MOVE}
              className="flex items-center gap-4"
            >
              {g.picks.map((p) => (
                <div
                  key={p.rateId}
                  className="whitespace-nowrap border-l border-white/15 pl-4"
                >
                  <p className="text-sm font-semibold text-white leading-none">
                    <span className="tabular-nums">{p.qty}×</span> {p.roomName}
                  </p>
                  <p className="text-[11px] text-white/60 mt-1 leading-none">
                    {p.rateName}
                    {bookBar.pickGuests[p.rateId] ? ` · ${bookBar.pickGuests[p.rateId]}` : ""}
                  </p>
                </div>
              ))}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </motion.div>
  );

  // What the stay costs
  const totalBlock = (
    <div className={screen ? "min-w-0 flex-1" : "shrink-0 text-right"} aria-live="polite">
      <p className="text-base font-semibold text-white tabular-nums leading-none">
        {shownTotal != null ? formatCents(shownTotal) : "—"}
      </p>
      <p className={`text-[11px] text-white/60 mt-1 ${screen ? "leading-tight" : "leading-none"}`}>
        {!ratesConfirmed
          ? "Not bookable yet"
          : bookBar.message ?? (stay
            ? `total · ${stay.nights} ${stay.nights === 1 ? "night" : "nights"} · incl. VAT and tourist tax`
            : "Pick your dates")}
      </p>
      {ratesConfirmed && !bookBar.message && bookBar.atHotelCents !== null && (
        <p className="text-[11px] text-amber-200/90 mt-1 leading-none">
          {bookBar.atHotelCents > 0 ? `+ ${formatCents(bookBar.atHotelCents)} at the hotel` : "+ free at the hotel"}
        </p>
      )}
    </div>
  );

  // Inset 1px top and bottom on the stage: solid white reads taller than the
  // dark glass beside it, so this makes the two look the same height.
  const bookButton = (
    <button
      type="button"
      onClick={bookBar.onBook}
      disabled={!ratesConfirmed || shownTotal == null || !bookBar.canBook || bookBar.pending}
      aria-busy={bookBar.pending || undefined}
      className={`group shrink-0 ${screen ? "h-12 px-5 rounded-xl" : "my-px pl-6 pr-5 rounded-[15px]"} bg-white text-black text-sm font-semibold flex items-center gap-2 transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-40 disabled:cursor-not-allowed`}
    >
      Book now
      <ArrowRight
        className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 group-disabled:translate-x-0"
        strokeWidth={2.2}
      />
    </button>
  );

  return (
    <AnimatePresence>
      {visible && (groups.length > 0 || bookBar.keepOpen) && (
        <motion.div
          key="summary"
          initial={{ opacity: 0, y: BAR_DROP_PX }}
          animate={{ opacity: 1, y: 0, transition: MOVE }}
          exit={{ opacity: 0, y: BAR_DROP_PX, transition: QUICK }}
          className={
            screen
              ? "fixed inset-x-0 bottom-0 z-40 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              : "absolute z-20 h-14"
          }
          style={
            screen
              ? undefined
              : {
                  bottom: PANEL_INSET_PX,
                  right: PANEL_INSET_PX,
                  left: `calc(${PANEL_WIDTH} + ${PANEL_INSET_PX * 2}px)`,
                }
          }
        >
          {screen ? (
            <div
              ref={scope}
              className="mx-auto max-w-xl flex flex-col gap-3 bg-black/80 backdrop-blur-xl rounded-2xl border border-white/20 shadow-2xl p-3 pl-4"
            >
              {groups.length > 0 && <div className="flex min-w-0">{picksList}</div>}
              <div className="flex items-center gap-3">
                {totalBlock}
                {bookButton}
              </div>
            </div>
          ) : (
            <div ref={scope} className="flex items-stretch gap-2 h-full">
              <div className="flex-1 min-w-0 bg-black/70 backdrop-blur-md rounded-2xl border border-white/20 shadow-2xl px-5 flex items-center gap-4">
                {/* What has been picked: one tag per room and rate, grouped by room */}
                {picksList}
                {totalBlock}
              </div>
              {bookButton}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ── Stage ─────────────────────────────────────────────────────────────────────

type StageProps = {
  /** The rooms shown, and their views in the same order. */
  rooms: DbRoom[];
  views: RoomView[];
  stay: Stay | null;
  stayFields: StayFields;
  quoteFailed: boolean;
  bookBar: BookBar;
  activeIndex: number;
  dir: number;
  onNavigate: (i: number) => void;
  viewMode: ViewMode;
  liked: Set<string>;
  onToggleLike: () => void;
  onViewRates: () => void;
  quantities: Record<string, number>;
  onQtyChange: (id: string, v: number) => void;
  ratesConfirmed: boolean;
};

function RoomsStage({
  rooms, views, stay, stayFields, quoteFailed, bookBar, activeIndex, dir, onNavigate, viewMode, liked, onToggleLike, onViewRates,
  quantities, onQtyChange, ratesConfirmed,
}: StageProps) {
  const count = rooms.length;
  const room = rooms[activeIndex];
  const imageCount = room.images.length;

  const [imageIndex, setImageIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const reduceMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [stageWidth, setStageWidth] = useState(0);
  const stageRef = useRef<HTMLDivElement>(null);
  // The layered stage needs the width to give the panel and the rates beside
  // it a fair share; below lg (phones, tablets upright) they stack
  // (CompactSlide). The server and the first render assume a wide screen:
  // this section is far below the fold, so a phone switches before it is seen.
  const wide = useMediaQuery("(min-width: 1024px)", true);

  // Again when the layout changes: the stage is then a different element.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    // In view: 30% of the stage on screen. A phone's stage with its rates
    // open can be several screens tall, so there it is a quarter of the
    // screen filled by the stage instead.
    const io = wide
      ? new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.3 })
      : new IntersectionObserver(
          ([entry]) => {
            const screenH = entry.rootBounds?.height ?? window.innerHeight;
            setVisible(entry.isIntersecting && entry.intersectionRect.height >= screenH * 0.25);
          },
          { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
        );
    const ro = new ResizeObserver(([entry]) => setStageWidth(entry.contentRect.width));
    io.observe(el);
    ro.observe(el);
    return () => { io.disconnect(); ro.disconnect(); };
  }, [wide]);

  // A new room starts on its first photo.
  const [shownRoom, setShownRoom] = useState(activeIndex);
  if (shownRoom !== activeIndex) {
    setShownRoom(activeIndex);
    setImageIndex(0);
  }

  // Panel travels from right-5 to left-5: the stage minus both insets and itself.
  const panelWidth = Math.min(stageWidth * 0.28, PANEL_MAX_PX);
  const ratesOffset = Math.max(0, stageWidth - PANEL_INSET_PX * 2 - panelWidth);

  // Autoplay cycles this room's photos only. Changing room is always the
  // guest's own action. Guests who ask for reduced motion flip through them
  // themselves.
  useEffect(() => {
    if (reduceMotion || hovered || !visible || viewMode === "rates" || imageCount < 2) return;
    const id = setTimeout(() => setImageIndex((i) => (i + 1) % imageCount), 4000);
    return () => clearTimeout(id);
  }, [reduceMotion, hovered, visible, viewMode, imageIndex, imageCount]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.key === "ArrowLeft" && activeIndex > 0) onNavigate(activeIndex - 1);
      if (e.key === "ArrowRight" && activeIndex < count - 1) onNavigate(activeIndex + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, activeIndex, count, onNavigate]);

  if (!wide) {
    const nav = <RoomNav activeIndex={activeIndex} count={count} onNavigate={onNavigate} />;
    return (
      <div className="select-none w-full max-w-2xl mx-auto px-4 pt-4 pb-2">
        <div ref={stageRef}>
          {/* Fades between rooms: the slides differ in height, so they can't slide past each other. */}
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <motion.div
              key={activeIndex}
              custom={dir}
              initial={{ opacity: 0, x: dir * 24 }}
              animate={{ opacity: 1, x: 0, transition: MOVE }}
              exit={{ opacity: 0, x: dir * -24, transition: QUICK }}
            >
              <CompactSlide
                room={room}
                view={views[activeIndex]}
                stayFields={stayFields}
                quoteFailed={quoteFailed}
                imageIndex={imageIndex}
                onImageIndex={setImageIndex}
                viewMode={viewMode}
                liked={liked.has(room.id)}
                onToggleLike={onToggleLike}
                onViewRates={onViewRates}
                quantities={quantities}
                onQtyChange={onQtyChange}
                ratesConfirmed={ratesConfirmed}
                nav={count > 1 ? nav : <div className="h-4" />}
                onSwipe={(step) => {
                  const next = activeIndex + step;
                  if (next >= 0 && next < count) onNavigate(next);
                }}
              />
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Keeps the last rate card clear of the bar pinned under it. */}
        {viewMode === "rates" && (bookBar.keepOpen || Object.values(quantities).some((q) => q > 0)) && (
          <div aria-hidden className="h-36" />
        )}

        <SelectionSummary
          rooms={rooms}
          views={views}
          stay={stay}
          bookBar={bookBar}
          quantities={quantities}
          visible={viewMode === "rates" && visible}
          ratesConfirmed={ratesConfirmed}
          activeIndex={activeIndex}
          placement="screen"
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col select-none">
      <div className="px-4 sm:px-8 md:px-12 py-6 max-w-6xl mx-auto w-full">
        <div
          ref={stageRef}
          className="relative rounded-3xl overflow-hidden bg-white/4"
          style={{ height: "min(72vh, 680px)" }}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          {/* The old room slides out while the new one slides in. */}
          <AnimatePresence custom={dir} initial={false}>
            <motion.div
              key={activeIndex}
              custom={dir}
              variants={slideVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={MOVE}
              className={`absolute inset-0 ${viewMode === "images" ? "cursor-grab active:cursor-grabbing" : ""}`}
              drag={viewMode === "images" ? "x" : false}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.12}
              dragMomentum={false}
              onDragEnd={(_, info) => {
                if (info.offset.x < -55 && activeIndex < count - 1) onNavigate(activeIndex + 1);
                else if (info.offset.x > 55 && activeIndex > 0) onNavigate(activeIndex - 1);
              }}
            >
              <RoomSlide
                room={room}
                view={views[activeIndex]}
                stayFields={stayFields}
                quoteFailed={quoteFailed}
                imageIndex={imageIndex}
                onImageIndex={setImageIndex}
                viewMode={viewMode}
                ratesOffset={ratesOffset}
                liked={liked.has(room.id)}
                onToggleLike={onToggleLike}
                onViewRates={onViewRates}
                quantities={quantities}
                onQtyChange={onQtyChange}
                ratesConfirmed={ratesConfirmed}
              />
            </motion.div>
          </AnimatePresence>

          <SelectionSummary
            rooms={rooms}
            views={views}
            stay={stay}
            bookBar={bookBar}
            quantities={quantities}
            visible={viewMode === "rates"}
            ratesConfirmed={ratesConfirmed}
            activeIndex={activeIndex}
          />
        </div>
      </div>

      <RoomNav activeIndex={activeIndex} count={count} onNavigate={onNavigate} />
    </div>
  );
}

// ── Section export ────────────────────────────────────────────────────────────

type RoomsSectionProps = {
  rooms: DbRoom[];
  ratesConfirmed: boolean;
  /** False on an adults-only property: the guest picker offers no children or infants. */
  childrenWelcome: boolean;
  slug: string;
  propertyId: string;
  /** The property's zone: "today" for its dates. */
  timeZone: string;
};

/**
 * The page HTML is cached and the same for everyone, so the stay (dates and
 * guests from the URL) is read in the browser. Reading the URL makes
 * everything under the nearest Suspense boundary render in the browser; the
 * fallback is the same section without a stay, so the cached HTML still
 * carries the rooms at today's prices.
 */
export function RoomsSection(props: RoomsSectionProps) {
  if (props.rooms.length === 0) return null;
  return (
    <Suspense fallback={<RoomsSectionView {...props} search={null} />}>
      <RoomsSectionWithStay {...props} />
    </Suspense>
  );
}

function RoomsSectionWithStay(props: RoomsSectionProps) {
  const search = useSearchParams();
  return <RoomsSectionView {...props} search={search} />;
}

function RoomsSectionView({ rooms, ratesConfirmed, childrenWelcome, slug, propertyId, timeZone, search }: RoomsSectionProps & {
  search: URLSearchParams | null;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>("images");
  const [activeIndex, setActiveIndex] = useState(0);
  const [dir, setDir] = useState(1);
  const likes = useRoomLikes(rooms.map((r) => r.id));
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  const searchKey = search?.toString() ?? "";
  const stay = useMemo(
    () => (searchKey ? stayFromParams(new URLSearchParams(searchKey), todayInZone(timeZone)) : null),
    [searchKey, timeZone],
  );
  // The guest picker's starting point: the stay's party, or the URL's without dates.
  const party = useMemo(() => {
    if (stay) return { adults: stay.adults, children: stay.children, infants: stay.infants, rooms: stay.rooms };
    return partyFromParams(new URLSearchParams(searchKey));
  }, [stay, searchKey]);
  const [reload, setReload] = useState(0);
  const quote: QuoteState = useStayQuote(slug, stay, reload);
  const allViews = useMemo(() => mergeQuote(rooms, quote), [rooms, quote]);

  // Only rooms that can be booked for the stay are shown; the carousel counts those.
  const shown = rooms.map((room, i) => ({ room, view: allViews[i] })).filter((r) => r.view.visible);
  const shownRooms = shown.map((r) => r.room);
  const shownViews = shown.map((r) => r.view);
  // With nothing shown, whether that is the party's size rather than the dates.
  const advice =
    stay && quote.status === "ready" && shownRooms.length === 0 ? fitAdvice(quote.quote.rooms, stay) : null;
  // How many each room type sleeps, for the guest picker. Rooms without both
  // counts (demo data, a page cached before they were loaded) are left out.
  const roomCapacities = useMemo<RoomCapacity[]>(
    () =>
      rooms.flatMap((r) =>
        typeof r.max_adults === "number" && typeof r.max_children === "number"
          ? [{ maxAdults: r.max_adults, maxChildren: r.max_children }]
          : [],
      ),
    [rooms],
  );
  const current = Math.min(activeIndex, Math.max(0, shownRooms.length - 1));

  // Picks of rates the stay hides, or beyond the rooms left, are dropped.
  const pruned = pruneQuantities(rooms, allViews, quantities);
  if (pruned !== quantities) setQuantities(pruned);

  // A picked stay goes into the URL, which re-runs the quote. The URL is
  // changed in place (Next keeps useSearchParams in step with it), not with
  // router.replace: that asks the server for the page again, and loading.tsx
  // swaps the whole page for its skeleton meanwhile, losing the scroll.
  const pathname = usePathname();
  const [panel, setPanel] = useState<StayPanel>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  const applyStay = useCallback((next: StayDraft) => {
    window.history.replaceState(null, "", `${pathname}?${withStay(new URLSearchParams(searchKey), next).toString()}`);
  }, [pathname, searchKey]);

  // Cots and extra beds per room. Until the guest touches a room's steppers,
  // an infant in the party suggests a cot where the room has them.
  const [chosenExtras, setChosenExtras] = useState<Record<string, RoomExtras>>({});
  const unitsOf = useCallback(
    (room: DbRoom) => room.rate_plans.reduce((n, rate) => n + (quantities[rate.id] ?? 0), 0),
    [quantities],
  );
  // One cot per infant across the rooms picked, in page order; a room not
  // picked yet previews what it would suggest.
  const suggested = useMemo(() => {
    let infantsLeft = party.infants;
    const out: Record<string, RoomExtras> = {};
    for (const room of rooms) {
      const units = unitsOf(room);
      if (units === 0) continue;
      const s = chosenExtras[room.id] ? { cots: 0, extraBeds: 0 } : suggestedExtras(room, infantsLeft, units);
      infantsLeft -= chosenExtras[room.id]?.cots ?? s.cots;
      out[room.id] = s;
    }
    return out;
  }, [rooms, unitsOf, chosenExtras, party.infants]);
  const extrasFor = useCallback((room: DbRoom): RoomExtrasState => {
    const units = unitsOf(room);
    const chosen = chosenExtras[room.id];
    const wanted = chosen ?? suggested[room.id] ?? suggestedExtras(room, party.infants, units);
    const limits = extrasLimits(room, units, wanted);
    // Fewer rooms picked than when chosen: trimmed to what is left.
    const value = { cots: Math.min(wanted.cots, limits.cots), extraBeds: Math.min(wanted.extraBeds, limits.extraBeds) };
    return { value, limits: extrasLimits(room, units, value), suggested: chosen === undefined };
  }, [chosenExtras, suggested, unitsOf, party.infants]);
  const extras = useMemo(
    () => Object.fromEntries(rooms.map((room) => [room.id, extrasFor(room).value])),
    [rooms, extrasFor],
  );

  const stayFields: StayFields = {
    hasStay: stay !== null,
    datesLabel: stay ? stayDatesLabel(stay) : "Pick dates",
    guestsLabel: guestsLabel(party),
    onOpenDates: () => setPanel("dates"),
    onOpenGuests: () => setPanel("guests"),
    extrasFor,
    onExtrasChange: (roomId, next) => setChosenExtras((prev) => ({ ...prev, [roomId]: next })),
  };

  const navigate = useCallback((i: number) => {
    if (i === current || i < 0 || i >= shownRooms.length) return;
    setDir(i > current ? 1 : -1);
    setActiveIndex(i);
  }, [current, shownRooms.length]);

  const { toggle } = likes;
  const activeRoomId = shownRooms[current]?.id;
  const toggleLike = useCallback(() => {
    if (activeRoomId) toggle(activeRoomId);
  }, [activeRoomId, toggle]);

  const setQty = useCallback((id: string, val: number) => {
    if (val < 0) return;
    setQuantities((q) => ({ ...q, [id]: val }));
  }, []);

  const bookNow = useBookNow({
    propertyId,
    stay,
    quote,
    rooms,
    views: allViews,
    shownRooms,
    shownViews,
    quantities,
    setQuantities,
    extras,
    searchKey,
    pathname,
    askDates: useCallback(() => setPanel("dates"), []),
    showRates: useCallback(() => setViewMode("rates"), []),
    reloadQuote: useCallback(() => setReload((n) => n + 1), []),
  });

  return (
    // Guests who ask for reduced motion get the fades but none of the sliding.
    <MotionConfig reducedMotion="user">
      <section id="rooms" className="bg-[#111111] border-t border-white/6 flex flex-col pt-10 pb-4">
        <div className="text-center px-4 mb-6 shrink-0">
          <p className="text-xs uppercase tracking-[0.2em] text-white/60 mb-3">Accommodations</p>
          <h2 className="font-serif text-4xl sm:text-5xl">Rooms &amp; Suites</h2>
        </div>

        <div className="flex justify-center mb-2 shrink-0">
          <div role="tablist" aria-label="Show rooms as" className="flex items-center gap-1 bg-white/5 rounded-full p-1 border border-white/10">
            {(["images", "rates"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={viewMode === v}
                onClick={() => setViewMode(v)}
                className={`relative px-5 py-1.5 rounded-full text-sm font-medium transition-colors duration-300 ${
                  viewMode === v ? "text-black" : "text-white/60 hover:text-white"
                }`}
              >
                {viewMode === v && (
                  <motion.span
                    layoutId="rooms-view-pill"
                    transition={MOVE}
                    className="absolute inset-0 rounded-full bg-white"
                  />
                )}
                <span className="relative">{v === "images" ? "Images" : "Rates"}</span>
              </button>
            ))}
          </div>
        </div>

        {shownRooms.length === 0 ? (
          // Only once the quote is in: until then every room shows.
          <div className="px-4 py-10 flex flex-col items-center gap-3">
            <p className="text-sm text-white/90 text-center">
              {advice?.kind === "more_rooms" && stay
                ? `${guestsLabel(party)} won't fit in ${stay.rooms === 1 ? "1 room" : `${stay.rooms} rooms`} here.`
                : advice?.kind === "too_big"
                  ? `This hotel can't fit ${guestsLabel(party)} for these dates.`
                  : "Nothing is available for these dates."}
            </p>
            <button
              type="button"
              onClick={
                advice?.kind === "more_rooms" && stay
                  ? () => applyStay({ ...stay, rooms: advice.rooms })
                  : advice?.kind === "too_big"
                    ? stayFields.onOpenGuests
                    : stayFields.onOpenDates
              }
              className="h-10 rounded-xl border border-white/15 bg-white/5 px-3.5 text-sm text-white/90 hover:bg-white/10 transition-colors"
            >
              {advice?.kind === "more_rooms" ? `Try ${advice.rooms} rooms` : advice?.kind === "too_big" ? "Change guests" : "Change dates"}
            </button>
          </div>
        ) : (
          <RoomsStage
            rooms={shownRooms}
            views={shownViews}
            stay={stay}
            stayFields={stayFields}
            quoteFailed={stay !== null && quote.status === "error"}
            bookBar={bookNow.bar}
            activeIndex={current}
            dir={dir}
            onNavigate={navigate}
            viewMode={viewMode}
            liked={likes.liked}
            onToggleLike={toggleLike}
            onViewRates={() => setViewMode("rates")}
            quantities={quantities}
            onQtyChange={setQty}
            ratesConfirmed={ratesConfirmed}
          />
        )}
        <StayPickers
          stay={stay}
          party={party}
          childrenWelcome={childrenWelcome}
          roomCapacities={roomCapacities}
          openPanel={panel}
          onClose={closePanel}
          onChange={applyStay}
        />
        <BookSignIn callbackURL={bookNow.signInURL} onClose={bookNow.closeSignIn} />
        {likes.signIn}
      </section>
    </MotionConfig>
  );
}

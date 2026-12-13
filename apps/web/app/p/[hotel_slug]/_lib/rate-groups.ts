import { RATE_MEALS, sameMeals, sharesFeaturedCard, type RateMeals } from "@openbookings/pricing";

/**
 * How a room's rates are laid out in the room stage: one card per set of
 * meals ("Room only", "Breakfast included"…), then one card per package,
 * and in each card one line per rate, refundable lines first.
 *
 * A guest picks two things, what's included and whether they can cancel for
 * free. Grouping by the first puts the second side by side, so the price of
 * giving up a refund is plain to see. It is also what makes a saving honest:
 * EU and UK enforcement allow a saving to be claimed only against an offer
 * with the same booking conditions apart from the stated difference. The
 * lines of one card differ only in their cancellation terms, so a
 * Non-refundable line is compared only with the refundable lines of its own
 * card, never with a rate that has other meals or a package.
 *
 * A rate the host features (rooms.featured_rate_plan_id, 0074) comes first,
 * on a card of its own under its own name and description, with the same
 * offer on the other cancellation terms beside it. It is taken out of the
 * card it would otherwise be in, and is never compared with any other card:
 * featuring is the host's order, not a claim that it is cheaper.
 */

/** What grouping needs to know about one rate. DbRatePlan has all of it. */
export type GroupableRate = {
  id: string;
  /** The host's own name for the rate. */
  name: string;
  is_refundable: boolean;
  meals: RateMeals;
  /** Extras such as `parking` or `spa_access` (rate_plans.extras). */
  extras: string[];
  /** The host's own words for anything else the rate includes. */
  other_inclusion: string | null;
  /** The host's words under the rate's name; only the featured card shows them. */
  description?: string | null;
};

export type RateLine<R extends GroupableRate> = {
  rate: R;
  /**
   * The host's rate name, as a small second label, when another line in the
   * same card has the same cancellation terms and would otherwise read the
   * same. Null otherwise: a line is named by its cancellation terms.
   */
  label: string | null;
  /**
   * Non-refundable lines only: how many cents a night less it costs than the
   * cheapest refundable line in its card. Null when there is no refundable
   * line to compare with, a price is missing, or it is not lower: then the
   * guest sees the two prices and no comparison.
   */
  lessCents: number | null;
};

export type RateGroup<R extends GroupableRate> = {
  key: string;
  kind: "featured" | "meals" | "package";
  /** "Room only", "Breakfast included", "Half board"…, or a package's or the featured rate's name. */
  title: string;
  /** A short second line for the header: "No meals", "Breakfast and dinner", "Package". */
  subtitle: string | null;
  meals: RateMeals;
  /** Packages and the featured card: everything the rate includes, meals first, as tags. */
  inclusions: string[];
  /** The featured card only: the rate's own description, when it has one. */
  description: string | null;
  lines: RateLine<R>[];
};

/**
 * The extras a host can add to a rate, in the guest's words. The same keys
 * and labels as the rate editor's RATE_EXTRAS in apps/business; a key this
 * list doesn't know yet is shown from the key itself, so a new extra is never
 * silently dropped from a package.
 */
const EXTRA_LABELS: Record<string, string> = {
  parking: "Parking",
  spa_access: "Spa access",
  early_check_in: "Early check-in",
  late_check_out: "Late check-out",
  welcome_drink: "Welcome drink",
};

export function extraLabel(key: string): string {
  const known = EXTRA_LABELS[key];
  if (known) return known;
  const words = key.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Breakfast", "Breakfast and dinner", "Breakfast, lunch and dinner". */
function mealList(meals: RateMeals): string {
  const names = RATE_MEALS.filter((m) => meals[m]).map((m) => m.charAt(0).toUpperCase() + m.slice(1));
  const list = names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  // Only the first word keeps its capital: "Breakfast and dinner".
  return list.charAt(0) + list.slice(1).toLowerCase();
}

/**
 * A meal card's title and subtitle. The titles are the words the listing and
 * the stay quote already use for a rate's meals (hotel-page-data's
 * `meal_plan`); "Half board" and "Full board" get their meals spelled out
 * underneath, as not every guest knows the terms.
 */
export function mealsTitle(meals: RateMeals): { title: string; subtitle: string | null } {
  const { breakfast, lunch, dinner } = meals;
  if (!breakfast && !lunch && !dinner) return { title: "Room only", subtitle: "No meals" };
  if (breakfast && lunch && dinner) return { title: "Full board", subtitle: mealList(meals) };
  if (breakfast && dinner && !lunch) return { title: "Half board", subtitle: mealList(meals) };
  return { title: `${mealList(meals)} included`, subtitle: null };
}

/** A rate with anything beyond meals: extras, or the host's own words. */
export function isPackage(rate: GroupableRate): boolean {
  return rate.extras.length > 0 || (rate.other_inclusion?.trim() ?? "") !== "";
}

const mealsKey = (meals: RateMeals) => RATE_MEALS.map((m) => (meals[m] ? "1" : "0")).join("");

/** Room only first, then by how many meals, then breakfast before lunch before dinner. */
function mealsOrder(meals: RateMeals): number {
  const count = RATE_MEALS.filter((m) => meals[m]).length;
  const mask = RATE_MEALS.reduce((n, m, i) => n + (meals[m] ? 1 << (RATE_MEALS.length - 1 - i) : 0), 0);
  return count * 8 + (7 - mask);
}

const featurable = (rate: GroupableRate) => ({
  name: rate.name,
  meals: rate.meals,
  extras: rate.extras,
  otherInclusion: rate.other_inclusion,
});

/**
 * Lays a room's rates out in cards. `priceOf` is the price per night in cents
 * the guest sees on a line, or null where there is none to compare (no
 * stay price yet, or only a "from" price). Rates keep their given order
 * within a card's refundable and Non-refundable lines.
 *
 * `featuredId` is the room's featured rate. Its card comes first only when
 * that rate is among `rates`, the ones offered for the stay: a featured rate
 * that can't be booked leaves no card, and its other version goes back to the
 * card it belongs in.
 */
export function groupRates<R extends GroupableRate>(
  rates: R[],
  priceOf: (rate: R) => number | null,
  { featuredId = null }: { featuredId?: string | null } = {},
): RateGroup<R>[] {
  const mealGroups: RateGroup<R>[] = [];
  const packages: RateGroup<R>[] = [];

  const featuredRate = featuredId ? rates.find((r) => r.id === featuredId) : undefined;
  const featured: RateGroup<R> | null = featuredRate
    ? {
        key: `featured:${featuredRate.id}`,
        kind: "featured",
        title: featuredRate.name,
        subtitle: null,
        meals: featuredRate.meals,
        inclusions: packageInclusions(featuredRate),
        description: featuredRate.description?.trim() || null,
        lines: [],
      }
    : null;

  for (const rate of rates) {
    if (featured && featuredRate && (rate === featuredRate || sharesFeaturedCard(featurable(featuredRate), featurable(rate)))) {
      featured.lines.push({ rate, label: null, lessCents: null });
      continue;
    }
    if (isPackage(rate)) {
      const inclusions = packageInclusions(rate);
      // The same package with and without free cancellation shares a card:
      // same name and the same inclusions.
      const key = `package:${rate.name.trim().toLowerCase()}:${mealsKey(rate.meals)}:${inclusions.join("|").toLowerCase()}`;
      let group = packages.find((g) => g.key === key);
      if (!group) {
        group = {
          key,
          kind: "package",
          title: rate.name,
          subtitle: "Package",
          meals: rate.meals,
          inclusions,
          description: null,
          lines: [],
        };
        packages.push(group);
      }
      group.lines.push({ rate, label: null, lessCents: null });
      continue;
    }
    let group = mealGroups.find((g) => sameMeals(g.meals, rate.meals));
    if (!group) {
      const { title, subtitle } = mealsTitle(rate.meals);
      group = {
        key: `meals:${mealsKey(rate.meals)}`,
        kind: "meals",
        title,
        subtitle,
        meals: rate.meals,
        inclusions: [],
        description: null,
        lines: [],
      };
      mealGroups.push(group);
    }
    group.lines.push({ rate, label: null, lessCents: null });
  }

  mealGroups.sort((a, b) => mealsOrder(a.meals) - mealsOrder(b.meals));
  const groups = [...(featured ? [featured] : []), ...mealGroups, ...packages];
  for (const group of groups) finishLines(group, priceOf);
  return groups;
}

/** Everything a package or the featured rate includes, as its tags: meals, extras, then the host's own words. */
function packageInclusions(rate: GroupableRate): string[] {
  const tags: string[] = [];
  if (RATE_MEALS.some((m) => rate.meals[m])) tags.push(mealList(rate.meals));
  for (const extra of rate.extras) tags.push(extraLabel(extra));
  const other = rate.other_inclusion?.trim();
  if (other) tags.push(other);
  return tags;
}

/** Refundable lines first, the second labels, and each Non-refundable line's comparison. */
function finishLines<R extends GroupableRate>(group: RateGroup<R>, priceOf: (rate: R) => number | null) {
  const refundable = group.lines.filter((l) => l.rate.is_refundable);
  const nonRefundable = group.lines.filter((l) => !l.rate.is_refundable);
  group.lines = [...refundable, ...nonRefundable];

  // A package card's lines all carry the card's own title, so naming them adds nothing.
  if (group.kind === "meals") {
    for (const same of [refundable, nonRefundable]) {
      if (same.length > 1) for (const line of same) line.label = line.rate.name;
    }
  }

  const refundablePrices = refundable.map((l) => priceOf(l.rate)).filter((p): p is number => p !== null);
  if (refundablePrices.length === 0) return;
  const cheapest = Math.min(...refundablePrices);
  for (const line of nonRefundable) {
    const price = priceOf(line.rate);
    if (price !== null && price < cheapest) line.lessCents = cheapest - price;
  }
}

import type { RefundParts, Settled, Settlement } from "@openbookings/db/booking-lifecycle";
import { applicationFeeCents, type commissionBack } from "@openbookings/stripe/fees";
import type { HandoffLanguage } from "../handoff-message";

/**
 * What a calculation comes to, as finished lines in the host's language. Roy
 * places them and never writes an amount or a rule himself, so each line says
 * what it is about: a host who sees "2 nights not stayed (16 and 17
 * December)" notices when Roy misread them.
 */
export type FactId =
  | "room_price"
  | "tourist_tax"
  | "commission"
  | "this_refund"
  | "left"
  | "refunded"
  | "in_stripe"
  | "not_through";
export type FactLine = { id: FactId; text: string };

type Commission = ReturnType<typeof commissionBack>;

export type Calculation = {
  /** `cancelled`: the booking is cancelled already, whatever was asked. */
  about: "early_departure" | "no_show" | "guest_cancellation" | "host_cancellation" | "cancelled" | "goodwill" | "none";
  /** Null when there is no situation: then only what the booking costs and what went back. */
  settled: Extract<Settled, { ok: true }> | null;
  /** More was asked than is left (goodwill). */
  capped: boolean;
  commission: { least: Commission; most: Commission };
  /** Every night of the booking, all its rooms together. */
  nights: { date: string; priceCents: number }[];
  commissionCents: number;
  refunded: RefundParts;
  refundedInStripeCents: number;
  notThroughCents: number;
};

/** Situations whose lines carry a label, since only their name says what they are about. */
type Tag = Exclude<Calculation["about"], "early_departure" | "goodwill" | "none">;

type Words = {
  locale: string;
  room: string;
  tax: string;
  commission: string;
  tag: Record<Tag, string>;
  pair: (a: string, b: string) => string;
  range: (a: string, b: string) => string;
  keepRoom: (n: number, dates: string, cost: string) => string;
  atLeast: (x: string, n: number, dates: string, cost: string) => string;
  taxFor: (x: string, n: number) => string;
  taxNone: (n: number) => string;
  taxDepends: (a: string, b: string, n: number) => string;
  share: (a: string, b: string, least: "none" | "no_more" | "minimum") => string;
  shareDone: (x: string) => string;
  goesBack: (x: string) => string;
  nothingBack: string;
  youGet: (x: string) => string;
  already: (x: string) => string;
  stillTo: (x: string) => string;
  /** Worked out, not read from Stripe: never say it has been returned. */
  backSoFar: (x: string) => string;
  thisRefund: (room: string, tax: string) => string;
  capped: string;
  after: (room: string, tax: string) => string;
  perNight: (groups: string) => string;
  commissionOn: (x: string, rate: string | null) => string;
  refundedSoFar: (room: string, tax: string) => string;
  inStripe: (x: string) => string;
  notThrough: (x: string) => string;
};

const WORDS: Record<HandoffLanguage, Words> = {
  en: {
    locale: "en-GB",
    room: "Room price",
    tax: "Tourist tax",
    commission: "Commission",
    tag: { no_show: "no-show", guest_cancellation: "guest cancels now", host_cancellation: "you cancel", cancelled: "booking cancelled" },
    pair: (a, b) => `${a} and ${b}`,
    range: (a, b) => `${a} to ${b}`,
    keepRoom: (n, d, c) => `you don't have to refund it. ${n === 1 ? `The night not stayed (${d}) costs` : `The ${n} nights not stayed (${d}) cost`} ${c}.`,
    atLeast: (x, n, d, c) => `refund at least ${x}. ${n === 1 ? `The night not stayed (${d}) costs` : `The ${n} nights not stayed (${d}) cost`} ${c}.`,
    taxFor: (x, n) => `refund ${x} for the ${n === 1 ? "night" : `${n} nights`} not stayed.`,
    taxNone: (n) => `nothing to refund for the ${n === 1 ? "night" : `${n} nights`} not stayed.`,
    taxDepends: (a, b, n) => `for the ${n === 1 ? "night" : `${n} nights`} not stayed, refund ${a} if you keep the room price and ${b} if you refund all of it.`,
    share: (a, b, l) =>
      `you get back the same share as the room price you refund: ${a} if you refund ${{ none: "none of it", no_more: "no more of it", minimum: "the minimum" }[l]}, ${b} if you refund all of the nights not stayed.`,
    shareDone: (x) => `you get back ${x}, the same share as the room price refunded.`,
    goesBack: (x) => `${x} goes back to the guest.`,
    nothingBack: "nothing goes back to the guest.",
    youGet: (x) => `you get back ${x}.`,
    already: (x) => `Already refunded: ${x}.`,
    stillTo: (x) => `Still to refund: ${x}.`,
    backSoFar: (x) => `For the refunds so far, you get back ${x}.`,
    thisRefund: (r, t) => `This refund: room price ${r}, tourist tax ${t}.`,
    capped: "More than that isn't left to refund.",
    after: (r, t) => `After this you can still refund: room price ${r}, tourist tax ${t}.`,
    perNight: (g) => `Room price per night: ${g}.`,
    commissionOn: (x, r) => `Commission on this booking: ${x}${r ? ` (${r} of the room price)` : ""}.`,
    refundedSoFar: (r, t) => `Refunded so far: room price ${r}, tourist tax ${t}.`,
    inStripe: (x) => `${x} was refunded in Stripe itself. That returns no commission.`,
    notThrough: (x) => `${x} of the refunds hasn't reached the guest yet.`,
  },
  nl: {
    locale: "nl-NL",
    room: "Kamerprijs",
    tax: "Toeristenbelasting",
    commission: "Commissie",
    tag: { no_show: "no-show", guest_cancellation: "gast annuleert nu", host_cancellation: "je annuleert", cancelled: "boeking geannuleerd" },
    pair: (a, b) => `${a} en ${b}`,
    range: (a, b) => `${a} tot en met ${b}`,
    keepRoom: (n, d, c) => `je hoeft die niet terug te betalen. ${n === 1 ? `De niet verbleven nacht (${d}) kost` : `De ${n} niet verbleven nachten (${d}) kosten`} ${c}.`,
    atLeast: (x, n, d, c) => `betaal minstens ${x} terug. ${n === 1 ? `De niet verbleven nacht (${d}) kost` : `De ${n} niet verbleven nachten (${d}) kosten`} ${c}.`,
    taxFor: (x, n) => `betaal ${x} terug voor de ${n === 1 ? "niet verbleven nacht" : `${n} niet verbleven nachten`}.`,
    taxNone: (n) => `niets terug te betalen voor de ${n === 1 ? "niet verbleven nacht" : `${n} niet verbleven nachten`}.`,
    taxDepends: (a, b, n) => `voor de ${n === 1 ? "niet verbleven nacht" : `${n} niet verbleven nachten`} betaal je ${a} terug als je de kamerprijs houdt, en ${b} als je die helemaal terugbetaalt.`,
    share: (a, b, l) =>
      `je krijgt hetzelfde deel terug als je van de kamerprijs terugbetaalt: ${a} als je ${{ none: "niets", no_more: "niets meer", minimum: "het minimum" }[l]} terugbetaalt, ${b} als je alle niet verbleven nachten terugbetaalt.`,
    shareDone: (x) => `je krijgt ${x} terug, hetzelfde deel als er van de kamerprijs is terugbetaald.`,
    goesBack: (x) => `${x} gaat terug naar de gast.`,
    nothingBack: "er gaat niets terug naar de gast.",
    youGet: (x) => `je krijgt ${x} terug.`,
    already: (x) => `Al terugbetaald: ${x}.`,
    stillTo: (x) => `Nog terug te betalen: ${x}.`,
    backSoFar: (x) => `Voor de terugbetalingen tot nu toe krijg je ${x} terug.`,
    thisRefund: (r, t) => `Deze terugbetaling: kamerprijs ${r}, toeristenbelasting ${t}.`,
    capped: "Meer dan dat is er niet over om terug te betalen.",
    after: (r, t) => `Hierna kun je nog terugbetalen: kamerprijs ${r}, toeristenbelasting ${t}.`,
    perNight: (g) => `Kamerprijs per nacht: ${g}.`,
    commissionOn: (x, r) => `Commissie op deze boeking: ${x}${r ? ` (${r} van de kamerprijs)` : ""}.`,
    refundedSoFar: (r, t) => `Tot nu toe terugbetaald: kamerprijs ${r}, toeristenbelasting ${t}.`,
    inStripe: (x) => `${x} is in Stripe zelf terugbetaald. Daarvoor krijg je geen commissie terug.`,
    notThrough: (x) => `${x} van de terugbetalingen is nog niet bij de gast aangekomen.`,
  },
  de: {
    locale: "de-DE",
    room: "Zimmerpreis",
    tax: "Kurtaxe",
    commission: "Provision",
    tag: { no_show: "No-Show", guest_cancellation: "Gast storniert jetzt", host_cancellation: "Sie stornieren", cancelled: "Buchung storniert" },
    pair: (a, b) => `${a} und ${b}`,
    range: (a, b) => `${a} bis ${b}`,
    keepRoom: (n, d, c) => `Sie müssen ihn nicht erstatten. ${n === 1 ? `Die nicht genutzte Nacht (${d}) kostet` : `Die ${n} nicht genutzten Nächte (${d}) kosten`} ${c}.`,
    atLeast: (x, n, d, c) => `Erstatten Sie mindestens ${x}. ${n === 1 ? `Die nicht genutzte Nacht (${d}) kostet` : `Die ${n} nicht genutzten Nächte (${d}) kosten`} ${c}.`,
    taxFor: (x, n) => `Erstatten Sie ${x} für die ${n === 1 ? "nicht genutzte Nacht" : `${n} nicht genutzten Nächte`}.`,
    taxNone: (n) => `Für die ${n === 1 ? "nicht genutzte Nacht" : `${n} nicht genutzten Nächte`} ist nichts zu erstatten.`,
    taxDepends: (a, b, n) => `Für die ${n === 1 ? "nicht genutzte Nacht" : `${n} nicht genutzten Nächte`} erstatten Sie ${a}, wenn Sie den Zimmerpreis behalten, und ${b}, wenn Sie ihn ganz erstatten.`,
    share: (a, b, l) =>
      `Sie bekommen denselben Anteil zurück, den Sie vom Zimmerpreis erstatten: ${a}, wenn Sie ${{ none: "nichts davon", no_more: "nichts weiter", minimum: "das Minimum" }[l]} erstatten, ${b}, wenn Sie alle nicht genutzten Nächte erstatten.`,
    shareDone: (x) => `Sie bekommen ${x} zurück, denselben Anteil, der vom Zimmerpreis erstattet wurde.`,
    goesBack: (x) => `${x} gehen an den Gast zurück.`,
    nothingBack: "Der Gast bekommt nichts zurück.",
    youGet: (x) => `Sie bekommen ${x} zurück.`,
    already: (x) => `Bereits erstattet: ${x}.`,
    stillTo: (x) => `Noch zu erstatten: ${x}.`,
    backSoFar: (x) => `Für die bisherigen Erstattungen bekommen Sie ${x} zurück.`,
    thisRefund: (r, t) => `Diese Erstattung: Zimmerpreis ${r}, Kurtaxe ${t}.`,
    capped: "Mehr als das kann nicht mehr erstattet werden.",
    after: (r, t) => `Danach können Sie noch erstatten: Zimmerpreis ${r}, Kurtaxe ${t}.`,
    perNight: (g) => `Zimmerpreis pro Nacht: ${g}.`,
    commissionOn: (x, r) => `Provision für diese Buchung: ${x}${r ? ` (${r} des Zimmerpreises)` : ""}.`,
    refundedSoFar: (r, t) => `Bisher erstattet: Zimmerpreis ${r}, Kurtaxe ${t}.`,
    inStripe: (x) => `${x} wurden in Stripe selbst erstattet. Dafür gibt es keine Provision zurück.`,
    notThrough: (x) => `${x} der Erstattungen sind noch nicht beim Gast angekommen.`,
  },
  fr: {
    locale: "fr-FR",
    room: "Prix de la chambre",
    tax: "Taxe de séjour",
    commission: "Commission",
    tag: { no_show: "no-show", guest_cancellation: "le client annule maintenant", host_cancellation: "vous annulez", cancelled: "réservation annulée" },
    pair: (a, b) => `${a} et ${b}`,
    range: (a, b) => `${a} au ${b}`,
    keepRoom: (n, d, c) => `vous n'êtes pas tenu de le rembourser. ${n === 1 ? `La nuit non passée (${d}) coûte` : `Les ${n} nuits non passées (${d}) coûtent`} ${c}.`,
    atLeast: (x, n, d, c) => `remboursez au moins ${x}. ${n === 1 ? `La nuit non passée (${d}) coûte` : `Les ${n} nuits non passées (${d}) coûtent`} ${c}.`,
    taxFor: (x, n) => `remboursez ${x} pour ${n === 1 ? "la nuit non passée" : `les ${n} nuits non passées`}.`,
    taxNone: (n) => `rien à rembourser pour ${n === 1 ? "la nuit non passée" : `les ${n} nuits non passées`}.`,
    taxDepends: (a, b, n) => `pour ${n === 1 ? "la nuit non passée" : `les ${n} nuits non passées`}, remboursez ${a} si vous gardez le prix de la chambre et ${b} si vous le remboursez en entier.`,
    share: (a, b, l) =>
      `vous récupérez la même part que celle du prix de la chambre que vous remboursez : ${a} si vous ${{ none: "n'en remboursez rien", no_more: "n'en remboursez pas plus", minimum: "remboursez le minimum" }[l]}, ${b} si vous remboursez toutes les nuits non passées.`,
    shareDone: (x) => `vous récupérez ${x}, la même part que celle du prix de la chambre remboursée.`,
    goesBack: (x) => `${x} sont remboursés au client.`,
    nothingBack: "rien n'est remboursé au client.",
    youGet: (x) => `vous récupérez ${x}.`,
    already: (x) => `Déjà remboursé : ${x}.`,
    stillTo: (x) => `Reste à rembourser : ${x}.`,
    backSoFar: (x) => `Pour les remboursements effectués jusqu'ici, vous récupérez ${x}.`,
    thisRefund: (r, t) => `Ce remboursement : prix de la chambre ${r}, taxe de séjour ${t}.`,
    capped: "Il ne reste pas plus à rembourser.",
    after: (r, t) => `Ensuite, vous pouvez encore rembourser : prix de la chambre ${r}, taxe de séjour ${t}.`,
    perNight: (g) => `Prix de la chambre par nuit : ${g}.`,
    commissionOn: (x, r) => `Commission sur cette réservation : ${x}${r ? ` (${r} du prix de la chambre)` : ""}.`,
    refundedSoFar: (r, t) => `Remboursé jusqu'ici : prix de la chambre ${r}, taxe de séjour ${t}.`,
    inStripe: (x) => `${x} ont été remboursés dans Stripe même. Cela ne rend pas de commission.`,
    notThrough: (x) => `${x} des remboursements ne sont pas encore arrivés chez le client.`,
  },
};

/** "16 and 17 December", "16 to 20 December", "31 December and 1 January". `dates` follow each other. */
export function dateSpan(dates: string[], language: HandoffLanguage): string {
  const w = WORDS[language];
  const format = (iso: string, parts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(w.locale, { ...parts, timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
  const first = dates[0]!;
  const last = dates.at(-1)!;
  const full = (iso: string) => format(iso, { day: "numeric", month: "long" });
  if (first === last) return full(first);
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  const start = sameMonth ? `${Number(first.slice(8))}${language === "de" ? "." : ""}` : full(first);
  return dates.length === 2 ? w.pair(start, full(last)) : w.range(start, full(last));
}

export function factLines(c: Calculation, language: HandoffLanguage): FactLine[] {
  const w = WORDS[language];
  const money = new Intl.NumberFormat(w.locale, { style: "currency", currency: "EUR" });
  const eur = (cents: number) => money.format(cents / 100);
  const colon = language === "fr" ? " : " : ": ";
  const line = (id: FactId, ...parts: (string | false)[]): FactLine => ({ id, text: parts.filter(Boolean).join(" ") });

  const notes: FactLine[] = [];
  if (c.refundedInStripeCents > 0) notes.push(line("in_stripe", w.inStripe(eur(c.refundedInStripeCents))));
  if (c.notThroughCents > 0) notes.push(line("not_through", w.notThrough(eur(c.notThroughCents))));

  const { settled, commission } = c;
  if (c.about === "none" || !settled) {
    const roomTotal = c.nights.reduce((s, n) => s + n.priceCents, 0);
    const rate = roomTotal > 0 ? Math.round((c.commissionCents / roomTotal) * 1000) / 1000 : 0;
    // Only a rate that gives exactly this commission: a rounded one would be a new number.
    const exact = rate > 0 && applicationFeeCents(roomTotal, rate) === c.commissionCents;
    const percent = new Intl.NumberFormat(w.locale, { style: "percent", maximumFractionDigits: 1 }).format(rate);
    const returned = commission.least.alreadyCents;
    return [
      line("room_price", w.perNight(priceGroups(c.nights).map((g) => `${dateSpan(g.dates, language)} ${eur(g.priceCents)}`).join(", "))),
      line("commission", w.commissionOn(eur(c.commissionCents), exact ? percent : null), returned > 0 && w.backSoFar(eur(returned))),
      line("refunded", w.refundedSoFar(eur(c.refunded.roomPriceCents), eur(c.refunded.touristTaxCents))),
      ...notes,
    ];
  }

  const { least, most } = settled;
  if (c.about === "goodwill") {
    return [
      line("this_refund", w.thisRefund(eur(least.toDo.roomPriceCents), eur(least.toDo.touristTaxCents)), c.capped && w.capped),
      line("commission", `${w.commission}${colon}${w.youGet(eur(commission.least.toDoCents))}`),
      line("left", w.after(eur(settled.left.roomPriceCents), eur(settled.left.touristTaxCents))),
      ...notes,
    ];
  }

  /** "Already refunded: €70.80. Still to refund: €0.00.", once something went back. */
  const progress = (s: Settlement, part: keyof RefundParts) =>
    s.already[part] > 0 && [w.already(eur(s.already[part])), s.owed[part] > 0 && w.stillTo(eur(s.toDo[part]))].filter(Boolean).join(" ");
  // Before the fact, what came back earlier belongs to other refunds: only what this brings is said.
  const returned = settled.recorded && commission.least.alreadyCents > 0 && w.backSoFar(eur(commission.least.alreadyCents));
  const brings = (k: Commission) => (settled.recorded ? k.totalCents : k.toDoCents);
  // A refund for something else isn't in the lines above, and the host has to know it was made.
  const other =
    !settled.recorded &&
    (c.refunded.roomPriceCents > least.already.roomPriceCents || c.refunded.touristTaxCents > least.already.touristTaxCents);
  if (other) notes.unshift(line("refunded", w.refundedSoFar(eur(c.refunded.roomPriceCents), eur(c.refunded.touristTaxCents))));

  if (c.about === "early_departure") {
    const n = settled.unusedNights.length;
    const dates = dateSpan(settled.unusedNights, language);
    const cost = eur(most.owed.roomPriceCents);
    const taxSame = least.owed.touristTaxCents === most.owed.touristTaxCents;
    const tax = taxSame
      ? least.owed.touristTaxCents > 0
        ? w.taxFor(eur(least.owed.touristTaxCents), n)
        : w.taxNone(n)
      : w.taxDepends(eur(least.owed.touristTaxCents), eur(most.owed.touristTaxCents), n);
    const kind = least.toDo.roomPriceCents > 0 ? "minimum" : c.refunded.roomPriceCents > 0 ? "no_more" : "none";
    const share =
      commission.least.toDoCents === commission.most.toDoCents
        ? w.shareDone(eur(brings(commission.least)))
        : w.share(eur(commission.least.toDoCents), eur(commission.most.toDoCents), kind);
    return [
      line(
        "room_price",
        `${w.room}${colon}${least.owed.roomPriceCents > 0 ? w.atLeast(eur(least.owed.roomPriceCents), n, dates, cost) : w.keepRoom(n, dates, cost)}`,
        progress(least, "roomPriceCents"),
      ),
      // Where the amount depends on the room price, "still to refund" does too: only what went back is said.
      line(
        "tourist_tax",
        `${w.tax}${colon}${tax}`,
        taxSame ? progress(least, "touristTaxCents") : least.already.touristTaxCents > 0 && w.already(eur(least.already.touristTaxCents)),
      ),
      line("commission", `${w.commission}${colon}${share}`, returned),
      ...notes,
    ];
  }

  const label = (what: string) => `${what} (${w.tag[c.about as Tag]})${colon}`;
  const back = (cents: number) => (cents > 0 ? w.goesBack(eur(cents)) : w.nothingBack);
  return [
    line("room_price", label(w.room) + back(least.owed.roomPriceCents), progress(least, "roomPriceCents")),
    line("tourist_tax", label(w.tax) + back(least.owed.touristTaxCents), progress(least, "touristTaxCents")),
    line("commission", label(w.commission) + w.youGet(eur(brings(commission.least))), returned),
    ...notes,
  ];
}

/** Nights in a row at the same price, together. */
function priceGroups(nights: Calculation["nights"]): { dates: string[]; priceCents: number }[] {
  const groups: { dates: string[]; priceCents: number }[] = [];
  for (const n of nights) {
    const last = groups.at(-1);
    if (last && last.priceCents === n.priceCents) last.dates.push(n.date);
    else groups.push({ dates: [n.date], priceCents: n.priceCents });
  }
  return groups;
}

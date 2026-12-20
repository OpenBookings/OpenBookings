/**
 * Labelled search queries for the host knowledge, for the retrieval eval
 * (retrieval.test.ts).
 *
 * Each query is written the way the model calls `search_help`: a short English
 * query, a rephrasing of what a host asked, not the page's own title. `expect`
 * lists what counts as a right answer: a docs path (matched anywhere in the
 * passage's link) or a passage title prefix (for the Host Agreement, whose
 * sections share one link). One right passage in the results is enough.
 *
 * These were written from the docs, not taken from real conversations, so
 * they measure whether search finds the page a question is about, not how
 * hosts phrase things. Replace and extend them with real (anonymised) host
 * questions once there are some; keep the off-topic ones.
 */
export type RetrievalCase = { query: string; expect: string[] };

export const HOST_RETRIEVAL_SET: RetrievalCase[] = [
  // Getting paid
  { query: "how much commission do you take on a booking", expect: ["getting-paid/how-commission-works", "Host Agreement › 4."] },
  { query: "is commission charged on tourist tax", expect: ["getting-paid/how-commission-works#the-calculation", "Host Agreement › 4."] },
  { query: "do I get commission back when a guest is refunded", expect: ["getting-paid/how-commission-works#refund", "Host Agreement › 5."] },
  { query: "when is my payout sent after the guest checks out", expect: ["getting-paid/when-you-get-paid", "Host Agreement › 4."] },
  { query: "payout not received in my bank account", expect: ["somethings-not-right/my-payout-hasnt-arrived", "getting-paid/when-you-get-paid"] },
  { query: "where do I download my monthly invoice", expect: ["getting-paid/your-statement"] },
  { query: "change the company name and VAT number on invoices", expect: ["getting-paid/your-statement#billing-details"] },
  { query: "guest filed a chargeback with their bank", expect: ["getting-paid/disputes-and-chargebacks", "Host Agreement › 5."] },
  { query: "DAC7 reporting of my income to tax authorities", expect: ["getting-paid/tax-and-reporting", "Host Agreement › 4."] },
  { query: "card processing fees Stripe who pays", expect: ["getting-paid/how-commission-works#payment-processing-fees"] },
  // Rates and availability
  { query: "close a date so nobody can book it", expect: ["rates-and-availability/setting-restrictions", "rates-and-availability/editing-availability"] },
  { query: "set a minimum stay of three nights", expect: ["rates-and-availability/setting-restrictions"] },
  { query: "reopen dates I closed by mistake", expect: ["rates-and-availability/setting-restrictions#how-to-reopen"] },
  { query: "room broken needs repair block it from sale", expect: ["rates-and-availability/taking-a-room-out-of-service"] },
  { query: "add a non-refundable rate plan", expect: ["rates-and-availability/managing-rate-plans", "rooms-and-property/how-your-property-is-organised#rate-plans"] },
  { query: "do my prices include VAT and tourist tax", expect: ["rates-and-availability/how-pricing-works#rates-include-vat"] },
  { query: "weekly discount price for longer stays", expect: ["rates-and-availability/how-pricing-works"] },
  { query: "what does a striped cell in the grid mean", expect: ["rates-and-availability/grid-legend"] },
  { query: "guest sees a different price than I set", expect: ["somethings-not-right/a-price-looks-wrong", "rates-and-availability/managing-rate-plans#how-to-see-why", "rates-and-availability/how-pricing-works#pricing-rules"] },
  { query: "check rooms are available before high season", expect: ["rates-and-availability/preparing-for-a-busy-period"] },
  { query: "undo an availability override", expect: ["rates-and-availability/editing-availability#how-to-undo"] },
  // Reservations
  { query: "find a reservation by guest name", expect: ["reservations/finding-a-booking"] },
  { query: "mark a guest as no-show", expect: ["reservations/cancellations-and-no-shows", "Host Agreement › 3."] },
  { query: "what does the status confirmed or checked in mean", expect: ["reservations/booking-statuses"] },
  { query: "a booking came in for a room I had closed", expect: ["somethings-not-right/a-booking-came-in-for-a-room-i-closed"] },
  { query: "guest says they cannot book a date that looks open", expect: ["somethings-not-right/a-guest-cant-book-a-date"] },
  { query: "free cancellation window flexible standard policy", expect: ["Host Agreement › Annex B", "Host Agreement › 3.", "reservations/cancellations-and-no-shows"] },
  // Property and rooms
  { query: "upload pictures of a room", expect: ["rooms-and-property/photos"] },
  { query: "add another room type like a family suite", expect: ["rooms-and-property/room-types-and-rooms", "rooms-and-property/how-your-property-is-organised#room-types"] },
  { query: "change the address and check-in time of my hotel", expect: ["rooms-and-property/your-property-details", "start-here/set-up-your-property"] },
  { query: "connect my bank account for payouts during setup", expect: ["start-here/set-up-your-property#step-4-get-paid-directly"] },
  // Account, team, messages, reviews
  { query: "give my receptionist access without seeing payouts", expect: ["account-and-access/users-and-permissions"] },
  { query: "sign-in link email never arrives", expect: ["somethings-not-right/i-cant-sign-in", "start-here/create-your-account"] },
  { query: "reply to a guest message", expect: ["messages#how-to-reply"] },
  { query: "respond publicly to a bad review", expect: ["reviews#replying"] },
  { query: "report a review that is fake or abusive", expect: ["reviews#reporting-a-review"] },
  { query: "how long do you keep guest data", expect: ["account-and-access/your-data-and-privacy#data-retention", "Host Agreement › Annex A"] },
  { query: "how is occupancy counted in analytics", expect: ["analytics#how-figures-are-counted"] },
  { query: "keyboard shortcut to search", expect: ["look-it-up/keyboard-shortcuts", "start-here/find-your-way-around#search"] },
  // Channel managers: found when the question names them
  { query: "connect SiteMinder to my hotel", expect: ["channel-managers/connect-siteminder", "channel-managers/before-you-connect"] },
  { query: "booking did not arrive in SiteMinder", expect: ["channel-managers/bookings-and-delivery", "channel-managers/troubleshooting"] },
  { query: "disconnect the channel manager", expect: ["channel-managers/disconnecting"] },
  { query: "why can't I change prices while SiteMinder is connected", expect: ["channel-managers/working-while-connected"] },
  // Host Agreement
  { query: "can you suspend or delist my property", expect: ["Host Agreement › 8."] },
  { query: "uptime guarantee service level", expect: ["Host Agreement › Annex C"] },
  { query: "which law applies to the host agreement", expect: ["Host Agreement › 10."] },
  { query: "am I liable if my listing description is wrong", expect: ["Host Agreement › 2.", "Host Agreement › 6.", "Host Agreement › 9."] },
];

/** Queries the knowledge has no answer to: search should return nothing. */
export const OFF_TOPIC_QUERIES = [
  "best pizza recipe",
  "write me a python script",
  "who won the football world cup",
  "translate this poem into spanish",
  "bitcoin price prediction",
];

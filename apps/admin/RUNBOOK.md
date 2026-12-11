# Admin console runbook

## Threats to life or safety

The EU Digital Services Act (art. 18) obliges us to tell the police, promptly,
when we learn of anything that makes us suspect a criminal offence involving a
threat to someone's life or safety has happened, is happening or is likely to
happen. On OpenBookings that is mostly a review, a reply, a guest's answer or a
report (its note or explanation) that threatens violence, self-harm, abuse of a
child, or a specific attack on a person or a property.

**Suspect, don't investigate.** You don't need proof, and you don't need to be
sure it is a crime. If a reasonable person would worry that someone could get
hurt, tell the police. When in doubt, tell them.

### 1. If someone is in danger now: call 112

Call **112** (EU emergency number) straight away when the threat is immediate:
a time, a place, a named person, "tonight", "when she checks in". Say it is an
online threat you found on a booking platform, and give what you have (step 3).

### 2. Otherwise: the Dutch police, the same day

- Phone: **0900-8844** (from abroad: **+31 343 578 844**).
- Online: [politie.nl](https://www.politie.nl) ("Aangifte doen of melding maken").

We are established in the Netherlands, so the Dutch police is the default.
If the threat clearly concerns another EU country (where the victim or the
author lives, or where it would happen), the Dutch police will pass it on;
say which country it is. If you can't tell which country, say so too.

### 3. What to give them

Copy it from the admin console (`/reviews`, `/bookings/<id>`); never guess.

- **What it says**: the exact text, as written (the "As written" text, not the
  masked one), and the date and time it was posted.
- **Where**: the property's page URL, the review or reply id, and the booking
  reference (`OB-…`). For a report: the report's page URL and its note.
- **Who wrote it**, as far as we know: the guest's name, email and country
  (or the property and the member who replied), and the booking's dates.
  We do not keep IP addresses with reviews or reports.
- **Who it is about**, if it names or describes someone (staff, a guest, the
  property).
- **Why you are worried**, in a sentence.
- **Our contact** for follow-up: support@openbookings.co and your name.

Give only what is relevant to the threat. Don't send other bookings or
unrelated personal data.

### 4. Then, in the console

1. Click **Told the police…** on the item in `/reviews` and write who you told
   and their reference (e.g. "Politie 0900-8844, 12 Dec 14:05, ref. 2026…").
   This sets `escalated_at` on the item and writes an `admin.review.escalated`
   audit row with your note. Nothing public changes.
2. Decide the item as usual. A threat breaks the rules ("No threats"), and you
   may also tick **Illegal content** with a note naming the offence. The
   author gets the statement of reasons as always; if the police ask us not to
   tell the author yet, hold the decision and ask the founder.
3. Don't delete anything else about it: the police may ask for it. The
   12-month purge of moderation records still applies unless the police ask
   us, in writing, to keep it longer (tell the founder).

### 5. Tell the founder

Email or message the founder with the item, what you sent and the police
reference. Record any follow-up from the police on the same audit trail (a
note to support@openbookings.co is fine).

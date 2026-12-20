import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXCEPTION_REQUEST_ANSWER_HOURS,
  GUEST_PROBLEM_REPORT_HOURS,
  MASKED_TEXT,
  MODERATION_DEADLINE_HOURS,
  REVIEW_OPENS_AFTER_MS,
  REVIEW_WINDOW_DAYS,
} from "@openbookings/pricing";
import { getCurrentVersion, getDocument, getVersion, LEGAL_LOCALES } from "./documents";

const CURRENT = "2026-12-18";
const REVIEW_RULES_PATH = "/legal/review-rules";
const DIR = join(import.meta.dir, "../../content/legal/terms");
const readVersion = (version: string, locale: string) =>
  readFileSync(join(DIR, version, `${locale}.mdx`), "utf8");
const read = (locale: string) => readVersion(CURRENT, locale);
const clause = (source: string, number: string) =>
  source.split("\n").find((l) => l.startsWith(`**${number}`))!;
const sectionIds = (source: string) =>
  [...source.matchAll(/<Section id="([^"]+)"/g)].map((m) => m[1]);

describe("terms of service registry", () => {
  const doc = getDocument("terms")!;

  test("is registered with the newest version current", () => {
    expect(doc).toBeDefined();
    expect(getCurrentVersion(doc).version).toBe(CURRENT);
  });

  test("the superseded versions stay registered for their archive URLs", () => {
    expect(getVersion(doc, "2026-12-12")).toBeDefined();
    expect(readVersion("2026-12-12", "en")).toContain("you pay the full price and get nothing back, tourist tax included");
    expect(getVersion(doc, "2026-11-27")).toBeDefined();
    expect(readVersion("2026-11-27", "en")).toContain("If you're signed in, you can ask for updates by email");
    expect(getVersion(doc, "2026-11-20")).toBeDefined();
    expect(readVersion("2026-11-20", "en")).toContain("A review that contains contact details or links is held until our team has checked it.");
    expect(getVersion(doc, "2026-11-16")).toBeDefined();
    expect(readVersion("2026-11-16", "en")).toContain("unless the rate says otherwise");
  });

  test("only English is marked translated", () => {
    const { locales } = getCurrentVersion(doc);
    expect(locales.en?.status).toBe("translated");
    expect(locales.nl?.status).toBe("draft");
    expect(locales.fr?.status).toBe("draft");
  });
});

describe("current terms of service content", () => {
  const englishIds = sectionIds(read("en"));

  test("has all 17 numbered sections", () => {
    expect(englishIds).toHaveLength(17);
  });

  for (const locale of LEGAL_LOCALES) {
    const source = read(locale);

    test(`${locale}: keeps the same section ids as English`, () => {
      expect(sectionIds(source)).toEqual(englishIds);
    });

    test(`${locale}: every in-page link points at a real section`, () => {
      const anchors = [...source.matchAll(/\]\(#([^)]+)\)/g)].map((m) => m[1]);
      expect(anchors.length).toBeGreaterThan(0);
      for (const anchor of anchors) expect(englishIds).toContain(anchor);
    });

    test(`${locale}: links to the privacy policy in the same language`, () => {
      // The review rules page is one English page, not a versioned legal text.
      const privacyLinks = [...source.matchAll(/\]\((\/legal\/[^)]+)\)/g)]
        .map((m) => m[1])
        .filter((href) => href !== REVIEW_RULES_PATH);
      expect(privacyLinks.length).toBeGreaterThan(0);
      for (const href of privacyLinks) expect(href).toBe(`/legal/${locale}/privacy`);
    });

    test(`${locale}: names the AGPL, not the MPL`, () => {
      expect(source).toContain("AGPL-3.0-only");
      expect(source).not.toMatch(/Mozilla/);
    });

    test(`${locale}: describes reviews instead of saying they aren't available`, () => {
      expect(source).toMatch(/\*\*10\.7 (Reviews|Beoordelingen|Avis)\.\*\*/);
      expect(source).toMatch(/30 (days|dagen|jours)/);
    });

    test(`${locale}: states when a review opens and closes, as the review rules do`, () => {
      const reviews = clause(source, "10.7");
      expect(reviews).toMatch(new RegExp(`\\b${REVIEW_OPENS_AFTER_MS / 3_600_000} (hours|uur|heures) (after|na|après)`));
      expect(reviews).toMatch(new RegExp(`\\b${REVIEW_WINDOW_DAYS} (days|dagen|jours) (after|na|après)`));
    });

    test(`${locale}: 10.9 links the review rules and describes the check, the deadline and the masking`, () => {
      const rules = clause(source, "10.9");
      expect(rules).toContain(`](${REVIEW_RULES_PATH})`);
      expect(rules).toMatch(new RegExp(`\\b${MODERATION_DEADLINE_HOURS} (hours|uur|heures)\\b`));
      expect(rules).toContain(MASKED_TEXT);
      expect(rules).toMatch(/\b(EU|UE)\b/);
      expect(rules).toMatch(/can't approve, hold or remove reviews|kunnen beoordelingen niet goedkeuren, tegenhouden of verwijderen|ne peuvent ni approuver, ni retenir, ni supprimer/);
      // publishOverdue never publishes a held text whose flagged words couldn't be pinpointed.
      expect(rules).toMatch(
        /If we can't tell which words broke a rule, it waits for a person instead of being published automatically\.|Kunnen wij niet aanwijzen welke woorden een regel overtreden, dan wacht de tekst op een medewerker in plaats van automatisch te worden gepubliceerd\.|Si nous ne pouvons pas déterminer quels mots enfreignent une règle, le texte attend une personne au lieu d'être publié automatiquement\./,
      );
    });

    test(`${locale}: no longer says only contact details and links are held`, () => {
      expect(source).not.toMatch(
        /contains contact details or links is held|met contactgegevens of links houden wij vast|contenant des coordonnées ou des liens est retenu/,
      );
    });

    test(`${locale}: a person decides, the author can object, and a removed review can be written once more`, () => {
      const removal = clause(source, "10.12");
      expect(removal).toMatch(/person|medewerker|personne/);
      expect(removal).toMatch(/object|bezwaar|contester/);
      expect(removal).toContain("support@openbookings.co");
      expect(removal).toMatch(/once more|nog één keer|une nouvelle fois/);
      expect(removal).toMatch(/\[(section|artikel|article) 10\.7\]\(#messages-and-content\)/);
      expect(clause(source, "10.7")).toMatch(/\[(section|artikel|article) 10\.12\]\(#messages-and-content\)/);
      // A rewrite closes the removed review's thread (submitReview's closeOldThread).
      expect(removal).toMatch(
        /The property's replies to the removed review, and your answers to them, are deleted when you write it again|De reacties van de accommodatie op de verwijderde beoordeling, en uw antwoorden daarop, worden verwijderd wanneer u ze opnieuw schrijft|Les réponses de l'établissement à l'avis supprimé, et vos réponses à celles-ci, sont supprimées lorsque vous l'écrivez à nouveau/,
      );
    });

    test(`${locale}: removal and deadline masking both get a short email and the details on the review page`, () => {
      // 10.4 promises what we did, why, whether it was automated and how to
      // object; for reviews 10.12 keeps that promise, masking included.
      const linkTo1012 = /\[(section|artikel|article) 10\.12\]\(#messages-and-content\)/;
      expect(clause(source, "10.4")).toMatch(linkTo1012);
      expect(clause(source, "10.9")).toMatch(linkTo1012);
      const removal = clause(source, "10.12");
      expect(removal).toContain(MASKED_TEXT);
      expect(removal).toMatch(/short email|korte e-mail|court e-mail/);
      expect(removal).toMatch(/review page|pagina van uw beoordeling|page de votre avis/);
      expect(removal).toMatch(/automatically|automatisch|automatiquement/);
      expect(removal).toMatch(/note|toelichting/);
      // The author isn't emailed when it's kept; reporters still hear the outcome.
      expect(removal).toMatch(/is kept, we don't email you|blijft staan, e-mailen wij u niet|est conservé, nous ne vous envoyons pas d'e-mail/);
      expect(removal).toMatch(/people who reported it hear the outcome|wie ze heeft gemeld, hoort de uitkomst|qui l'ont signalé sont informées du résultat/);
    });

    test(`${locale}: anyone can report, as illegal content too; a confirmation and the outcome go to an email they leave`, () => {
      const removal = clause(source, "10.12");
      expect(removal).toMatch(/Anyone can report|Iedereen kan een beoordeling melden|Tout le monde peut signaler/);
      expect(removal).toMatch(/illegal content|illegale inhoud|contenu illégal/);
      expect(removal).toMatch(/account's email address|e-mailadres van uw account|adresse e-mail de votre compte/);
      expect(removal).toMatch(/leave an email address|e-mailadres achterlaten|laisser une adresse e-mail/);
      expect(removal).toMatch(/stays visible|blijft zichtbaar|reste visible/);
      expect(removal).not.toMatch(/ask for updates|om updates per e-mail vragen|demander à recevoir des nouvelles/);
      // closeReportsOfDeleted + sendReportsClosed.
      expect(removal).toMatch(/your report closes and we tell you why|sluiten wij uw melding en laten wij u weten waarom|votre signalement est clôturé et nous vous en indiquons la raison/);
      // DSA art. 16: where it is, why it is illegal, the good-faith statement, a receipt.
      const notice = clause(source, "10.5");
      expect(notice).toMatch(/explain why|leg uit waarom|expliquez pourquoi/);
      expect(notice).toMatch(/accurate and complete|juist en volledig|exact et complet/);
      expect(notice).toMatch(/confirm that we received|bevestigen wij dat wij uw melding hebben ontvangen|confirmons la réception/);
      expect(notice).toMatch(/whether automated means were used|of daarbij geautomatiseerde middelen zijn gebruikt|si des moyens automatisés ont été utilisés/);
    });

    test(`${locale}: 10.12 is a statement of reasons (DSA art. 17): hold too, what brought it up, automated means, illegal, court`, () => {
      const removal = clause(source, "10.12");
      expect(removal).toMatch(/check holds your review|controle uw beoordeling of uw antwoord vasthoudt|vérification retient votre avis/);
      expect(removal).toMatch(/whether a report or our automatic check brought it up|of een melding of onze automatische controle de aanleiding was|si un signalement ou notre vérification automatique en est à l'origine/);
      expect(removal).toMatch(/removing it is always a person's decision|verwijderen is altijd het besluit van een medewerker|la suppression est toujours décidée par une personne/);
      expect(removal).toMatch(/judged it illegal under applicable law|onrechtmatig vond volgens het toepasselijke recht|jugé le contenu illégal au regard du droit applicable/);
      expect(removal).toMatch(/take the matter to court|aan de rechter voorleggen|saisir le juge/);
      // restoreItem: an objection a person agrees with puts it back.
      expect(removal).toMatch(/we put it back and tell you|zetten wij de tekst terug en laten wij het u weten|nous remettons le texte en ligne et vous en informons/);
      expect(removal).toMatch(/\[(section|artikel|article) 17\]\(#complaints-and-law\)/);
    });

    test(`${locale}: 10.11 says deleting a review deletes its thread (deleteGuestReview)`, () => {
      expect(clause(source, "10.11")).toMatch(
        /The property's replies to it, and your answers to them, are deleted with it|De reacties van de accommodatie erop, en uw antwoorden daarop, worden dan ook verwijderd|Les réponses de l'établissement à cet avis, et vos réponses à celles-ci, sont supprimées avec lui/,
      );
    });

    test(`${locale}: does not promise account deletion "at any time"`, () => {
      // apps/web/lib/account/deletion.ts blocks deletion during an upcoming stay.
      const clause = source.split("\n").find((l) => l.startsWith("**3.5**"))!;
      expect(clause).not.toMatch(/at any time|op elk moment|à tout moment/);
    });

    test(`${locale}: tourist tax is always added on top and paid when you book`, () => {
      // No property collects tourist tax at the property; it is always on the booking.
      expect(clause(source, "6.2")).not.toMatch(/at the property|ter plaatse|sur place/);
      expect(clause(source, "6.4")).not.toMatch(/unless|tenzij|sauf/);
    });

    test(`${locale}: cots and extra beds are paid at the property and shown up front`, () => {
      expect(clause(source, "6.3")).toMatch(/cot|babybed|lits? bébé/i);
      expect(source).toMatch(/any amount you pay at the property|elk bedrag dat u bij de accommodatie betaalt|tout montant que vous payez sur place/);
    });

    test(`${locale}: support is by email, with no chat or opening hours promised`, () => {
      expect(source).not.toMatch(/chat/i);
      expect(source).not.toContain("[HOURS]");
      expect(clause(source, "11.1")).toContain("support@openbookings.co");
    });

    test(`${locale}: a cancellation through support counts from when it is processed`, () => {
      expect(clause(source, "8.2")).toContain("support@openbookings.co");
      expect(clause(source, "8.2")).toMatch(/when we process it|wij die verwerken|nous la traitons/);
    });

    test(`${locale}: a no-show pays the room price on every rate and gets the tourist tax back (calculateRefund, no_show)`, () => {
      const noShow = clause(source, "8.4 ");
      expect(noShow).not.toMatch(/most rates|meeste tarieven|plupart des tarifs/);
      expect(noShow).toMatch(/every rate|elk tarief|tous les tarifs/);
      expect(noShow).toMatch(/tourist tax is refunded|toeristenbelasting krijgt u terug|taxe de séjour vous est remboursée/);
      expect(noShow).toMatch(/nights paid for but not stayed|betaald zijn maar niet gebruikt|payées mais non passées/);
      expect(noShow).not.toMatch(/tourist tax included|ook de toeristenbelasting niet|taxe de séjour comprise/);
    });

    test(`${locale}: on leaving early the property decides; old bookings keep their rules (earlyDepartureRange, isLegacyPolicy)`, () => {
      const early = clause(source, "8.4A");
      expect(early).toMatch(/the property decides|beslist de accommodatie|l'établissement décide/);
      expect(early).toMatch(/18 December 2026|18 december 2026|18 décembre 2026/);
      expect(early).not.toMatch(/7/);
    });

    test(`${locale}: does not promise a refund-issued email`, () => {
      expect(clause(source, "8.5")).not.toMatch(/once a refund has been issued|zodra een terugbetaling is gedaan|l'émission d'un remboursement/);
      expect(clause(source, "8.5")).toMatch(/5 (to|tot|à) 10/);
    });

    test(`${locale}: travel bans get a full refund on any rate, as in Host Agreement B.5.6`, () => {
      const exceptional = clause(source, "8.7");
      expect(exceptional).toMatch(/any rate|elk tarief|quel que soit le tarif/);
      expect(exceptional).not.toMatch(/illness or a travel ban|ziekte of een reisverbod|maladie ou une interdiction/);
    });

    test(`${locale}: a declared event needs no evidence; one that starts mid-stay refunds the nights left (B.5.6)`, () => {
      const exceptional = clause(source, "8.7");
      expect(exceptional).toMatch(/declare an event for an area and dates|voor een gebied en bepaalde data een gebeurtenis afkondigen|déclarer un événement pour une zone et des dates/);
      expect(exceptional).toMatch(/without sending evidence|zonder bewijs te sturen|sans envoyer de justificatifs/);
      expect(exceptional).toMatch(/nights you haven't stayed yet|nachten die u nog niet heeft verbleven|nuits que vous n'avez pas encore passées/);
    });

    test(`${locale}: the property answers an exception request in time, and silence is a no (B.5.6A)`, () => {
      const request = source.split("\n").find((l) => /^(For other personal|Bij andere persoonlijke|Pour d'autres circonstances)/.test(l))!;
      expect(request).toMatch(new RegExp(`\\b${EXCEPTION_REQUEST_ANSWER_HOURS} (hours|uur|heures)`));
      expect(request).toMatch(/your request is declined|uw verzoek afgewezen|votre demande est refusée/);
      expect(request).toMatch(/outcome either way|uitkomst in elk geval|résultat dans tous les cas/);
    });

    test(`${locale}: 9.2 gives the guest the reporting deadline, without limiting legal rights (B.5.5)`, () => {
      const report = source.split("\n").find((l) => /^(To get this refund|Om deze terugbetaling|Pour obtenir ce remboursement)/.test(l))!;
      expect(report).toMatch(new RegExp(`\\b${GUEST_PROBLEM_REPORT_HOURS} (hours|uur|heures)`));
      // A hard deadline would be open to challenge as an unfair term.
      expect(report).toMatch(/unless you couldn't reasonably report it sooner|tenzij u het redelijkerwijs niet eerder kon melden|sauf si vous ne pouviez raisonnablement pas le signaler plus tôt/);
      expect(report).toMatch(/chance to fix it|kans het op te lossen|possibilité d'y remédier/);
      expect(report).toMatch(/rights under the law|rechten die u volgens de wet heeft|droits que vous confère la loi/);
    });

    test(`${locale}: carries no internal drafting notes`, () => {
      expect(source).not.toContain("🔧");
      expect(source).not.toMatch(/\[(CONFIRM|DATE|SUPPORT EMAIL|REPORT EMAIL)/);
    });
  }
});

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSENT_SITES } from "@openbookings/analytics/consent-versions";
import { LAST_SIGN_IN_COOKIE, LAST_SIGN_IN_DAYS } from "@openbookings/auth/last-sign-in";
import { DEFAULT_MESSAGE_RETENTION_DAYS } from "@openbookings/messaging/redaction";
import {
  APP_GUEST_NAME_RETENTION_DAYS,
  SUPPORT_BOT_RECORD_RETENTION_DAYS,
  SUPPORT_CONTEXT_RETENTION_HOURS,
  SUPPORT_CONVERSATION_RETENTION_YEARS,
} from "@openbookings/db";
import { MASKED_TEXT, MODERATION_DEADLINE_HOURS, MODERATION_RECORD_RETENTION_MONTHS } from "@openbookings/pricing";
import { MAX_RECENT_SEARCHES, RECENT_SEARCH_DAYS } from "@/lib/search/recent-searches";
import { getCurrentVersion, getDocument, getVersion, LEGAL_LOCALES } from "./documents";

const CURRENT = "2026-12-29";
const DIR = join(import.meta.dir, "../../content/legal/privacy");
const read = (version: string, locale: string) =>
  readFileSync(join(DIR, version, `${locale}.mdx`), "utf8");
const sectionIds = (source: string) =>
  [...source.matchAll(/<Section id="([^"]+)"/g)].map((m) => m[1]);

// Regions as confirmed for the 2026-10-02 version, per language. Who hosts the
// apps, and where, is open since they left Scaleway: fill it in before real guests come.
const REGIONS: Record<(typeof LEGAL_LOCALES)[number], Record<string, string>> = {
  en: { Neon: "EU (Frankfurt)", "[HOSTING]": "[HOSTING LOCATION]", MapTiler: "EU (France and Ireland)", Sentry: "EU (Germany)" },
  nl: { Neon: "EU (Frankfurt)", "[HOSTING]": "[HOSTING LOCATION]", MapTiler: "EU (Frankrijk en Ierland)", Sentry: "EU (Duitsland)" },
  fr: { Neon: "UE (Francfort)", "[HOSTING]": "[HOSTING LOCATION]", MapTiler: "UE (France et Irlande)", Sentry: "UE (Allemagne)" },
};

// The support bot finds the text a booking was made under by this order (versionOn, apps/support-bot).
test.each(["privacy", "terms"])("%s: versions are listed newest first", (slug) => {
  const dates = getDocument(slug)!.versions.map((v) => v.effectiveFrom);
  expect(dates.length).toBeGreaterThan(1);
  expect([...dates].sort().reverse()).toEqual(dates);
});

describe("privacy policy registry", () => {
  const doc = getDocument("privacy")!;

  test("the newest version is current", () => {
    expect(getCurrentVersion(doc).version).toBe(CURRENT);
  });

  test("the superseded version stays registered for its archive URL", () => {
    const old = getVersion(doc, "2026-09-21");
    expect(old).toBeDefined();
    expect(Object.keys(old!.locales).sort()).toEqual(["en", "fr", "nl"]);
  });

  test("the previous current versions stay registered", () => {
    expect(getVersion(doc, "2026-11-16")).toBeDefined();
    expect(getVersion(doc, "2026-11-23")).toBeDefined();
    expect(getVersion(doc, "2026-11-27")).toBeDefined();
    expect(getVersion(doc, "2026-12-06")).toBeDefined();
    expect(getVersion(doc, "2026-12-10")).toBeDefined();
    expect(getVersion(doc, "2026-12-11")).toBeDefined();
    expect(getVersion(doc, "2026-12-12")).toBeDefined();
    expect(getVersion(doc, "2026-12-15")).toBeDefined();
    expect(getVersion(doc, "2026-12-18")).toBeDefined();
    expect(getVersion(doc, "2026-12-20")).toBeDefined();
    expect(getVersion(doc, "2026-12-21")).toBeDefined();
    expect(getVersion(doc, "2026-12-23")).toBeDefined();
    expect(getVersion(doc, "2026-12-27")).toBeDefined();
  });

  test("only English is marked translated", () => {
    const { locales } = getCurrentVersion(doc);
    expect(locales.en?.status).toBe("translated");
    expect(locales.nl?.status).toBe("draft");
    expect(locales.fr?.status).toBe("draft");
  });
});

describe("current privacy policy content", () => {
  for (const locale of LEGAL_LOCALES) {
    test(`${locale}: names the real vendors`, () => {
      const source = read(CURRENT, locale);
      for (const vendor of [
        "Neon", "[HOSTING]", "Algolia", "MapTiler", "Lettermint", "PostHog", "Sentry", "Cloudflare", "Stripe",
        // Reviews cache and support task queue; support inbox; support assistant.
        "Upstash", "Chatwoot", "Mistral",
      ]) {
        expect(source).toContain(`**${vendor}**`);
      }
    });

    test(`${locale}: does not name vendors that get no guest data`, () => {
      const source = read(CURRENT, locale);
      // Whole words, any case: "Cartographie" is not CartoDB, "CARTO" is.
      for (const absent of ["Scaleway", "Google Cloud", "Tirreno", "Carto", "CartoDB", "Dicebear", "Microsoft"]) {
        expect(source).not.toMatch(new RegExp(`\\b${absent}\\b`, "i"));
      }
    });

    test(`${locale}: states each vendor's confirmed region`, () => {
      const source = read(CURRENT, locale);
      const row = (vendor: string) => source.split("\n").find((l) => l.startsWith(`| **${vendor}**`))!;
      for (const [vendor, region] of Object.entries(REGIONS[locale])) {
        expect(row(vendor)).toContain(`| ${region} |`);
      }
    });

    test(`${locale}: Cloudflare row covers live message delivery, but not rate limiting`, () => {
      const row = read(CURRENT, locale).split("\n").find((l) => l.startsWith("| **Cloudflare**"))!;
      // Live guest messages go through a Cloudflare Worker (packages/messaging/src/realtime.ts).
      expect(row).toMatch(/messag|bericht/i);
      // Cloudflare rate limiting is not live on the guest site.
      expect(row).not.toMatch(/limit|snelheid|débit/i);
    });

    test(`${locale}: Upstash row names the cached reviews`, () => {
      const row = read(CURRENT, locale).split("\n").find((l) => l.startsWith("| **Upstash**"))!;
      expect(row).toMatch(/review|beoordeling|avis/i);
    });

    test(`${locale}: email pixels are disclosed, and only with consent`, () => {
      const source = read(CURRENT, locale);
      expect(source).not.toMatch(/No tracking pixels|Geen trackingpixels|Aucun pixel de suivi/);
      expect(source).toMatch(/invisible image|onzichtbaar plaatje|image invisible/);
    });

    test(`${locale}: lists the account data the export holds`, () => {
      const source = read(CURRENT, locale);
      // apps/web/lib/account/export.ts: phone, address, passkeys, sessions (IP), liked rooms.
      expect(source).toMatch(/phone|telefoon|téléphone/i);
      expect(source).toMatch(/passkey|clés d'accès/i);
      expect(source).toMatch(/IP/);
    });

    test(`${locale}: states message and booking-note retention`, () => {
      const source = read(CURRENT, locale);
      expect(source).toMatch(
        new RegExp(`\\| (Messages|Berichten) \\| ${DEFAULT_MESSAGE_RETENTION_DAYS} (days|dagen|jours)`),
      );
      expect(source).toMatch(/18 (months|maanden|mois)/);
    });

    test(`${locale}: says what a property's channel manager gets, and how long we keep our copy`, () => {
      const source = read(CURRENT, locale);
      // apps/siteminder: src/ota/res-notif.ts sends it, src/retention.ts removes the name.
      expect(source).toMatch(/SiteMinder/);
      expect(source).toMatch(/don't send your email address, phone number|e-mailadres, telefoonnummer en betaalgegevens sturen wij niet|n'envoyons ni votre adresse e-mail, ni votre numéro de téléphone/);
      expect(source).toMatch(
        new RegExp(`\\| ${APP_GUEST_NAME_RETENTION_DAYS} (days after check-out|dagen na het uitchecken|jours après le départ) \\|`),
      );
    });

    test(`${locale}: states how long support conversations are kept`, () => {
      // packages/db/src/support-tickets.ts: the support-conversation-retention
      // job deletes guests' and hosts' conversations in Chatwoot after this.
      expect(read(CURRENT, locale)).toMatch(
        new RegExp(`\\| ${SUPPORT_CONVERSATION_RETENTION_YEARS} (years|jaar|ans) (after the last message|na het laatste bericht|après le dernier message) \\|`),
      );
    });

    test(`${locale}: states what the support assistant keeps, and for how long`, () => {
      // packages/db/src/support-bot-turns.ts: the conversation cache and the
      // usage records the support bot prunes (POST /cron/support-retention).
      const source = read(CURRENT, locale);
      expect(source).toMatch(
        new RegExp(`\\| ${SUPPORT_CONTEXT_RETENTION_HOURS} (hours|uur|heures) \\|`),
      );
      expect(source).toMatch(
        new RegExp(`\\((no message text|zonder berichttekst|sans le texte des messages)\\) \\| ${SUPPORT_BOT_RECORD_RETENTION_DAYS} (days|dagen|jours) \\|`),
      );
      // The usage record holds none of the conversation's text.
      expect(source).toMatch(/none of its text|niets van de tekst|aucun texte/);
      // It says the record names the hand-off reason and counts help searches
      // (support_bot_turns, migration 0066), and what that is for.
      expect(source).toMatch(/fixed set of reasons|reden uit een vaste lijst|raison parmi une liste fixe/);
      expect(source).toMatch(/found nothing|niets opleverden|n'ont rien trouvé/);
      expect(source).toMatch(/improving the assistant|de assistent verbeteren|améliorer l'assistant/);
      // Sentry gets the support assistant's turns (apps/support-bot, src/instrument.ts):
      // the conversation reference, timing, outcome and errors, never message text.
      expect(source).toMatch(/conversation's reference number|referentienummer van het gesprek|numéro de référence de la conversation/);
      expect(source).toMatch(/Never the text of your messages|Nooit de tekst van uw berichten|Jamais le texte de vos messages/);
    });

    test(`${locale}: 2.9 states what a report keeps: the page, the reason, the good-faith statement, a typed email`, () => {
      const source = read(CURRENT, locale);
      expect(source).toMatch(/the page it was on|op welke pagina die stond|la page où ils se trouvaient/);
      expect(source).toMatch(/reported it as illegal|als illegaal meldde|signalé comme illégal/);
      expect(source).toMatch(/accurate and complete|juist en volledig|exact et complet/);
      expect(source).toMatch(/leave an email address|e-mailadres achterlaten|laisser une adresse e-mail/);
      // The optional name (DSA art. 16(2)(c)), kept with the report and cleared with the account.
      expect(source).toMatch(/your name if you gave one|uw naam als u die opgaf|votre nom si vous l'avez indiqué/);
      expect(source).toMatch(/without your account, name or email address|zonder uw account, naam of e-mailadres|sans votre compte, votre nom ni votre adresse e-mail/);
      expect(source).not.toMatch(/If you ask for updates|Vraagt u om updates|Si vous demandez des nouvelles/);
    });

    test(`${locale}: 2.7 says a hold is notified too, with whether automated means were used`, () => {
      const source = read(CURRENT, locale);
      expect(source).toMatch(/If our check holds your review or answer|Houdt onze controle uw beoordeling of antwoord vast|Si notre vérification retient votre avis/);
      expect(source).toMatch(/whether automated means were used|of daarbij geautomatiseerde middelen zijn gebruikt|si des moyens automatisés ont été utilisés/);
    });

    test(`${locale}: retention says deleting a review deletes its thread (deleteGuestReview)`, () => {
      expect(read(CURRENT, locale)).toMatch(
        /Deleting a review deletes the property's replies to it and your answers to them too|verdwijnen ook de reacties van de accommodatie erop en uw antwoorden daarop|Supprimer un avis supprime aussi les réponses de l'établissement/,
      );
    });

    test(`${locale}: says we tell the police about threats to life or safety (DSA art. 18, apps/admin/RUNBOOK.md)`, () => {
      expect(read(CURRENT, locale)).toMatch(/we tell the police|lichten wij de politie in|nous en informons la police/);
    });

    test(`${locale}: points hosts at the Host Agreement, not the old Partner Agreement`, () => {
      const source = read(CURRENT, locale);
      expect(source).toMatch(/Host Agreement|Hostovereenkomst/);
      expect(source).not.toMatch(/Partner Agreement|Partnerovereenkomst|Contrat de partenariat/);
    });

    test(`${locale}: discloses that Sentry receives page-load timing, not only errors`, () => {
      const source = read(CURRENT, locale);
      const row = source.split("\n").find((l) => l.startsWith("| **Sentry**"))!;
      expect(row).toMatch(/timing|laadtijd|temps de chargement/i);
    });

    test(`${locale}: keeps the same section ids as the previous version`, () => {
      expect(sectionIds(read(CURRENT, locale))).toEqual(sectionIds(read("2026-09-21", "en")));
    });
  }

  for (const locale of LEGAL_LOCALES) {
    test(`${locale}: says the consent choice is also recorded server-side, without an IP address`, () => {
      const row = read(CURRENT, locale).split("\n").find((l) => l.includes("`ob_cookie_consent`"))!;
      expect(row).toMatch(/servers|servers\b|serveurs/i);
      expect(row).toContain("IP");
    });

    test(`${locale}: states how long consent records are kept`, () => {
      const row = read(CURRENT, locale)
        .split("\n")
        .find((l) => /^\| (Consent records|Toestemmingsregistraties|Preuves de consentement) \|/.test(l));
      expect(row).toBeDefined();
      expect(row).toMatch(/\| 5 (years|jaar|ans) \|/);
    });

    test(`${locale}: keeps account data until the account is deleted`, () => {
      const row = read(CURRENT, locale)
        .split("\n")
        .find((l) => /^\| (Account data|Accountgegevens|Données de compte) \|/.test(l))!;
      // No inactive-account purge exists.
      expect(row).not.toMatch(/last login|laatste login|dernière connexion/);
      expect(row).toMatch(/delete your account|uw account verwijdert|suppression de votre compte/);
    });

    test(`${locale}: support is by email, with no AI answering first`, () => {
      const source = read(CURRENT, locale);
      expect(source).not.toMatch(/answers first|antwoordt eerst|répond en premier/);
      expect(source).toMatch(/ask for a person|om een medewerker vragen|parler à une personne/);
    });

    test(`${locale}: sets the same minimum age as the Terms (18)`, () => {
      const source = read(CURRENT, locale);
      expect(source).toMatch(/under 18|onder de 18 jaar|moins de 18 ans/);
      expect(source).not.toMatch(/under 16|onder de 16|moins de 16/);
    });

    test(`${locale}: no longer tells visitors to clear storage to change their mind`, () => {
      expect(read(CURRENT, locale)).not.toMatch(/Clear this site's storage|Wis de opslag|Effacez les données de stockage/);
    });

    // Local storage the guest site uses: apps/web/lib/search/recent-searches.ts,
    // apps/web/lib/nav-hint.ts and app/p/[hotel_slug]/_components/use-room-likes.tsx.
    test(`${locale}: lists every cookie and local storage item the site sets`, () => {
      const source = read(CURRENT, locale);
      for (const name of ["ob_recent_searches", "ob_nav_hint", "ob:pending-room-like", "ob_backdrop", LAST_SIGN_IN_COOKIE]) {
        expect(source).toContain(`\`${name}\``);
      }
    });

    test(`${locale}: the backdrop cookie is listed as functional, set without consent, for 1 year`, () => {
      // packages/images/src/react.tsx: Max-Age one year, holds only the photo's id.
      const row = read(CURRENT, locale).split("\n").find((l) => l.includes("`ob_backdrop`"))!;
      expect(row).toMatch(/^\| (Functional|Functioneel|Fonctionnel) \|/);
      expect(row).toMatch(/\| 1 (year|jaar|an) \| (No|Nee|Non) \|$/);
    });

    test(`${locale}: the last sign-in cookie is listed as functional, set without consent, for as long as it lasts`, () => {
      expect(LAST_SIGN_IN_DAYS).toBe(365);
      const row = read(CURRENT, locale).split("\n").find((l) => l.includes(`\`${LAST_SIGN_IN_COOKIE}\``))!;
      expect(row).toMatch(/^\| (Functional|Functioneel|Fonctionnel) \|/);
      expect(row).toMatch(/\| 1 (year|jaar|an) \| (No|Nee|Non) \|$/);
    });

    // email_suppressions (0081): deleteGuestAccount removes the guest's row, and
    // Lettermint's webhook the rest.
    test(`${locale}: says we note addresses we can't email, unreadable, until they work again or the account goes`, () => {
      const source = read(CURRENT, locale);
      const row = source.split("\n").find((l) => /^\| (Addresses we can't email|Adressen die wij niet kunnen e-mailen|Adresses auxquelles nous ne pouvons pas écrire)/.test(l))!;
      expect(row).toMatch(/can receive email again, or until you delete your account|weer e-mail kunnen ontvangen, of tot u uw account verwijdert|de nouveau recevoir des e-mails, ou jusqu'à la suppression de votre compte/);
      expect(source).toMatch(/store the address scrambled, not readable|bewaren het adres onleesbaar|conservons l'adresse sous forme de code illisible/);
      expect(source).toMatch(/Lettermint keeps its own record, also after you delete your account|Lettermint houdt een eigen registratie bij, ook nadat u uw account heeft verwijderd|Lettermint conserve son propre enregistrement, même après la suppression de votre compte/);
    });

    test(`${locale}: nothing but the hosting changed from 2026-12-27`, () => {
      const before = read("2026-12-27", locale).split("\n");
      const now = read(CURRENT, locale).split("\n");
      expect(now).toHaveLength(before.length);
      // The provider's row, where secrets are kept, and who hosts.
      expect(now.filter((line, i) => line !== before[i])).toHaveLength(3);
    });

    test(`${locale}: nothing but the addresses we can't email changed from 2026-12-23 to 2026-12-27`, () => {
      const before = read("2026-12-23", locale).split("\n");
      const now = read("2026-12-27", locale).split("\n");
      const added = now.filter((l) => l !== "" && !before.includes(l));
      const removed = before.filter((l) => !now.includes(l));
      // The paragraph, its legal basis (rewritten in place) and the retention row.
      expect(added).toHaveLength(3);
      expect(removed).toHaveLength(1);
      expect(removed[0]).toStartWith("<Meta basis=");
    });

    test(`${locale}: nothing but the last sign-in cookie changed from 2026-12-21 to 2026-12-23`, () => {
      const rest = read("2026-12-23", locale).split("\n").filter((l) => !l.includes(`\`${LAST_SIGN_IN_COOKIE}\``));
      expect(rest).toEqual(read("2026-12-21", locale).split("\n"));
    });

    test(`${locale}: states how many recent searches are kept, for how long, and only with consent`, () => {
      const row = read(CURRENT, locale).split("\n").find((l) => l.includes("`ob_recent_searches`"))!;
      expect(row).toMatch(new RegExp(`\\b${MAX_RECENT_SEARCHES}\\b`));
      expect(row).toMatch(new RegExp(`\\| ${RECENT_SEARCH_DAYS} (days|dagen|jours) \\|`));
      expect(row).toMatch(/\| (Yes|Ja|Oui), (EU\/EEA|EU\/EER|UE\/EEE) \|$/);
    });

    test(`${locale}: names the banner's buttons and says what each does to recent searches`, () => {
      const source = read(CURRENT, locale);
      const choice = (label: string) => source.split("\n").find((l) => l.includes(`<Choice label="${label}">`))!;
      // The banner is in English only, so every language names its English buttons.
      const { accept, decline } = CONSENT_SITES.guest.buttons;
      expect(choice(accept)).toMatch(new RegExp(`\\b${MAX_RECENT_SEARCHES}\\b`));
      expect(choice(decline)).toMatch(/search|zoekopdracht|recherche/);
    });
  }

  test("superseded versions stay registered and readable", () => {
    const doc = getDocument("privacy")!;
    expect(getVersion(doc, "2026-10-02")).toBeDefined();
    expect(read("2026-10-02", "en")).toContain("**Scaleway**");
  });

  test("fr: the guest's answer is a « réponse », never an undefined « réaction »", () => {
    expect(read(CURRENT, "fr")).not.toMatch(/réaction/i);
  });

  test("the previous version's files are untouched", () => {
    expect(read("2026-12-12", "en")).not.toContain("ob_recent_searches");
    expect(read("2026-09-21", "en")).toContain("**Google Cloud**");
    expect(read("2026-11-15", "en")).toContain("No tracking pixels.");
    expect(read("2026-11-16", "en")).toContain("Our AI assistant answers first.");
    expect(read("2026-11-23", "en")).toContain(
      "Reviews that contain contact details or links are held until our team has checked them.",
    );
  });
});

// Review moderation (2026-11-27). Mistral's terms as Wouter confirmed them from
// its Data Processing Addendum: EEA hosting, SCCs for sub-processors outside the
// EU, kept for the contract and deleted within 30 days after it, no training.
// Our side: packages/db/src/reviews/{reports,moderation}.ts and
// apps/web/lib/reviews/report-actions.ts.
const MODERATION: Record<(typeof LEGAL_LOCALES)[number], {
  purpose: string;
  region: string;
  dpa: RegExp;
  training: RegExp;
  retention30: RegExp;
  onlyText: RegExp;
  reportsRow: string;
  textsRow: string;
  months: string;
  afterDecision: string;
  afterMade: string;
  deadline: string;
  reporterAccount: RegExp;
  reporterEmail: RegExp;
  ipNotSaved: RegExp;
  hostReports: RegExp;
  unpinpointed: RegExp;
  reporterDeleted: RegExp;
  personRemoves: RegExp;
  stale: RegExp;
  sccOutside: RegExp;
}> = {
  en: {
    purpose: "checking reviews and replies",
    region: "| EEA |",
    dpa: /processor, under its Data Processing Addendum/,
    training: /doesn't use what we send it to train its models/,
    retention30: /for as long as our contract with it runs and deletes it within 30 days after that ends/,
    onlyText: /no score, name, property or booking/,
    reportsRow: "Reports about reviews",
    textsRow: "Original text of a removed review or answer, or of one published with parts replaced",
    months: "months",
    afterDecision: "after the decision",
    afterMade: "after it was made",
    deadline: `If nobody has decided within ${MODERATION_DEADLINE_HOURS} hours`,
    reporterAccount: /If you're signed in, we also keep your account and its email address with the report/,
    reporterEmail: /If you're not signed in, you can leave an email address for the same purpose/,
    ipNotSaved: /When you report from the property's page, signed in or not, Cloudflare checks that the form is sent by a person, and that check receives your IP address\. We also use your IP address to limit how many reports can be sent from it\. It isn't saved with the report\./,
    reporterDeleted: /After you delete your account, your reports stay without your account, name or email address, and we no longer email you the outcome/,
    hostReports: /Properties report from their dashboard, which uses neither: their reports are limited per account\./,
    unpinpointed: /If we can't tell which words broke a rule, it waits for a person instead of being published automatically\./,
    personRemoves: /Only a person can remove a review or an answer/,
    stale: /contain contact details or links are held/,
    sccOutside: /sub-processors are outside the EEA, Standard Contractual Clauses apply/,
  },
  nl: {
    purpose: "beoordelingen en reacties controleren",
    region: "| EER |",
    dpa: /verwerker, onder zijn verwerkersovereenkomst \(Data Processing Addendum\)/,
    training: /niet om zijn modellen te trainen/,
    retention30: /zolang ons contract met Mistral loopt en verwijdert ze binnen 30 dagen nadat het is beëindigd/,
    onlyText: /zonder cijfer, naam, accommodatie of boeking/,
    reportsRow: "Meldingen over beoordelingen",
    textsRow: "Oorspronkelijke tekst van een verwijderde beoordeling of een verwijderd antwoord, of van een tekst die met vervangen delen is gepubliceerd",
    months: "maanden",
    afterDecision: "na het besluit",
    afterMade: "nadat ze is gedaan",
    deadline: `Heeft niemand binnen ${MODERATION_DEADLINE_HOURS} uur besloten`,
    reporterAccount: /Bent u ingelogd, dan bewaren wij ook uw account en het e-mailadres ervan bij de melding/,
    reporterEmail: /Bent u niet ingelogd, dan kunt u daarvoor een e-mailadres achterlaten/,
    ipNotSaved: /Meldt u vanaf de pagina van de accommodatie, ingelogd of niet, dan controleert Cloudflare dat het formulier door een mens wordt verstuurd, en die controle ontvangt uw IP-adres\. Wij gebruiken uw IP-adres ook om te beperken hoeveel meldingen ervandaan kunnen worden verstuurd\. Het wordt niet bij de melding opgeslagen\./,
    reporterDeleted: /Na het verwijderen van uw account blijven uw meldingen bewaard zonder uw account, naam of e-mailadres, en mailen wij u de uitkomst niet meer/,
    hostReports: /Accommodaties melden vanuit hun dashboard, waar geen van beide gebeurt: hun meldingen zijn per account beperkt\./,
    unpinpointed: /Kunnen wij niet aanwijzen welke woorden een regel overtreden, dan wacht de tekst op een medewerker in plaats van automatisch te worden gepubliceerd\./,
    personRemoves: /Alleen een medewerker kan een beoordeling of een antwoord verwijderen/,
    stale: /met contactgegevens of links houden wij vast/,
    sccOutside: /subverwerkers van Mistral buiten de EER zitten, gelden standaardcontractbepalingen/,
  },
  fr: {
    purpose: "vérification des avis et des réponses",
    region: "| EEE |",
    dpa: /sous-traitant, dans le cadre de son avenant relatif au traitement des données \(Data Processing Addendum\)/,
    training: /n'utilise pas ce que nous lui envoyons pour entraîner ses modèles/,
    retention30: /pendant toute la durée de notre contrat avec Mistral et les supprime dans les 30 jours suivant sa fin/,
    onlyText: /sans note, nom, établissement ni réservation/,
    reportsRow: "Signalements d'avis",
    textsRow: "Texte d'origine d'un avis ou d'une réponse supprimés, ou publiés avec des passages remplacés",
    months: "mois",
    afterDecision: "après la décision",
    afterMade: "après sa création",
    deadline: `Si personne n'a décidé dans les ${MODERATION_DEADLINE_HOURS} heures`,
    reporterAccount: /Si vous êtes connecté, nous conservons aussi votre compte et son adresse e-mail avec le signalement/,
    reporterEmail: /Si vous n'êtes pas connecté, vous pouvez laisser une adresse e-mail à cette fin/,
    ipNotSaved: /Lorsque vous signalez depuis la page de l'établissement, connecté ou non, Cloudflare vérifie que le formulaire est envoyé par une personne, et cette vérification reçoit votre adresse IP\. Nous utilisons aussi votre adresse IP pour limiter le nombre de signalements envoyés depuis celle-ci\. Elle n'est pas enregistrée avec le signalement\./,
    reporterDeleted: /Après la suppression de votre compte, vos signalements sont conservés sans votre compte, votre nom ni votre adresse e-mail, et nous ne vous envoyons plus le résultat/,
    hostReports: /Les établissements signalent depuis leur tableau de bord, qui n'utilise ni l'une ni l'autre : leurs signalements sont limités par compte\./,
    unpinpointed: /Si nous ne pouvons pas déterminer quels mots enfreignent une règle, le texte attend une personne au lieu d'être publié automatiquement\./,
    personRemoves: /Seule une personne peut supprimer un avis ou une réponse/,
    stale: /contenant des coordonnées ou des liens sont retenus/,
    sccOutside: /sous-traitants ultérieurs de Mistral se trouvent hors de l'EEE, les clauses contractuelles types s'appliquent/,
  },
};

describe("current privacy policy: review moderation", () => {
  for (const locale of LEGAL_LOCALES) {
    const m = MODERATION[locale];
    const source = () => read(CURRENT, locale);
    const row = (start: string) => source().split("\n").find((l) => l.startsWith(start));

    test(`${locale}: Mistral checks review text, in the EEA, with the text only`, () => {
      const mistral = row("| **Mistral**")!;
      expect(mistral).toContain(m.purpose);
      expect(mistral).toContain(m.region);
      expect(mistral).toMatch(m.onlyText);
    });

    test(`${locale}: Mistral's DPA, retention and no training are stated`, () => {
      expect(source()).toMatch(m.dpa);
      expect(source()).toMatch(m.training);
      expect(source()).toMatch(m.retention30);
    });

    test(`${locale}: reports and moderated texts are kept ${MODERATION_RECORD_RETENTION_MONTHS} months`, () => {
      const months = `${MODERATION_RECORD_RETENTION_MONTHS} ${m.months}`;
      const reports = row(`| ${m.reportsRow} |`);
      expect(reports).toBeDefined();
      expect(reports).toContain(`${months} ${m.afterDecision}`);
      expect(reports).toContain(`${months} ${m.afterMade}`);
      // anonymizeGuestData unlinks the reporter's account and email.
      expect(reports).toMatch(m.reporterDeleted);
      const texts = row(`| ${m.textsRow} |`);
      expect(texts).toBeDefined();
      expect(texts).toContain(`${months} ${m.afterDecision}`);
      // No other number of months is given for either.
      for (const r of [reports!, texts!]) {
        for (const n of r.matchAll(new RegExp(`(\\d+) ${m.months}`, "g"))) {
          expect(Number(n[1])).toBe(MODERATION_RECORD_RETENTION_MONTHS);
        }
      }
    });

    test(`${locale}: describes the check, the deadline and the masking`, () => {
      expect(source()).toContain(m.deadline);
      expect(source()).toContain(MASKED_TEXT);
      expect(source()).toMatch(m.personRemoves);
      expect(source()).toMatch(m.unpinpointed);
      expect(source()).toContain("/legal/review-rules");
    });

    test(`${locale}: lists what a report holds about the reporter`, () => {
      expect(source()).toMatch(m.reporterAccount);
      expect(source()).toMatch(m.reporterEmail);
      expect(source()).toMatch(m.ipNotSaved);
      // Hosts report from the dashboard: no Cloudflare check, no IP limit.
      expect(source()).toMatch(m.hostReports);
    });

    test(`${locale}: no longer says only contact details or links hold a review`, () => {
      expect(source()).not.toMatch(m.stale);
    });

    test(`${locale}: SCCs cover Mistral's sub-processors outside the EEA`, () => {
      expect(source()).toMatch(m.sccOutside);
    });
  }
});

import type { ChangeType, LegalLocale, VersionStatus } from "../types";

export const LEGAL_LOCALE_LABELS: Record<LegalLocale, string> = {
  en: "English",
  nl: "Nederlands",
  fr: "Français",
};

/**
 * BCP-47 tag per locale, which drives date formatting, `lang` and `hreflang`.
 *
 * The regional subtags are the markets these documents are written for, not
 * the languages' largest ones: Dutch and French here mean the Netherlands and
 * Belgium.
 */
export const LEGAL_LOCALE_TAGS: Record<LegalLocale, string> = {
  en: "en-GB",
  nl: "nl-NL",
  fr: "fr-BE",
};

/**
 * Flag shown beside the language code in the switcher.
 *
 * Each one follows the regional subtag above, so French is Belgian — a
 * tricolour would contradict the `fr-BE` date formatting on the same page.
 * A flag is a country, not a language, so it is decorative only: the code
 * beside it is what actually identifies the option.
 */
export const LEGAL_LOCALE_FLAGS: Record<LegalLocale, string> = {
  en: "🇬🇧",
  nl: "🇳🇱",
  fr: "🇧🇪",
};

/**
 * Chrome strings for a legal document.
 *
 * The prose has one text per locale, but the frame around it — navigation and
 * the banners — is rendered by components and so cannot be translated in the
 * document itself. A Dutch policy under an English "Last updated" heading
 * reads as half-shipped, and the draft banner in particular has to be legible
 * to exactly the reader who cannot read the authoritative English text.
 *
 * Sentences that contain a link are stored as the fragments around it rather
 * than as a template with a placeholder: the word order differs per language
 * (Dutch puts the verb last, French inflects the adjective), and fragments
 * keep that visible to whoever edits the translation.
 */
export type LegalStrings = {
  /** Back-to-home link in the header. */
  back: string;
  /** Eyebrow above the document title. */
  eyebrow: string;
  onThisPage: string;
  /** `aria-label` on the table-of-contents nav. */
  tableOfContents: string;
  /** Heading and `aria-label` on the language switcher. */
  language: string;
  lastUpdated: string;
  effective: string;
  version: string;
  draft: {
    title: string;
    before: string;
    /** How this language names the English text, which is the one that counts. */
    authoritative: string;
    after: string;
  };
  superseded: {
    title: string;
    beforeVersion: string;
    afterVersion: string;
    currentVersion: string;
    afterLink: string;
  };
  /** Link to the history of a document. */
  history: string;
  /** `{date}` is the moment from `effectiveMoment`. */
  upcoming: { title: string; text: string };
  withdrawn: { title: string; text: string };
  /** On an upcoming or withdrawn version. */
  readInForce: string;
  /** On the current text, while another version is announced. */
  next: { title: string; read: string; compare: string };
  /** A new install, before the first text is published. */
  noText: string;
  /** The link to, and the heading of, a comparison. */
  whatChanged: string;
  noDifferences: string;
  /** What stands before the first section. */
  introduction: string;
  added: string;
  removed: string;
  renumbered: string;
  status: Record<VersionStatus, string>;
  changeType: Record<ChangeType, string>;
};

export const LEGAL_STRINGS: Record<LegalLocale, LegalStrings> = {
  en: {
    back: "Back",
    eyebrow: "Legal",
    onThisPage: "On this page",
    tableOfContents: "Table of contents",
    language: "Language",
    lastUpdated: "Last updated:",
    effective: "Effective:",
    version: "Version",
    draft: {
      title: "Unreviewed translation",
      before:
        "This translation has not been through legal review and is not the authoritative version. The ",
      authoritative: "English version",
      after: " governs.",
    },
    superseded: {
      title: "Superseded version",
      beforeVersion: "You are reading version ",
      afterVersion:
        ", kept available because it governs anything agreed while it was in force. The ",
      currentVersion: "current version",
      afterLink: " applies to everything else.",
    },
    history: "All versions",
    upcoming: { title: "Not in force yet", text: "Takes effect on {date}." },
    withdrawn: { title: "Withdrawn", text: "This version never took effect." },
    readInForce: "Read the version in force",
    next: { title: "New version from {date}", read: "Read it", compare: "See what changes" },
    noText: "No text has been published yet.",
    whatChanged: "What changed",
    noDifferences: "No differences",
    introduction: "Introduction",
    added: "Added",
    removed: "Removed",
    renumbered: "Renumbered",
    status: { upcoming: "Not in force yet", in_force: "In force", replaced: "Replaced", withdrawn: "Withdrawn" },
    changeType: { material: "Material", editorial: "Editorial", urgent: "Urgent" },
  },

  nl: {
    back: "Terug",
    eyebrow: "Juridisch",
    onThisPage: "Op deze pagina",
    tableOfContents: "Inhoudsopgave",
    language: "Taal",
    lastUpdated: "Laatst bijgewerkt:",
    effective: "Van kracht:",
    version: "Versie",
    draft: {
      title: "Niet-gecontroleerde vertaling",
      before:
        "Deze vertaling is niet juridisch getoetst en is niet de authentieke versie. De ",
      authoritative: "Engelse versie",
      after: " is leidend.",
    },
    superseded: {
      title: "Vervallen versie",
      beforeVersion: "U leest versie ",
      afterVersion:
        ", die beschikbaar blijft omdat zij geldt voor alles wat is overeengekomen toen zij van kracht was. De ",
      currentVersion: "huidige versie",
      afterLink: " geldt voor al het overige.",
    },
    history: "Alle versies",
    upcoming: { title: "Nog niet van kracht", text: "Gaat in op {date}." },
    withdrawn: { title: "Ingetrokken", text: "Deze versie is nooit ingegaan." },
    readInForce: "Lees de geldende versie",
    next: { title: "Nieuwe versie vanaf {date}", read: "Lees de nieuwe versie", compare: "Bekijk wat er verandert" },
    noText: "Er is nog geen tekst gepubliceerd.",
    whatChanged: "Wat er is veranderd",
    noDifferences: "Geen verschillen",
    introduction: "Inleiding",
    added: "Toegevoegd",
    removed: "Verwijderd",
    renumbered: "Hernummerd",
    status: { upcoming: "Nog niet van kracht", in_force: "Van kracht", replaced: "Vervangen", withdrawn: "Ingetrokken" },
    changeType: { material: "Inhoudelijk", editorial: "Redactioneel", urgent: "Spoed" },
  },

  fr: {
    back: "Retour",
    eyebrow: "Mentions légales",
    onThisPage: "Sur cette page",
    tableOfContents: "Table des matières",
    language: "Langue",
    lastUpdated: "Dernière mise à jour :",
    effective: "En vigueur :",
    version: "Version",
    draft: {
      title: "Traduction non relue",
      before:
        "Cette traduction n'a pas fait l'objet d'une relecture juridique et ne fait pas foi. La ",
      authoritative: "version anglaise",
      after: " prévaut.",
    },
    superseded: {
      title: "Version remplacée",
      beforeVersion: "Vous lisez la version ",
      afterVersion:
        ", conservée car elle régit tout ce qui a été convenu pendant qu'elle était en vigueur. La ",
      currentVersion: "version actuelle",
      afterLink: " s'applique à tout le reste.",
    },
    history: "Toutes les versions",
    upcoming: { title: "Pas encore en vigueur", text: "Entre en vigueur le {date}." },
    withdrawn: { title: "Retirée", text: "Cette version n'est jamais entrée en vigueur." },
    readInForce: "Lire la version en vigueur",
    next: { title: "Nouvelle version à partir du {date}", read: "Lire la nouvelle version", compare: "Voir les changements" },
    noText: "Aucun texte n'a encore été publié.",
    whatChanged: "Ce qui a changé",
    noDifferences: "Aucune différence",
    introduction: "Introduction",
    added: "Ajouté",
    removed: "Supprimé",
    renumbered: "Renuméroté",
    status: { upcoming: "Pas encore en vigueur", in_force: "En vigueur", replaced: "Remplacée", withdrawn: "Retirée" },
    changeType: { material: "Importante", editorial: "Rédactionnelle", urgent: "Urgente" },
  },
};

/** "1 March 2027, 00:00 (Amsterdam)": the exact moment a version takes effect. */
export function effectiveMoment(at: Date, locale: LegalLocale): string {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(LEGAL_LOCALE_TAGS[locale], { ...options, timeZone: "Europe/Amsterdam" }).format(at);
  const day = format({ year: "numeric", month: "long", day: "numeric" });
  return `${day}, ${format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} (Amsterdam)`;
}

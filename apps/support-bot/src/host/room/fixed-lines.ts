import type { HandoffLanguage } from "../../handoff-message";
import { dateSpan } from "../fact-lines";

/** What code answers itself, so no model can turn "I can't find it" into a guess. */
type Lines = {
  needReference: string;
  notFound: string;
  whichOf: (bookings: string) => string;
  partOfBooking: string;
  /** Above the calculated lines when they go out without a text by Roy. */
  opening: (booking: string) => string;
  buttonRole: string;
};

const LINES: Record<HandoffLanguage, Lines> = {
  en: {
    needReference: "Which booking is it about? Send me the reference shown on it, like OB-B7B0-2A1C.",
    notFound: "I can't find that booking. Can you check the reference shown on it? It looks like OB-B7B0-2A1C.",
    whichOf: (b) => `More than one booking matches: ${b}. Which one do you mean?`,
    partOfBooking: "The app records this for the whole booking, so I can't give an amount for only some of the rooms or guests.",
    opening: (b) => `For booking ${b}:`,
    buttonRole: "If you don't see a button, your role may not allow it.",
  },
  nl: {
    needReference: "Over welke boeking gaat het? Stuur me het boekingsnummer dat erbij staat, zoals OB-B7B0-2A1C.",
    notFound: "Ik kan die boeking niet vinden. Kun je het boekingsnummer nakijken? Het ziet eruit als OB-B7B0-2A1C.",
    whichOf: (b) => `Er past meer dan één boeking: ${b}. Welke bedoel je?`,
    partOfBooking: "De app legt dit vast voor de hele boeking, dus ik kan geen bedrag geven voor maar een deel van de kamers of gasten.",
    opening: (b) => `Voor boeking ${b}:`,
    buttonRole: "Zie je een knop niet? Dan staat jouw rol die misschien niet toe.",
  },
  de: {
    needReference: "Um welche Buchung geht es? Schicken Sie mir die Buchungsnummer, die dort steht, zum Beispiel OB-B7B0-2A1C.",
    notFound: "Ich kann diese Buchung nicht finden. Können Sie die Buchungsnummer prüfen? Sie sieht aus wie OB-B7B0-2A1C.",
    whichOf: (b) => `Mehrere Buchungen passen: ${b}. Welche meinen Sie?`,
    partOfBooking: "Die App erfasst das für die ganze Buchung. Einen Betrag für nur einen Teil der Zimmer oder Gäste kann ich deshalb nicht nennen.",
    opening: (b) => `Für die Buchung ${b}:`,
    buttonRole: "Wenn Sie eine Schaltfläche nicht sehen, lässt Ihre Rolle sie vielleicht nicht zu.",
  },
  fr: {
    needReference: "De quelle réservation s'agit-il ? Envoyez-moi la référence qui y figure, par exemple OB-B7B0-2A1C.",
    notFound: "Je ne trouve pas cette réservation. Pouvez-vous vérifier la référence qui y figure ? Elle ressemble à OB-B7B0-2A1C.",
    whichOf: (b) => `Plusieurs réservations correspondent : ${b}. De laquelle parlez-vous ?`,
    partOfBooking: "L'application enregistre cela pour toute la réservation. Je ne peux donc pas donner de montant pour une partie seulement des chambres ou des clients.",
    opening: (b) => `Pour la réservation ${b} :`,
    buttonRole: "Si vous ne voyez pas un bouton, votre rôle ne le permet peut-être pas.",
  },
};

export const fixedLines = (language: HandoffLanguage) => LINES[language];

/** "OB-B7B0-2A1C (14 December), …": by arrival, never by the name a guest typed. */
export function bookingList(bookings: { booking_reference: string; check_in_date: string }[], language: HandoffLanguage): string {
  return bookings.map((b) => `${b.booking_reference} (${dateSpan([b.check_in_date], language)})`).join(", ");
}

/** The language the fixed lines are written in: English when we don't have the host's. */
export function lineLanguage(language: string): HandoffLanguage {
  const code = language.trim().toLowerCase().slice(0, 2);
  return Object.hasOwn(LINES, code) ? (code as HandoffLanguage) : "en";
}

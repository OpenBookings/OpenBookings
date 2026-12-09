/**
 * The public message a guest sees when the bot hands their conversation to a
 * person. Without it the hand-off is silent: Chatwoot only gets a private note
 * and a status change, and a guest in the website widget sees neither, so it
 * looks as if the bot simply stopped answering.
 *
 * Fixed text, never model-written: a hand-off happens exactly when the model
 * is unsure, failed, or the rules took over, and nothing said here may promise
 * an outcome (a refund, a change, a reply time). It also has to work when the
 * model was never called (the dispute pre-check) or is down.
 *
 * Host tickets don't get it: they get a hand-off line with a fixed reason
 * code instead (@openbookings/support/handoff-reason), which the support
 * panel draws as "Roy passed this on" with the reason under it.
 */

export type HandoffLanguage = "en" | "nl" | "de" | "fr";

export const HANDOFF_MESSAGES: Record<HandoffLanguage, string> = {
  en: "I've passed your question to a colleague from our support team. They'll reply here in this conversation, so you don't need to send it again.",
  nl: "Ik heb je vraag doorgezet naar een collega van ons supportteam. Die reageert hier in dit gesprek, dus je hoeft hem niet opnieuw te sturen.",
  de: "Ich habe Ihre Frage an unser Support-Team weitergegeben. Die Antwort kommt hier in diesem Chat, Sie müssen die Frage also nicht noch einmal senden.",
  fr: "J'ai transmis votre question à un membre de notre équipe d'assistance. Vous recevrez la réponse ici, dans cette conversation : inutile de la renvoyer.",
};

/**
 * Short, frequent words that tell the four languages apart. Only words that
 * are not also common in one of the other three (no "de", "die", "en", "an").
 */
const MARKERS: Record<Exclude<HandoffLanguage, "en">, string[]> = {
  nl: ["ik", "het", "een", "niet", "mijn", "wij", "jullie", "graag", "boeking", "kan", "wil", "dat", "voor", "naar", "geen", "hoe", "wanneer", "bedankt", "terug"],
  de: ["ich", "nicht", "mein", "meine", "und", "ist", "das", "ein", "eine", "bitte", "buchung", "danke", "wann", "kann", "wie", "zimmer", "habe", "zur"],
  fr: ["je", "le", "la", "les", "est", "pas", "mon", "ma", "mes", "une", "vous", "nous", "réservation", "reservation", "merci", "pour", "avec", "chambre", "bonjour", "quand"],
};
const EN_MARKERS = ["i", "the", "my", "is", "not", "and", "please", "booking", "can", "when", "how", "room", "thanks", "hello", "with", "for"];

/**
 * Best guess at the guest's language from their own messages, newest first.
 * English unless another language clearly scores higher: a wrong guess costs a
 * message in English, which every guest of an EU marketplace can be shown.
 */
export function detectLanguage(texts: string[]): HandoffLanguage {
  const words = texts
    .join(" ")
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  const score = (markers: string[]) => words.filter((w) => markers.includes(w)).length;
  let best: HandoffLanguage = "en";
  let bestScore = score(EN_MARKERS);
  for (const lang of ["nl", "de", "fr"] as const) {
    const s = score(MARKERS[lang]);
    if (s > bestScore) {
      best = lang;
      bestScore = s;
    }
  }
  return best;
}

export function handoffMessage(guestTexts: string[]): string {
  return HANDOFF_MESSAGES[detectLanguage(guestTexts)];
}

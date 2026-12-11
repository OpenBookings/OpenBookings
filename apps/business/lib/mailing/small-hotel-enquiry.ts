import { z } from "zod";
import { escapeHtml, getEmailClient, sender } from "@openbookings/mailing";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";

/** Where enquiries from hotels below the room minimum go (P11). */
export const SUPPORT_ADDRESS = "support@openbookings.co";

/** The "Tell us about your hotel" form on the hotel step. */
export const smallHotelEnquirySchema = z.object({
  rooms: z.number().int().min(1).max(2000),
  city: z.string().trim().min(1, "City is required").max(120),
  message: z.string().trim().max(2000).default(""),
});
export type SmallHotelEnquiry = z.infer<typeof smallHotelEnquirySchema>;

/**
 * The internal email to support: who asked, the hotel's size and city, and
 * their note. Pure; everything the host typed is escaped. Support replies to
 * the host directly (reply-to is the host's address).
 */
export function renderSmallHotelEnquiry(
  enquiry: SmallHotelEnquiry,
  host: { name: string; email: string; legalName?: string | null },
): { subject: string; html: string; text: string } {
  const subject = `Small hotel enquiry: ${enquiry.rooms} rooms in ${enquiry.city}`;
  const rows: [string, string][] = [
    ["From", `${host.name} <${host.email}>`],
    ...(host.legalName ? [["Company", host.legalName] as [string, string]] : []),
    ["Rooms", String(enquiry.rooms)],
    ["City", enquiry.city],
    ["Minimum", `${MIN_HOTEL_ROOMS} rooms`],
  ];
  const html = `<p>A hotel below the room minimum asked to join OpenBookings. Reply to this email to answer them.</p>
<table>${rows.map(([k, v]) => `<tr><th align="left">${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join("")}</table>
<p>${enquiry.message ? escapeHtml(enquiry.message).replace(/\n/g, "<br>") : "<em>No message.</em>"}</p>`;
  const text = [...rows.map(([k, v]) => `${k}: ${v}`), "", enquiry.message || "(no message)"].join("\n");
  return { subject, html, text };
}

export async function sendSmallHotelEnquiryEmail(
  enquiry: SmallHotelEnquiry,
  host: { name: string; email: string; legalName?: string | null },
  getClient: typeof getEmailClient = getEmailClient,
): Promise<void> {
  const { subject, html, text } = renderSmallHotelEnquiry(enquiry, host);
  await getClient()
    .from(sender("noreply"))
    .to(SUPPORT_ADDRESS)
    .replyTo(host.email)
    .subject(subject)
    .html(html)
    .text(text)
    .send();
}

import { describe, expect, test } from "bun:test";
import { renderSmallHotelEnquiry, smallHotelEnquirySchema } from "./small-hotel-enquiry";

const host = { name: "Gina <b>M</b>", email: "gina@example.test", legalName: "Tiny & Co" };

describe("renderSmallHotelEnquiry", () => {
  test("names the size and city, and escapes what the host typed", () => {
    const { subject, html, text } = renderSmallHotelEnquiry(
      { rooms: 8, city: "Delft", message: "We are <small>\nbut lovely" },
      host,
    );
    expect(subject).toBe("Small hotel enquiry: 8 rooms in Delft");
    expect(html).toContain("Gina &lt;b&gt;M&lt;/b&gt; &lt;gina@example.test&gt;");
    expect(html).toContain("Tiny &amp; Co");
    expect(html).toContain("We are &lt;small&gt;<br>but lovely");
    expect(html).not.toContain("<small>");
    expect(text).toContain("Rooms: 8");
  });

  test("the form needs rooms and a city; the note is optional", () => {
    expect(smallHotelEnquirySchema.safeParse({ rooms: 8, city: "Delft" }).success).toBe(true);
    expect(smallHotelEnquirySchema.safeParse({ rooms: 0, city: "Delft" }).success).toBe(false);
    expect(smallHotelEnquirySchema.safeParse({ rooms: 8, city: " " }).success).toBe(false);
    expect(smallHotelEnquirySchema.safeParse({ rooms: 8, city: "Delft", message: "x".repeat(2001) }).success).toBe(false);
  });
});

import { describe, expect, test } from "bun:test";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import {
  openSmallHotelEnquiry,
  renderSmallHotelEnquiry,
  smallHotelEnquirySchema,
  type SmallHotelEnquiryDeps,
} from "./small-hotel-enquiry";

const host = { userId: "user-1", name: "Gina M", email: "gina@example.test" };
const enquiry = { rooms: 8, city: "Delft", message: "We are small\nbut lovely" };
const hotel = { hotelName: "Huis Klein", country: "NL", legalName: "Tiny & Co B.V." };

/** Fake Chatwoot and database, recording every call in order. */
function fakes(overrides: Partial<SmallHotelEnquiryDeps> = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const deps: SmallHotelEnquiryDeps = {
    contact: async () => {
      calls.push(["contact"]);
      return { source_id: "src-1" };
    },
    createConversation: async (sourceId, attributes) => {
      calls.push(["createConversation", sourceId, attributes]);
      return { id: 501, status: "pending" };
    },
    setConversationStatus: async (id, status) => {
      calls.push(["status", id, status]);
    },
    createMessage: async (sourceId, id, message) => {
      calls.push(["message", sourceId, id, message.content]);
    },
    handOffToHuman: async (id, note, reason) => {
      calls.push(["handoff", id, note, reason]);
    },
    resolveConversation: async (sourceId, id) => {
      calls.push(["resolve", sourceId, id]);
    },
    saveTicket: async (row) => {
      calls.push(["saveTicket", row]);
    },
    ...overrides,
  };
  return { deps, calls, kinds: () => calls.map((c) => c[0]) };
}

describe("renderSmallHotelEnquiry", () => {
  test("the host's message names the hotel, its size and place, who asked and their note", () => {
    const { title, message } = renderSmallHotelEnquiry(enquiry, { ...host, ...hotel });
    expect(title).toBe("Small hotel enquiry: 8 rooms in Delft");
    expect(message).toContain("Hotel: Huis Klein");
    expect(message).toContain(`Rooms: 8 (the minimum is ${MIN_HOTEL_ROOMS})`);
    expect(message).toContain("City: Delft, Netherlands");
    expect(message).toContain("Name: Gina M");
    expect(message).toContain("Email: gina@example.test");
    expect(message).toContain("Company: Tiny & Co B.V.");
    expect(message.endsWith("We are small\nbut lovely")).toBe(true);
  });

  test("what isn't known yet is left out, not shown empty", () => {
    const { message } = renderSmallHotelEnquiry({ rooms: 8, city: "Delft", message: "" }, host);
    expect(message).not.toContain("Hotel:");
    expect(message).not.toContain("Company:");
    expect(message).toContain("City: Delft\n");
    expect(message).toContain("(No message.)");
  });

  test("the form needs rooms and a city; the note is optional", () => {
    expect(smallHotelEnquirySchema.safeParse({ rooms: 8, city: "Delft" }).success).toBe(true);
    expect(smallHotelEnquirySchema.safeParse({ rooms: 0, city: "Delft" }).success).toBe(false);
    expect(smallHotelEnquirySchema.safeParse({ rooms: 8, city: " " }).success).toBe(false);
    expect(smallHotelEnquirySchema.safeParse({ rooms: 8, city: "Delft", message: "x".repeat(2001) }).success).toBe(false);
  });
});

describe("openSmallHotelEnquiry", () => {
  test("the conversation is with a person before the host's message is in it, so Roy never answers", async () => {
    const { deps, calls, kinds } = fakes();
    await openSmallHotelEnquiry({ enquiry, host: { ...host, ...hotel }, orgId: null }, deps);

    expect(kinds()).toEqual(["contact", "createConversation", "status", "message", "handoff"]);
    expect(calls[2]).toEqual(["status", 501, "open"]);
    const handoff = calls[4]!;
    expect(handoff[1]).toBe(501);
    expect(handoff[3]).toBe("small_hotel_enquiry");
  });

  test("without an organisation: no ticket row, and the team is told to answer by email", async () => {
    const { deps, calls, kinds } = fakes();
    await openSmallHotelEnquiry({ enquiry, host, orgId: null }, deps);

    expect(kinds()).not.toContain("saveTicket");
    const attributes = calls[1]![2] as Record<string, string>;
    expect(attributes).toEqual({ category: "other", source: "small_hotel_enquiry" });
    const note = calls.find((c) => c[0] === "handoff")![2] as string;
    expect(note).toContain("no organisation yet");
    expect(note).toContain("gina@example.test");
  });

  test("with an organisation: the ticket is the org's, so the host sees it in the support panel", async () => {
    const { deps, calls } = fakes();
    await openSmallHotelEnquiry({ enquiry, host, orgId: "org-1" }, deps);

    const attributes = calls[1]![2] as Record<string, string>;
    expect(attributes.org_id).toBe("org-1");
    const row = calls.find((c) => c[0] === "saveTicket")![1] as Record<string, unknown>;
    expect(row).toMatchObject({
      organizationId: "org-1",
      openedByUserId: "user-1",
      conversationId: 501,
      category: "other",
      title: "Small hotel enquiry: 8 rooms in Delft",
      status: "open",
    });
    const note = calls.find((c) => c[0] === "handoff")![2] as string;
    expect(note).toContain("OpenBookings Business");
  });

  test("if the conversation can't be handed to a person, the host's message is never posted", async () => {
    const { deps, kinds } = fakes({
      setConversationStatus: async () => {
        throw new Error("Chatwoot 502");
      },
    });
    await expect(openSmallHotelEnquiry({ enquiry, host, orgId: null }, deps)).rejects.toThrow();
    expect(kinds()).not.toContain("message");
    expect(kinds()).toContain("resolve");
  });

  test("a failed message closes the empty conversation", async () => {
    const { deps, kinds } = fakes({
      createMessage: async () => {
        throw new Error("Chatwoot 502");
      },
    });
    await expect(openSmallHotelEnquiry({ enquiry, host, orgId: "org-1" }, deps)).rejects.toThrow();
    expect(kinds()).toContain("resolve");
    expect(kinds()).not.toContain("saveTicket");
  });

  test("a failed note or ticket row doesn't lose the enquiry: it is already with a person", async () => {
    const { deps, kinds } = fakes({
      handOffToHuman: async () => {
        throw new Error("Chatwoot 502");
      },
      saveTicket: async () => {
        throw new Error("db down");
      },
    });
    await openSmallHotelEnquiry({ enquiry, host, orgId: "org-1" }, deps);
    expect(kinds()).toEqual(["contact", "createConversation", "status", "message"]);
  });
});

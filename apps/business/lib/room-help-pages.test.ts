/**
 * The help pages on rooms and room photos state limits this app enforces. Checked from here,
 * not in apps/docs/lib/claims.test.ts: the docs image is built without this app's files.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LIMITS, MAX_FEATURED_AMENITIES } from "@/app/(dashboard)/dashboard/listings/rooms/_lib/constants";
import { ALLOWED_TYPES, MAX_UPLOAD_BYTES } from "@/lib/upload-policy";

const page = (name: string) =>
  readFileSync(join(import.meta.dir, "../../docs/content/docs/business/rooms-and-property", `${name}.mdx`), "utf8");

test("the room types page states what a room type needs", () => {
  const rooms = page("room-types-and-rooms");
  expect(rooms).toContain(`a description of ${LIMITS.roomDescription.min} to ${LIMITS.roomDescription.max} characters`);
  expect(rooms).toContain(`**Photos**: at least ${LIMITS.minPhotos}, each with alt text`);
  expect(rooms).toContain(`Star up to ${MAX_FEATURED_AMENITIES} to show them on the room card`);
});

test("the photos page states how many photos a room type needs and which files it takes", () => {
  const photos = page("photos");
  expect(photos).toContain(`A room type needs at least ${LIMITS.minPhotos} photos`);
  expect([...ALLOWED_TYPES].sort()).toEqual(["image/jpeg", "image/png", "image/webp"]);
  expect(photos).toContain(`JPEG, PNG or WebP, up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB each`);
});

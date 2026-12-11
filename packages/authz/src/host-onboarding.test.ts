import { describe, expect, test } from "bun:test";
import { HOST_PRIVACY_PATH as PRIVACY_NOTICE_PATH } from "./host-privacy";
import { HOST_PRIVACY_PATH, MIN_HOTEL_ROOMS, MIN_LISTING_PHOTOS, SIGN_REQUEST_TTL_DAYS } from "./host-onboarding";

describe("host onboarding constants", () => {
  test("hotels need 20 rooms or more", () => {
    expect(MIN_HOTEL_ROOMS).toBe(20);
  });

  test("a hotel goes live with 5 photos or more", () => {
    expect(MIN_LISTING_PHOTOS).toBe(5);
  });

  test("a request to sign the Host Agreement lasts 14 days", () => {
    expect(SIGN_REQUEST_TTL_DAYS).toBe(14);
  });

  test("the privacy link is the public Privacy notice for hosts", () => {
    expect(HOST_PRIVACY_PATH).toBe("/legal/host-privacy");
    expect(HOST_PRIVACY_PATH).toBe(PRIVACY_NOTICE_PATH);
  });
});

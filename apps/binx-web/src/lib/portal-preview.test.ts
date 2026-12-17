import { describe, expect, it } from "vitest";

import {
  parsePreviewCookie,
  previewHeaderValue,
  serializePreviewCookie,
} from "@/lib/portal-preview";

const CLIENT = "0b8f7c3e-1d2a-4f5b-9c6d-7e8f9a0b1c2d";
const CONTACT = "1c9a8d4f-2e3b-4a6c-8d7e-9f0a1b2c3d4e";

describe("preview cookie", () => {
  it("round-trips", () => {
    const state = { clientId: CLIENT, contactId: CONTACT, returnTo: "/clients/x" };
    expect(parsePreviewCookie(serializePreviewCookie(state))).toEqual(state);
  });

  it("allows no contact (a newly invited contact's view)", () => {
    const state = { clientId: CLIENT, contactId: null, returnTo: null };
    expect(parsePreviewCookie(serializePreviewCookie(state))).toEqual(state);
  });

  it.each([
    undefined,
    "",
    "not json",
    "null",
    JSON.stringify({ clientId: "nope", contactId: null }),
    JSON.stringify({ clientId: CLIENT, contactId: "nope" }),
    JSON.stringify({ clientId: CLIENT }),
  ])("ignores a bad cookie: %s", (raw) => {
    expect(parsePreviewCookie(raw)).toBeNull();
  });

  it("drops a way back that isn't a staff page on this site", () => {
    const raw = JSON.stringify({
      clientId: CLIENT,
      contactId: null,
      returnTo: "https://evil.example",
    });
    expect(parsePreviewCookie(raw)?.returnTo).toBeNull();
  });
});

describe("previewHeaderValue", () => {
  it("is the client, plus the contact when there is one", () => {
    expect(previewHeaderValue({ clientId: CLIENT, contactId: null, returnTo: null })).toBe(
      CLIENT,
    );
    expect(
      previewHeaderValue({ clientId: CLIENT, contactId: CONTACT, returnTo: null }),
    ).toBe(`${CLIENT}:${CONTACT}`);
  });
});

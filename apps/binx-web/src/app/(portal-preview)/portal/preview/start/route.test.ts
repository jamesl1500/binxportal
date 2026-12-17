import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getAccessToken: vi.fn() };
});

vi.mock("@/lib/portal-preview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/portal-preview")>();
  return {
    ...actual,
    startPortalPreview: vi.fn(),
    getPortalPreviewState: vi.fn(),
  };
});

import { NextRequest } from "next/server";

import { AuthApiError, getAccessToken } from "@/lib/auth";
import {
  getPortalPreviewState,
  parsePreviewCookie,
  PORTAL_PREVIEW_COOKIE,
  startPortalPreview,
} from "@/lib/portal-preview";
import { GET as exit } from "../exit/route";
import { GET as start } from "./route";

const CLIENT = "0b8f7c3e-1d2a-4f5b-9c6d-7e8f9a0b1c2d";
const PRIMARY = "1c9a8d4f-2e3b-4a6c-8d7e-9f0a1b2c3d4e";
const OTHER = "2d0b9e5a-3f4c-4b7d-9e8f-0a1b2c3d4e5f";

const options = {
  client_id: CLIENT,
  client_name: "Northwind",
  default_contact_id: PRIMARY,
  contacts: [
    { id: PRIMARY, full_name: "Sam", email: "s@x.test", title: null, is_primary: true },
    { id: OTHER, full_name: "Dana", email: "d@x.test", title: null, is_primary: false },
  ],
};

/** binx-api's rule (tested in test_portal_preview.py), mirrored for the mock. */
function settle(_client: string, choice: { contactId?: string | null; asNewContact?: boolean }) {
  const known = options.contacts.some((c) => c.id === choice.contactId);
  const contact_id = choice.asNewContact ? null : known ? choice.contactId! : PRIMARY;
  return Promise.resolve({ ...options, contact_id });
}

function get(query: Record<string, string>) {
  const url = new URL("http://localhost:3000/portal/preview/start");
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return start(new NextRequest(url));
}

/** Where a redirect goes — its Location is relative to the page it's on. */
function where(res: Response): URL {
  return new URL(res.headers.get("location")!, "https://binxportal.test");
}

function savedState(res: Response) {
  const cookie = (res as unknown as { cookies: { get: (n: string) => { value: string } | undefined } })
    .cookies.get(PORTAL_PREVIEW_COOKIE);
  return parsePreviewCookie(cookie?.value);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAccessToken).mockResolvedValue("tok");
  vi.mocked(startPortalPreview).mockImplementation(settle);
  vi.mocked(getPortalPreviewState).mockResolvedValue(null);
});

describe("GET /portal/preview/start", () => {
  it("previews as the primary contact by default and opens the portal", async () => {
    const res = await get({ client: CLIENT });
    expect(res.status).toBe(307);
    expect(where(res).pathname).toBe("/portal");
    expect(savedState(res)).toEqual({
      clientId: CLIENT,
      contactId: PRIMARY,
      returnTo: `/clients/${CLIENT}`,
    });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("takes a chosen contact, a new contact, the page and the way back", async () => {
    const chosen = await get({
      client: CLIENT,
      contact: OTHER,
      to: "/portal/invoices/i1",
      return: "/invoices/i1",
    });
    expect(where(chosen).pathname).toBe("/portal/invoices/i1");
    expect(savedState(chosen)).toMatchObject({ contactId: OTHER, returnTo: "/invoices/i1" });

    const fresh = await get({ client: CLIENT, contact: "new" });
    expect(savedState(fresh)?.contactId).toBeNull();
  });

  it("starts (and so records) the preview in binx-api before setting anything", async () => {
    await get({ client: CLIENT, contact: OTHER });
    await get({ client: CLIENT, contact: "new" });
    await get({ client: CLIENT, contact: "junk" });
    expect(vi.mocked(startPortalPreview).mock.calls).toEqual([
      [CLIENT, { contactId: OTHER, asNewContact: false }],
      [CLIENT, { contactId: null, asNewContact: true }],
      [CLIENT, { contactId: null, asNewContact: false }],
    ]);
  });

  it("takes binx-api's answer on who it's as", async () => {
    const res = await get({ client: CLIENT, contact: "3e1c0f6b-4a5d-4c8e-8f9a-1b2c3d4e5f60" });
    expect(savedState(res)?.contactId).toBe(PRIMARY);
  });

  it("never redirects off the portal or off the site", async () => {
    const res = await get({
      client: CLIENT,
      to: "https://evil.example",
      return: "//evil.example",
    });
    expect(res.headers.get("location")).toBe("/portal");
    expect(savedState(res)?.returnTo).toBe(`/clients/${CLIENT}`);
  });

  it("opens the device frame for a phone or tablet", async () => {
    const res = await get({ client: CLIENT, device: "phone", to: "/portal/meetings" });
    const location = where(res);
    expect(location.pathname).toBe("/portal/preview");
    expect(location.searchParams.get("device")).toBe("phone");
    expect(location.searchParams.get("path")).toBe("/portal/meetings");
  });

  it("keeps the original way back when switching contact", async () => {
    vi.mocked(getPortalPreviewState).mockResolvedValue({
      clientId: CLIENT,
      contactId: PRIMARY,
      returnTo: "/proposals/p1",
    });
    const res = await get({ client: CLIENT, contact: OTHER });
    expect(savedState(res)?.returnTo).toBe("/proposals/p1");
  });

  it("sets nothing for a client the staff member can't see", async () => {
    vi.mocked(startPortalPreview).mockRejectedValue(new AuthApiError("nope", 404));
    const res = await get({ client: CLIENT });
    expect(where(res).pathname).toBe("/clients");
    expect(savedState(res)).toBeNull();
  });

  it("sends a signed-out visitor to log in, and a bad id back to clients", async () => {
    vi.mocked(getAccessToken).mockResolvedValueOnce(undefined);
    const signedOut = await get({ client: CLIENT });
    expect(where(signedOut).pathname).toBe("/auth/login");

    const bad = await get({ client: "not-a-uuid" });
    expect(where(bad).pathname).toBe("/clients");
    expect(startPortalPreview).not.toHaveBeenCalled();
  });

  it("never puts the server's own address in the redirect (behind the proxy)", async () => {
    // What the standalone server sees in production: its bind address.
    const url = new URL("http://0.0.0.0:3000/portal/preview/start");
    url.searchParams.set("client", CLIENT);
    url.searchParams.set("to", "/portal/invoices");
    const res = await start(new NextRequest(url, { headers: { host: "evil.example" } }));
    expect(res.headers.get("location")).toBe("/portal/invoices");
  });
});

describe("GET /portal/preview/exit", () => {

  it("clears the cookie and goes back where the preview started", async () => {
    vi.mocked(getPortalPreviewState).mockResolvedValue({
      clientId: CLIENT,
      contactId: null,
      returnTo: "/clients/c1/settings",
    });
    const res = await exit();
    expect(where(res).pathname).toBe("/clients/c1/settings");
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`${PORTAL_PREVIEW_COOKIE}=;`));
  });

  it("goes to the dashboard when there was no preview", async () => {
    const res = await exit();
    expect(where(res).pathname).toBe("/dashboard");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() },
}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getAccessToken: vi.fn() };
});

import { api } from "@/lib/api";
import { getAccessToken } from "@/lib/auth";
import * as contracts from "@/lib/contracts";

const mockedApi = vi.mocked(api, true);
const mockedGetAccessToken = vi.mocked(getAccessToken);

const A = "agency-1";
const C = "contract-1";
const P = "proposal-1";
const TOKEN = "share-token-1";
const AUTH = { headers: { Authorization: "Bearer tok" } };

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetAccessToken.mockResolvedValue("tok");
});

const contractInput: contracts.ContractInput = {
  leadId: null,
  clientId: null,
  title: "Master services agreement",
  recipientName: "Jane Prospect",
  recipientEmail: "jane@example.com",
  content: "Terms",
  validUntil: null,
  requiresCountersign: true,
};

describe("contracts.ts", () => {
  it("getContracts passes the filter through as query params", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [] });
    await contracts.getContracts(A, { leadId: "l1", clientId: "c1", status: "sent" });
    expect(mockedApi.get).toHaveBeenCalledWith(`/agencies/${A}/contracts`, {
      ...AUTH,
      params: { lead_id: "l1", client_id: "c1", status: "sent" },
    });
  });

  it("getContract fetches one contract's detail", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: { id: C } });
    expect(await contracts.getContract(A, C)).toEqual({ id: C });
    expect(mockedApi.get).toHaveBeenCalledWith(`/agencies/${A}/contracts/${C}`, AUTH);
  });

  it("createContract POSTs the mapped payload", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { id: C } });
    await contracts.createContract(A, contractInput);
    expect(mockedApi.post).toHaveBeenCalledWith(
      `/agencies/${A}/contracts`,
      expect.objectContaining({
        title: "Master services agreement",
        recipient_email: "jane@example.com",
        requires_countersign: true,
      }),
      AUTH,
    );
  });

  it("updateContract PATCHes the draft", async () => {
    mockedApi.patch.mockResolvedValueOnce({ data: { id: C } });
    await contracts.updateContract(A, C, contractInput);
    expect(mockedApi.patch).toHaveBeenCalledWith(
      `/agencies/${A}/contracts/${C}`,
      expect.objectContaining({ title: "Master services agreement" }),
      AUTH,
    );
  });

  it("deleteContract DELETEs the draft", async () => {
    mockedApi.delete.mockResolvedValueOnce({});
    await contracts.deleteContract(A, C);
    expect(mockedApi.delete).toHaveBeenCalledWith(`/agencies/${A}/contracts/${C}`, AUTH);
  });

  it("sendContract POSTs the recipient email override", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { id: C, status: "sent" } });
    await contracts.sendContract(A, C, "jane@example.com");
    expect(mockedApi.post).toHaveBeenCalledWith(
      `/agencies/${A}/contracts/${C}/send`,
      { recipient_email: "jane@example.com" },
      AUTH,
    );
  });

  it("getContractEvents fetches the audit trail", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [] });
    await contracts.getContractEvents(A, C);
    expect(mockedApi.get).toHaveBeenCalledWith(`/agencies/${A}/contracts/${C}/events`, AUTH);
  });

  it("getContractCertificate fetches the signing certificate", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: { contract_id: C } });
    expect(await contracts.getContractCertificate(A, C)).toEqual({ contract_id: C });
    expect(mockedApi.get).toHaveBeenCalledWith(`/agencies/${A}/contracts/${C}/certificate`, AUTH);
  });

  it("countersignContract POSTs consent and the document hash", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { id: C } });
    await contracts.countersignContract(A, C, true, "abc123");
    expect(mockedApi.post).toHaveBeenCalledWith(
      `/agencies/${A}/contracts/${C}/countersign`,
      { consent: true, document_hash: "abc123" },
      AUTH,
    );
  });

  it("convertProposalToContract POSTs to the proposal's convert endpoint", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { id: C, status: "draft" } });
    await contracts.convertProposalToContract(A, P);
    expect(mockedApi.post).toHaveBeenCalledWith(
      `/agencies/${A}/proposals/${P}/convert-to-contract`,
      undefined,
      AUTH,
    );
  });

  it("getPublicContract fetches by token, no auth header", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: { title: "MSA" } });
    expect(await contracts.getPublicContract(TOKEN)).toEqual({ title: "MSA" });
    expect(mockedApi.get).toHaveBeenCalledWith(`/contracts/public/${TOKEN}`);
    expect(mockedGetAccessToken).not.toHaveBeenCalled();
  });

  it("signPublicContract POSTs the signer and consent", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { status: "signed" } });
    await contracts.signPublicContract(TOKEN, "Jane Prospect", "jane@example.com", true, "abc123");
    expect(mockedApi.post).toHaveBeenCalledWith(`/contracts/public/${TOKEN}/sign`, {
      signer_name: "Jane Prospect",
      signer_email: "jane@example.com",
      consent: true,
      document_hash: "abc123",
    });
  });

  it("declinePublicContract POSTs the reason", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { status: "declined" } });
    await contracts.declinePublicContract(TOKEN, "Not needed");
    expect(mockedApi.post).toHaveBeenCalledWith(`/contracts/public/${TOKEN}/decline`, {
      reason: "Not needed",
    });
  });

  it("getPublicContractCertificate fetches by token", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: { contract_id: C } });
    expect(await contracts.getPublicContractCertificate(TOKEN)).toEqual({ contract_id: C });
    expect(mockedApi.get).toHaveBeenCalledWith(`/contracts/public/${TOKEN}/certificate`);
  });

  it("getContracts raises AuthApiError when there is no access token", async () => {
    mockedGetAccessToken.mockResolvedValueOnce(undefined);
    await expect(contracts.getContracts(A)).rejects.toMatchObject({
      message: "Not authenticated",
      status: 401,
    });
  });

  describe("contractStatusLabel", () => {
    it.each([
      ["draft", "Draft"],
      ["sent", "Sent"],
      ["viewed", "Viewed"],
      ["awaiting_countersign", "Awaiting countersignature"],
      ["signed", "Signed"],
      ["declined", "Declined"],
      ["expired", "Expired"],
      ["something_else", "something_else"],
    ])("labels %s as %s", (status, label) => {
      expect(contracts.contractStatusLabel(status)).toBe(label);
    });
  });
});

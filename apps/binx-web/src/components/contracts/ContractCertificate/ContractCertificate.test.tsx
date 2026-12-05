import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ContractCertificate as Certificate } from "@/lib/contracts";
import ContractCertificate from "./ContractCertificate";

const signature = (name: string, via = "link") => ({
  signer_name: name,
  signer_email: `${name.toLowerCase()}@example.com`,
  signature_text: name,
  signed_at: "2026-11-25T14:03:22Z",
  signed_via: via,
  ip_address: "203.0.113.7",
  user_agent: "Chrome",
  consent_text: "I agree to sign this contract electronically.",
  consent_version: "2026-11-25",
  document_hash: "abc",
});

const certificate = (overrides: Partial<Certificate> = {}) =>
  ({
    agency_name: "Northwind",
    attachments: [{ file_name: "terms.pdf", sha256: "f".repeat(64), size: 2048 }],
    completed_at: "2026-11-26T10:00:00Z",
    content: "Both parties agree.",
    contract_id: "c1",
    countersignature: signature("Dana", "agency"),
    document_hash: "d".repeat(64),
    document_intact: true,
    events: [{ kind: "sent", occurred_at: "2026-11-24T09:00:00Z", actor_label: "Dana", detail: null, ip_address: null, user_agent: null }],
    generated_at: "2026-11-26T10:00:00Z",
    recipient_email: "jamie@example.com",
    recipient_name: "Jamie",
    requires_countersign: true,
    sent_at: "2026-11-24T09:00:00Z",
    signature: signature("Jamie"),
    signature_matches_document: true,
    title: "Master services agreement",
    valid_until: null,
    ...overrides,
  }) as Certificate;

describe("ContractCertificate", () => {
  it("shows the document, both signatures, attachments, trail and download", () => {
    render(<ContractCertificate certificate={certificate()} pdfHref="/pdf" />);
    expect(screen.getByRole("heading", { name: "Master services agreement" })).toBeInTheDocument();
    expect(screen.getByText("Both parties agree.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Signature" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Countersignature" })).toBeInTheDocument();
    expect(screen.getByText(/terms\.pdf/)).toBeInTheDocument();
    expect(screen.getByText(/Sent/)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/intact/i);
    expect(screen.getByRole("link", { name: /download pdf/i })).toHaveAttribute("href", "/pdf");
  });

  it("warns when the record doesn't match what was signed, and omits optional parts", () => {
    render(
      <ContractCertificate
        certificate={certificate({ document_intact: false, countersignature: null, attachments: [], events: [], content: null })}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/does not match/i);
    expect(screen.queryByRole("heading", { name: "Countersignature" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /download pdf/i })).not.toBeInTheDocument();
    expect(screen.getByText("Nothing recorded.")).toBeInTheDocument();
    expect(screen.getByText("No content.")).toBeInTheDocument();
  });
});

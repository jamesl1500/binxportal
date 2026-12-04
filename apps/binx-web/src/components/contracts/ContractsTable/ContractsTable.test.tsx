import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

import type { Contract } from "@/lib/contracts";

import ContractsTable from "./ContractsTable";

function makeContract(overrides: Partial<Contract>): Contract {
  return {
    id: "c1",
    agency_id: "a1",
    client_id: "c1",
    client_name: "Globex",
    lead_id: null,
    lead_name: null,
    title: "Master services agreement",
    recipient_name: "Jamie Rivera",
    recipient_email: "jamie@example.com",
    status: "sent",
    display_status: "sent",
    source_proposal_id: null,
    valid_until: null,
    sent_at: "2026-06-01T00:00:00Z",
    created_at: "2026-06-01T00:00:00Z",
    ...overrides,
  };
}

describe("ContractsTable", () => {
  it("renders rows", () => {
    render(<ContractsTable contracts={[makeContract({ title: "Brand MSA" })]} />);
    expect(screen.getByText("Brand MSA")).toBeInTheDocument();
  });

  it("shows the server-derived awaiting_countersign label", () => {
    render(<ContractsTable contracts={[makeContract({ display_status: "awaiting_countersign" })]} />);
    expect(screen.getByText("Awaiting countersignature")).toBeInTheDocument();
  });

  it("falls back to lead or recipient name when there's no client", () => {
    render(
      <ContractsTable
        contracts={[makeContract({ client_id: null, client_name: null, lead_name: "Acme Prospect" })]}
      />,
    );
    expect(screen.getByText("Acme Prospect")).toBeInTheDocument();
  });

  it("filters by status", async () => {
    const user = userEvent.setup();
    render(
      <ContractsTable
        contracts={[
          makeContract({ id: "a", title: "Signed deal", display_status: "signed" }),
          makeContract({ id: "b", title: "Still a draft", display_status: "draft" }),
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Signed \(1\)/ }));
    expect(screen.getByText("Signed deal")).toBeInTheDocument();
    expect(screen.queryByText("Still a draft")).not.toBeInTheDocument();
  });

  it("shows an empty state with no contracts", () => {
    render(<ContractsTable contracts={[]} />);
    expect(screen.getByText("No contracts yet.")).toBeInTheDocument();
  });

  it("hides the client/lead column when showClient is false", () => {
    render(<ContractsTable contracts={[makeContract({})]} showClient={false} />);
    expect(screen.queryByRole("columnheader", { name: /client \/ lead/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Globex")).not.toBeInTheDocument();
  });

  it("links rows under a custom linkBase", () => {
    render(<ContractsTable contracts={[makeContract({ id: "c9" })]} linkBase="/portal/contracts" />);
    expect(screen.getByRole("link", { name: "Master services agreement" })).toHaveAttribute(
      "href",
      "/portal/contracts/c9",
    );
  });
});

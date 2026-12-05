"""End-to-end: Contracts — the simpler sibling of Proposals built on the
shared esign engine. Covers the document being frozen and fingerprinted at
send, consent + matching fingerprint required to sign, countersignature,
the audit trail, the signing certificate, and converting a proposal into a
contract."""

from __future__ import annotations

import hashlib
import json
import re
from urllib.parse import parse_qs, urlparse

import pytest
from sqlalchemy import select, update

from binx_api.modules.contracts import signing
from binx_api.modules.contracts.models import Contract, ContractCountersignature, ContractSignature
from tests.conftest import auth_headers
from tests.factories import add_agency_member, make_agency, make_client, make_client_contact, make_user

pytestmark = pytest.mark.e2e

CHROME = {"user-agent": "Mozilla/5.0 (Chrome)"}
SAFARI = {"user-agent": "Mozilla/5.0 (Safari)"}


def _token(share_url: str) -> str:
    return parse_qs(urlparse(share_url).query)["token"][0]


@pytest.fixture
async def ctx(db_session):
    owner = await make_user(db_session, email="olivia@northlight.example", full_name="Olivia Owner")
    agency = await make_agency(db_session, owner=owner, name="Northlight")
    client_row = await make_client(db_session, agency=agency)
    return agency, owner, client_row


async def _sent(client, agency, owner, *, client_id=None, countersign=False) -> dict:
    created = await client.post(
        f"/agencies/{agency.id}/contracts",
        json={
            "title": "Master services agreement",
            "recipient_name": "Jane Prospect",
            "recipient_email": "jane@example.com",
            "client_id": str(client_id) if client_id else None,
            "content": "Both parties agree to the terms below.",
            "requires_countersign": countersign,
        },
        headers=auth_headers(owner),
    )
    assert created.status_code == 201, created.text
    sent = await client.post(
        f"/agencies/{agency.id}/contracts/{created.json()['id']}/send", json={}, headers=auth_headers(owner)
    )
    assert sent.status_code == 200, sent.text
    return sent.json()


async def _sign(client, token: str, document_hash: str | None, *, consent=True, headers=None):
    return await client.post(
        f"/contracts/public/{token}/sign",
        json={
            "signer_name": "Jane Prospect",
            "signer_email": "jane@example.com",
            "consent": consent,
            "document_hash": document_hash,
        },
        headers=headers or CHROME,
    )


class TestDocumentRecord:
    async def test_sending_freezes_a_fingerprinted_snapshot(self, client, ctx, db_session) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        assert re.fullmatch(r"[0-9a-f]{64}", sent["document_hash"])
        assert sent["consent_text"] == signing.CONSENT_TEXT
        assert sent["consent_version"] == signing.CONSENT_VERSION

        row = await db_session.get(Contract, sent["id"])
        snapshot = json.loads(row.document_snapshot)
        assert hashlib.sha256(row.document_snapshot.encode()).hexdigest() == sent["document_hash"]
        assert snapshot["recipient_email"] == "jane@example.com"
        assert await signing.build_snapshot(db_session, row) == row.document_snapshot

    async def test_drafts_have_no_fingerprint(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        draft = await client.post(
            f"/agencies/{agency.id}/contracts", json={"title": "Draft"}, headers=auth_headers(owner)
        )
        assert draft.status_code == 201, draft.text
        assert draft.json()["document_hash"] is None

    async def test_cannot_send_without_content(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        draft = await client.post(
            f"/agencies/{agency.id}/contracts", json={"title": "Empty"}, headers=auth_headers(owner)
        )
        resp = await client.post(
            f"/agencies/{agency.id}/contracts/{draft.json()['id']}/send", json={}, headers=auth_headers(owner)
        )
        assert resp.status_code == 409


class TestSigning:
    async def test_signing_needs_consent_and_the_fingerprint_shown(self, client, ctx, db_session) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        token = _token(sent["share_url"])

        no_consent = await _sign(client, token, sent["document_hash"], consent=False)
        assert no_consent.status_code == 422

        wrong_hash = await _sign(client, token, "0" * 64)
        assert wrong_hash.status_code == 409

        signed = await _sign(client, token, sent["document_hash"])
        assert signed.status_code == 200, signed.text
        assert signed.json()["signature"]["signed_via"] == "link"
        assert signed.json()["status"] == "signed"

        signature = (await db_session.execute(select(ContractSignature))).scalar_one()
        assert signature.consent_text == signing.CONSENT_TEXT
        assert signature.consent_version == signing.CONSENT_VERSION
        assert signature.document_hash == sent["document_hash"]
        assert signature.user_agent == "Mozilla/5.0 (Chrome)"

    async def test_portal_signing(self, client, ctx, db_session) -> None:
        agency, owner, client_row = ctx
        contact = await make_user(db_session, email="dana@client.example", full_name="Dana Client")
        await make_client_contact(db_session, agency=agency, client=client_row, user=contact)
        sent = await _sent(client, agency, owner, client_id=client_row.id)

        signed = await client.post(
            f"/portal/contracts/{sent['id']}/sign",
            json={"consent": True, "document_hash": sent["document_hash"]},
            headers={**auth_headers(contact), **SAFARI},
        )
        assert signed.status_code == 200, signed.text
        assert signed.json()["signature"]["signed_via"] == "portal"

        certificate = await client.get(f"/portal/contracts/{sent['id']}/certificate", headers=auth_headers(contact))
        assert certificate.status_code == 200
        assert certificate.json()["signature"]["signer_email"] == "dana@client.example"

    async def test_signed_contract_cannot_sign_again(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        token = _token(sent["share_url"])
        await _sign(client, token, sent["document_hash"])
        again = await _sign(client, token, sent["document_hash"])
        assert again.status_code == 409


class TestCountersign:
    async def test_requires_countersign_blocks_completion_until_agency_signs(self, client, ctx, db_session) -> None:
        agency, owner, _client_row = ctx
        member = await make_user(db_session, email="max@northlight.example", full_name="Max Member")
        await add_agency_member(db_session, agency=agency, user=member, role="member")
        sent = await _sent(client, agency, owner, countersign=True)
        token = _token(sent["share_url"])
        signed = await _sign(client, token, sent["document_hash"])
        assert signed.json()["status"] == "signed"

        member_attempt = await client.post(
            f"/agencies/{agency.id}/contracts/{sent['id']}/countersign",
            json={"consent": True, "document_hash": sent["document_hash"]},
            headers=auth_headers(member),
        )
        assert member_attempt.status_code == 403

        countersigned = await client.post(
            f"/agencies/{agency.id}/contracts/{sent['id']}/countersign",
            json={"consent": True, "document_hash": sent["document_hash"]},
            headers=auth_headers(owner),
        )
        assert countersigned.status_code == 200, countersigned.text
        assert countersigned.json()["completed_at"] is not None
        assert countersigned.json()["display_status"] == "signed"

        countersignature = (await db_session.execute(select(ContractCountersignature))).scalar_one()
        assert countersignature.signer_email == "olivia@northlight.example"

    async def test_no_countersign_needed_completes_on_client_signature(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner, countersign=False)
        token = _token(sent["share_url"])
        signed = await _sign(client, token, sent["document_hash"])
        assert signed.json()["completed_at"] is not None
        assert signed.json()["display_status"] == "signed"


class TestAuditTrail:
    async def test_views_and_signing_are_logged(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        token = _token(sent["share_url"])

        await client.get(f"/contracts/public/{token}", headers=CHROME)
        await client.get(f"/contracts/public/{token}", headers=CHROME)  # reload: no new row
        await client.get(f"/contracts/public/{token}", headers=SAFARI)
        await _sign(client, token, sent["document_hash"])

        events = await client.get(f"/agencies/{agency.id}/contracts/{sent['id']}/events", headers=auth_headers(owner))
        trail = [(e["kind"], e["user_agent"]) for e in events.json()]
        assert trail == [
            ("sent", None),
            ("viewed", "Mozilla/5.0 (Chrome)"),
            ("viewed", "Mozilla/5.0 (Safari)"),
            ("signed", "Mozilla/5.0 (Chrome)"),
        ]

    async def test_a_decline_is_logged_with_its_reason(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        declined = await client.post(
            f"/contracts/public/{_token(sent['share_url'])}/decline",
            json={"reason": "No longer needed"},
            headers=CHROME,
        )
        assert declined.json()["status"] == "declined"
        events = await client.get(f"/agencies/{agency.id}/contracts/{sent['id']}/events", headers=auth_headers(owner))
        assert events.json()[-1]["kind"] == "declined"
        assert events.json()[-1]["detail"] == "No longer needed"

    async def test_a_draft_cannot_be_declined_from_its_link(self, client, ctx, db_session) -> None:
        agency, owner, _client_row = ctx
        created = await client.post(
            f"/agencies/{agency.id}/contracts",
            json={"title": "Draft only", "content": "Not ready yet."},
            headers=auth_headers(owner),
        )
        assert created.status_code == 201, created.text
        token = await db_session.scalar(select(Contract.share_token).where(Contract.id == created.json()["id"]))
        declined = await client.post(f"/contracts/public/{token}/decline", json={"reason": "peek"}, headers=CHROME)
        assert declined.status_code == 404

    async def test_another_agency_cannot_read_the_trail(self, client, ctx, db_session) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        outsider = await make_user(db_session, full_name="Outsider")
        other = await make_agency(db_session, owner=outsider, name="Other")
        resp = await client.get(f"/agencies/{other.id}/contracts/{sent['id']}/events", headers=auth_headers(outsider))
        assert resp.status_code == 404


class TestCertificate:
    async def test_not_available_until_signed(self, client, ctx) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        staff = await client.get(
            f"/agencies/{agency.id}/contracts/{sent['id']}/certificate", headers=auth_headers(owner)
        )
        assert staff.status_code == 409

    async def test_a_tampered_snapshot_is_flagged(self, client, ctx, db_session) -> None:
        agency, owner, _client_row = ctx
        sent = await _sent(client, agency, owner)
        token = _token(sent["share_url"])
        await _sign(client, token, sent["document_hash"])

        row = await db_session.get(Contract, sent["id"])
        tampered = row.document_snapshot.replace("Jane Prospect", "Tampered Name")
        await db_session.execute(update(Contract).where(Contract.id == sent["id"]).values(document_snapshot=tampered))
        await db_session.commit()
        db_session.expire_all()

        certificate = (await client.get(f"/contracts/public/{token}/certificate")).json()
        assert certificate["document_intact"] is False


class TestConvertFromProposal:
    async def test_converting_a_proposal_creates_a_draft_contract(self, client, ctx) -> None:
        agency, owner, client_row = ctx
        proposal = await client.post(
            f"/agencies/{agency.id}/proposals",
            json={
                "title": "Brand refresh",
                "recipient_name": "Jane Prospect",
                "recipient_email": "jane@example.com",
                "client_id": str(client_row.id),
                "content": "Scope: strategy and identity.",
                "line_items": [{"description": "Brand strategy", "quantity": "1", "unit_price_cents": 500000}],
            },
            headers=auth_headers(owner),
        )
        assert proposal.status_code == 201, proposal.text

        converted = await client.post(
            f"/agencies/{agency.id}/proposals/{proposal.json()['id']}/convert-to-contract",
            headers=auth_headers(owner),
        )
        assert converted.status_code == 201, converted.text
        body = converted.json()
        assert body["status"] == "draft"
        assert body["recipient_email"] == "jane@example.com"
        assert body["document_hash"] is None

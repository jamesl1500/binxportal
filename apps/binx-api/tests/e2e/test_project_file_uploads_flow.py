"""End-to-end: files added to a project in parts. A client adds them from the
portal and staff find them on the project's Files tab; staff add their own; and
the agency's plan sets how large and how much."""

from __future__ import annotations

import dataclasses
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import select

from binx_api.core import storage
from binx_api.modules.activity.models import ActivityLog
from binx_api.modules.billing import service as billing_service
from binx_api.modules.billing.models import GB, MB, PLANS
from binx_api.modules.client_portal.dependencies import PREVIEW_HEADER
from binx_api.modules.notifications.models import Notification
from binx_api.modules.project_files import service
from binx_api.modules.project_files.models import FileUpload
from binx_api.modules.projects.models import ProjectFile, ProjectMember
from tests.conftest import FakeS3, auth_headers
from tests.factories import add_agency_member, make_agency, make_client, make_client_contact, make_project, make_user

pytestmark = pytest.mark.e2e

PART = 10


@pytest.fixture(autouse=True)
def _small_parts(tmp_path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(storage.settings, "upload_bucket", None)
    monkeypatch.setattr(storage.settings, "project_upload_dir", str(tmp_path))
    monkeypatch.setattr(storage, "PART_BYTES", PART)
    return tmp_path


@pytest.fixture
async def ctx(db_session):
    owner = await make_user(db_session, full_name="Olivia Owner", email="olivia@agency.example")
    agency = await make_agency(db_session, owner=owner, name="Pixel Forge")
    member = await make_user(db_session, full_name="Morgan Member", email="morgan@agency.example")
    await add_agency_member(db_session, agency=agency, user=member, role="member")
    customer = await make_client(db_session, agency=agency, name="Northwind")
    casey = await make_user(db_session, full_name="Casey Client", email="casey@northwind.example")
    riley = await make_user(db_session, full_name="Riley Client", email="riley@northwind.example")
    for person in (casey, riley):
        await make_client_contact(db_session, agency=agency, client=customer, user=person)
    project = await make_project(db_session, agency=agency, created_by=owner, client=customer, name="Rebrand")
    return {
        "owner": owner,
        "member": member,
        "agency": agency,
        "customer": customer,
        "casey": casey,
        "riley": riley,
        "project": project,
        "portal": f"/portal/projects/{project.id}",
        "staff": f"/agencies/{agency.id}/projects/{project.id}/files",
    }


async def _start(client, ctx, name="beach.mp4", size=25, mime_type="video/mp4", by="casey"):
    return await client.post(
        f"{ctx['portal']}/uploads",
        json={"file_name": name, "size": size, "mime_type": mime_type},
        headers=auth_headers(ctx[by]),
    )


async def _send(client, ctx, content: bytes, by="casey", **start) -> dict:
    started = await _start(client, ctx, size=len(content), by=by, **start)
    assert started.status_code == 201, started.text
    upload = f"{ctx['portal']}/uploads/{started.json()['id']}"
    for n, at in enumerate(range(0, len(content), PART), start=1):
        part = await client.put(f"{upload}/parts/{n}", content=content[at : at + PART], headers=auth_headers(ctx[by]))
        assert part.status_code == 204, part.text
    done = await client.post(f"{upload}/finish", headers=auth_headers(ctx[by]))
    assert done.status_code == 200, done.text
    return done.json()


VIDEO = b"0123456789abcdefghijABCDE"


@pytest.mark.parametrize("backend", ["disk", "s3"])
async def test_a_file_sent_in_parts_reaches_staff_whole(client, ctx, request, _small_parts, backend) -> None:
    s3: FakeS3 | None = request.getfixturevalue("fake_s3") if backend == "s3" else None
    casey, member = auth_headers(ctx["casey"]), auth_headers(ctx["member"])

    file = await _send(client, ctx, VIDEO)
    assert (file["file_name"], file["mime_type"], file["size"]) == ("beach.mp4", "video/mp4", 25)

    listed = (await client.get(ctx["staff"], headers=member)).json()
    assert [(f["id"], f["from_client"], f["uploaded_by_name"]) for f in listed] == [(file["id"], True, "Casey Client")]

    for url, who in ((f"{ctx['staff']}/{file['id']}", member), (f"{ctx['portal']}/files/{file['id']}", casey)):
        whole = await client.get(f"{url}/download", headers=who)
        assert (whole.status_code, whole.content) == (200, VIDEO)
        # Safari only plays video it can ask for in pieces.
        piece = await client.get(f"{url}/download", headers={**who, "Range": "bytes=10-14"})
        assert (piece.status_code, piece.content) == (206, b"abcde")
        assert piece.headers["content-range"] == "bytes 10-14/25"
        past_the_end = await client.get(f"{url}/download", headers={**who, "Range": "bytes=99-"})
        assert past_the_end.status_code == 416

    if s3 is not None:
        assert s3.uploads == {} and len(s3.keys()) == 1
    else:
        assert [p.is_file() for p in (_small_parts / str(ctx["project"].id)).iterdir()] == [True]


async def test_a_dropped_connection_can_pick_up_where_it_was(client, db_session, ctx) -> None:
    casey = auth_headers(ctx["casey"])
    upload = f"{ctx['portal']}/uploads/{(await _start(client, ctx)).json()['id']}"
    await client.put(f"{upload}/parts/1", content=VIDEO[:10], headers=casey)
    await client.put(f"{upload}/parts/3", content=VIDEO[20:], headers=casey)
    early = await client.post(f"{upload}/finish", headers=casey)
    assert early.status_code == 409
    assert "didn't arrive" in early.json()["detail"]

    # The same part again replaces it, and finishing twice is one file.
    for _ in range(2):
        assert (await client.put(f"{upload}/parts/2", content=VIDEO[10:20], headers=casey)).status_code == 204
    first, second = [await client.post(f"{upload}/finish", headers=casey) for _ in range(2)]
    assert first.json() == second.json()
    download = await client.get(f"{ctx['portal']}/files/{first.json()['id']}/download", headers=casey)
    assert download.content == VIDEO
    assert len((await db_session.scalars(select(ProjectFile))).all()) == 1
    assert (await db_session.scalars(select(FileUpload))).all() == []


async def test_parts_have_to_fit_and_belong_to_the_sender(client, ctx) -> None:
    casey = auth_headers(ctx["casey"])
    upload = f"{ctx['portal']}/uploads/{(await _start(client, ctx)).json()['id']}"
    for number, content in ((0, b"x"), (1, b"short"), (3, b"x" * 10), (4, b"x"), (1, b"")):
        assert (await client.put(f"{upload}/parts/{number}", content=content, headers=casey)).status_code == 400
    assert (await client.put(f"{upload}/parts/1", content=b"x" * 11, headers=casey)).status_code == 413

    riley = auth_headers(ctx["riley"])
    assert (await client.put(f"{upload}/parts/1", content=VIDEO[:10], headers=riley)).status_code == 404
    assert (await client.post(f"{upload}/finish", headers=riley)).status_code == 404
    assert (await client.delete(upload, headers=riley)).status_code == 404


async def test_names_types_and_sizes_are_checked(client, db_session, ctx) -> None:
    assert (await _start(client, ctx, size=0)).status_code == 422
    assert (await _start(client, ctx, name="../")).status_code == 422

    assert (await _start(client, ctx, name="..\\..//etc/logo.png", mime_type="nonsense\r\nX: y")).status_code == 201
    saved = (await db_session.scalars(select(FileUpload))).one()
    assert (saved.file_name, saved.mime_type) == ("logo.png", "image/png")
    assert Path(saved.storage_path).name == f"{saved.id.hex}.png"


async def test_the_client_never_sees_the_agencys_own_files(client, ctx) -> None:
    casey, member = auth_headers(ctx["casey"]), auth_headers(ctx["member"])
    internal = await client.post(ctx["staff"], files={"file": ("margins.xlsx", b"secret")}, headers=member)
    assert internal.json()["from_client"] is False
    await _send(client, ctx, b"logo", name="logo.png")

    listed = await client.get(f"{ctx['portal']}/files", headers=auth_headers(ctx["riley"]))
    # Everyone at the client sees what the client added; only the adder can remove it.
    assert [(f["file_name"], f["is_mine"]) for f in listed.json()["files"]] == [("logo.png", False)]
    path = f"{ctx['portal']}/files/{internal.json()['id']}"
    assert (await client.get(f"{path}/download", headers=casey)).status_code == 404
    assert (await client.delete(path, headers=casey)).status_code == 404


async def test_other_clients_are_kept_out(client, db_session, ctx) -> None:
    other = await make_client(db_session, agency=ctx["agency"], name="Southwind")
    stranger = await make_user(db_session, full_name="Sam", email="sam@southwind.example")
    await make_client_contact(db_session, agency=ctx["agency"], client=other, user=stranger)
    file = await _send(client, ctx, b"logo", name="logo.png")
    ctx["stranger"] = stranger
    headers = auth_headers(stranger)
    assert (await client.get(f"{ctx['portal']}/files", headers=headers)).status_code == 404
    assert (await client.get(f"{ctx['portal']}/files/{file['id']}/download", headers=headers)).status_code == 404
    assert (await _start(client, ctx, by="stranger")).status_code == 404


async def test_a_staff_preview_can_look_but_not_add(client, ctx) -> None:
    await _send(client, ctx, b"logo", name="logo.png")
    headers = {**auth_headers(ctx["owner"]), PREVIEW_HEADER: str(ctx["customer"].id)}
    listed = await client.get(f"{ctx['portal']}/files", headers=headers)
    assert [f["is_mine"] for f in listed.json()["files"]] == [False]
    refused = await client.post(
        f"{ctx['portal']}/uploads", json={"file_name": "a.png", "size": 1, "mime_type": "image/png"}, headers=headers
    )
    assert refused.status_code == 403


async def test_removing_a_file(client, ctx) -> None:
    casey = auth_headers(ctx["casey"])
    file = await _send(client, ctx, b"logo", name="logo.png")
    path = f"{ctx['portal']}/files/{file['id']}"
    assert (await client.delete(path, headers=auth_headers(ctx["riley"]))).status_code == 403
    assert (await client.delete(path, headers=casey)).status_code == 204
    assert (await client.get(ctx["staff"], headers=auth_headers(ctx["member"]))).json() == []

    # One added on the canvas shows up too, but a card depends on it.
    card = await client.post(
        f"{ctx['portal']}/canvas/files", files={"file": ("brief.pdf", b"pdf", "application/pdf")}, headers=casey
    )
    assert card.status_code == 201, card.text
    [on_canvas] = (await client.get(f"{ctx['portal']}/files", headers=casey)).json()["files"]
    refused = await client.delete(f"{ctx['portal']}/files/{on_canvas['id']}", headers=casey)
    assert refused.status_code == 409
    assert "canvas" in refused.json()["detail"]


async def test_a_batch_is_one_piece_of_news(client, db_session, ctx) -> None:
    async def told(user) -> list[tuple[str, str | None]]:
        rows = await db_session.execute(
            select(Notification.title, Notification.body)
            .where(Notification.user_id == user.id, Notification.event_type == "client_files_added")
            .order_by(Notification.id)
        )
        return [(title, body) for title, body in rows.all()]

    title = "Casey Client added files to “Rebrand”"
    # Nobody on the project yet, so the owner hears about it.
    await _send(client, ctx, b"1", name="one.png")
    assert await told(ctx["owner"]) == [(title, "one.png")]
    assert await told(ctx["member"]) == []

    db_session.add(ProjectMember(project_id=ctx["project"].id, user_id=ctx["member"].id))
    await db_session.commit()
    await _send(client, ctx, b"2", name="two.png")
    await _send(client, ctx, b"3", name="three.png")
    assert await told(ctx["member"]) == [(title, "3 files, including three.png")]
    assert await told(ctx["owner"]) == [(title, "3 files, including three.png")]

    # Read it, and the next file is news again.
    for row in (await db_session.scalars(select(Notification))).all():
        row.read_at = datetime.now(UTC)
    await db_session.commit()
    await _send(client, ctx, b"4", name="four.png")
    assert len(await told(ctx["member"])) == 2

    logged = await db_session.scalars(select(ActivityLog.summary).where(ActivityLog.event_type == "client_files_added"))
    assert logged.all() == [title]


@pytest.mark.parametrize("backend", ["disk", "s3"])
async def test_unfinished_uploads_leave_nothing_behind(client, db_session, ctx, request, _small_parts, backend) -> None:
    s3: FakeS3 | None = request.getfixturevalue("fake_s3") if backend == "s3" else None
    casey = auth_headers(ctx["casey"])

    def stored() -> int:
        return len(s3.uploads) if s3 is not None else len(list(_small_parts.glob("*/*.parts")))

    cancelled, abandoned, running = [(await _start(client, ctx)).json()["id"] for _ in range(3)]
    assert stored() == 3
    assert (await client.delete(f"{ctx['portal']}/uploads/{cancelled}", headers=casey)).status_code == 204
    assert stored() == 2

    old = next(u for u in (await db_session.scalars(select(FileUpload))).all() if str(u.id) == abandoned)
    old.created_at = datetime.now(UTC) - timedelta(hours=25)
    await db_session.commit()
    assert await service.drop_abandoned_uploads(db_session) == 1
    assert stored() == 1
    assert [str(u.id) for u in (await db_session.scalars(select(FileUpload))).all()] == [running]


# ---- Staff, and what the plan allows -----------------------------------------


async def _staff_start(client, ctx, size: int, by="member"):
    return await client.post(
        f"/agencies/{ctx['agency'].id}/projects/{ctx['project'].id}/uploads",
        json={"file_name": "film.mov", "size": size, "mime_type": "video/quicktime"},
        headers=auth_headers(ctx[by]),
    )


async def _on_plan(db_session, ctx, plan: str) -> None:
    (await billing_service.get_or_create_subscription(db_session, ctx["agency"].id)).plan = plan
    await db_session.commit()


def _shrink(monkeypatch, plan: str, **limits) -> None:
    monkeypatch.setitem(PLANS, plan, dataclasses.replace(PLANS[plan], **limits))


async def test_staff_send_large_files_the_same_way(client, db_session, ctx) -> None:
    member = auth_headers(ctx["member"])
    started = await _staff_start(client, ctx, len(VIDEO))
    assert started.status_code == 201, started.text
    upload = f"/agencies/{ctx['agency'].id}/projects/{ctx['project'].id}/uploads/{started.json()['id']}"
    # Someone else's, and not reachable through the portal.
    owner = auth_headers(ctx["owner"])
    assert (await client.put(f"{upload}/parts/1", content=VIDEO[:10], headers=owner)).status_code == 404
    for n in (1, 2, 3):
        sent = await client.put(f"{upload}/parts/{n}", content=VIDEO[(n - 1) * 10 : n * 10], headers=member)
        assert sent.status_code == 204
    file = (await client.post(f"{upload}/finish", headers=member)).json()
    assert (file["file_name"], file["from_client"], file["uploaded_by_name"]) == ("film.mov", False, "Morgan Member")
    assert (await client.get(f"{ctx['staff']}/{file['id']}/download", headers=member)).content == VIDEO

    # It's the agency's own: the client doesn't see it, and it isn't news.
    listed = await client.get(f"{ctx['portal']}/files", headers=auth_headers(ctx["casey"]))
    assert listed.json()["files"] == []
    assert (await db_session.scalars(select(Notification))).all() == []

    # Outsiders and the client can't use the staff steps.
    assert (await _staff_start(client, ctx, 5, by="casey")).status_code == 404
    cancelled = (await _staff_start(client, ctx, 5)).json()["id"]
    assert (await client.delete(f"{upload.rsplit('/', 1)[0]}/{cancelled}", headers=member)).status_code == 204
    assert (await db_session.scalars(select(FileUpload))).all() == []


@pytest.mark.parametrize("plan", ["starter", "pro", "scale"])
async def test_paid_plans_take_files_up_to_1_gb_from_everyone(client, db_session, ctx, plan) -> None:
    await _on_plan(db_session, ctx, plan)
    for start in (_staff_start(client, ctx, GB), _start(client, ctx, size=GB)):
        assert (await start).status_code == 201
    for start in (_staff_start(client, ctx, GB + 1), _start(client, ctx, size=GB + 1)):
        refused = await start
        assert (refused.status_code, refused.json()["detail"]) == (413, "Files must be 1 GB or smaller")
    listed = await client.get(f"{ctx['portal']}/files", headers=auth_headers(ctx["casey"]))
    assert listed.json()["max_file_bytes"] == GB


async def test_free_takes_files_up_to_100_mb(client, db_session, ctx) -> None:
    for start in (_staff_start(client, ctx, 100 * MB), _start(client, ctx, size=100 * MB)):
        assert (await start).status_code == 201
    refused = await _staff_start(client, ctx, 100 * MB + 1)
    assert refused.status_code == 402
    assert refused.json()["detail"] == (
        "Files can be up to 100 MB on your Free plan. Upgrade in Settings → Plan to add files up to 1 GB."
    )
    # The client hears the size, not the agency's plan.
    refused = await _start(client, ctx, size=100 * MB + 1)
    assert (refused.status_code, refused.json()["detail"]) == (413, "Files must be 100 MB or smaller")

    # A trial of a paid plan has that plan's limits.
    await billing_service.start_trial(db_session, ctx["agency"], plan="pro", actor=ctx["owner"])
    assert (await _staff_start(client, ctx, GB)).status_code == 201


async def test_free_has_room_for_so_much_wherever_it_was_added(client, db_session, ctx, monkeypatch) -> None:
    casey, member = auth_headers(ctx["casey"]), auth_headers(ctx["member"])
    _shrink(monkeypatch, "free", max_storage_bytes=30)
    # Another agency's files don't count.
    other_owner = await make_user(db_session, full_name="Other", email="other@agency.example")
    other = await make_agency(db_session, owner=other_owner, name="Elsewhere")
    other_project = await make_project(db_session, agency=other, created_by=other_owner)
    elsewhere = await client.post(
        f"/agencies/{other.id}/projects/{other_project.id}/files",
        files={"file": ("a.txt", b"x" * 30)},
        headers=auth_headers(other_owner),
    )
    assert elsewhere.status_code == 201

    await _send(client, ctx, VIDEO)  # 25 of 30
    late = (await _start(client, ctx, size=5)).json()["id"]
    work = f"/agencies/{ctx['agency'].id}/projects/{ctx['project'].id}"
    task_list = (await client.post(f"{work}/task-lists", json={"name": "To do"}, headers=member)).json()
    task = await client.post(f"{work}/tasks", json={"title": "Edit", "list_id": task_list["id"]}, headers=member)
    assert task.status_code == 201, task.text
    on_task = f"{work}/tasks/{task.json()['id']}/files"
    attached = await client.post(on_task, files={"file": ("a.png", b"xxx", "image/png")}, headers=member)
    assert attached.status_code == 201, attached.text  # 28 of 30: a task's file counts once

    usage = (await client.get(f"/agencies/{ctx['agency'].id}/plan", headers=member)).json()
    assert (usage["usage"]["storage_bytes"], usage["limits"]["max_storage_bytes"]) == (28, 30)

    full = "This file doesn't fit in the "
    for refused in (
        await _staff_start(client, ctx, 3),
        await client.post(ctx["staff"], files={"file": ("b.txt", b"xxx")}, headers=member),
        await client.post(on_task, files={"file": ("b.png", b"xxx", "image/png")}, headers=member),
    ):
        assert refused.status_code == 402
        assert refused.json()["detail"].startswith(full)
    for refused in (
        await _start(client, ctx, size=3),
        await client.post(f"{ctx['portal']}/canvas/files", files={"file": ("b.pdf", b"xxx")}, headers=casey),
    ):
        assert refused.status_code == 409
        assert "message the team" in refused.json()["detail"]

    # One that had room when it started, but not by the time it finished.
    upload = f"{ctx['portal']}/uploads/{late}"
    assert (await client.put(f"{upload}/parts/1", content=b"xxxxx", headers=casey)).status_code == 204
    assert (await client.post(f"{upload}/finish", headers=casey)).status_code == 409
    assert (await db_session.scalars(select(FileUpload))).all() == []

    # Paid plans have no total.
    await _on_plan(db_session, ctx, "starter")
    assert (await _staff_start(client, ctx, 3)).status_code == 201

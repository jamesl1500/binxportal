"""Where uploaded bytes live — S3 when ``UPLOAD_BUCKET`` is set (production
and staging), local disk otherwise (dev and tests).

Every upload belongs to an *area* — ``projects``, ``messages`` or
``agencies`` (which also holds client logos and user avatars/covers, under
its ``clients/`` and ``users/`` prefixes). On S3 an area is a key prefix in
the one bucket; on local disk it's that area's ``*_upload_dir`` setting.

The value saved into a row's ``storage_path`` says which backend holds it:
``s3://<bucket>/<key>`` for S3, a plain filesystem path for local disk. Reads
and deletes go by that value, not by the current config, so rows written
before a switch (a dev database full of local paths, say) keep working.

boto3 is sync, so every S3 call runs in a thread — same as core/email.py.
Deletes are best-effort, same as the old unlink-quietly helpers: a storage
hiccup should never block removing the row that points at the bytes.
"""

import asyncio
import logging
import shutil
from pathlib import Path
from urllib.parse import quote

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException, status
from fastapi.responses import FileResponse, Response, StreamingResponse
from starlette.background import BackgroundTask

from binx_api.core.config import get_settings
from binx_api.core.errors import capture_error

logger = logging.getLogger("binx_api.storage")
settings = get_settings()

_S3_SCHEME = "s3://"
# S3's DeleteObjects limit per call.
_DELETE_BATCH = 1000
_STREAM_CHUNK_BYTES = 64 * 1024
# How large files are cut up on the way in. S3 wants at least 5MB for every
# part but the last; binx-web's proxy passes on at most 10MB per request.
PART_BYTES = 8 * 1024 * 1024

# Area -> the Settings field holding its local-disk root.
_LOCAL_DIR_SETTINGS = {
    "projects": "project_upload_dir",
    "messages": "message_upload_dir",
    "agencies": "agency_upload_dir",
}

_s3_client = None


def _get_s3_client():
    global _s3_client
    if _s3_client is None:
        _s3_client = boto3.client("s3", region_name=settings.aws_region)
    return _s3_client


def _local_root(area: str) -> Path:
    return Path(getattr(settings, _LOCAL_DIR_SETTINGS[area]))


def _split_s3(storage_path: str) -> tuple[str, str]:
    bucket, _, key = storage_path.removeprefix(_S3_SCHEME).partition("/")
    return bucket, key


async def save(area: str, key: str, content: bytes, *, content_type: str) -> str:
    """Store ``content`` under ``{area}/{key}`` and return the ``storage_path``
    to record on the row."""
    if settings.upload_bucket:
        bucket = settings.upload_bucket
        full_key = f"{area}/{key}"
        await asyncio.to_thread(
            _get_s3_client().put_object, Bucket=bucket, Key=full_key, Body=content, ContentType=content_type
        )
        return f"{_S3_SCHEME}{bucket}/{full_key}"

    path = _local_root(area) / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    return str(path)


# ---- Large files, in parts ----
# S3's multipart upload, or on local disk a folder of numbered pieces next to
# where the file will be. Which parts have arrived is asked of the storage
# itself rather than tracked, so the two can't disagree.


def _parts_dir(storage_path: str) -> Path:
    return Path(f"{storage_path}.parts")


async def start_parts(area: str, key: str, *, content_type: str) -> tuple[str, str | None]:
    """The ``storage_path`` the finished file will have, and S3's id for the
    upload (None on local disk). The other calls here need both."""
    if settings.upload_bucket:
        bucket, full_key = settings.upload_bucket, f"{area}/{key}"
        started = await asyncio.to_thread(
            _get_s3_client().create_multipart_upload, Bucket=bucket, Key=full_key, ContentType=content_type
        )
        return f"{_S3_SCHEME}{bucket}/{full_key}", started["UploadId"]
    path = str(_local_root(area) / key)
    _parts_dir(path).mkdir(parents=True, exist_ok=True)
    return path, None


async def save_part(storage_path: str, upload_id: str | None, number: int, content: bytes) -> None:
    """Store part ``number`` (from 1), replacing it if it was sent before."""
    if upload_id is not None:
        bucket, key = _split_s3(storage_path)
        await asyncio.to_thread(
            _get_s3_client().upload_part, Bucket=bucket, Key=key, UploadId=upload_id, PartNumber=number, Body=content
        )
        return
    await asyncio.to_thread((_parts_dir(storage_path) / str(number)).write_bytes, content)


async def finish_parts(storage_path: str, upload_id: str | None, *, size: int) -> bool:
    """Join the parts into the file. False, changing nothing, if they don't
    add up to ``size`` yet."""
    if upload_id is None:
        return await asyncio.to_thread(_join_local_parts, storage_path, size)
    bucket, key = _split_s3(storage_path)
    # One page lists 1,000 parts, which is 8GB.
    listed = await asyncio.to_thread(_get_s3_client().list_parts, Bucket=bucket, Key=key, UploadId=upload_id)
    parts = listed.get("Parts", [])
    if sum(part["Size"] for part in parts) != size:
        return False
    await asyncio.to_thread(
        _get_s3_client().complete_multipart_upload,
        Bucket=bucket,
        Key=key,
        UploadId=upload_id,
        MultipartUpload={"Parts": [{"PartNumber": part["PartNumber"], "ETag": part["ETag"]} for part in parts]},
    )
    return True


def _join_local_parts(storage_path: str, size: int) -> bool:
    folder = _parts_dir(storage_path)
    parts = sorted(folder.iterdir(), key=lambda part: int(part.name)) if folder.is_dir() else []
    if sum(part.stat().st_size for part in parts) != size:
        return False
    with Path(storage_path).open("wb") as whole:
        for part in parts:
            with part.open("rb") as piece:
                shutil.copyfileobj(piece, whole)
    shutil.rmtree(folder, ignore_errors=True)
    return True


async def abort_parts(storage_path: str, upload_id: str | None) -> None:
    """Best-effort delete of an unfinished upload's parts."""
    if upload_id is None:
        await asyncio.to_thread(shutil.rmtree, _parts_dir(storage_path), ignore_errors=True)
        return
    bucket, key = _split_s3(storage_path)
    try:
        await asyncio.to_thread(_get_s3_client().abort_multipart_upload, Bucket=bucket, Key=key, UploadId=upload_id)
    except (BotoCoreError, ClientError) as exc:
        await capture_error(exc, level="warning", tags={"upstream": "s3"}, context={"path": storage_path})


async def copy(storage_path: str, area: str, key: str) -> str:
    """Copies a stored file to ``{area}/{key}`` (S3 copies it server side)
    and returns the new ``storage_path``. 404s if the source is gone."""
    if storage_path.startswith(_S3_SCHEME):
        bucket, source_key = _split_s3(storage_path)
        target_bucket = settings.upload_bucket or bucket
        full_key = f"{area}/{key}"
        try:
            await asyncio.to_thread(
                _get_s3_client().copy_object,
                Bucket=target_bucket,
                Key=full_key,
                CopySource={"Bucket": bucket, "Key": source_key},
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found") from None
            raise
        return f"{_S3_SCHEME}{target_bucket}/{full_key}"

    source = Path(storage_path)
    if not source.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
    if settings.upload_bucket:
        content = await asyncio.to_thread(source.read_bytes)
        return await save(area, key, content, content_type="application/octet-stream")
    target = _local_root(area) / key
    target.parent.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(shutil.copyfile, source, target)
    return str(target)


async def delete(storage_path: str) -> None:
    """Best-effort delete of one stored file."""
    if storage_path.startswith(_S3_SCHEME):
        bucket, key = _split_s3(storage_path)
        try:
            await asyncio.to_thread(_get_s3_client().delete_object, Bucket=bucket, Key=key)
        except (BotoCoreError, ClientError) as exc:
            # Best effort: the row is gone either way, this just leaves an
            # orphaned object behind.
            await capture_error(exc, level="warning", tags={"upstream": "s3"}, context={"path": storage_path})
        return
    try:
        Path(storage_path).unlink(missing_ok=True)
    except OSError:
        pass


async def delete_prefix(area: str, prefix: str) -> None:
    """Best-effort delete of everything under ``{area}/{prefix}/`` — e.g. all
    of a deleted agency's images. Only covers the currently configured
    backend; a row's own stale-backend file is the per-file delete's job."""
    if not settings.upload_bucket:
        shutil.rmtree(_local_root(area) / prefix, ignore_errors=True)
        return
    try:
        await asyncio.to_thread(_delete_s3_prefix, settings.upload_bucket, f"{area}/{prefix}/")
    except (BotoCoreError, ClientError) as exc:
        await capture_error(exc, level="warning", tags={"upstream": "s3"}, context={"prefix": f"{area}/{prefix}/"})


def _delete_s3_prefix(bucket: str, prefix: str) -> None:
    client = _get_s3_client()
    keys = [
        obj["Key"]
        for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix)
        for obj in page.get("Contents", [])
    ]
    for start in range(0, len(keys), _DELETE_BATCH):
        batch = keys[start : start + _DELETE_BATCH]
        client.delete_objects(Bucket=bucket, Delete={"Objects": [{"Key": k} for k in batch], "Quiet": True})


def _attachment_disposition(filename: str) -> str:
    # Same encoding Starlette's FileResponse uses for its `filename=`, so a
    # download keeps behaving the same whichever backend served it.
    quoted = quote(filename)
    if quoted != filename:
        return f"attachment; filename*=utf-8''{quoted}"
    return f'attachment; filename="{filename}"'


# On every stored-file response. These are user uploads served from the API
# origin: nosniff stops a browser second-guessing the stored type (an "image"
# that's really HTML), and the sandbox CSP means a file opened directly can
# never run script. Neither affects an <img> tag or a download.
_UPLOAD_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    # Same policy binx-web's file proxy sets (lib/file-proxy.ts FILE_RESPONSE_CSP).
    "Content-Security-Policy": (
        "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox"
    ),
}


async def response(
    storage_path: str, *, media_type: str, filename: str | None = None, byte_range: str | None = None
) -> Response:
    """The HTTP response serving a stored file — inline, or as a download
    named ``filename`` when given. 404s if the bytes are gone.

    ``byte_range`` is the request's ``Range`` header: video players ask for
    pieces (Safari plays nothing without them). Local files answer it anyway,
    since FileResponse reads the header itself."""
    if not storage_path.startswith(_S3_SCHEME):
        if not Path(storage_path).is_file():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
        return FileResponse(path=storage_path, filename=filename, media_type=media_type, headers=_UPLOAD_HEADERS)

    bucket, key = _split_s3(storage_path)
    try:
        obj = await asyncio.to_thread(
            _get_s3_client().get_object, Bucket=bucket, Key=key, **({"Range": byte_range} if byte_range else {})
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "InvalidRange":
            raise HTTPException(status.HTTP_416_RANGE_NOT_SATISFIABLE, "That part of the file doesn't exist") from None
        if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found") from None
        raise

    body = obj["Body"]
    headers = {**_UPLOAD_HEADERS, "Content-Length": str(obj["ContentLength"]), "Accept-Ranges": "bytes"}
    if obj.get("ContentRange"):
        headers["Content-Range"] = obj["ContentRange"]
    if obj.get("ETag"):
        headers["ETag"] = obj["ETag"]
    if filename is not None:
        headers["Content-Disposition"] = _attachment_disposition(filename)
    # A sync iterator — Starlette runs it in its threadpool, so reading the
    # body never blocks the event loop.
    return StreamingResponse(
        body.iter_chunks(_STREAM_CHUNK_BYTES),
        status_code=status.HTTP_206_PARTIAL_CONTENT if obj.get("ContentRange") else status.HTTP_200_OK,
        media_type=media_type,
        headers=headers,
        background=BackgroundTask(body.close),
    )

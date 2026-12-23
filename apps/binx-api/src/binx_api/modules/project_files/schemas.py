import mimetypes
import re
import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator, model_validator

_MIME_TYPE = re.compile(r"[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*")


class FileUploadCreate(BaseModel):
    file_name: str = Field(max_length=255)
    # What the browser says it is; often blank for less common types.
    mime_type: str = Field(default="", max_length=255)
    size: int = Field(gt=0)

    @field_validator("file_name")
    @classmethod
    def _plain_name(cls, value: str) -> str:
        """The name alone: no folders, no control characters."""
        name = "".join(c for c in re.split(r"[\\/]", value)[-1] if c.isprintable()).strip()
        if not name:
            raise ValueError("The file needs a name")
        return name

    @model_validator(mode="after")
    def _known_type(self) -> "FileUploadCreate":
        mime_type = self.mime_type.strip().lower()
        if not _MIME_TYPE.fullmatch(mime_type):
            mime_type = mimetypes.guess_type(self.file_name)[0] or "application/octet-stream"
        self.mime_type = mime_type
        return self


class FileUploadRead(BaseModel):
    id: uuid.UUID
    # Every part is this many bytes, except the last, which is what's left.
    part_size: int


class ClientFilesRead(BaseModel):
    files: list["ClientFileRead"]
    # The largest file that can be added.
    max_file_bytes: int


class ClientFileRead(BaseModel):
    id: uuid.UUID
    file_name: str
    mime_type: str
    size: int
    uploaded_by_name: str | None
    # Added by the person asking, so they may remove it.
    is_mine: bool
    created_at: datetime

import uuid

from sqlalchemy import Boolean, ForeignKey, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from binx_api.core.database import Base


# A file on its way up in parts, from staff or a client. Finishing it creates the ProjectFile
# with this row's id and removes the row, so a finish that's retried after a
# dropped connection finds the file it already made.
#
# project_id and uploaded_by_id are SET NULL, not CASCADE: storage keeps the
# parts of an unfinished upload until told to drop them, so the row has to
# outlive its project for the clean-up job to find them.
class FileUpload(Base):
    __tablename__ = "file_uploads"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), default=None, index=True
    )
    uploaded_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), default=None)

    from_client: Mapped[bool] = mapped_column(Boolean, default=False)
    file_name: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(255))
    size: Mapped[int] = mapped_column(Integer)

    # Where the finished file will be, and S3's id for the upload (null on
    # local disk). See core/storage.py.
    storage_path: Mapped[str] = mapped_column(String(1024))
    storage_upload_id: Mapped[str | None] = mapped_column(String(1024), default=None)

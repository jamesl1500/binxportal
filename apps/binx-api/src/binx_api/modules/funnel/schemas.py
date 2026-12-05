from pydantic import BaseModel, Field


class SignupViewCreate(BaseModel):
    source: str | None = Field(default=None, max_length=200)


class FunnelStep(BaseModel):
    key: str
    label: str
    count: int


class FunnelSource(BaseModel):
    source: str
    views: int
    signups: int


class FunnelReport(BaseModel):
    days: int
    steps: list[FunnelStep]
    sources: list[FunnelSource]

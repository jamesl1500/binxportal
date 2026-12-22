from typing import Literal

from pydantic import BaseModel, Field


class SignupViewCreate(BaseModel):
    source: str | None = Field(default=None, max_length=200)


class DemoEventCreate(BaseModel):
    step: Literal["started", "finished"]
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
    # The public demo at /demo. Apart from the steps: signup doesn't need it.
    demo_started: int
    demo_finished: int
    steps: list[FunnelStep]
    sources: list[FunnelSource]

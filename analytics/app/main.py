"""InsureCore analytics service.

Read-only analytics over synthetic insurance data. This service must never
auto-decide underwriting or claims outcomes.
"""

from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel

APP_VERSION = "0.1.0"
SERVICE_NAME = "insurecore-analytics"

app = FastAPI(
    title="InsureCore Analytics",
    version=APP_VERSION,
    description="Claims volume, processing-time, anomaly and risk reporting over synthetic data.",
)


class CheckResult(BaseModel):
    name: str
    status: str
    detail: str | None = None


class HealthData(BaseModel):
    status: str
    service: str
    version: str
    timestamp: datetime


def _resolve_request_id(header_value: str | None) -> str:
    if header_value and 8 <= len(header_value) <= 128:
        if all(char.isalnum() or char in "._:-" for char in header_value):
            return header_value
    return str(uuid4())


@app.middleware("http")
async def correlation_id_middleware(request: Request, call_next: Any) -> Any:
    request_id = _resolve_request_id(request.headers.get("x-request-id"))
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["X-Request-Id"] = request_id
    return response


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, _exc: Exception) -> JSONResponse:
    # Never return stack traces or exception text to clients.
    return JSONResponse(
        status_code=500,
        content={
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected error occurred",
                "requestId": getattr(request.state, "request_id", "unknown"),
            }
        },
    )


@app.get("/health")
def health(request: Request) -> dict[str, Any]:
    data = HealthData(
        status="ok",
        service=SERVICE_NAME,
        version=APP_VERSION,
        timestamp=datetime.now(UTC),
    )
    return {"data": data.model_dump(mode="json"), "meta": {"requestId": request.state.request_id}}


@app.get("/ready")
def ready(request: Request) -> dict[str, Any]:
    checks = [CheckResult(name="core", status="ok", detail="no external dependencies required yet")]
    return {
        "data": {"status": "ready", "checks": [check.model_dump() for check in checks]},
        "meta": {"requestId": request.state.request_id},
    }

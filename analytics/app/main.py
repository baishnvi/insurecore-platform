"""InsureCore analytics and pricing service.

Read-only analytics over synthetic insurance data. This service must never
auto-decide underwriting or claims outcomes; it returns calculations and
descriptive aggregates for human decision makers.
"""

from __future__ import annotations

import os
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from .pricing import PricingRequest, calculate_premium
from .reports import claims_report, portfolio_report, underwriting_report

APP_VERSION = "0.2.0"
SERVICE_NAME = "insurecore-analytics"


def service_token() -> str:
    return os.getenv("ANALYTICS_SERVICE_TOKEN", "sandbox-analytics-token")


app = FastAPI(
    title="InsureCore Pricing and Analytics",
    version=APP_VERSION,
    description="Deterministic pricing and read-only claims/portfolio reporting.",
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


def _request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "unknown")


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
                "requestId": _request_id(request),
            }
        },
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    details = [
        {
            "path": ".".join(str(part) for part in issue.get("loc", []) if part != "body"),
            "message": issue.get("msg", "invalid value"),
            "code": issue.get("type", "invalid"),
        }
        for issue in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "Request validation failed",
                "details": details,
                "requestId": _request_id(request),
            }
        },
    )


def require_service_token(x_service_token: str | None = Header(default=None)) -> None:
    expected = service_token()
    if not x_service_token or x_service_token != expected:
        raise HTTPException(status_code=401, detail="Invalid service token")


@app.get("/health")
def health(request: Request) -> dict[str, Any]:
    data = HealthData(
        status="ok",
        service=SERVICE_NAME,
        version=APP_VERSION,
        timestamp=datetime.now(UTC),
    )
    return {"data": data.model_dump(mode="json"), "meta": {"requestId": _request_id(request)}}


@app.get("/ready")
def ready(request: Request) -> dict[str, Any]:
    checks: list[CheckResult] = [
        CheckResult(name="core", status="ok", detail="pricing and reporting modules loaded")
    ]
    return {
        "data": {"status": "ready", "checks": [check.model_dump() for check in checks]},
        "meta": {"requestId": _request_id(request)},
    }


@app.post("/pricing/quote", dependencies=[Depends(require_service_token)])
def price_quote(payload: PricingRequest, request: Request) -> dict[str, Any]:
    result = calculate_premium(payload)
    return {"data": result.model_dump(), "meta": {"requestId": _request_id(request)}}


@app.get("/reports/portfolio", dependencies=[Depends(require_service_token)])
def portfolio(request: Request) -> dict[str, Any]:
    return {"data": portfolio_report(), "meta": {"requestId": _request_id(request)}}


@app.get("/reports/claims", dependencies=[Depends(require_service_token)])
def claims(request: Request) -> dict[str, Any]:
    return {"data": claims_report(), "meta": {"requestId": _request_id(request)}}


@app.get("/reports/underwriting", dependencies=[Depends(require_service_token)])
def underwriting(request: Request) -> dict[str, Any]:
    return {"data": underwriting_report(), "meta": {"requestId": _request_id(request)}}

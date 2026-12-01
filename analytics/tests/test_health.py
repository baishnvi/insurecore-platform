import uuid

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_returns_versioned_envelope() -> None:
    response = client.get("/health")

    assert response.status_code == 200
    body = response.json()
    assert body["data"]["status"] == "ok"
    assert body["data"]["service"] == "insurecore-analytics"
    assert body["data"]["version"] == "0.1.0"
    assert body["meta"]["requestId"] == response.headers["x-request-id"]
    uuid.UUID(response.headers["x-request-id"])


def test_health_preserves_safe_caller_request_id() -> None:
    response = client.get("/health", headers={"X-Request-Id": "analytics-request-123"})

    assert response.status_code == 200
    assert response.headers["x-request-id"] == "analytics-request-123"
    assert response.json()["meta"]["requestId"] == "analytics-request-123"


def test_health_replaces_unsafe_request_id() -> None:
    response = client.get("/health", headers={"X-Request-Id": "bad id!"})

    assert response.status_code == 200
    assert response.headers["x-request-id"] != "bad id!"
    uuid.UUID(response.headers["x-request-id"])


def test_ready_reports_core_check() -> None:
    response = client.get("/ready")

    assert response.status_code == 200
    body = response.json()
    assert body["data"]["status"] == "ready"
    assert body["data"]["checks"] == [
        {"name": "core", "status": "ok", "detail": "no external dependencies required yet"}
    ]


def test_unknown_route_does_not_leak_internals() -> None:
    response = client.get("/does-not-exist")

    assert response.status_code == 404
    assert "traceback" not in response.text.lower()

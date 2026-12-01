import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.pricing import PricingRequest, calculate_premium

client = TestClient(app)
TOKEN = {"X-Service-Token": "sandbox-analytics-token"}

BASE_PAYLOAD = {
    "productCode": "AUTO_GUARD",
    "ruleVersionId": "11111111-1111-4111-8111-111111111111",
    "effectiveFrom": "2026-01-01",
    "effectiveTo": "2027-01-01",
    "ruleConfig": {
        "base_rate": "0.01",
        "minimum_premium": "450.00",
        "tax_rate": "0.08",
        "underwriting_referral_threshold": "5000.00",
        "exclusions": ["commercial_use"],
        "coverage_rates": [
            {"code": "collision", "rate": "0.018000"},
            {"code": "liability", "rate": "0.009000"},
        ],
    },
    "risk": {"age": 34, "region": "suburban", "usage": "private"},
    "coverages": [
        {"code": "collision", "limit": "50000.00", "deductible": "500.00"},
        {"code": "liability", "limit": "100000.00", "deductible": "0.00"},
    ],
}


def test_pricing_endpoint_returns_deterministic_premium() -> None:
    first = client.post("/pricing/quote", json=BASE_PAYLOAD, headers=TOKEN)
    second = client.post("/pricing/quote", json=BASE_PAYLOAD, headers=TOKEN)

    assert first.status_code == 200
    assert second.status_code == 200
    data = first.json()["data"]
    # 50000*0.018 + 100000*0.009 = 900 + 900 = 1800; tax 8% = 144; total 1944.
    assert data["premium"] == "1944.00"
    assert data["eligible"] is True
    assert data["currency"] == "USD"
    assert data["ruleVersionId"] == BASE_PAYLOAD["ruleVersionId"]
    assert first.json()["data"] == second.json()["data"]


def test_minimum_premium_is_applied() -> None:
    payload = {**BASE_PAYLOAD, "coverages": [{"code": "collision", "limit": "1000.00"}]}
    result = calculate_premium(PricingRequest(**payload))
    assert result.premium == "450.00"


def test_excluded_usage_is_declined_with_reason() -> None:
    payload = {**BASE_PAYLOAD, "risk": {"age": 34, "region": "urban", "usage": "commercial_use"}}
    response = client.post("/pricing/quote", json=payload, headers=TOKEN)
    data = response.json()["data"]
    assert response.status_code == 200
    assert data["eligible"] is False
    assert data["premium"] is None
    assert "EXCLUDED_USAGE" in data["reasons"]


def test_underage_risk_is_declined() -> None:
    payload = {**BASE_PAYLOAD, "risk": {"age": 17, "region": "suburban"}}
    result = calculate_premium(PricingRequest(**payload))
    assert result.eligible is False
    assert "AGE_NOT_ELIGIBLE" in result.reasons


def test_high_premium_flags_underwriting_referral() -> None:
    payload = {
        **BASE_PAYLOAD,
        "ruleConfig": {**BASE_PAYLOAD["ruleConfig"], "underwriting_referral_threshold": "1000.00"},
    }
    result = calculate_premium(PricingRequest(**payload))
    assert result.eligible is True
    assert "UNDERWRITING_REFERRAL_REQUIRED" in result.reasons


def test_invalid_dates_are_rejected() -> None:
    payload = {**BASE_PAYLOAD, "effectiveTo": "2025-12-31"}
    response = client.post("/pricing/quote", json=payload, headers=TOKEN)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"


def test_missing_service_token_is_rejected() -> None:
    response = client.post("/pricing/quote", json=BASE_PAYLOAD)
    assert response.status_code == 401


def test_wrong_service_token_is_rejected() -> None:
    response = client.post(
        "/pricing/quote", json=BASE_PAYLOAD, headers={"X-Service-Token": "wrong"}
    )
    assert response.status_code == 401


def test_negative_limit_is_rejected() -> None:
    payload = {**BASE_PAYLOAD, "coverages": [{"code": "collision", "limit": "-1.00"}]}
    response = client.post("/pricing/quote", json=payload, headers=TOKEN)
    assert response.status_code == 422


@pytest.mark.parametrize("currency_field", ["premium"])
def test_premium_has_two_decimal_places(currency_field: str) -> None:
    result = calculate_premium(PricingRequest(**BASE_PAYLOAD))
    assert result.premium is not None
    whole, fraction = result.premium.split(".")
    assert len(fraction) == 2
    assert whole.isdigit()

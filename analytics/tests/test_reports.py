from fastapi.testclient import TestClient

from app.main import app
from app.reports import compute_claims, compute_portfolio, compute_underwriting

client = TestClient(app)
TOKEN = {"X-Service-Token": "sandbox-analytics-token"}


def test_portfolio_aggregates_by_product_and_status() -> None:
    rows = [
        {"product_code": "AUTO_GUARD", "policy_status": "active", "policy_count": 2, "premium_total": "1000.00"},
        {"product_code": "AUTO_GUARD", "policy_status": "expired", "policy_count": 1, "premium_total": "400.00"},
        {"product_code": "HOME_SHIELD", "policy_status": "active", "policy_count": 1, "premium_total": "800.00"},
    ]
    report = compute_portfolio(rows)

    assert report["policies"]["total"] == 4
    assert report["policies"]["activePremium"] == "1800.00"
    assert report["policies"]["totalPremium"] == "2200.00"
    assert report["policies"]["byStatus"] == {"active": 3, "expired": 1}
    auto = next(item for item in report["products"] if item["productCode"] == "AUTO_GUARD")
    assert auto["policies"] == 3
    assert auto["activePolicies"] == 2
    assert auto["premium"] == "1400.00"


def test_claims_report_computes_loss_ratio_and_settlements() -> None:
    rows = [
        {"status": "approved", "claim_count": 1, "claimed_sum": "2000.00", "approved_sum": "1500.00"},
        {"status": "rejected", "claim_count": 2, "claimed_sum": "1000.00", "approved_sum": "0.00"},
    ]
    report = compute_claims(rows, {"paid_claims": 1, "settled_amount": "1500.00"})

    assert report["claims"]["total"] == 3
    assert report["claims"]["totalClaimed"] == "3000.00"
    assert report["claims"]["totalApproved"] == "1500.00"
    assert report["claims"]["lossRatio"] == "0.50"
    assert report["settlements"]["settledAmount"] == "1500.00"


def test_claims_report_handles_zero_claims() -> None:
    report = compute_claims([], {})
    assert report["claims"]["total"] == 0
    assert report["claims"]["lossRatio"] == "0.00"
    assert report["settlements"]["settledAmount"] == "0.00"


def test_underwriting_report_referral_rate() -> None:
    rows = [
        {"status": "quoted", "quote_count": 3, "avg_premium": "100.00"},
        {"status": "referred", "quote_count": 1, "avg_premium": "200.00"},
    ]
    report = compute_underwriting(rows)
    assert report["quotes"]["total"] == 4
    assert report["quotes"]["referralRate"] == "0.25"
    assert report["quotes"]["averagePremium"] == "125.00"


def test_portfolio_endpoint_requires_service_token(monkeypatch) -> None:
    monkeypatch.setattr("app.main.portfolio_report", lambda: {"policies": {"total": 0}})
    unauthorized = client.get("/reports/portfolio")
    assert unauthorized.status_code == 401

    response = client.get("/reports/portfolio", headers=TOKEN)
    assert response.status_code == 200
    assert response.json()["data"] == {"policies": {"total": 0}}
    assert response.json()["meta"]["requestId"] == response.headers["x-request-id"]


def test_report_endpoints_are_wired(monkeypatch) -> None:
    monkeypatch.setattr("app.main.claims_report", lambda: {"claims": {"total": 1}})
    monkeypatch.setattr("app.main.underwriting_report", lambda: {"quotes": {"total": 2}})
    claims = client.get("/reports/claims", headers=TOKEN)
    underwriting = client.get("/reports/underwriting", headers=TOKEN)
    assert claims.status_code == 200
    assert claims.json()["data"]["claims"]["total"] == 1
    assert underwriting.status_code == 200
    assert underwriting.json()["data"]["quotes"]["total"] == 2

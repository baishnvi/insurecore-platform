"""Deterministic premium calculation.

The pricing engine is the authoritative calculation service. It is pure and
stateless: the product/rule configuration is supplied by the API from the
versioned rule snapshot, so a quote can always be reproduced from its inputs.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from pydantic import BaseModel, Field, field_validator

MONEY_QUANT = Decimal("0.01")


class CoverageInput(BaseModel):
    code: str = Field(min_length=2, max_length=40)
    limit: str
    deductible: str = "0.00"

    @field_validator("limit", "deductible")
    @classmethod
    def validate_money(cls, value: str) -> str:
        try:
            amount = Decimal(value)
        except InvalidOperation as exc:  # pragma: no cover - pydantic catches most cases
            raise ValueError("must be a decimal amount") from exc
        if amount < 0:
            raise ValueError("must not be negative")
        return format(amount.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP), "f")


class PricingRequest(BaseModel):
    productCode: str = Field(min_length=3, max_length=30)
    ruleVersionId: str = Field(min_length=8, max_length=64)
    ruleConfig: dict[str, Any]
    effectiveFrom: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    effectiveTo: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    risk: dict[str, Any]
    coverages: list[CoverageInput] = Field(min_length=1, max_length=30)

    @field_validator("effectiveTo")
    @classmethod
    def validate_dates(cls, value: str, info: Any) -> str:
        start = info.data.get("effectiveFrom")
        if start and value <= start:
            raise ValueError("effectiveTo must be after effectiveFrom")
        return value


class PricingComponent(BaseModel):
    code: str
    label: str
    amount: str
    basis: dict[str, Any] = Field(default_factory=dict)


class PricingResult(BaseModel):
    eligible: bool
    premium: str | None
    currency: str = "USD"
    components: list[PricingComponent]
    reasons: list[str]
    ruleVersionId: str


def _decimal(value: Any, default: str) -> Decimal:
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return Decimal(default)


def _money(value: Decimal) -> str:
    return format(value.quantize(MONEY_QUANT, rounding=ROUND_HALF_UP), "f")


def calculate_premium(request: PricingRequest) -> PricingResult:
    config = request.ruleConfig
    base_rate = _decimal(config.get("base_rate"), "0.01")
    minimum_premium = _decimal(config.get("minimum_premium"), "100.00")
    tax_rate = _decimal(config.get("tax_rate"), "0.05")
    referral_threshold = _decimal(config.get("underwriting_referral_threshold"), "0")
    reasons: list[str] = []

    age_raw = request.risk.get("age", 35)
    try:
        age = int(age_raw)
    except (TypeError, ValueError):
        age = -1
    if age < 18 or age > 100:
        reasons.append("AGE_NOT_ELIGIBLE")

    excluded = config.get("exclusions") or ["commercial_use"]
    usage = str(request.risk.get("usage", ""))
    if usage and usage in excluded:
        reasons.append("EXCLUDED_USAGE")
    if str(request.risk.get("region", "")).lower() in {"sanctioned", "embargoed"}:
        reasons.append("EXCLUDED_REGION")
    if request.risk.get("exported") is True:
        reasons.append("EXCLUDED_RISK")

    coverage_rates: dict[str, Decimal] = {}
    for entry in config.get("coverage_rates") or []:
        if isinstance(entry, dict) and entry.get("code"):
            coverage_rates[str(entry["code"])] = _decimal(entry.get("rate"), "0.01")

    age_factor = Decimal("1.25") if age < 26 else Decimal("1.15") if age > 65 else Decimal("1.00")
    region = str(request.risk.get("region", "suburban"))
    region_factor = {
        "urban": Decimal("1.20"),
        "rural": Decimal("0.90"),
        "suburban": Decimal("1.00"),
    }.get(region, Decimal("1.10"))

    if reasons:
        return PricingResult(
            eligible=False,
            premium=None,
            components=[],
            reasons=reasons,
            ruleVersionId=request.ruleVersionId,
        )

    components: list[PricingComponent] = []
    subtotal = Decimal("0.00")
    for coverage in request.coverages:
        rate = coverage_rates.get(coverage.code, base_rate)
        amount = (
            Decimal(coverage.limit) * rate * age_factor * region_factor
        ).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
        subtotal += amount
        components.append(
            PricingComponent(
                code=coverage.code,
                label=coverage.code.replace("_", " ").title(),
                amount=_money(amount),
                basis={
                    "base_rate": format(rate, "f"),
                    "age_factor": format(age_factor, "f"),
                    "region_factor": format(region_factor, "f"),
                    "limit": coverage.limit,
                },
            )
        )

    tax = (subtotal * tax_rate).quantize(MONEY_QUANT, rounding=ROUND_HALF_UP)
    if tax > 0:
        components.append(
            PricingComponent(
                code="tax",
                label="Taxes and fees",
                amount=_money(tax),
                basis={"tax_rate": format(tax_rate, "f")},
            )
        )
        subtotal += tax

    total = max(subtotal, minimum_premium)
    if referral_threshold > 0 and total >= referral_threshold:
        reasons.append("UNDERWRITING_REFERRAL_REQUIRED")

    return PricingResult(
        eligible=True,
        premium=_money(total),
        components=components,
        reasons=reasons,
        ruleVersionId=request.ruleVersionId,
    )

"""Read-only operational reporting.

Reports are descriptive only. They never write data and never decide an
underwriting or claim outcome.
"""

from __future__ import annotations

import os
from collections import defaultdict
from contextlib import contextmanager
from decimal import Decimal
from typing import Any, Iterator

import psycopg
from psycopg.rows import dict_row


def database_url() -> str:
    return (
        os.getenv("DATABASE_URL")
        or os.getenv("ANALYTICS_DATABASE_URL")
        or "postgresql://insurecore:insurecore_local_only@127.0.0.1:5433/insurecore"
    )


@contextmanager
def read_only_connection() -> Iterator[psycopg.Connection[Any]]:
    # Pin an explicit connect timeout: an unreachable host must fail fast rather
    # than hang a request thread (the backend aborts service calls after 5s).
    with psycopg.connect(
        database_url(), row_factory=dict_row, connect_timeout=5
    ) as connection:
        connection.execute("SET TRANSACTION READ ONLY")
        yield connection


def _decimal(value: Any) -> str:
    return format(Decimal(str(value or 0)).quantize(Decimal("0.01")), "f")


def compute_portfolio(rows: list[dict[str, Any]]) -> dict[str, Any]:
    by_product: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"policies": 0, "activePolicies": 0, "premium": Decimal("0")}
    )
    status_counts: dict[str, int] = defaultdict(int)
    total_premium = Decimal("0")
    active_premium = Decimal("0")
    for row in rows:
        product = str(row["product_code"])
        status = str(row["policy_status"])
        count = int(row["policy_count"])
        premium = Decimal(str(row["premium_total"] or 0))
        bucket = by_product[product]
        bucket["policies"] += count
        bucket["premium"] += premium
        status_counts[status] += count
        total_premium += premium
        if status == "active":
            bucket["activePolicies"] += count
            active_premium += premium

    return {
        "policies": {
            "total": sum(status_counts.values()),
            "byStatus": dict(sorted(status_counts.items())),
            "activePremium": _decimal(active_premium),
            "totalPremium": _decimal(total_premium),
        },
        "products": [
            {
                "productCode": code,
                "policies": data["policies"],
                "activePolicies": data["activePolicies"],
                "premium": _decimal(data["premium"]),
            }
            for code, data in sorted(by_product.items())
        ],
    }


def compute_claims(rows: list[dict[str, Any]], settlement: dict[str, Any]) -> dict[str, Any]:
    by_status: dict[str, dict[str, Any]] = defaultdict(
        lambda: {"count": 0, "claimed": Decimal("0"), "approved": Decimal("0")}
    )
    total_claimed = Decimal("0")
    total_approved = Decimal("0")
    for row in rows:
        status = str(row["status"])
        bucket = by_status[status]
        bucket["count"] += int(row["claim_count"])
        bucket["claimed"] += Decimal(str(row["claimed_sum"] or 0))
        approved = Decimal(str(row["approved_sum"] or 0))
        bucket["approved"] += approved
        total_claimed += Decimal(str(row["claimed_sum"] or 0))
        total_approved += approved

    settled = Decimal(str(settlement.get("settled_amount") or 0))
    paid_claims = int(settlement.get("paid_claims") or 0)
    return {
        "claims": {
            "total": sum(bucket["count"] for bucket in by_status.values()),
            "byStatus": {
                status: {
                    "count": bucket["count"],
                    "claimed": _decimal(bucket["claimed"]),
                    "approved": _decimal(bucket["approved"]),
                }
                for status, bucket in sorted(by_status.items())
            },
            "totalClaimed": _decimal(total_claimed),
            "totalApproved": _decimal(total_approved),
            "lossRatio": _decimal(total_approved / total_claimed) if total_claimed else "0.00",
        },
        "settlements": {
            "paidClaims": paid_claims,
            "settledAmount": _decimal(settled),
        },
    }


def compute_underwriting(rows: list[dict[str, Any]]) -> dict[str, Any]:
    by_status: dict[str, int] = defaultdict(int)
    premium_total = Decimal("0")
    quoted_count = 0
    for row in rows:
        count = int(row["quote_count"])
        by_status[str(row["status"])] += count
        if row.get("avg_premium") is not None:
            premium_total += Decimal(str(row["avg_premium"])) * count
            quoted_count += count
    total = sum(by_status.values())
    referred = by_status.get("referred", 0) + by_status.get("declined", 0)
    return {
        "quotes": {
            "total": total,
            "byStatus": dict(sorted(by_status.items())),
            "referralRate": _decimal(Decimal(referred) / Decimal(total)) if total else "0.00",
            "averagePremium": _decimal(premium_total / quoted_count) if quoted_count else "0.00",
        }
    }


PORTFOLIO_SQL = """
SELECT p.code AS product_code,
       pol.status AS policy_status,
       count(*) AS policy_count,
       COALESCE(sum(pol.premium_total), 0) AS premium_total
  FROM policies pol
  JOIN product_versions pv ON pv.id = pol.product_version_id
  JOIN products p ON p.id = pv.product_id
 GROUP BY p.code, pol.status
"""

CLAIMS_SQL = """
SELECT status, count(*) AS claim_count,
       COALESCE(sum(claimed_amount), 0) AS claimed_sum,
       COALESCE(sum(approved_amount), 0) AS approved_sum
  FROM claims
 GROUP BY status
"""

SETTLEMENT_SQL = """
SELECT count(*) FILTER (WHERE status = 'paid') AS paid_claims,
       COALESCE(sum(amount) FILTER (WHERE status = 'paid'), 0) AS settled_amount
  FROM settlements
"""

UNDERWRITING_SQL = """
SELECT status, count(*) AS quote_count, avg(premium_total) AS avg_premium
  FROM quotes
 GROUP BY status
"""


def portfolio_report() -> dict[str, Any]:
    with read_only_connection() as connection:
        rows = connection.execute(PORTFOLIO_SQL).fetchall()
    return compute_portfolio(rows)


def claims_report() -> dict[str, Any]:
    with read_only_connection() as connection:
        rows = connection.execute(CLAIMS_SQL).fetchall()
        settlement = connection.execute(SETTLEMENT_SQL).fetchone() or {}
    return compute_claims(rows, settlement)


def underwriting_report() -> dict[str, Any]:
    with read_only_connection() as connection:
        rows = connection.execute(UNDERWRITING_SQL).fetchall()
    return compute_underwriting(rows)

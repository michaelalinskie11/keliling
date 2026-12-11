"""Parity: Python engine results are reproducible from the fixture inputs.

This guards the fixture itself: running src/loops.py with each case's seed must
reproduce the summary numbers committed in tests/fixtures/parity.json. The
cross-implementation check (Python vs JS) lives in tests/js/test_parity.test.js.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from loops import generate  # noqa: E402

FIXTURE = ROOT / "tests" / "fixtures" / "parity.json"


def _load_cases():
    if not FIXTURE.exists():
        return []
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


CASES = _load_cases()


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_python_matches_fixture(graph, case):
    routes = generate(graph, case["lon"], case["lat"], case["km"], case["mode"],
                      n_candidates=36, n_results=3, seed=case["seed"])
    expected = case["summary"]
    # both engines must agree on the "no loop here" outcome (Lembang easy)
    if not expected:
        assert routes == [], f"{case['name']}: expected no routes, got {len(routes)}"
        return
    assert len(routes) == len(expected), f"{case['name']}: count {len(routes)} vs {len(expected)}"
    for r, e in zip(routes, expected):
        # the Python side must reproduce its own fixture exactly (same PRNG)
        assert r.distance_km == pytest.approx(e["distance_km"], abs=0.05)
        assert r.ascent_m == pytest.approx(e["ascent_m"], abs=1)
        assert r.score == pytest.approx(e["score"], abs=1e-6)
        assert r.bearing == pytest.approx(e["bearing"], abs=1e-9)

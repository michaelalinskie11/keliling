"""Shared pytest fixtures for Keliling.

The routing graph is shipped committed as ``web/data/graph/graph.bin.gz``; the
``src/network.py`` pickle is gitignored and rebuilt by scripts/01..03. So the
graph-bin loader is the reliable source on a fresh clone, and parity work skips
cleanly when even that file is missing (e.g. a checkout without large files).
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

import graph_bin  # noqa: E402

BIN = graph_bin.BIN_PATH
NAMES = graph_bin.NAMES_PATH


def graph_available() -> bool:
    return BIN.exists() and NAMES.exists()


@pytest.fixture(scope="session")
def graph():
    """The Network rebuilt from the committed browser graph.

    Session-scoped: one parse (~1s) serves every parity/benchmark test.
    """
    if not graph_available():
        pytest.skip("graph.bin.gz / names.json not present; run scripts/01..07")
    return graph_bin.load_graph_bin()

"""Statistics checked against values computable by hand / standard tools."""
import math

from axiom.stats import describe, dominant_spacing, mad_outliers, mann_whitney_u, percentile, tail_exceedance


def test_percentile_type7():
    v = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    assert percentile(v, 50) == 5.5
    assert math.isclose(percentile(v, 90), 9.1)
    assert math.isclose(percentile(v, 99), 9.91)
    assert percentile([42], 99) == 42


def test_describe():
    d = describe([2, 4, 4, 4, 5, 5, 7, 9])
    assert d["n"] == 8 and d["mean"] == 5 and d["max"] == 9 and d["min"] == 2
    assert math.isclose(d["std"], 2.138089935299395)        # sample std
    assert describe([])["n"] == 0


def test_mad_outliers():
    v = [100] * 50 + [101, 99, 102, 98] + [5000]
    assert mad_outliers(v) == [len(v) - 1]


def test_mann_whitney_known_shift():
    a = list(range(0, 50))
    b = list(range(100, 150))
    r = mann_whitney_u(a, b)
    assert r["u"] == 0 and r["p"] < 1e-10 and r["effect"] == 1.0
    same = mann_whitney_u(list(range(40)), list(range(40)))
    assert same["p"] > 0.9


def test_dominant_spacing():
    assert dominant_spacing([0, 40, 80, 120, 160]) == 40
    assert dominant_spacing([1, 2]) is None


def test_tail_test_catches_tail_only_regression():
    # 1000 identical-bulk samples; B has 5% of values pushed far into the tail.
    a = [100 + (i % 10) for i in range(1000)]
    b = [100 + (i % 10) if i % 50 else 5000 for i in range(1000)]   # 2% pushed into the tail
    bulk = mann_whitney_u(a, b)["p"]
    t = tail_exceedance(a, b)
    assert bulk > 0.01                                # bulk test does not flag it at alpha 0.01
    assert t["pb"] > t["pa"] and t["p"] < 1e-4        # tail test does
    assert t["p"] < bulk * 1e-3

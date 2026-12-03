import pytest

from accessmap.housing import parse_address
from accessmap.retrieval.lexical import BM25Index, TrigramIndex, reciprocal_rank_fusion, top_k
from accessmap.retrieval.normalize import normalize


@pytest.mark.parametrize(
    "raw,expected",
    [
        (
            "4210 Southwest 167th Avenue, Beaverton, OR 97007, USA ",
            "4210 sw 167th ave beaverton or 97007",
        ),
        ("4210 SW 167th Ave., Beaverton OR 97007", "4210 sw 167th ave beaverton or 97007"),
        ("New York, New York 10001, United States", "ny ny 10001"),
        ("1 Allée Vauban", "1 allee vauban"),
        ("  ", ""),
        ("Chicago, Illinois", "chicago il"),
    ],
)
def test_normalize(raw, expected):
    assert normalize(raw) == expected


def test_parse_us_address():
    p = parse_address("4761 Southwest Martha Street, Portland, OR 97221, USA ")
    assert p == {
        "street": "4761 Southwest Martha Street",
        "city": "Portland",
        "state": "OR",
        "zip": "97221",
        "country": "USA",
    }


def test_parse_non_us_address():
    p = parse_address("414 Jarvis Street, Fort Erie, ON L2A 2T1, Canada")
    assert p["country"] == "Canada"
    assert p["state"] is None


DOCS = [
    "4210 Southwest 167th Avenue, Beaverton, OR 97007, USA",
    "8350 Southwest 168th Avenue, Beaverton, OR 97007, USA",
    "4761 Southwest Martha Street, Portland, OR 97221, USA",
    "12 Main Street, Springfield, IL 62701, USA",
]


def test_trigram_typo_tolerance():
    idx = TrigramIndex(DOCS)
    assert top_k(idx.scores("4210 sw 167 avnue beavertn"), 1)[0] == 0
    assert top_k(idx.scores("martha st portlnd"), 1)[0] == 2


def test_trigram_empty_query_scores_zero():
    assert TrigramIndex(DOCS).scores("").max() < 0.2


def test_bm25_exact_tokens():
    idx = BM25Index(DOCS)
    assert top_k(idx.scores("8350 168th"), 1)[0] == 1
    assert idx.scores("nonexistent").sum() == 0


def test_rrf_prefers_documents_ranked_high_everywhere():
    fused = reciprocal_rank_fusion([[1, 2, 3], [2, 1]])
    assert fused[3] < fused[1]
    assert fused[3] < fused[2]

from backend.routers.dashboard import _public_document_row, _safe_document_metadata


def test_document_metadata_exposes_only_safe_public_fields():
    metadata = {
        "document_type": "markdown",
        "publish_url": "https://publish.example/doc",
        "source_path": "/private/uploads/manual.pdf",
        "storage_key": "pdfs/private/manual.pdf",
        "service_key": "secret",
        "notes": {"internal": True},
    }

    assert _safe_document_metadata(metadata) == {
        "document_type": "markdown",
        "publish_url": "https://publish.example/doc",
    }


def test_public_document_row_strips_raw_metadata():
    row = {
        "id": "doc-1",
        "filename": "manual.pdf",
        "title": "매뉴얼",
        "total_pages": 10,
        "ingested_at": "2026-07-03T00:00:00Z",
        "metadata": {"document_type": "pdf", "raw": "internal"},
    }

    public_row = _public_document_row(row)

    assert public_row["metadata"] == {"document_type": "pdf"}
    assert "raw" not in public_row["metadata"]

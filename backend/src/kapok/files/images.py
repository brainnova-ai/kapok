"""Images by their content, whatever a browser or website claims they are. Its own module:
the files and the customer logos (customers/favicon.py) both need it."""

# Images by their first bytes. Not SVG: it can carry scripts.
SIGNATURES: list[tuple[bytes, str]] = [
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF87a", "image/gif"),
    (b"GIF89a", "image/gif"),
]


def sniff(data: bytes) -> str | None:
    """The image type the bytes really are (whatever the browser said), or None."""
    for signature, content_type in SIGNATURES:
        if data.startswith(signature):
            return content_type
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None

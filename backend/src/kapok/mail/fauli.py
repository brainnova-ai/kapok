"""Fauli, kapok's sloth, for emails: the app draws him as SVG from pixel maps
(frontend `features/mascot/poses.ts`), which mail clients don't show, so the emails carry
him as a small PNG made from the same map and colors (the light theme's, emails are
always light). tests/test_mail.py checks the map against the frontend's."""

import struct
import zlib

# The vacation face ("facevac" in poses.ts: sunglasses and a flower), as the app shows
# people on vacation. "." is transparent.
VACATION_FACE = (
    "...EEEE.O.",
    ".EEFFFFOWO",
    "EFFWWWWFOE",
    "ENNNNNNNNE",
    "EFNNWWNNFE",
    "EFWWWWWWFE",
    "EFWNWWNWFE",
    ".EFWNNWFE.",
    "..EFFFFE..",
    "...EEEE...",
)

# The --fauli-* colors of the light theme (frontend src/index.css, brand tokens).
COLORS = {
    "E": "033744",  # outline: System Teal
    "N": "002432",  # eyes: Cipher Navy
    "S": "4e727b",  # stripe: Muted Teal
    "F": "84d1bf",  # fur: Syntax Mint
    "D": "64aaa0",  # fur shade
    "W": "fffcf4",  # face: Warm White
    "P": "fcd5b9",  # blush
    "O": "f78837",  # accent: Pulse Orange
}


def _chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def png(rows: tuple[str, ...], scale: int) -> bytes:
    """The pixel map as an RGBA PNG, each pixel `scale` by `scale` (crisp when shown
    smaller on sharp screens)."""
    lines: list[bytes] = []
    for row in rows:
        line = b"".join(
            (bytes.fromhex(COLORS[pixel]) + b"\xff" if pixel in COLORS else b"\0\0\0\0") * scale
            for pixel in row
        )
        lines += [b"\0" + line] * scale  # filter type 0 per line
    header = struct.pack(">IIBBBBB", len(rows[0]) * scale, len(rows) * scale, 8, 6, 0, 0, 0)
    return (
        bytes.fromhex("89504e470d0a1a0a")
        + _chunk(b"IHDR", header)
        + _chunk(b"IDAT", zlib.compress(b"".join(lines)))
        + _chunk(b"IEND", b"")
    )

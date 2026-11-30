"""Write the OpenAPI spec for the frontend client generator (no server needed).

Usage: uv run python -m kapok.openapi [path]  (default: ../frontend/openapi.json)
"""

import json
import sys
from pathlib import Path

from kapok.main import app

DEFAULT_PATH = Path(__file__).resolve().parents[3] / "frontend" / "openapi.json"


def main() -> None:
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PATH
    spec = app.openapi()
    # newline="\n": Windows would write CRLF otherwise (the repo uses LF everywhere).
    path.write_text(json.dumps(spec, indent=2, ensure_ascii=False) + "\n", newline="\n")
    print(f"Wrote {path}")


if __name__ == "__main__":
    main()

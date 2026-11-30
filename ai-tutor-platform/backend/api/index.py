"""Vercel entry point: the FastAPI app as one Python function (see vercel.json). Locally and on a VPS the same app
runs under uvicorn instead (Dockerfile)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # backend/ holds the `app` package

from app.main import app  # noqa: E402,F401  (Vercel serves this ASGI app)

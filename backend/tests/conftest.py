import os
import sys
import tempfile
from pathlib import Path

# Isolated storage + DB per test session; must be set before `app` is imported.
_TMP = Path(tempfile.mkdtemp(prefix="vel-test-"))
os.environ["VEL_DATABASE_URL"] = f"sqlite:///{_TMP / 'test.db'}"
os.environ["VEL_STORAGE_DIR"] = str(_TMP / "storage")
os.environ["VEL_INBOX_DIR"] = str(_TMP / "storage" / "inbox")
os.environ["VEL_LLM_PROVIDER"] = "offline"
os.environ["VEL_OFFLINE_DISCOVERY"] = "none"  # tests never touch the network
os.environ["VEL_ADMIN_EMAIL"] = "owner@test.local"
os.environ["VEL_ADMIN_PASSWORD"] = "owner-password-123"
os.environ.pop("ANTHROPIC_API_KEY", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

from app.db import init_db  # noqa: E402

init_db()
FIXTURES = Path(__file__).parent / "fixtures"
GALLERY = Path(__file__).resolve().parents[2] / "docs" / "output-contract" / "visual_formats_gallery.spec.json"


@pytest.fixture
def fixtures() -> Path:
    return FIXTURES

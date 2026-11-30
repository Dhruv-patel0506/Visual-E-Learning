"""Write the JSON Schema of every contract the desktop app consumes (input to desktop/scripts/gen-types.mjs)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pydantic.json_schema import models_json_schema  # noqa: E402

from app.schemas import (  # noqa: E402
    CourseOutline, Ingredients, ScreenLocate, TimelineStep, TopicLesson, TutorPlan, VisualTimeline, WsAsk, WsCancel,
    WsPing,
)

_, schema = models_json_schema(
    [(m, "validation") for m in (VisualTimeline, TimelineStep, ScreenLocate, CourseOutline, Ingredients, TopicLesson, TutorPlan,
                                 WsAsk, WsCancel, WsPing)], title="TutorContracts")
out = Path(__file__).resolve().parents[2] / "desktop" / "src" / "types" / "schemas.json"
out.write_text(json.dumps(schema, indent=2) + "\n", "utf-8")
print("wrote", out)

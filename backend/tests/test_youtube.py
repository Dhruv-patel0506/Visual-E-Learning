import httpx

from app.pipeline.contracts import LessonSpec, Module, Topic, TopicOutline
from app.pipeline.stages import intelligence as intel
from app.pipeline.validate import validate_lesson
from app.providers.llm import Usage
from app.providers.youtube import YouTube

FAV_ID = "UC" + "a" * 22


def fake_api(req: httpx.Request) -> httpx.Response:
    assert req.url.params["key"] == "k"
    if req.url.path.endswith("/channels"):
        return httpx.Response(200, json={"items": [{"id": FAV_ID}]} if req.url.params["forHandle"] == "@fav" else {"items": []})
    channel = req.url.params.get("channelId")
    vid = "favVideo123" if channel == FAV_ID else "genVideo123"
    items = [{"id": {"videoId": vid}, "snippet": {"title": f"SEO by {channel or 'anyone'}", "channelTitle": "C"}},
             {"id": {"videoId": "bad id!"}, "snippet": {"title": "malformed"}}]
    return httpx.Response(200, json={"items": items})


def yt() -> YouTube:
    return YouTube("k", client=httpx.Client(transport=httpx.MockTransport(fake_api)))


def test_favourite_channel_first_then_general():
    vids = yt().for_topic("SEO basics", ["https://www.youtube.com/@fav", "@unknown"], limit=2)
    assert [v.video_id for v in vids] == ["favVideo123", "genVideo123"]
    assert vids[0].from_favourite and not vids[1].from_favourite


def test_research_attaches_videos_and_validator_rejects_unknown_ids():
    outline = TopicOutline(course_title="c", subject="Marketing", summary="s",
                           topics=[Topic(id="t1", title="SEO", summary="s")])
    y = yt()
    pack = intel.research(outline, None, Usage(), max_searches=1, enabled=False,
                          find_videos=lambda q: y.for_topic(q, [], 1))
    assert [v.video_id for v in pack.topics[0].videos] == ["genVideo123"]
    mod = Module.model_validate({"id": "m1", "title": "x", "blocks": [
        {"type": "video", "title": "ok", "video_id": "genVideo123"},
        {"type": "video", "title": "invented by the model", "video_id": "zzzzzzzzzzz"},
        {"type": "fill_blank", "title": "no blanks", "text": "nothing to fill"},
        {"type": "match", "title": "m", "pairs": [{"left": "a", "right": "1"}, {"left": "b", "right": "2"}]}]})
    spec, rep = validate_lesson(LessonSpec(title="t", modules=[mod]), allowed_videos={"genVideo123"})
    assert [b.type for b in spec.modules[0].blocks] == ["video", "match"] and rep.dropped == 2

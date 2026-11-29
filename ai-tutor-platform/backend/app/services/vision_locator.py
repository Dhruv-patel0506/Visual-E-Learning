"""Screen help: the model returns boxes normalized to 0..1000 over the screenshot; we map them onto the display.

Windows reports display bounds in DIPs (device-independent pixels); the screenshot is taken at physical pixels
(DIP x scaleFactor, e.g. 1.25/1.5/2.0) and resized to 1280px wide. Normalized coordinates are resolution
independent, so mapping is: DIP = norm/1000 x bounds; physical = DIP x scaleFactor. The overlay window draws in
DIPs (CSS pixels), so it uses `dip`; `physical` is returned for native tools and diagnostics.
"""
from __future__ import annotations

from dataclasses import dataclass

from ..schemas import ScreenLocate
from .model_router import Router, Usage


@dataclass(frozen=True)
class Rect:
    x: float
    y: float
    width: float
    height: float


def map_box(box: list[int], *, width: float, height: float, scale_factor: float = 1.0,
            origin_x: float = 0.0, origin_y: float = 0.0) -> tuple[Rect, Rect]:
    """box = [ymin, xmin, ymax, xmax] in 0..1000 -> (dip rect, physical-pixel rect). Swapped edges are normalized."""
    ymin, xmin, ymax, xmax = (max(0, min(1000, v)) for v in box)
    ymin, ymax = sorted((ymin, ymax))
    xmin, xmax = sorted((xmin, xmax))
    dip = Rect(origin_x + xmin / 1000 * width, origin_y + ymin / 1000 * height,
               (xmax - xmin) / 1000 * width, (ymax - ymin) / 1000 * height)
    phys = Rect(dip.x * scale_factor, dip.y * scale_factor, dip.width * scale_factor, dip.height * scale_factor)
    return dip, phys


async def locate(router: Router, question: str, screenshot_webp_b64: str) -> tuple[ScreenLocate, Usage]:
    return await router.locate(question, screenshot_webp_b64)

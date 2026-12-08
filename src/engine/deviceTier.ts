export type DeviceTier = "mobile_low" | "mobile_high" | "desktop";

export interface QualityProfile {
  tier: DeviceTier;
  dpr: number;
  antialias: boolean;
  maxParticles: number;
  surfaceSegments: number;
  labelScale: number;
}

/**
 * Cheap startup profiler. In production, swap in `detect-gpu` (benchmarks by GPU string) —
 * the output contract (QualityProfile) stays the same.
 */
export function detectTier(): QualityProfile {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const cores = navigator.hardwareConcurrency || 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  let gpu = "";
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    if (gl && ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  } catch {
    /* ignore */
  }
  const weakGpu = /Mali-(4|T)|Adreno \(TM\) [3-5]\d\d|PowerVR|SwiftShader|llvmpipe/i.test(gpu);
  const dpr = window.devicePixelRatio || 1;

  if (!mobile) {
    return { tier: "desktop", dpr: Math.min(dpr, 2), antialias: true, maxParticles: 240, surfaceSegments: 64, labelScale: 1 };
  }
  if (weakGpu || cores <= 4 || mem <= 3) {
    return { tier: "mobile_low", dpr: 1, antialias: false, maxParticles: 50, surfaceSegments: 28, labelScale: 1.25 };
  }
  return { tier: "mobile_high", dpr: Math.min(dpr, 1.5), antialias: true, maxParticles: 120, surfaceSegments: 44, labelScale: 1.2 };
}

export function viewportAspect(): "16:9" | "9:16" {
  return window.innerHeight > window.innerWidth ? "9:16" : "16:9";
}

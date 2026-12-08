/** Device hints without pulling three.js into the main bundle. */
export function detectTierSafe(): "mobile_low" | "mobile_high" | "desktop" {
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (!mobile) return "desktop";
  return (navigator.hardwareConcurrency || 4) <= 4 ? "mobile_low" : "mobile_high";
}
export const viewport = (): "16:9" | "9:16" => (innerHeight > innerWidth ? "9:16" : "16:9");

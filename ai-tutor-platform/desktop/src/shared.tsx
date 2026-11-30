// Pieces shared by the website (WebApp) and the optional desktop overlay (App).
import { Component, useState, type ReactNode } from "react";
import { Api } from "./api";

/** Keeps a WebGL failure (old GPU, remote desktop) from taking down the 2D tutor. */
export class Only3D extends Component<{ children: ReactNode; resetKey: string }, { failed: string; key: string }> {
  state = { failed: "", key: "" };
  static getDerivedStateFromError(e: unknown) { return { failed: e instanceof Error ? e.message : String(e) }; }
  static getDerivedStateFromProps(p: { resetKey: string }, s: { failed: string; key: string }) {
    return p.resetKey === s.key ? null : { failed: "", key: p.resetKey };
  }
  render() {
    return this.state.failed
      ? <div className="notice panel" style={{ top: "auto", bottom: 160 }}>3D view unavailable on this PC (WebGL): showing 2D only.</div>
      : this.props.children;
  }
}

export interface Session { token: string; email: string; role: string }

/** PNG data URL from the main process -> WebP base64 (≈5-10x smaller for the vision model). */
export async function toWebpB64(pngDataUrl: string): Promise<string> {
  const img = new Image();
  img.src = pngDataUrl;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext("2d")!.drawImage(img, 0, 0);
  const blob = await new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("WebP encode failed"))), "image/webp", 0.85));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function Login({ server, onServer, onLogin, showServer = true }: { server: string; onServer: (s: string) => void;
  onLogin: (s: Session) => void; showServer?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [url, setUrl] = useState(server);
  const [err, setErr] = useState("");
  const submit = async () => {
    setErr("");
    try {
      const clean = url.replace(/\/+$/, "");
      if (clean !== server) onServer(clean);
      const r = await new Api(clean).login(email, password);
      onLogin({ token: r.token, email: r.email, role: r.role });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <form className="login panel"
      onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <b>✦ AI Tutor</b>
      {showServer && <label>Server<input value={url} onChange={(e) => setUrl(e.target.value)} /></label>}
      <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {err && <div className="err">{err}</div>}
      <button className="btn" disabled={!email || !password}>Sign in</button>
    </form>
  );
}


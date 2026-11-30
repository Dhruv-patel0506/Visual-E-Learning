import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "katex/dist/katex.min.css";
import App from "./App";
import WebApp from "./WebApp";
import "./styles.css";

// One build, two shells: inside the Electron desktop app (its preload adds window.tutor) the optional screen
// overlay; in any browser the full website.
const desktop = "tutor" in window;
document.documentElement.classList.add(desktop ? "desktop-mode" : "web-mode");
createRoot(document.getElementById("root")!).render(<StrictMode>{desktop ? <App /> : <WebApp />}</StrictMode>);

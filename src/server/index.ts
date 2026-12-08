import "./env.js"; // must stay first: engines read their keys at import time
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import app from "./app.js";
import { MODELS } from "./claude.js";
import { engineStatus } from "./engines/index.js";

/* Local / single-server mode: the API plus the built website on one port. */
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, "../../dist");
if (fs.existsSync(dist)) app.use(express.static(dist));

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`CourseCanvas on :${port} · orchestrator ${MODELS.orchestrator} · 3D engines: ${engineStatus().scene_engines.join(" → ") || "none (set an engine key)"}`));

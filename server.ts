import path from "node:path";
import express from "express";
import { ensureDataDirs } from "./server/paths.ts";
import { projectsRouter } from "./server/routes/projects.ts";
import { clipsRouter } from "./server/routes/clips.ts";
import {
  mediaRouter,
  streamersRouter,
  systemRouter,
  templatesRouter,
} from "./server/routes/meta.ts";
import { studioRouter } from "./server/routes/studio.ts";
import { studio30Router } from "./server/routes/studio30.ts";
import { db30 } from "./server/db30.ts";
import { setRecoveredJobsCount } from "./server/hardware.ts";

ensureDataDirs();
setRecoveredJobsCount(db30.recoverInterruptedJobs());

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === "production";

app.disable("x-powered-by");
app.use(express.json({ limit: "6mb" }));

// API Routers (mirrors modular FastAPI APIRouter architecture)
app.use("/api/projects", projectsRouter);
app.use("/api/clips", clipsRouter);
app.use("/api/templates", templatesRouter);
app.use("/api/streamers", streamersRouter);
app.use("/api/media", mediaRouter);
app.use("/api/studio", studioRouter);
app.use("/api/v3", studio30Router);
app.use("/api", systemRouter);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API route not found" });
});

async function start() {
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, host: "0.0.0.0", port: PORT },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`boCut Studio 3.0 Autonomous Creator Engine listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

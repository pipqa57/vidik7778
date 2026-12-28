import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const BASE = process.env.BOCUT_TEST_URL || "http://127.0.0.1:3000";

async function req(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> HTTP ${res.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

async function run() {
  // 1. Engine capabilities & real GPU probe
  const eng = await req("GET", "/api/v3/engine/capabilities?refresh=1");
  assert.ok(eng.encoders.length >= 6, "Expected encoder matrix");
  assert.ok(eng.recommendedEncoder, "Expected recommended encoder");
  console.log("[PASS] Engine probe:", eng.recommendedEncoder, "cpu:", eng.cpuCount);

  // 2. Windows Desktop bundle
  const bundle = await req("GET", "/api/v3/desktop/bundle");
  assert.ok(bundle.files.some((f) => f.filename === "bocut_desktop.py"));
  assert.ok(bundle.files.some((f) => f.filename === "build_installer.iss"));
  console.log("[PASS] Windows pywebview bundle:", bundle.files.length, "files");

  // 3. Create sample project & analyze
  const created = await req("POST", "/api/projects/sample", {
    title: "Studio 3.0 E2E",
    profile: "stream",
    targetAspect: "9:16",
    autoAnalyze: true,
  });
  const pid = created.project.id;
  try {
    let detail;
    for (let i = 0; i < 60; i++) {
      detail = await req("GET", `/api/projects/${pid}`);
      if (["review", "ready", "error"].includes(detail.project.status)) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.ok(["review", "ready"].includes(detail.project.status), "Analysis failed");
    assert.ok(detail.candidates.length >= 1, "Expected candidates");
    console.log("[PASS] Sample analysis:", detail.candidates.length, "candidates");

    // 4. Multimodal frame analysis
    const mm = await req("POST", `/api/v3/projects/${pid}/multimodal`);
    assert.ok(mm.frames.length >= 3, "Expected multimodal frames");
    const frameRes = await fetch(BASE + mm.frames[0].url);
    assert.equal(frameRes.status, 200, "Expected frame HTTP 200");
    console.log("[PASS] Multimodal:", mm.frames.length, "frames, topic:", mm.topic);

    // 5. Viral Intelligence 2.0
    const viral = await req("POST", `/api/v3/projects/${pid}/viral/evaluate`);
    assert.ok(viral.length >= 1 && viral[0].internalScore >= 0);
    console.log("[PASS] Viral 2.0 top score:", viral[0].internalScore);

    // 6. Reversible Edit Plan (apply + revert)
    const plans = await req("POST", `/api/v3/projects/${pid}/edit-plans/generate`);
    assert.ok(plans.length >= 1);
    const applied = await req("POST", `/api/v3/edit-plans/${plans[0].id}/apply`);
    assert.equal(applied.plan.status, "applied");
    const reverted = await req("POST", `/api/v3/edit-plans/${plans[0].id}/revert`);
    assert.equal(reverted.plan.status, "reverted");
    console.log("[PASS] Reversible Edit Plan apply/revert OK");

    // 7. Gaming Intelligence profile + analyze
    const gp = await req("POST", "/api/v3/gaming/profiles", {
      name: "Test Game Profile",
      genre: "Arena FPS",
      chatKeywords: ["pog", "clutch"],
      audioSpikeDb: -7,
      motionSensitivity: 0.7,
      highlightDurationSec: 12,
      recommendedLayout: "gaming_focus",
      hudZones: [{ label: "Center", xPct: 20, yPct: 20, wPct: 60, hPct: 60 }],
    });
    const gEvents = await req("POST", `/api/v3/projects/${pid}/gaming/analyze`, { profileId: gp.id });
    assert.ok(gEvents.length >= 1);
    await req("DELETE", `/api/v3/gaming/profiles/${gp.id}`);
    console.log("[PASS] Gaming Intel:", gEvents.length, "events");

    // 8. Autonomous AI Director (auto_confirm + confirm)
    const dRun = await req("POST", `/api/v3/projects/${pid}/director/run`, {
      autonomyLevel: "auto_confirm",
      maxClips: 2,
      autoExport: false,
    });
    let polled;
    for (let i = 0; i < 60; i++) {
      polled = await req("GET", `/api/v3/director/runs/${dRun.id}`);
      if (["awaiting_confirmation", "done", "error"].includes(polled.status)) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.equal(polled.status, "awaiting_confirmation");
    const confirmed = await req("POST", `/api/v3/director/runs/${dRun.id}/confirm`);
    assert.equal(confirmed.status, "done");
    assert.ok(confirmed.createdClipIds.length >= 1);
    console.log("[PASS] AI Director confirm:", confirmed.createdClipIds.length, "clips");

    // 9. Content Factory
    const fac = await req("POST", `/api/v3/projects/${pid}/factory/run`, {
      shortsCount: 2,
      horizontalCount: 1,
      podcastCount: 1,
      subtitleVariants: ["tiktok_viral", "clean"],
      autoCovers: true,
      autoPublishDrafts: true,
      autoExport: false,
    });
    assert.equal(fac.status, "done");
    assert.ok(fac.report.clipsCreated >= 3);
    console.log("[PASS] Content Factory:", fac.report.clipsCreated, "clips,", fac.report.publishDraftsCount, "drafts");

    // 10. Creator Workflows (run built-in template)
    const wfState = await req("GET", "/api/v3/workflows");
    const wfRun = await req("POST", `/api/v3/workflows/${wfState.workflows[0].id}/run`, { projectId: pid });
    assert.ok(wfRun.id);
    console.log("[PASS] Creator Workflow enqueued:", wfRun.id);

    // 11. Publishing Center
    const pubList = await req("GET", `/api/v3/publishing?projectId=${pid}`);
    assert.ok(pubList.length >= 1);
    assert.ok(pubList[0].specCheck.items.length >= 2);
    console.log("[PASS] Publishing Center:", pubList.length, "items");

    // 12. 26 Creator Lab Tools catalog + real runs
    const tools = await req("GET", "/api/v3/tools");
    assert.equal(tools.catalog.length, 26, "Expected 26 Creator Lab tools");
    for (const id of ["cps_audit", "loudness_check", "yt_chapters", "storage_policy", "audio_clipping", "approval_checklist"]) {
      const out = await req("POST", `/api/v3/tools/${id}/run`, { projectId: pid });
      assert.ok(out.summary.length > 0);
    }
    console.log("[PASS] Creator Lab: 26 tools catalogued & core tools verified");

    // 13. Real FFmpeg export + ffprobe verification
    const cid = confirmed.createdClipIds[0];
    await req("POST", "/api/clips/export", {
      clipIds: [cid],
      preset: { aspect: "9:16", resolution: "480p", fps: 24, codec: "h264", crf: 26, loudnorm: true, denoise: false, audioCodec: "aac", audioBitrateKbps: 128, presetSpeed: "veryfast" },
    });
    let exported = null;
    for (let i = 0; i < 90; i++) {
      const clips = await req("GET", `/api/clips?projectId=${pid}`);
      const c = clips.find((x) => x.id === cid);
      if (c && ["exported", "error"].includes(c.status)) {
        exported = c;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    assert.equal(exported?.status, "exported", "FFmpeg export failed");
    const mp4 = Buffer.from(await (await fetch(`${BASE}/api/media/export/${cid}`)).arrayBuffer());
    const tmp = "/tmp/studio30_test.mp4";
    fs.writeFileSync(tmp, mp4);
    const probe = JSON.parse(
      execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", tmp]).toString("utf-8")
    );
    assert.ok(probe.streams.some((s) => s.codec_type === "video"));
    assert.ok(probe.streams.some((s) => s.codec_type === "audio"));
    fs.unlinkSync(tmp);
    console.log("[PASS] ffprobe verified MP4:", mp4.length, "bytes");
  } finally {
    await req("DELETE", `/api/projects/${pid}`);
    console.log("[CLEANUP] Deleted test project:", pid);
  }
}

run().catch((err) => {
  console.error("[FAIL]", err);
  process.exit(1);
});

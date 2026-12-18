#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { hydrateReportMedia, normalizeReport, validateReport } from "./schema.mjs";

const TEMPLATE_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "template.html");

const CALLOUT_SELECT_HANDLER =
  "var r=this.closest('.vd-root'),id=this.getAttribute('data-callout-id'),same=this.getAttribute('data-active')==='true';" +
  "r.querySelectorAll('[data-callout-id]').forEach(function(el){el.setAttribute('data-active',(!same&&el.getAttribute('data-callout-id')===id)?'true':'false');});" +
  "if(!same){var c=r.querySelector('.vd-callout-row[data-callout-id=\"'+id+'\"]');if(c&&this.classList.contains('vd-pin'))c.scrollIntoView({behavior:'smooth',block:'nearest'});}";

const CURTAIN_INPUT_HANDLER =
  "var w=this.closest('.vd-curtain-wrap'),v=Number(this.value);" +
  "w.style.setProperty('--split',v+'%');" +
  "w.querySelector('.vd-split-base').textContent=v+'%';" +
  "w.querySelector('.vd-split-head').textContent=(100-v)+'%';";

// 区切り線（‹› のハンドル）をドラッグしても動かせるようにする。
// <script> を使わない書き方に合わせ、ポインターイベントのインライン属性で書く。
const CURTAIN_DRAG_MOVE =
  "var w=this.closest('.vd-curtain-wrap'),c=w.querySelector('.vd-canvas').getBoundingClientRect()," +
  "v=Math.round(Math.max(0,Math.min(100,(event.clientX-c.left)/c.width*100)));" +
  "w.style.setProperty('--split',v+'%');" +
  "w.querySelector('.vd-range').value=String(v);" +
  "w.querySelector('.vd-split-base').textContent=v+'%';" +
  "w.querySelector('.vd-split-head').textContent=(100-v)+'%';";

const CURTAIN_DRAG_START =
  "event.preventDefault();this.setPointerCapture(event.pointerId);this.setAttribute('data-dragging','true');" +
  CURTAIN_DRAG_MOVE;

const CURTAIN_DRAG_CONTINUE = `if(this.getAttribute('data-dragging')==='true'){${CURTAIN_DRAG_MOVE}}`;

const CURTAIN_DRAG_END = "this.removeAttribute('data-dragging');";

function curtainPresetHandler(value) {
  return (
    `var w=this.closest('.vd-curtain-wrap');` +
    `w.style.setProperty('--split','${value}%');` +
    `w.querySelector('.vd-range').value='${value}';` +
    `w.querySelector('.vd-split-base').textContent='${value}%';` +
    `w.querySelector('.vd-split-head').textContent='${100 - value}%';`
  );
}

const ONION_INPUT_HANDLER =
  "var w=this.closest('.vd-onion-wrap'),v=Number(this.value);" +
  "w.style.setProperty('--onion',String(v/100));" +
  "w.querySelector('.vd-onion-val').textContent=v+'%';";

function onionPresetHandler(value) {
  return (
    `var w=this.closest('.vd-onion-wrap');` +
    `w.style.setProperty('--onion','${value / 100}');` +
    `w.querySelector('.vd-range').value='${value}';` +
    `w.querySelector('.vd-onion-val').textContent='${value}%';`
  );
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineCode(text) {
  const escaped = escapeHtml(text);
  return escaped.replace(/`([^`]+)`/g, "<code>$1</code>");
}

function shortSha(sha) {
  return typeof sha === "string" && sha.length >= 7 ? sha.slice(0, 7) : "unknown";
}

function clampPct(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num * 100) / 100));
}

function imageSrc(viewport, side) {
  const preview = viewport?.[`${side}_preview`];
  const full = viewport?.[`${side}_image`];
  const uri = preview?.data_uri || full?.data_uri || "";
  return uri;
}

function imageAlt(viewport, side, fallback) {
  const preview = viewport?.[`${side}_preview`];
  const full = viewport?.[`${side}_image`];
  return preview?.alt || full?.alt || fallback;
}

function renderPinsLayer(callouts, vpName) {
  const matching = callouts.filter((c) => c.viewport === vpName || c.viewport === "both");
  if (!matching.length) return "";

  const nodes = [];
  for (let i = 0; i < callouts.length; i += 1) {
    const c = callouts[i];
    if (c.viewport !== vpName && c.viewport !== "both") continue;
    const pinNumber = i + 1;
    const sevClass = `vd-sev-${escapeHtml(c.severity)}`;
    const idAttr = escapeHtml(c.id);

    if (c.box) {
      const bx = clampPct(c.box.x);
      const by = clampPct(c.box.y);
      const bw = clampPct(c.box.width);
      const bh = clampPct(c.box.height);
      nodes.push(
        `<div class="vd-region-box ${sevClass}" data-callout-id="${idAttr}" data-active="false" ` +
          `style="left:${bx}%;top:${by}%;width:${bw}%;height:${bh}%;" aria-hidden="true"></div>`,
      );
    }

    const x = clampPct(c.x);
    const y = clampPct(c.y);
    nodes.push(
      `<button type="button" class="vd-pin ${sevClass}" data-callout-id="${idAttr}" data-active="false" ` +
        `style="left:${x}%;top:${y}%;" title="${escapeHtml(`${pinNumber}. ${c.title}`)}" ` +
        `aria-label="${escapeHtml(`Callout ${pinNumber}: ${c.title}`)}" ` +
        `onclick="${escapeHtml(CALLOUT_SELECT_HANDLER)}">${pinNumber}</button>`,
    );
  }
  return `<div class="vd-pins-layer">${nodes.join("")}</div>`;
}

function renderViewportStage(vpName, vp, report) {
  const baseSrc = imageSrc(vp, "base");
  const headSrc = imageSrc(vp, "head");
  if (!baseSrc || !headSrc) return "";

  const baseAlt = imageAlt(vp, "base", `${vpName} base (${report.base_ref})`);
  const headAlt = imageAlt(vp, "head", `${vpName} head (${report.head_ref || "PR"})`);
  const pins = renderPinsLayer(report.callouts, vpName);
  const baseBadge = `Base · ${escapeHtml(report.base_ref)}`;
  const headBadge = `Head · ${escapeHtml(shortSha(report.head_sha))}`;
  const dimsLabel = `${vp.width}×${vp.height}`;

  const captionBar = `
        <div class="vd-caption-bar">
          <span class="vd-cap-side vd-cap-base"><span class="vd-cap-dot"></span>${baseBadge}</span>
          <span class="vd-cap-mid">${escapeHtml(dimsLabel)}</span>
          <span class="vd-cap-side vd-cap-head">${headBadge}<span class="vd-cap-dot"></span></span>
        </div>`;

  const curtainHtml = `
    <div class="vd-mode-curtain-view">
      <div class="vd-curtain-wrap vd-frame-shell" style="--split:50%;">
        ${captionBar}
        <div class="vd-canvas">
          <img class="vd-img vd-img-head" src="${escapeHtml(headSrc)}" alt="${escapeHtml(headAlt)}">
          <div class="vd-curtain-base-clip">
            <img class="vd-img vd-img-base" src="${escapeHtml(baseSrc)}" alt="${escapeHtml(baseAlt)}">
          </div>
          <div class="vd-curtain-divider" aria-hidden="true"
            onpointerdown="${escapeHtml(CURTAIN_DRAG_START)}"
            onpointermove="${escapeHtml(CURTAIN_DRAG_CONTINUE)}"
            onpointerup="${escapeHtml(CURTAIN_DRAG_END)}"
            onpointercancel="${escapeHtml(CURTAIN_DRAG_END)}">
            <div class="vd-curtain-knob">&lsaquo;&rsaquo;</div>
          </div>
          ${pins}
        </div>
        <div class="vd-slider-bar">
          <span class="vd-slider-label">Base <strong class="vd-split-base">50%</strong></span>
          <input class="vd-range" type="range" min="0" max="100" value="50"
            aria-label="Curtain wipe between base and head (${escapeHtml(vpName)})"
            oninput="${escapeHtml(CURTAIN_INPUT_HANDLER)}">
          <span class="vd-slider-label">Head <strong class="vd-split-head">50%</strong></span>
          <span class="vd-presets">
            <button type="button" class="vd-preset-btn" onclick="${escapeHtml(curtainPresetHandler(100))}">Base</button>
            <button type="button" class="vd-preset-btn" onclick="${escapeHtml(curtainPresetHandler(50))}">50/50</button>
            <button type="button" class="vd-preset-btn" onclick="${escapeHtml(curtainPresetHandler(0))}">Head</button>
          </span>
        </div>
      </div>
    </div>`;

  const splitHtml = `
    <div class="vd-mode-split-view">
      <div class="vd-split-pane is-base">
        <div class="vd-split-head">
          <span>${baseBadge}</span>
          <code>${escapeHtml(shortSha(report.base_sha))}</code>
        </div>
        <div class="vd-canvas">
          <img class="vd-img" src="${escapeHtml(baseSrc)}" alt="${escapeHtml(baseAlt)}">
        </div>
      </div>
      <div class="vd-split-pane is-head">
        <div class="vd-split-head">
          <span>${headBadge}</span>
          <code>${escapeHtml(shortSha(report.head_sha))}</code>
        </div>
        <div class="vd-canvas">
          <img class="vd-img" src="${escapeHtml(headSrc)}" alt="${escapeHtml(headAlt)}">
          ${pins}
        </div>
      </div>
    </div>`;

  const onionHtml = `
    <div class="vd-mode-onion-view">
      <div class="vd-onion-wrap vd-frame-shell" style="--onion:0.5;">
        ${captionBar}
        <div class="vd-canvas">
          <img class="vd-img" src="${escapeHtml(baseSrc)}" alt="${escapeHtml(baseAlt)}">
          <img class="vd-img vd-img-onion-head" src="${escapeHtml(headSrc)}" alt="${escapeHtml(headAlt)}">
          ${pins}
        </div>
        <div class="vd-slider-bar">
          <span class="vd-slider-label">Base</span>
          <input class="vd-range" type="range" min="0" max="100" value="50"
            aria-label="Onion-skin head opacity (${escapeHtml(vpName)})"
            oninput="${escapeHtml(ONION_INPUT_HANDLER)}">
          <span class="vd-slider-label">Head <strong class="vd-onion-val">50%</strong></span>
          <span class="vd-presets">
            <button type="button" class="vd-preset-btn" onclick="${escapeHtml(onionPresetHandler(0))}">0%</button>
            <button type="button" class="vd-preset-btn" onclick="${escapeHtml(onionPresetHandler(50))}">50%</button>
            <button type="button" class="vd-preset-btn" onclick="${escapeHtml(onionPresetHandler(100))}">100%</button>
          </span>
        </div>
      </div>
    </div>`;

  return `<div class="vd-vp vd-vp-${vpName}">${curtainHtml}${splitHtml}${onionHtml}</div>`;
}

function renderCalloutsSection(callouts) {
  if (!callouts.length) return "";
  const rows = callouts.map((c, idx) => {
    const num = idx + 1;
    const sev = escapeHtml(c.severity);
    const idAttr = escapeHtml(c.id);
    const vpAttr = escapeHtml(c.viewport);
    const selector = c.selector || c.file || c.title;
    const note = c.description || c.title;
    const vpChip = c.viewport !== "both" ? `<span class="vd-chip">${escapeHtml(c.viewport)}</span>` : "";

    return (
      `<button type="button" class="vd-callout-row vd-sev-${sev}" data-callout-id="${idAttr}" ` +
      `data-vp="${vpAttr}" data-active="false" title="${escapeHtml(c.title)}" ` +
      `onclick="${escapeHtml(CALLOUT_SELECT_HANDLER)}">` +
      `<span class="vd-callout-num">${num}</span>` +
      `<span class="vd-chip">${escapeHtml(selector)}</span>` +
      `<span class="vd-tag vd-tag-${sev}">${sev}</span>` +
      `<span class="vd-callout-note">${formatInlineCode(note)}</span>` +
      vpChip +
      `</button>`
    );
  });

  return `
    <section class="vd-section vd-callouts" aria-label="Pinned changed DOM regions">
      <div class="vd-section-header">
        <h2 class="vd-section-title">Pins (${callouts.length})</h2>
        <span class="vd-section-sub">Click a pin or row to highlight</span>
      </div>
      <div class="vd-callouts-list">${rows.join("")}</div>
    </section>`;
}

function renderChecksDrawer(checks) {
  const cons = checks.console;
  const net = checks.network;
  const hasFailures = cons.head_errors > 0 || net.head_failed > 0;
  const hasWarnings = cons.head_warnings > 0;

  const pillClass = hasFailures ? "vd-pill-danger" : hasWarnings ? "vd-pill-issues" : "vd-pill-passed";
  const pillText = hasFailures
    ? `${cons.head_errors} console err · ${net.head_failed} failed req`
    : hasWarnings
      ? `0 errors · ${cons.head_warnings} warning${cons.head_warnings === 1 ? "" : "s"}`
      : "Clean · 0 errors";

  const networkRows = net.requests.length
    ? net.requests
        .map((req) => {
          const code = Number(req.status) || 0;
          const statusCls = req.ok === false || code >= 400 || code === 0 ? "vd-status-err" : code >= 300 ? "vd-status-warn" : "vd-status-ok";
          const duration = typeof req.duration_ms === "number" ? `${req.duration_ms} ms` : "—";
          return (
            `<tr>` +
            `<td><code>${escapeHtml(req.env || "head")}</code></td>` +
            `<td><code>${escapeHtml(req.method || "GET")}</code></td>` +
            `<td><code>${escapeHtml(req.path || "/")}</code></td>` +
            `<td><span class="vd-status-code ${statusCls}">${escapeHtml(code || "ERR")}</span></td>` +
            `<td>${escapeHtml(duration)}</td>` +
            `<td>${formatInlineCode(req.note || "")}</td>` +
            `</tr>`
          );
        })
        .join("")
    : `<tr><td colspan="6" style="color:var(--fg-muted);">No individual network requests recorded.</td></tr>`;

  const consoleRows = cons.entries.length
    ? cons.entries
        .map((entry) => {
          const level = String(entry.level || "info").toLowerCase();
          const lvlCls = level === "error" ? "vd-status-err" : level === "warning" || level === "warn" ? "vd-status-warn" : "vd-status-ok";
          return (
            `<tr>` +
            `<td><code>${escapeHtml(entry.env || "head")}</code></td>` +
            `<td><span class="vd-status-code ${lvlCls}">${escapeHtml(level)}</span></td>` +
            `<td>${formatInlineCode(entry.text || "")}</td>` +
            `<td><code>${escapeHtml(entry.location || "—")}</code></td>` +
            `</tr>`
          );
        })
        .join("")
    : `<tr><td colspan="4" style="color:var(--fg-muted);">No console errors or warnings captured.</td></tr>`;

  return `
    <details class="vd-drawer">
      <summary>
        <span class="vd-drawer-left"><span class="vd-caret">&#9654;</span>Console &amp; Network Checks</span>
        <span class="vd-pill ${pillClass}">${escapeHtml(pillText)}</span>
      </summary>
      <div class="vd-drawer-body">
        <div class="vd-checks-grid">
          <div class="vd-check-box">
            <div class="vd-check-label">Console</div>
            <div class="vd-check-value">Base: ${cons.base_errors} errors &middot; Head: ${cons.head_errors} errors, ${cons.head_warnings} warnings</div>
          </div>
          <div class="vd-check-box">
            <div class="vd-check-label">Network</div>
            <div class="vd-check-value">Base: ${net.base_failed} failed &middot; Head: ${net.head_failed} failed of ${net.head_total} requests</div>
          </div>
        </div>
        <div class="vd-table-wrap">
          <table class="vd-table" aria-label="Network requests">
            <thead>
              <tr><th>Env</th><th>Method</th><th>Path</th><th>Status</th><th>Time</th><th>Note</th></tr>
            </thead>
            <tbody>${networkRows}</tbody>
          </table>
        </div>
        <div class="vd-table-wrap" style="margin-top:12px;">
          <table class="vd-table" aria-label="Console entries">
            <thead>
              <tr><th>Env</th><th>Level</th><th>Message</th><th>Location</th></tr>
            </thead>
            <tbody>${consoleRows}</tbody>
          </table>
        </div>
      </div>
    </details>`;
}

function renderStepsDrawer(walkthrough) {
  const steps = walkthrough.steps || [];
  if (!steps.length) return "";
  const passedCount = steps.filter((s) => s.status === "passed").length;
  const failedCount = steps.filter((s) => s.status === "failed").length;
  const pillClass = failedCount > 0 ? "vd-pill-danger" : "vd-pill-passed";

  const rows = steps.map((step, idx) => {
    const symbol = step.status === "passed" ? "&#10003;" : step.status === "failed" ? "&#10005;" : "&#8226;";
    const detail = step.actual || step.action || step.note || "";
    return (
      `<li class="vd-step">` +
      `<span class="vd-step-mark vd-step-${escapeHtml(step.status)}" aria-label="${escapeHtml(step.status)}">${symbol}</span>` +
      `<div>` +
      `<div class="vd-step-title">${idx + 1}. ${escapeHtml(step.title)}</div>` +
      (detail ? `<p class="vd-step-detail">${formatInlineCode(detail)}</p>` : "") +
      `</div>` +
      `</li>`
    );
  });

  return `
    <details class="vd-drawer">
      <summary>
        <span class="vd-drawer-left"><span class="vd-caret">&#9654;</span>Walkthrough Flow: ${escapeHtml(walkthrough.flow_title)}</span>
        <span class="vd-pill ${pillClass}">${passedCount}/${steps.length} passed</span>
      </summary>
      <div class="vd-drawer-body">
        <ol class="vd-steps">${rows.join("")}</ol>
      </div>
    </details>`;
}

function renderTouchedFilesSection(files) {
  if (!files.length) return "";
  const items = files.map((file) => {
    const adds = Number.isInteger(file.additions) ? `<span class="vd-diff-add">+${file.additions}</span>` : "";
    const dels = Number.isInteger(file.deletions) ? `<span class="vd-diff-del">-${file.deletions}</span>` : "";
    const surface = file.surface ? `<span class="vd-chip">${escapeHtml(file.surface)}</span>` : "";
    return `<li class="vd-file-pill">${surface}<code>${escapeHtml(file.path)}</code>${adds}${dels}</li>`;
  });

  return `
    <section class="vd-section" aria-label="Touched files">
      <div class="vd-section-header">
        <h2 class="vd-section-title">Touched Files (${files.length})</h2>
      </div>
      <ul class="vd-files">${items.join("")}</ul>
    </section>`;
}

function renderLimitationsSection(limitations) {
  if (!limitations.length) return "";
  const items = limitations.map((line) => `<li>${formatInlineCode(line)}</li>`).join("");
  return `
    <section class="vd-callout-banner" aria-label="Limitations">
      <strong>Notes &amp; limitations</strong>
      <ul>${items}</ul>
    </section>`;
}

export function renderHtml(rawReport, { baseRef, mediaDir } = {}) {
  const errors = validateReport(rawReport);
  if (errors.length) {
    throw new Error(`Invalid walkthrough report:\n- ${errors.join("\n- ")}`);
  }

  const report = mediaDir
    ? hydrateReportMedia(rawReport, mediaDir).hydrated
    : normalizeReport(rawReport);

  if (baseRef) {
    report.base_ref = baseRef;
  }

  const desktopVp = report.viewports.desktop && imageSrc(report.viewports.desktop, "base") && imageSrc(report.viewports.desktop, "head")
    ? report.viewports.desktop
    : null;
  const mobileVp = report.viewports.mobile && imageSrc(report.viewports.mobile, "base") && imageSrc(report.viewports.mobile, "head")
    ? report.viewports.mobile
    : null;
  const hasVisuals = Boolean(desktopVp || mobileVp);
  const defaultDesktop = Boolean(desktopVp);

  const stateInputs = hasVisuals
    ? [
        `<input class="vd-state" type="radio" name="vd-mode" id="vd-mode-curtain" checked>`,
        `<input class="vd-state" type="radio" name="vd-mode" id="vd-mode-split">`,
        `<input class="vd-state" type="radio" name="vd-mode" id="vd-mode-onion">`,
        `<input class="vd-state" type="radio" name="vd-vp" id="vd-vp-desktop"${defaultDesktop ? " checked" : ""}>`,
        `<input class="vd-state" type="radio" name="vd-vp" id="vd-vp-mobile"${!defaultDesktop ? " checked" : ""}>`,
        `<input class="vd-state" type="checkbox" id="vd-pins-toggle" checked>`,
      ].join("\n      ")
    : "";

  const statusMeta =
    report.status === "passed"
      ? { cls: "vd-pill-passed", text: report.verdict }
      : report.status === "issues"
        ? { cls: "vd-pill-issues", text: report.verdict }
        : { cls: "vd-pill-blocked", text: report.verdict };

  const consoleErrors = report.checks.console.head_errors;
  const netFailed = report.checks.network.head_failed;
  const steps = report.walkthrough.steps;
  const stepsPassed = steps.filter((s) => s.status === "passed").length;

  const metrics = [
    `<span class="vd-metric"><strong>${report.callouts.length}</strong> changed DOM region${report.callouts.length === 1 ? "" : "s"}</span>`,
    `<span class="vd-metric ${consoleErrors > 0 ? "is-fail" : "is-ok"}"><strong>${consoleErrors}</strong> console error${consoleErrors === 1 ? "" : "s"}</span>`,
    `<span class="vd-metric ${netFailed > 0 ? "is-fail" : "is-ok"}"><strong>${netFailed}</strong> failed request${netFailed === 1 ? "" : "s"} (${report.checks.network.head_total} total)</span>`,
    steps.length
      ? `<span class="vd-metric ${stepsPassed === steps.length ? "is-ok" : "is-warn"}"><strong>${stepsPassed}/${steps.length}</strong> walkthrough steps</span>`
      : "",
  ]
    .filter(Boolean)
    .join("\n        ");

  const desktopLabel = desktopVp?.label || (desktopVp ? `Desktop · ${desktopVp.width}×${desktopVp.height}` : "Desktop (unavailable)");
  const mobileLabel = mobileVp?.label || (mobileVp ? `Mobile · ${mobileVp.width}×${mobileVp.height}` : "Mobile (unavailable)");

  const toolbar = hasVisuals
    ? `
      <div class="vd-toolbar" role="toolbar" aria-label="Visual comparison controls">
        <div class="vd-toolbar-group">
          <div class="vd-seg" role="group" aria-label="Comparison mode">
            <label class="vd-seg-btn" for="vd-mode-curtain">Curtain</label>
            <label class="vd-seg-btn" for="vd-mode-split">Split</label>
            <label class="vd-seg-btn" for="vd-mode-onion">Onion-skin</label>
          </div>
          <div class="vd-seg" role="group" aria-label="Viewport size">
            <label class="vd-seg-btn${desktopVp ? "" : " is-disabled"}" for="vd-vp-desktop">${escapeHtml(desktopLabel)}</label>
            <label class="vd-seg-btn${mobileVp ? "" : " is-disabled"}" for="vd-vp-mobile">${escapeHtml(mobileLabel)}</label>
          </div>
        </div>
        ${
          report.callouts.length
            ? `<label class="vd-pins-btn" for="vd-pins-toggle"><span class="vd-pins-dot"></span>Pins (${report.callouts.length})</label>`
            : ""
        }
      </div>`
    : "";

  const stage = hasVisuals
    ? [
        desktopVp ? renderViewportStage("desktop", desktopVp, report) : "",
        mobileVp ? renderViewportStage("mobile", mobileVp, report) : "",
      ]
        .filter(Boolean)
        .join("\n")
    : `
      <div class="vd-blocked-banner">
        <h3>Visual diff unavailable (${escapeHtml(report.status)})</h3>
        <p>${formatInlineCode(report.summary)}</p>
      </div>`;

  const template = fs.readFileSync(TEMPLATE_PATH, "utf8");
  const replacements = {
    page_title: escapeHtml(`Visual diff · PR #${report.pull_request}`),
    state_inputs: stateInputs,
    status_pill: `<span class="vd-pill ${statusMeta.cls}">${escapeHtml(statusMeta.text)}</span>`,
    pr_number: escapeHtml(String(report.pull_request)),
    flow_pill: report.walkthrough.flow_title
      ? `<span class="vd-pill vd-pill-accent">${escapeHtml(report.walkthrough.flow_title)}</span>`
      : "",
    card_title: escapeHtml(report.pr_title || report.walkthrough.flow_title || `Visual diff for PR #${report.pull_request}`),
    summary: formatInlineCode(report.summary),
    base_label: escapeHtml(`${report.base_ref}@${shortSha(report.base_sha)}`),
    head_label: escapeHtml(`${report.head_ref ? `${report.head_ref}@` : ""}${shortSha(report.head_sha)}`),
    metrics,
    toolbar,
    stage,
    callouts_section: renderCalloutsSection(report.callouts),
    checks_drawer: renderChecksDrawer(report.checks),
    steps_drawer: renderStepsDrawer(report.walkthrough),
    touched_files_section: renderTouchedFilesSection(report.touched_files),
    limitations_section: renderLimitationsSection(report.limitations),
    footer_meta: escapeHtml(`${report.repository} · ${shortSha(report.head_sha)}`),
  };

  let html = template;
  for (const [key, value] of Object.entries(replacements)) {
    html = html.replaceAll(`{{${key}}}`, value);
  }
  return html;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const inputPath = args._[0];
    if (!inputPath) {
      console.error(
        "Usage: node render-html.mjs <report.json> [--media-dir <dir>] [--base-ref <ref>] [--output <file.html>]",
      );
      process.exit(1);
    }
    const raw = JSON.parse(fs.readFileSync(inputPath, "utf8"));
    const html = renderHtml(raw, {
      baseRef: typeof args["base-ref"] === "string" ? args["base-ref"] : process.env.GITHUB_BASE_REF,
      mediaDir: typeof args["media-dir"] === "string" ? args["media-dir"] : undefined,
    });
    if (typeof args.output === "string") {
      fs.mkdirSync(path.dirname(path.resolve(args.output)), { recursive: true });
      fs.writeFileSync(args.output, html, "utf8");
    } else {
      process.stdout.write(html);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

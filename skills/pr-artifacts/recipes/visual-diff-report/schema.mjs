import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ALLOWED_STATUSES = new Set(["passed", "issues", "blocked"]);
export const ALLOWED_SEVERITIES = new Set(["changed", "added", "removed", "warning", "issue"]);
export const ALLOWED_VIEWPORT_SCOPES = new Set(["desktop", "mobile", "both"]);
export const ALLOWED_STEP_STATUSES = new Set(["passed", "failed", "skipped"]);
export const ALLOWED_SURFACES = new Set(["web", "api", "database", "contracts", "docs", "other"]);
export const ALLOWED_VIDEO_FORMATS = new Set(["webm", "mp4"]);

export const SHA_RE = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
export const IMAGE_DATA_URI_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
export const IMAGE_FILE_RE = /^ui-walkthrough-pr-[1-9][0-9]{0,8}\/[A-Za-z0-9._-]+\.(png|webp|jpg|jpeg)$/i;
export const VIDEO_FILE_RE = /^ui-walkthrough-pr-[1-9][0-9]{0,8}\/[A-Za-z0-9._-]+\.(webm|mp4)$/i;

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export const RECOMMENDED_INLINE_HTML_IMAGE_BYTES = 1500 * 1024;
export const MAX_INLINE_HTML_IMAGE_BYTES = 4 * 1024 * 1024;

const MIME_BY_EXT = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webm": "video/webm",
  ".mp4": "video/mp4",
};

export function mimeFromExt(filePath) {
  const ext = path.extname(String(filePath)).toLowerCase();
  return MIME_BY_EXT[ext] || null;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFiniteRange(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function validateMediaRef(ref, label, prNumber, errors, { kind = "image" } = {}) {
  if (!isPlainObject(ref)) {
    errors.push(`${label} must be an object`);
    return;
  }
  const hasFile = typeof ref.file === "string" && ref.file.length > 0;
  const hasDataUri = typeof ref.data_uri === "string" && ref.data_uri.length > 0;

  if (!hasFile && !hasDataUri) {
    errors.push(`${label} must specify either file+sha256 or data_uri`);
    return;
  }

  if (hasDataUri) {
    if (kind !== "image") {
      errors.push(`${label} cannot use data_uri for ${kind} media`);
    } else if (!IMAGE_DATA_URI_RE.test(ref.data_uri)) {
      errors.push(`${label}.data_uri must be a base64 image data URI`);
    }
  }

  if (hasFile) {
    const pattern = kind === "video" ? VIDEO_FILE_RE : IMAGE_FILE_RE;
    if (!pattern.test(ref.file) || ref.file.includes("..")) {
      errors.push(`${label}.file must match ui-walkthrough-pr-<N>/<filename> with a supported ${kind} extension`);
    } else if (Number.isInteger(prNumber)) {
      const expectedPrefix = `ui-walkthrough-pr-${prNumber}/`;
      if (!ref.file.startsWith(expectedPrefix)) {
        errors.push(`${label}.file must reside under ${expectedPrefix}`);
      }
    }
    if (typeof ref.sha256 !== "string" || !SHA256_RE.test(ref.sha256)) {
      errors.push(`${label}.sha256 must be a 64-character lowercase hex SHA-256 digest`);
    }
  }

  if (ref.alt !== undefined && typeof ref.alt !== "string") {
    errors.push(`${label}.alt must be a string when present`);
  }
}

function validateViewport(vp, name, prNumber, errors) {
  if (!isPlainObject(vp)) {
    errors.push(`viewports.${name} must be an object`);
    return;
  }
  if (!Number.isInteger(vp.width) || vp.width < 160 || vp.width > 4096) {
    errors.push(`viewports.${name}.width must be an integer between 160 and 4096`);
  }
  if (!Number.isInteger(vp.height) || vp.height < 160 || vp.height > 4096) {
    errors.push(`viewports.${name}.height must be an integer between 160 and 4096`);
  }
  if (vp.label !== undefined && typeof vp.label !== "string") {
    errors.push(`viewports.${name}.label must be a string when present`);
  }
  validateMediaRef(vp.base_image, `viewports.${name}.base_image`, prNumber, errors);
  validateMediaRef(vp.head_image, `viewports.${name}.head_image`, prNumber, errors);
  if (vp.base_preview !== undefined && vp.base_preview !== null) {
    validateMediaRef(vp.base_preview, `viewports.${name}.base_preview`, prNumber, errors);
  }
  if (vp.head_preview !== undefined && vp.head_preview !== null) {
    validateMediaRef(vp.head_preview, `viewports.${name}.head_preview`, prNumber, errors);
  }
}

export function validateReport(report) {
  const errors = [];
  if (!isPlainObject(report)) {
    return ["report must be a JSON object"];
  }

  if (!ALLOWED_STATUSES.has(report.status)) {
    errors.push(`status must be one of: ${[...ALLOWED_STATUSES].join(", ")}`);
  }

  if (typeof report.repository !== "string" || !REPO_RE.test(report.repository)) {
    errors.push("repository must be in owner/repo format");
  }

  const pr = report.pull_request;
  if (!Number.isInteger(pr) || pr < 1) {
    errors.push("pull_request must be a positive integer");
  }

  if (report.head_sha === null) {
    if (report.status !== "blocked") {
      errors.push("head_sha may only be null when status is blocked");
    }
  } else if (typeof report.head_sha !== "string" || !SHA_RE.test(report.head_sha)) {
    errors.push("head_sha must be a 40- or 64-character lowercase hex commit SHA");
  }

  if (report.base_sha !== null && report.base_sha !== undefined) {
    if (typeof report.base_sha !== "string" || !SHA_RE.test(report.base_sha)) {
      errors.push("base_sha must be null or a 40- or 64-character lowercase hex commit SHA");
    }
  }

  if (typeof report.summary !== "string" || report.summary.trim().length === 0) {
    errors.push("summary must be a non-empty string");
  } else if (report.summary.length > 600) {
    errors.push("summary must be at most 600 characters");
  }

  if (report.walkthrough !== undefined) {
    if (!isPlainObject(report.walkthrough)) {
      errors.push("walkthrough must be an object");
    } else {
      if (typeof report.walkthrough.flow_title !== "string" || !report.walkthrough.flow_title.trim()) {
        errors.push("walkthrough.flow_title must be a non-empty string");
      }
      if (!Array.isArray(report.walkthrough.steps)) {
        errors.push("walkthrough.steps must be an array");
      } else {
        for (let i = 0; i < report.walkthrough.steps.length; i += 1) {
          const step = report.walkthrough.steps[i];
          if (!isPlainObject(step)) {
            errors.push(`walkthrough.steps[${i}] must be an object`);
            continue;
          }
          if (typeof step.title !== "string" || !step.title.trim()) {
            errors.push(`walkthrough.steps[${i}].title must be a non-empty string`);
          }
          if (!ALLOWED_STEP_STATUSES.has(step.status)) {
            errors.push(`walkthrough.steps[${i}].status must be passed, failed, or skipped`);
          }
        }
      }
      if (report.walkthrough.video !== undefined && report.walkthrough.video !== null) {
        const video = report.walkthrough.video;
        validateMediaRef(video, "walkthrough.video", pr, errors, { kind: "video" });
        if (video.format !== undefined && !ALLOWED_VIDEO_FORMATS.has(video.format)) {
          errors.push("walkthrough.video.format must be webm or mp4");
        }
      }
    }
  } else if (report.status !== "blocked") {
    errors.push("walkthrough is required unless status is blocked");
  }

  if (report.viewports !== undefined && report.viewports !== null) {
    if (!isPlainObject(report.viewports)) {
      errors.push("viewports must be an object");
    } else {
      const hasDesktop = report.viewports.desktop !== undefined && report.viewports.desktop !== null;
      const hasMobile = report.viewports.mobile !== undefined && report.viewports.mobile !== null;
      if (hasDesktop) validateViewport(report.viewports.desktop, "desktop", pr, errors);
      if (hasMobile) validateViewport(report.viewports.mobile, "mobile", pr, errors);
      if (!hasDesktop && !hasMobile && report.status !== "blocked") {
        errors.push("viewports must include at least desktop or mobile when status is not blocked");
      }
    }
  } else if (report.status !== "blocked") {
    errors.push("viewports is required unless status is blocked");
  }

  if (report.extra_screenshots !== undefined) {
    if (!Array.isArray(report.extra_screenshots)) {
      errors.push("extra_screenshots must be an array");
    } else {
      for (let i = 0; i < report.extra_screenshots.length; i += 1) {
        const shot = report.extra_screenshots[i];
        validateMediaRef(shot, `extra_screenshots[${i}]`, pr, errors);
        if (isPlainObject(shot) && (typeof shot.title !== "string" || !shot.title.trim())) {
          errors.push(`extra_screenshots[${i}].title must be a non-empty string`);
        }
      }
    }
  }

  if (report.callouts !== undefined) {
    if (!Array.isArray(report.callouts)) {
      errors.push("callouts must be an array");
    } else {
      const seenIds = new Set();
      for (let i = 0; i < report.callouts.length; i += 1) {
        const c = report.callouts[i];
        if (!isPlainObject(c)) {
          errors.push(`callouts[${i}] must be an object`);
          continue;
        }
        const id = String(c.id ?? "").trim();
        if (!id || !/^[A-Za-z0-9_-]{1,32}$/.test(id)) {
          errors.push(`callouts[${i}].id must be 1-32 alphanumeric/hyphen/underscore characters`);
        } else if (seenIds.has(id)) {
          errors.push(`callouts[${i}].id "${id}" is duplicated`);
        } else {
          seenIds.add(id);
        }
        if (!ALLOWED_VIEWPORT_SCOPES.has(c.viewport)) {
          errors.push(`callouts[${i}].viewport must be desktop, mobile, or both`);
        }
        if (!isFiniteRange(c.x, 0, 100) || !isFiniteRange(c.y, 0, 100)) {
          errors.push(`callouts[${i}].x and .y must be numbers between 0 and 100`);
        }
        if (c.box !== undefined && c.box !== null) {
          if (
            !isPlainObject(c.box) ||
            !isFiniteRange(c.box.x, 0, 100) ||
            !isFiniteRange(c.box.y, 0, 100) ||
            !isFiniteRange(c.box.width, 0, 100) ||
            !isFiniteRange(c.box.height, 0, 100)
          ) {
            errors.push(`callouts[${i}].box must have numeric x, y, width, height in 0..100`);
          }
        }
        if (typeof c.title !== "string" || !c.title.trim()) {
          errors.push(`callouts[${i}].title must be a non-empty string`);
        }
        if (typeof c.description !== "string" || !c.description.trim()) {
          errors.push(`callouts[${i}].description must be a non-empty string`);
        }
        if (c.severity !== undefined && !ALLOWED_SEVERITIES.has(c.severity)) {
          errors.push(`callouts[${i}].severity must be one of: ${[...ALLOWED_SEVERITIES].join(", ")}`);
        }
      }
    }
  }

  if (report.checks !== undefined) {
    if (!isPlainObject(report.checks)) {
      errors.push("checks must be an object");
    } else {
      if (report.checks.console !== undefined) {
        const cons = report.checks.console;
        if (!isPlainObject(cons)) {
          errors.push("checks.console must be an object");
        } else {
          for (const key of ["base_errors", "head_errors", "head_warnings"]) {
            if (cons[key] !== undefined && (!Number.isInteger(cons[key]) || cons[key] < 0)) {
              errors.push(`checks.console.${key} must be a non-negative integer`);
            }
          }
          if (cons.entries !== undefined && !Array.isArray(cons.entries)) {
            errors.push("checks.console.entries must be an array");
          }
        }
      }
      if (report.checks.network !== undefined) {
        const net = report.checks.network;
        if (!isPlainObject(net)) {
          errors.push("checks.network must be an object");
        } else {
          for (const key of ["base_failed", "head_failed", "head_total"]) {
            if (net[key] !== undefined && (!Number.isInteger(net[key]) || net[key] < 0)) {
              errors.push(`checks.network.${key} must be a non-negative integer`);
            }
          }
          if (net.requests !== undefined && !Array.isArray(net.requests)) {
            errors.push("checks.network.requests must be an array");
          }
        }
      }
    }
  }

  if (report.touched_files !== undefined) {
    if (!Array.isArray(report.touched_files)) {
      errors.push("touched_files must be an array");
    } else {
      for (let i = 0; i < report.touched_files.length; i += 1) {
        const item = report.touched_files[i];
        if (!isPlainObject(item) || typeof item.path !== "string" || !item.path.trim()) {
          errors.push(`touched_files[${i}].path must be a non-empty string`);
          continue;
        }
        if (item.surface !== undefined && !ALLOWED_SURFACES.has(item.surface)) {
          errors.push(`touched_files[${i}].surface must be one of: ${[...ALLOWED_SURFACES].join(", ")}`);
        }
      }
    }
  }

  if (report.limitations !== undefined) {
    if (!Array.isArray(report.limitations) || !report.limitations.every((s) => typeof s === "string")) {
      errors.push("limitations must be an array of strings");
    }
  }

  return errors;
}

export function normalizeReport(report) {
  const clone = structuredClone(report);
  clone.schema_version = clone.schema_version || "1.0";
  clone.pr_title = typeof clone.pr_title === "string" ? clone.pr_title : "";
  clone.base_ref = typeof clone.base_ref === "string" && clone.base_ref ? clone.base_ref : "main";
  clone.head_ref = typeof clone.head_ref === "string" ? clone.head_ref : "";
  clone.verdict =
    typeof clone.verdict === "string" && clone.verdict.trim()
      ? clone.verdict.trim()
      : clone.status === "passed"
        ? "Walkthrough passed"
        : clone.status === "issues"
          ? "Issues detected"
          : "Walkthrough blocked";

  clone.walkthrough = isPlainObject(clone.walkthrough)
    ? {
        flow_title: clone.walkthrough.flow_title || "Pull request UI walkthrough",
        steps: Array.isArray(clone.walkthrough.steps) ? clone.walkthrough.steps : [],
        video: clone.walkthrough.video ?? null,
      }
    : { flow_title: "Pull request UI walkthrough", steps: [], video: null };

  clone.viewports = isPlainObject(clone.viewports) ? clone.viewports : {};
  clone.extra_screenshots = Array.isArray(clone.extra_screenshots) ? clone.extra_screenshots : [];
  clone.callouts = Array.isArray(clone.callouts)
    ? clone.callouts.map((c, idx) => ({
        ...c,
        id: String(c.id ?? idx + 1),
        severity: c.severity || "changed",
      }))
    : [];

  const cons = clone.checks?.console ?? {};
  const net = clone.checks?.network ?? {};
  clone.checks = {
    console: {
      base_errors: cons.base_errors ?? 0,
      head_errors: cons.head_errors ?? 0,
      head_warnings: cons.head_warnings ?? 0,
      entries: Array.isArray(cons.entries) ? cons.entries : [],
    },
    network: {
      base_failed: net.base_failed ?? 0,
      head_failed: net.head_failed ?? 0,
      head_total: net.head_total ?? (Array.isArray(net.requests) ? net.requests.filter((r) => r.env !== "base").length : 0),
      requests: Array.isArray(net.requests) ? net.requests : [],
    },
  };

  clone.touched_files = Array.isArray(clone.touched_files) ? clone.touched_files : [];
  clone.limitations = Array.isArray(clone.limitations) ? clone.limitations : [];
  return clone;
}

export function verifyStagedFile(mediaRoot, relPath, expectedSha256, maxBytes, expectedPr) {
  if (!mediaRoot) {
    throw new Error(`Cannot resolve staged media file "${relPath}" without --media-dir`);
  }
  const normalizedRel = relPath.replace(/\\/g, "/");
  if (normalizedRel.startsWith("/") || normalizedRel.includes("..")) {
    throw new Error(`Unsafe staged media path: ${relPath}`);
  }
  if (Number.isInteger(expectedPr) && !normalizedRel.startsWith(`ui-walkthrough-pr-${expectedPr}/`)) {
    throw new Error(`Staged media path "${relPath}" does not belong to PR #${expectedPr}`);
  }

  const rootReal = fs.realpathSync(mediaRoot);
  const parts = normalizedRel.split("/").filter(Boolean);
  let cursor = rootReal;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    let stat;
    try {
      stat = fs.lstatSync(cursor);
    } catch {
      throw new Error(`Staged media file not found: ${relPath}`);
    }
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in staged media path: ${relPath}`);
    }
  }

  const stat = fs.lstatSync(cursor);
  if (!stat.isFile()) {
    throw new Error(`Staged media path is not a regular file: ${relPath}`);
  }
  if (stat.size === 0) {
    throw new Error(`Staged media file is empty: ${relPath}`);
  }
  if (stat.size > maxBytes) {
    throw new Error(`Staged media file "${relPath}" (${stat.size} bytes) exceeds ${maxBytes} byte limit`);
  }

  const buffer = fs.readFileSync(cursor);
  const actualSha = crypto.createHash("sha256").update(buffer).digest("hex");
  if (actualSha !== expectedSha256) {
    throw new Error(
      `SHA-256 mismatch for "${relPath}": expected ${expectedSha256}, got ${actualSha}`,
    );
  }

  const mime = mimeFromExt(cursor);
  if (!mime) {
    throw new Error(`Unsupported media file extension: ${relPath}`);
  }

  return { absPath: cursor, buffer, bytes: stat.size, mime, sha256: actualSha };
}

export function hydrateReportMedia(report, mediaRoot, { stageCopyDir = null } = {}) {
  const hydrated = normalizeReport(report);
  const attachments = [];
  const seenFiles = new Map();
  const warnings = [];
  let inlineImageBytes = 0;

  if (stageCopyDir) {
    fs.mkdirSync(stageCopyDir, { recursive: true });
  }

  function resolveRef(ref, { kind = "image", includeAttachment = false, inlineForHtml = false, role = "" } = {}) {
    if (!ref) return null;
    if (!ref.file) {
      if (inlineForHtml && ref.data_uri) {
        inlineImageBytes += Buffer.byteLength(ref.data_uri, "utf8");
      }
      return ref;
    }

    const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
    let verified = seenFiles.get(ref.file);
    if (!verified) {
      verified = verifyStagedFile(mediaRoot, ref.file, ref.sha256, maxBytes, hydrated.pull_request);
      seenFiles.set(ref.file, verified);
      if (stageCopyDir) {
        const destName = path.basename(ref.file);
        const destPath = path.join(stageCopyDir, destName);
        fs.writeFileSync(destPath, verified.buffer);
        verified.stagedCopyPath = destPath;
        verified.stagedFilename = destName;
      }
    }

    if (includeAttachment && !attachments.some((item) => item.file === ref.file)) {
      attachments.push({
        kind,
        role,
        file: ref.file,
        filename: path.basename(ref.file),
        absPath: verified.stagedCopyPath || verified.absPath,
        bytes: verified.bytes,
        mime: verified.mime,
        sha256: verified.sha256,
        alt: ref.alt || "",
      });
    }

    if (inlineForHtml) {
      const dataUri = `data:${verified.mime};base64,${verified.buffer.toString("base64")}`;
      inlineImageBytes += Buffer.byteLength(dataUri, "utf8");
      return { ...ref, data_uri: dataUri, mime: verified.mime, bytes: verified.bytes };
    }

    return { ...ref, mime: verified.mime, bytes: verified.bytes };
  }

  if (hydrated.walkthrough.video) {
    hydrated.walkthrough.video = resolveRef(hydrated.walkthrough.video, {
      kind: "video",
      includeAttachment: true,
      inlineForHtml: false,
      role: "walkthrough_video",
    });
  }

  for (const vpName of ["desktop", "mobile"]) {
    const vp = hydrated.viewports[vpName];
    if (!vp) continue;

    // Full-res images are verified and queued for Markdown native --attach uploads.
    const baseHasPreview = Boolean(vp.base_preview);
    const headHasPreview = Boolean(vp.head_preview);

    vp.base_image = resolveRef(vp.base_image, {
      kind: "image",
      includeAttachment: true,
      inlineForHtml: !baseHasPreview,
      role: `${vpName}_base`,
    });
    vp.head_image = resolveRef(vp.head_image, {
      kind: "image",
      includeAttachment: true,
      inlineForHtml: !headHasPreview,
      role: `${vpName}_head`,
    });

    if (baseHasPreview) {
      vp.base_preview = resolveRef(vp.base_preview, {
        kind: "image",
        includeAttachment: false,
        inlineForHtml: true,
        role: `${vpName}_base_preview`,
      });
    }
    if (headHasPreview) {
      vp.head_preview = resolveRef(vp.head_preview, {
        kind: "image",
        includeAttachment: false,
        inlineForHtml: true,
        role: `${vpName}_head_preview`,
      });
    }
  }

  hydrated.extra_screenshots = hydrated.extra_screenshots.map((shot, idx) =>
    resolveRef(shot, {
      kind: "image",
      includeAttachment: true,
      inlineForHtml: false,
      role: `extra_${idx + 1}`,
    }),
  );

  if (inlineImageBytes > MAX_INLINE_HTML_IMAGE_BYTES) {
    throw new Error(
      `Combined embedded HTML preview images (${inlineImageBytes} bytes) exceed ${MAX_INLINE_HTML_IMAGE_BYTES} byte limit; capture smaller WebP/JPEG previews for base_preview/head_preview.`,
    );
  }
  if (inlineImageBytes > RECOMMENDED_INLINE_HTML_IMAGE_BYTES) {
    warnings.push(
      `Embedded HTML preview images total ${(inlineImageBytes / 1024).toFixed(0)} KiB (above recommended ${(RECOMMENDED_INLINE_HTML_IMAGE_BYTES / 1024).toFixed(0)} KiB budget).`,
    );
  }

  return {
    hydrated,
    attachments,
    warnings,
    stats: {
      verifiedFiles: seenFiles.size,
      attachmentCount: attachments.length,
      inlineImageBytes,
    },
  };
}

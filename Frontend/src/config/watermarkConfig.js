/**
 * Watermark & player deterrent configuration for recorded session playback.
 */
export const TSTP_LOGO_SRC = "/brand/tstp-logo.png";

export const LOGO_WATERMARK_CONFIG = {
  widthRatio: 0.18,
  minWidthPx: 105,
  maxWidthPx: 220,
  aspectRatio: 3.15,
  rotateDeg: -22,
  opacity: 0.30,
  horizontalGapRatio: 2.15,
  verticalGapRatio: 4.1,
  bottomReservedPx: 48,
  positions: [
    { top: "24%", left: "24%" },
    { top: "68%", left: "76%" },
    { top: "24%", left: "76%" },
    { top: "68%", left: "24%" },
  ],
};

export const VIEWER_WATERMARK_CONFIG = {
  opacity: 0.28,
  moveIntervalMs: 25000,
  // Anchors stay clear of the bottom control bar
  positions: [
    { top: "14%", left: "6%" },
    { top: "46%", left: "54%" },
    { top: "64%", left: "8%" },
    { top: "24%", left: "40%" },
    { top: "62%", left: "48%" },
    { top: "42%", left: "10%" },
  ],
};

/**
 * Calculates the actual rendered video rectangle inside a container,
 * accounting for letterboxing / pillarboxing with object-fit: contain.
 */
export function computeRenderedVideoRect({
  containerWidth,
  containerHeight,
  videoWidth,
  videoHeight,
  objectFit = "contain",
}) {
  const cw = Number(containerWidth) || 0;
  const ch = Number(containerHeight) || 0;
  if (cw <= 0 || ch <= 0) {
    return { left: 0, top: 0, width: 0, height: 0 };
  }

  const vw = Number(videoWidth) || 0;
  const vh = Number(videoHeight) || 0;
  if (vw <= 0 || vh <= 0 || objectFit === "cover" || objectFit === "fill") {
    return { left: 0, top: 0, width: cw, height: ch };
  }

  const containerRatio = cw / ch;
  const videoRatio = vw / vh;

  if (videoRatio > containerRatio) {
    const renderedHeight = cw / videoRatio;
    return {
      left: 0,
      top: (ch - renderedHeight) / 2,
      width: cw,
      height: renderedHeight,
    };
  }

  const renderedWidth = ch * videoRatio;
  return {
    left: (cw - renderedWidth) / 2,
    top: 0,
    width: renderedWidth,
    height: ch,
  };
}

/**
 * Computes clamped logo width (~18% of rendered video width, min 105px, max 220px).
 */
export function computeLogoWidthPx(renderedVideoWidth) {
  const rw = Number(renderedVideoWidth) || 0;
  if (rw <= 0) return 150;
  const raw = Math.round(rw * LOGO_WATERMARK_CONFIG.widthRatio);
  return Math.min(
    LOGO_WATERMARK_CONFIG.maxWidthPx,
    Math.max(LOGO_WATERMARK_CONFIG.minWidthPx, raw)
  );
}

/**
 * Computes balanced logo container height using configured width-to-height ratio.
 */
export function computeLogoHeightPx(logoWidthPx) {
  const width = Number(logoWidthPx) || 0;
  const ratio = LOGO_WATERMARK_CONFIG.aspectRatio || 3.15;
  if (width <= 0) return Math.round(150 / ratio);
  return Math.max(30, Math.round(width / ratio));
}

/**
 * Generates a responsive staggered diagonal tile pattern of logo watermarks
 * covering the rendered video frame while clearing the bottom control bar.
 */
export function computeLogoWatermarkTiles({
  videoWidth,
  videoHeight,
  logoWidthPx,
  logoHeightPx,
}) {
  const vw = Number(videoWidth) || 0;
  const vh = Number(videoHeight) || 0;
  const lw = Number(logoWidthPx) || 150;
  const lh = Number(logoHeightPx) || 48;
  if (vw <= 0 || vh <= 0) return [];

  const stepX = Math.max(Math.round(lw * (LOGO_WATERMARK_CONFIG.horizontalGapRatio || 1.65)), lw + 48);
  const stepY = Math.max(Math.round(lh * (LOGO_WATERMARK_CONFIG.verticalGapRatio || 3.1)), lh + 64);

  const usableHeight = Math.max(lh + 20, vh - (LOGO_WATERMARK_CONFIG.bottomReservedPx || 48));
  const rowCount = Math.max(2, Math.floor((usableHeight - lh * 0.6) / stepY) + 1);
  const totalSpanY = (rowCount - 1) * stepY;
  const startY = Math.max(lh * 0.75, (usableHeight - totalSpanY) / 2);

  const marginX = lw * 0.42;
  const centerX = vw / 2;
  const tiles = [];

  for (let r = 0; r < rowCount; r++) {
    const y = Math.round(startY + r * stepY);
    if (y < lh * 0.4 || y > usableHeight - lh * 0.35) continue;

    const rowOffset = r % 2 === 1 ? stepX / 2 : 0;
    const maxK = Math.ceil(vw / stepX) + 1;
    const xs = [];

    for (let k = -maxK; k <= maxK; k++) {
      const x = Math.round(centerX + rowOffset + k * stepX);
      if (x >= marginX && x <= vw - marginX) {
        xs.push(x);
      }
    }

    for (const x of xs) {
      tiles.push({ left: x, top: y });
    }
  }

  return tiles;
}

/**
 * Builds the HTML5 video controlsList attribute string.
 */
export function buildVideoControlsList({
  allowDownload = false,
  allowFullscreen = true,
  extra = "",
} = {}) {
  const tokens = [];
  if (!allowDownload) tokens.push("nodownload");
  tokens.push("noremoteplayback");
  if (!allowFullscreen) tokens.push("nofullscreen");
  if (extra) {
    String(extra)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((t) => {
        if (!tokens.includes(t)) tokens.push(t);
      });
  }
  return tokens.join(" ");
}

function parseVttTimestampMs(ts) {
  const match = String(ts || "")
    .trim()
    .match(/^(?:(\d{1,3}):)?(\d{2}):(\d{2})[.,](\d{3})$/);
  if (!match) return null;
  const hrs = Number(match[1] || 0);
  const mins = Number(match[2] || 0);
  const secs = Number(match[3] || 0);
  const ms = Number(match[4] || 0);
  return ((hrs * 60 + mins) * 60 + secs) * 1000 + ms;
}

function formatVttTimestampMs(totalMs) {
  const safe = Math.max(0, Math.round(totalMs));
  const hrs = Math.floor(safe / 3600000);
  const mins = Math.floor((safe % 3600000) / 60000);
  const secs = Math.floor((safe % 60000) / 1000);
  const ms = safe % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

function splitCaptionText(text, maxChars = 84) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean || clean.length <= maxChars) return clean ? [clean] : [];

  const words = clean.split(" ");
  const chunks = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = word;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Normalizes WebVTT/SRT subtitle text and splits oversized paragraph cues
 * into compact 1-2 line chunks positioned neatly at the bottom of the video.
 */
export function normalizeWebVtt(raw) {
  if (!raw || typeof raw !== "string") return "";
  let text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!text || !text.includes("-->")) return "";

  // Convert SRT comma timestamps (00:00:01,500) to WebVTT dots (00:00:01.500)
  text = text.replace(
    /(\d{2}:\d{2}(?::\d{2})?),(\d{3})(?=\s*(?:-->|\n|$))/g,
    "$1.$2"
  );

  const blocks = text.split(/\n\s*\n/);
  const outputCues = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0 || /^WEBVTT\b/i.test(lines[0])) continue;

    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx === -1) continue;

    const timingLine = lines[arrowIdx];
    const cueMatch = timingLine.match(
      /^((?:\d{1,3}:)?\d{2}:\d{2}\.\d{3})\s+-->\s+((?:\d{1,3}:)?\d{2}:\d{2}\.\d{3})(?:\s+(.*))?$/
    );
    const cueText = lines
      .slice(arrowIdx + 1)
      .join(" ")
      .replace(/<v\s+([^>]+)>/gi, "$1: ")
      .replace(/<\/?[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!cueText) continue;

    if (!cueMatch) {
      outputCues.push(`${timingLine}\n${cueText}`);
      continue;
    }

    const startMs = parseVttTimestampMs(cueMatch[1]);
    const endMs = parseVttTimestampMs(cueMatch[2]);
    const existingSettings = (cueMatch[3] || "").trim();
    const cueSettings = existingSettings || "align:center size:85%";

    const chunks = splitCaptionText(cueText, 84);
    if (chunks.length <= 1 || startMs === null || endMs === null || endMs <= startMs) {
      outputCues.push(
        `${formatVttTimestampMs(startMs ?? 0)} --> ${formatVttTimestampMs(endMs ?? 0)} ${cueSettings}\n${cueText}`
      );
      continue;
    }

    const totalWeight = chunks.reduce((sum, c) => sum + c.length, 0) || 1;
    const totalDuration = endMs - startMs;
    let cursorMs = startMs;

    chunks.forEach((chunk, idx) => {
      const sliceMs =
        idx === chunks.length - 1
          ? endMs - cursorMs
          : Math.max(400, Math.round((chunk.length / totalWeight) * totalDuration));
      const nextMs = idx === chunks.length - 1 ? endMs : Math.min(endMs, cursorMs + sliceMs);
      outputCues.push(
        `${formatVttTimestampMs(cursorMs)} --> ${formatVttTimestampMs(nextMs)} ${cueSettings}\n${chunk}`
      );
      cursorMs = nextMs;
    });
  }

  if (outputCues.length === 0) return "";
  return `WEBVTT\n\n${outputCues.join("\n\n")}`;
}

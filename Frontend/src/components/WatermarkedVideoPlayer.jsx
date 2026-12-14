"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dayjs from "dayjs";
import {
  buildVideoControlsList,
  computeLogoWidthPx,
  computeLogoHeightPx,
  computeLogoWatermarkTiles,
  computeRenderedVideoRect,
  LOGO_WATERMARK_CONFIG,
  normalizeWebVtt,
  TSTP_LOGO_SRC,
  VIEWER_WATERMARK_CONFIG,
} from "@/config/watermarkConfig";

function formatMediaTime(seconds) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Shared recording video player with:
 * - TSTP brand logo watermark (pinned to actual rendered video box)
 * - Moving viewer watermark for non-admin viewers (static on prefers-reduced-motion)
 * - Wrapper-level fullscreen so watermarks and fixed captions stay visible in fullscreen
 * - Fixed-position bottom-centered WebVTT subtitles (CC toggle, no control-bar bounce)
 * - Download / PiP / context-menu UI deterrents
 */
export default function WatermarkedVideoPlayer({
  src,
  poster,
  subtitleSrc = "",
  subtitleText = "",
  viewerLabel = "",
  showViewerMark = false,
  allowDownload = false,
  isAdmin = false,
  controls = true,
  controlsList = "",
  playsInline = true,
  autoPlay = false,
  disablePictureInPicture = true,
  className = "",
  videoClassName = "",
  onContextMenu,
  ...videoProps
}) {
  const wrapperRef = useRef(null);
  const videoRef = useRef(null);
  const hideControlsTimerRef = useRef(null);

  const [mounted, setMounted] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [posIndex, setPosIndex] = useState(0);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);
  const [generatedSubtitleUrl, setGeneratedSubtitleUrl] = useState("");
  const [clientViewerText, setClientViewerText] = useState("");
  const [videoRect, setVideoRect] = useState({ left: 0, top: 0, width: 0, height: 0 });

  // Custom player control state (prevents browser Shadow DOM fullscreen from hiding watermarks
  // and keeps subtitle alignment fixed regardless of whether the control bar is shown/hidden)
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [activeCaptionText, setActiveCaptionText] = useState("");
  const [controlsVisible, setControlsVisible] = useState(true);

  const isFullscreen = isNativeFullscreen || isCssFullscreen;

  // Reset per-source playback & fallback state when src changes
  useEffect(() => {
    setLogoFailed(false);
    setCurrentTime(0);
    setDuration(0);
    setCaptionsEnabled(true);
    setActiveCaptionText("");
    setIsPlaying(false);
  }, [src]);

  // Create same-origin Blob URL from WebVTT transcript text
  useEffect(() => {
    if (!mounted || subtitleSrc) {
      setGeneratedSubtitleUrl("");
      return;
    }
    const vtt = normalizeWebVtt(subtitleText);
    if (!vtt || typeof URL === "undefined" || typeof Blob === "undefined") {
      setGeneratedSubtitleUrl("");
      return;
    }
    const objectUrl = URL.createObjectURL(new Blob([vtt], { type: "text/vtt;charset=utf-8" }));
    setGeneratedSubtitleUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [mounted, subtitleSrc, subtitleText]);

  const effectiveSubtitleSrc = subtitleSrc || generatedSubtitleUrl;

  // Mount & resolve reduced-motion preference (SSR-safe)
  useEffect(() => {
    setMounted(true);
    if (typeof window === "undefined") return;

    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (mq) {
      setPrefersReducedMotion(Boolean(mq.matches));
      const handleMotionChange = (e) => setPrefersReducedMotion(Boolean(e.matches));
      mq.addEventListener?.("change", handleMotionChange);
      return () => mq.removeEventListener?.("change", handleMotionChange);
    }
  }, []);

  // Resolve client-side viewer identity and timestamp (never display for Admin / Super Admin)
  useEffect(() => {
    const storedRole =
      typeof window !== "undefined"
        ? String(window.localStorage.getItem("role_name") || "").trim().toLowerCase()
        : "";
    const storedName =
      typeof window !== "undefined"
        ? window.localStorage.getItem("name") || window.localStorage.getItem("email") || ""
        : "";
    const trimmed = String(viewerLabel || "").trim();
    const resolvedName = trimmed || storedName || "Viewer";
    const isSuperAdminLabel = /^(super\s*admin|admin)$/i.test(resolvedName.trim());

    if (!mounted || !showViewerMark || isAdmin || storedRole === "admin" || isSuperAdminLabel) {
      setClientViewerText("");
      return;
    }
    if (trimmed && trimmed.includes("·")) {
      setClientViewerText(trimmed);
      return;
    }
    setClientViewerText(`${resolvedName} · ${dayjs().format("DD MMM YYYY, hh:mm A")}`);
  }, [mounted, viewerLabel, showViewerMark, isAdmin, src]);

  // Periodically move viewer watermark unless reduced motion is preferred
  useEffect(() => {
    if (!mounted || !showViewerMark || isAdmin || prefersReducedMotion) {
      return;
    }
    const positions = VIEWER_WATERMARK_CONFIG.positions;
    if (!positions || positions.length <= 1) return;

    const timer = setInterval(() => {
      setPosIndex((prev) => (prev + 1) % positions.length);
    }, VIEWER_WATERMARK_CONFIG.moveIntervalMs);
    return () => clearInterval(timer);
  }, [mounted, showViewerMark, isAdmin, prefersReducedMotion]);

  // Compute actual rendered video frame box inside wrapper (handles letterboxing/pillarboxing)
  const updateVideoRect = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const cw = videoEl.clientWidth;
    const ch = videoEl.clientHeight;
    if (!cw || !ch) return;

    const inner = computeRenderedVideoRect({
      containerWidth: cw,
      containerHeight: ch,
      videoWidth: videoEl.videoWidth,
      videoHeight: videoEl.videoHeight,
      objectFit: "contain",
    });

    setVideoRect({
      left: (videoEl.offsetLeft || 0) + inner.left,
      top: (videoEl.offsetTop || 0) + inner.top,
      width: inner.width,
      height: inner.height,
    });
  }, []);

  useEffect(() => {
    if (!mounted) return;
    updateVideoRect();

    const videoEl = videoRef.current;
    const wrapperEl = wrapperRef.current;
    let ro = null;

    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => updateVideoRect());
      if (videoEl) ro.observe(videoEl);
      if (wrapperEl) ro.observe(wrapperEl);
    }
    window.addEventListener("resize", updateVideoRect);
    window.addEventListener("orientationchange", updateVideoRect);

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", updateVideoRect);
      window.removeEventListener("orientationchange", updateVideoRect);
    };
  }, [mounted, src, isFullscreen, updateVideoRect]);

  // Sync native wrapper fullscreen state across vendor-prefixed events
  useEffect(() => {
    if (typeof document === "undefined") return;

    const handleFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
      setIsNativeFullscreen(Boolean(wrapperRef.current && fsEl === wrapperRef.current));
      setTimeout(updateVideoRect, 50);
    };

    const handleEsc = (e) => {
      if (e.key === "Escape") {
        setIsCssFullscreen(false);
      }
    };

    document.addEventListener("fullscreenchange", handleFsChange);
    document.addEventListener("webkitfullscreenchange", handleFsChange);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("fullscreenchange", handleFsChange);
      document.removeEventListener("webkitfullscreenchange", handleFsChange);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [updateVideoRect]);

  // Sync hidden WebVTT TextTrack cues into fixed-position caption overlay
  useEffect(() => {
    if (!mounted) return;
    const videoEl = videoRef.current;
    if (!videoEl || !videoEl.textTracks) return;

    let activeTrack = null;
    let syncCueText = null;

    const bindTrack = () => {
      const track = videoEl.textTracks[0];
      if (!track || !effectiveSubtitleSrc) {
        setActiveCaptionText("");
        return;
      }

      if (activeTrack && activeTrack !== track && syncCueText) {
        activeTrack.removeEventListener?.("cuechange", syncCueText);
      }

      syncCueText = () => {
        if (!captionsEnabled || !track.activeCues || track.activeCues.length === 0) {
          setActiveCaptionText("");
          return;
        }
        const lines = Array.from(track.activeCues)
          .map((cue) => String(cue.text || "").trim())
          .filter(Boolean);
        setActiveCaptionText(lines.join("\n"));
      };

      activeTrack = track;
      // Keep track in "hidden" mode when enabled so browser fires cuechange without bouncing native ::cue
      track.mode = captionsEnabled ? "hidden" : "disabled";
      syncCueText();
      track.addEventListener?.("cuechange", syncCueText);
    };

    bindTrack();
    videoEl.textTracks.addEventListener?.("addtrack", bindTrack);

    return () => {
      videoEl.textTracks.removeEventListener?.("addtrack", bindTrack);
      if (activeTrack && syncCueText) {
        activeTrack.removeEventListener?.("cuechange", syncCueText);
      }
    };
  }, [mounted, effectiveSubtitleSrc, captionsEnabled, src]);

  // Manage control bar visibility timer
  const revealControls = useCallback(() => {
    setControlsVisible(true);
    if (hideControlsTimerRef.current) {
      clearTimeout(hideControlsTimerRef.current);
    }
    hideControlsTimerRef.current = setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
      }
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (hideControlsTimerRef.current) {
        clearTimeout(hideControlsTimerRef.current);
      }
    };
  }, []);

  const togglePlayPause = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    try {
      if (videoEl.paused || videoEl.ended) {
        await videoEl.play();
      } else {
        videoEl.pause();
      }
      revealControls();
    } catch {
      // Ignore autoplay/playback promise rejections
    }
  }, [revealControls]);

  const toggleMute = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (videoEl.muted || videoEl.volume === 0) {
      videoEl.muted = false;
      if (videoEl.volume === 0) videoEl.volume = 1;
    } else {
      videoEl.muted = true;
    }
    revealControls();
  }, [revealControls]);

  const handleVolumeChangeSlider = useCallback(
    (e) => {
      const videoEl = videoRef.current;
      if (!videoEl) return;
      const val = Number(e.target.value);
      videoEl.volume = val;
      videoEl.muted = val === 0;
      revealControls();
    },
    [revealControls]
  );

  const handleSeek = useCallback(
    (e) => {
      const videoEl = videoRef.current;
      if (!videoEl) return;
      const targetTime = Number(e.target.value);
      videoEl.currentTime = targetTime;
      setCurrentTime(targetTime);
      revealControls();
    },
    [revealControls]
  );

  const cyclePlaybackRate = useCallback(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const rates = [1, 1.25, 1.5, 2, 0.75];
    const next = rates[(rates.indexOf(playbackRate) + 1) % rates.length];
    videoEl.playbackRate = next;
    setPlaybackRate(next);
    revealControls();
  }, [playbackRate, revealControls]);

  const toggleFullscreen = useCallback(async () => {
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof document === "undefined") return;

    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement || null;
      if (fsEl === wrapper) {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        setIsCssFullscreen(false);
        return;
      }

      if (isCssFullscreen) {
        setIsCssFullscreen(false);
        return;
      }

      if (wrapper.requestFullscreen) {
        await wrapper.requestFullscreen();
      } else if (wrapper.webkitRequestFullscreen) {
        wrapper.webkitRequestFullscreen();
      } else {
        setIsCssFullscreen(true);
      }
    } catch {
      // Viewport fullscreen fallback for browsers without container fullscreen support (e.g. iOS Safari)
      setIsCssFullscreen((prev) => !prev);
    }
  }, [isCssFullscreen]);

  const mergedControlsList = useMemo(
    () =>
      buildVideoControlsList({
        allowDownload,
        allowFullscreen: false,
        extra: controlsList,
      }),
    [allowDownload, controlsList]
  );

  const logoWidthPx = computeLogoWidthPx(videoRect.width);
  const logoHeightPx = computeLogoHeightPx(logoWidthPx);
  const logoTiles = useMemo(
    () =>
      computeLogoWatermarkTiles({
        videoWidth: videoRect.width,
        videoHeight: videoRect.height,
        logoWidthPx,
        logoHeightPx,
      }),
    [videoRect.width, videoRect.height, logoWidthPx, logoHeightPx]
  );
  const activePos =
    VIEWER_WATERMARK_CONFIG.positions[posIndex % VIEWER_WATERMARK_CONFIG.positions.length];
  const shouldRenderViewerMark =
    mounted && showViewerMark && !isAdmin && Boolean(clientViewerText);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  const handleVideoContextMenu = (e) => {
    if (!isAdmin) e.preventDefault();
    onContextMenu?.(e);
  };

  const handleKeyDown = (e) => {
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (e.key === " " && tag !== "BUTTON") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === "k" || e.key === "K") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === "m" || e.key === "M") {
      e.preventDefault();
      toggleMute();
    } else if (e.key === "f" || e.key === "F") {
      e.preventDefault();
      toggleFullscreen();
    } else if ((e.key === "c" || e.key === "C") && effectiveSubtitleSrc) {
      e.preventDefault();
      setCaptionsEnabled((prev) => !prev);
      revealControls();
    } else if (e.key === "ArrowLeft" && videoRef.current) {
      e.preventDefault();
      videoRef.current.currentTime = Math.max(0, (videoRef.current.currentTime || 0) - 5);
      revealControls();
    } else if (e.key === "ArrowRight" && videoRef.current) {
      e.preventDefault();
      const maxTime = Number.isFinite(duration) ? duration : Infinity;
      videoRef.current.currentTime = Math.min(maxTime, (videoRef.current.currentTime || 0) + 5);
      revealControls();
    }
  };

  return (
    <div
      ref={wrapperRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onContextMenu={handleVideoContextMenu}
      onMouseMove={revealControls}
      onMouseEnter={revealControls}
      onTouchStart={revealControls}
      onMouseLeave={() => {
        if (isPlaying) setControlsVisible(false);
      }}
      className={
        isCssFullscreen
          ? "tstp-watermarked-wrapper fixed inset-0 z-[9999] w-screen h-screen bg-black flex items-center justify-center overflow-hidden select-none outline-none"
          : isNativeFullscreen
          ? "tstp-watermarked-wrapper relative w-screen h-screen bg-black flex items-center justify-center overflow-hidden select-none outline-none"
          : `tstp-watermarked-wrapper relative rounded-xl bg-black overflow-hidden select-none flex items-center justify-center outline-none ${className}`
      }
    >
      <video
        ref={videoRef}
        src={src}
        poster={poster}
        controls={false}
        playsInline={playsInline}
        autoPlay={autoPlay}
        controlsList={mergedControlsList}
        disablePictureInPicture={disablePictureInPicture}
        onClick={togglePlayPause}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={() => {
          const v = videoRef.current;
          if (v && Number.isFinite(v.duration)) setDuration(v.duration);
          updateVideoRect();
        }}
        onDurationChange={() => {
          const v = videoRef.current;
          if (v && Number.isFinite(v.duration)) setDuration(v.duration);
        }}
        onTimeUpdate={() => {
          if (videoRef.current) setCurrentTime(videoRef.current.currentTime || 0);
        }}
        onPlay={() => {
          setIsPlaying(true);
          revealControls();
        }}
        onPause={() => {
          setIsPlaying(false);
          setControlsVisible(true);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setControlsVisible(true);
        }}
        onVolumeChange={() => {
          const v = videoRef.current;
          if (v) {
            setIsMuted(v.muted);
            setVolume(v.volume);
          }
        }}
        onResize={updateVideoRect}
        onContextMenu={handleVideoContextMenu}
        className={
          isFullscreen
            ? "tstp-watermarked-video w-full h-full max-w-full max-h-full object-contain block bg-black cursor-pointer"
            : `tstp-watermarked-video w-full h-full max-h-[inherit] object-contain block bg-black cursor-pointer ${videoClassName}`
        }
        {...videoProps}
      >
        {effectiveSubtitleSrc && (
          <track
            kind="subtitles"
            src={effectiveSubtitleSrc}
            srcLang="en"
            label="English"
            default
          />
        )}
      </video>

      {/* Non-interactive watermark & fixed-caption overlay pinned to actual rendered video rectangle */}
      {mounted && videoRect.width > 0 && videoRect.height > 0 && (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            left: `${videoRect.left}px`,
            top: `${videoRect.top}px`,
            width: `${videoRect.width}px`,
            height: `${videoRect.height}px`,
            pointerEvents: "none",
            overflow: "hidden",
            zIndex: 10,
          }}
        >
          {/* Staggered diagonal logo watermark grid */}
          {!logoFailed &&
            logoTiles.map((position, index) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={`tstp-logo-watermark-${index}`}
                src={TSTP_LOGO_SRC}
                alt=""
                aria-hidden="true"
                draggable={false}
                onError={() => setLogoFailed(true)}
                style={{
                  position: "absolute",
                  top: `${position.top}px`,
                  left: `${position.left}px`,
                  transform: `translate(-50%, -50%) rotate(${LOGO_WATERMARK_CONFIG.rotateDeg}deg)`,
                  width: `${logoWidthPx}px`,
                  height: `${logoHeightPx}px`,
                  objectFit: "contain",
                  opacity: LOGO_WATERMARK_CONFIG.opacity,
                  filter: "drop-shadow(0 1px 3px rgba(0, 0, 0, 0.8)) drop-shadow(0 0 1px rgba(0, 0, 0, 0.6))",
                  pointerEvents: "none",
                  userSelect: "none",
                }}
              />
            ))}

          {/* Moving viewer leak-deterrent watermark (non-admin only) */}
          {shouldRenderViewerMark && (
            <div
              aria-hidden="true"
              className={prefersReducedMotion ? "" : "transition-all duration-700 ease-in-out"}
              style={{
                position: "absolute",
                top: activePos.top,
                left: activePos.left,
                opacity: VIEWER_WATERMARK_CONFIG.opacity,
                pointerEvents: "none",
                userSelect: "none",
                color: "#ffffff",
                fontSize: "12px",
                fontWeight: 600,
                letterSpacing: "0.02em",
                textShadow: "0 1px 2px rgba(0, 0, 0, 0.45)",
                whiteSpace: "nowrap",
                maxWidth: "85%",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {clientViewerText}
            </div>
          )}

          {/* Fixed bottom-centered captions (never shifts vertically when controls fade) */}
          {captionsEnabled && activeCaptionText && (
            <div
              style={{
                position: "absolute",
                left: "50%",
                bottom: isFullscreen ? "64px" : "52px",
                transform: "translateX(-50%)",
                maxWidth: "86%",
                width: "fit-content",
                padding: isFullscreen ? "4px 12px" : "3px 10px",
                borderRadius: "6px",
                backgroundColor: "rgba(15, 23, 42, 0.82)",
                color: "#ffffff",
                fontSize: isFullscreen ? "15px" : "12.5px",
                lineHeight: 1.35,
                fontWeight: 500,
                textAlign: "center",
                textShadow: "0 1px 2px rgba(0, 0, 0, 0.85)",
                whiteSpace: "pre-line",
                pointerEvents: "none",
                userSelect: "none",
              }}
            >
              {activeCaptionText}
            </div>
          )}
        </div>
      )}

      {/* Wrapper-contained bottom control bar (keeps fullscreen watermarks and captions intact) */}
      {controls && (
        <div
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-20 px-3 pt-6 pb-2.5 bg-gradient-to-t from-black/85 via-black/45 to-transparent transition-opacity duration-200 ${
            controlsVisible || !isPlaying ? "opacity-100" : "opacity-0 pointer-events-none"
          }`}
        >
          {/* Seek progress bar */}
          <div className="mb-1.5 flex items-center">
            <input
              type="range"
              aria-label="Seek video"
              min={0}
              max={duration || 0}
              step="0.1"
              value={Math.min(currentTime, duration || 0)}
              onChange={handleSeek}
              className="w-full h-1 rounded-full appearance-none cursor-pointer accent-[#F59403]"
              style={{
                background: `linear-gradient(to right, #F59403 ${progressPct}%, rgba(255,255,255,0.28) ${progressPct}%)`,
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2 text-white">
            {/* Left controls: Play/Pause + Timestamp */}
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={isPlaying ? "Pause" : "Play"}
                className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center cursor-pointer transition text-white bg-transparent border-0"
              >
                {isPlaying ? (
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                    <path d="M6 5h4v14H6zm8 0h4v14h-4z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                    <path d="M8 5v14l11-7z" />
                  </svg>
                )}
              </button>

              <span className="text-[11px] sm:text-xs font-medium tabular-nums text-white/90 whitespace-nowrap">
                {formatMediaTime(currentTime)} / {formatMediaTime(duration)}
              </span>
            </div>

            {/* Right controls: Volume, Captions (CC), Speed, Wrapper Fullscreen */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1 group">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted || volume === 0 ? "Unmute" : "Mute"}
                  className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center cursor-pointer transition text-white bg-transparent border-0"
                >
                  {isMuted || volume === 0 ? (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                      <path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.796 8.796 0 0021 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 003.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                      <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
                    </svg>
                  )}
                </button>
                <input
                  type="range"
                  aria-label="Volume"
                  min={0}
                  max={1}
                  step="0.05"
                  value={isMuted ? 0 : volume}
                  onChange={handleVolumeChangeSlider}
                  className="hidden sm:block w-14 h-1 rounded-full appearance-none cursor-pointer accent-white bg-white/30"
                />
              </div>

              {effectiveSubtitleSrc && (
                <button
                  type="button"
                  onClick={() => {
                    setCaptionsEnabled((prev) => !prev);
                    revealControls();
                  }}
                  aria-label={captionsEnabled ? "Disable captions" : "Enable captions"}
                  aria-pressed={captionsEnabled}
                  title={captionsEnabled ? "Subtitles On" : "Subtitles Off"}
                  className={`px-1.5 h-6 rounded text-[11px] font-bold tracking-tight cursor-pointer transition border ${
                    captionsEnabled
                      ? "bg-[#F59403] text-white border-[#F59403]"
                      : "bg-white/10 text-white/85 border-white/25 hover:bg-white/20"
                  }`}
                >
                  CC
                </button>
              )}

              <button
                type="button"
                onClick={cyclePlaybackRate}
                aria-label={`Playback speed ${playbackRate}x`}
                title="Playback speed"
                className="px-1.5 h-6 rounded text-[11px] font-semibold bg-white/10 hover:bg-white/20 text-white/90 border border-white/20 cursor-pointer transition tabular-nums"
              >
                {playbackRate}x
              </button>

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                className="w-7 h-7 rounded-md hover:bg-white/15 flex items-center justify-center cursor-pointer transition text-white bg-transparent border-0"
              >
                {isFullscreen ? (
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                    <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current" aria-hidden="true">
                    <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
                  </svg>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

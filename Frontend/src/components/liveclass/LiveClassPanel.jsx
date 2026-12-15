"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { Card, Tag, Button, Spin, Alert, message, notification, Popconfirm, Modal, Tooltip, Drawer, Input, Space, Table } from "antd";
import {
  VideoCameraOutlined,
  EnvironmentOutlined,
  PlayCircleOutlined,
  LoginOutlined,
  ReloadOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
  EyeOutlined,
  RobotOutlined,
  CopyOutlined,
  PoweroffOutlined,
  UserOutlined,
  HistoryOutlined,
  UnlockOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getSessionLive,
  startSession,
  joinSession,
  endSession,
  retryZoomMeeting,
  completeSession,
  getRecordingPlay,
  getRecordingTranscript,
  retryRecordingDownload,
  reopenLiveSession,
  resetAttendanceLock,
  getSessionAttendanceLog,
} from "@/app/services/liveclassService";
import WatermarkedVideoPlayer from "@/components/WatermarkedVideoPlayer";
import FormattedSummary from "@/components/FormattedSummary";
import {
  SESSION_BTN_PRIMARY,
  SESSION_BTN_SECONDARY,
  SESSION_BTN_DISABLED,
} from "@/components/sessionViewTheme";

function cleanSpeechToTextContent(raw) {
  if (!raw) return "";

  // Normalize line breaks
  let text = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  // Remove WEBVTT header and any leading metadata up to first double newline or timestamp
  text = text.replace(/^WEBVTT[^\n]*(?:\n\n|\n)?/i, "");

  // Remove NOTE blocks
  text = text.replace(/(?:^|\n)NOTE(?:\s+[^\n]*)?(?:\n\n|\n|$)/gi, "\n");

  // Remove cue timestamps: e.g. 00:00:05.500 --> 00:00:11.419
  text = text.replace(/(?:(?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+(?:(?:\d{2}:)?\d{2}:\d{2}[.,]\d{3})[^\n]*/g, "");

  // Remove speaker voice tags: <v Speaker>text</v> -> Speaker: text
  text = text.replace(/<v\s+([^>]+)>(.*?)(?:<\/v>|\n|$)/gi, "$1: $2");

  // Remove HTML-like tags
  text = text.replace(/<[^>]+>/g, "");

  // Remove placeholder cues like [No audible speech detected]
  text = text.replace(/\[(?:No audible speech detected|Silence|Music)\]/gi, "");

  // Split lines, filter out isolated cue numbers, and deduplicate
  const lines = text.split("\n");
  const cleaned = [];
  let prev = "";

  for (let line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Skip isolated cue indices / numbers
    if (/^\d+$/.test(trimmed)) continue;
    // Skip UUID identifiers
    if (/^[0-9a-fA-F-]{32,36}$/.test(trimmed)) continue;
    // Deduplicate identical progressive subtitles
    if (trimmed === prev) continue;

    cleaned.push(trimmed);
    prev = trimmed;
  }

  return cleaned.join("\n\n");
}

/**
 * LiveClassPanel
 * Displays Zoom live status, Start/Join action buttons within the start window,
 * recording status note, and manual completion for offline sessions.
 *
 * Props:
 * - session: { id, mode, status, start_at, end_at, faculty_id, ... }
 * - role: "admin" | "faculty" | "student" | "parent"
 * - onSessionUpdated?: () => void
 */
export default function LiveClassPanel({ session, role = "admin", onSessionUpdated, noCard = false, hideZoomActions = false }) {
  const [viewerIsAdmin, setViewerIsAdmin] = useState(
    () => String(role || "").toLowerCase() === "admin"
  );
  const [viewerName, setViewerName] = useState("");
  const [loading, setLoading] = useState(true);
  const [liveData, setLiveData] = useState(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const storedName =
      window.localStorage.getItem("name") ||
      window.localStorage.getItem("email") ||
      "";
    const storedRole = String(window.localStorage.getItem("role_name") || "").toLowerCase();
    setViewerName(storedName.trim());
    setViewerIsAdmin(String(role || "").toLowerCase() === "admin" || storedRole === "admin");
  }, [role]);
  const [starting, setStarting] = useState(false);
  const [joining, setJoining] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [completing, setCompleting] = useState(false);

  // Recording & Player state (Part 2)
  const [playingRec, setPlayingRec] = useState(null);
  const [playUrl, setPlayUrl] = useState(null);
  const [playSubtitleText, setPlaySubtitleText] = useState("");
  const [loadingPlay, setLoadingPlay] = useState(false);
  const [transcriptRec, setTranscriptRec] = useState(null);
  const [transcriptContent, setTranscriptContent] = useState(null);
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [retryingRecId, setRetryingRecId] = useState(null);

  // AI Summary state (Part 3)
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);

  // Attendance Log & Admin Actions state
  const [attendanceDrawerOpen, setAttendanceDrawerOpen] = useState(false);
  const [attendanceLogs, setAttendanceLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopening, setReopening] = useState(false);
  const [resetLockModalOpen, setResetLockModalOpen] = useState(false);
  const [resetLockUser, setResetLockUser] = useState(null);
  const [resetLockReason, setResetLockReason] = useState("");
  const [resettingLock, setResettingLock] = useState(false);
  const [, setClockTick] = useState(0);
  const onSessionUpdatedRef = useRef(onSessionUpdated);
  onSessionUpdatedRef.current = onSessionUpdated;
  const prevLiveSessionStatusRef = useRef(null);

  useEffect(() => {
    prevLiveSessionStatusRef.current = session?.status || null;
  }, [session?.id, session?.status]);

  useEffect(() => {
    const timer = setInterval(() => setClockTick((t) => t + 1), 10000);
    return () => clearInterval(timer);
  }, []);

  const fetchLiveStatus = useCallback(async () => {
    if (!session?.id) return;
    try {
      const res = await getSessionLive(session.id);
      const nextData = res.data;
      setLiveData(nextData);
      const nextStatus = nextData?.session_status;
      if (
        nextStatus &&
        prevLiveSessionStatusRef.current &&
        nextStatus !== prevLiveSessionStatusRef.current
      ) {
        prevLiveSessionStatusRef.current = nextStatus;
        onSessionUpdatedRef.current?.();
      } else if (nextStatus) {
        prevLiveSessionStatusRef.current = nextStatus;
      }
    } catch (err) {
      // If liveclass endpoint is disabled or forbidden, fail silently
      if (err?.response?.status !== 404 && err?.response?.status !== 403) {
        console.warn("Could not retrieve live session info:", err);
      }
    } finally {
      setLoading(false);
    }
  }, [session?.id]);

  // Adaptive polling + focus/visibility refresh so Start Class / Join Class stay live across all roles
  const pollDelayMs = (() => {
    const isTerminal =
      liveData?.is_completed ||
      session?.status === "COMPLETED" ||
      session?.status === "CANCELLED" ||
      session?.status === "MISSED";
    if (isTerminal) {
      const summaryPending =
        liveData?.ai_summary?.status === "PENDING" ||
        liveData?.ai_summary?.status === "GENERATING";
      return summaryPending ? 10000 : 30000;
    }
    const openRef = liveData?.opens_at || session?.start_at;
    const closeRef = liveData?.closes_at || liveData?.end_at || session?.end_at;
    if (openRef) {
      const openMs = dayjs(openRef).valueOf();
      const closeMs = closeRef ? dayjs(closeRef).valueOf() : openMs + 3600000;
      const nowMs = Date.now();
      if (nowMs >= openMs - 60000 && nowMs <= closeMs) {
        return 3000;
      }
    }
    return 10000;
  })();

  useEffect(() => {
    fetchLiveStatus();
    const interval = setInterval(fetchLiveStatus, pollDelayMs);
    return () => clearInterval(interval);
  }, [fetchLiveStatus, pollDelayMs]);

  // Trigger an immediate refresh when the tab regains focus or visibility
  useEffect(() => {
    const handleResume = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      setClockTick((t) => t + 1);
      fetchLiveStatus();
    };
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);
    return () => {
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, [fetchLiveStatus]);

  // Exact-time boundary timers so Start Class / Join Class enables automatically at scheduled start time
  const boundaryOpensIso = liveData?.opens_at || session?.start_at || null;
  const boundaryStartIso = liveData?.start_at || session?.start_at || null;
  const boundaryClosesIso = liveData?.closes_at || liveData?.end_at || session?.end_at || null;

  useEffect(() => {
    if (!session?.id || session?.status === "CANCELLED" || session?.status === "COMPLETED" || session?.status === "MISSED") {
      return undefined;
    }
    const MAX_TIMEOUT_MS = 2147483647;
    const timeouts = [];
    const nowMs = Date.now();

    const scheduleBoundary = (isoStr, withClockSkewRetries = false) => {
      if (!isoStr) return;
      const targetMs = dayjs(isoStr).valueOf();
      if (!Number.isFinite(targetMs)) return;
      const delay = targetMs - nowMs;
      if (delay > 0 && delay <= MAX_TIMEOUT_MS) {
        timeouts.push(
          setTimeout(() => {
            setClockTick((t) => t + 1);
            fetchLiveStatus();
          }, delay + 150)
        );
        if (withClockSkewRetries) {
          if (delay + 1500 <= MAX_TIMEOUT_MS) {
            timeouts.push(
              setTimeout(() => {
                setClockTick((t) => t + 1);
                fetchLiveStatus();
              }, delay + 1500)
            );
          }
          if (delay + 3500 <= MAX_TIMEOUT_MS) {
            timeouts.push(
              setTimeout(() => {
                setClockTick((t) => t + 1);
                fetchLiveStatus();
              }, delay + 3500)
            );
          }
        }
      }
    };

    scheduleBoundary(boundaryOpensIso, true);
    if (boundaryStartIso && boundaryStartIso !== boundaryOpensIso) {
      scheduleBoundary(boundaryStartIso, true);
    }
    scheduleBoundary(boundaryClosesIso, false);

    return () => {
      timeouts.forEach((id) => clearTimeout(id));
    };
  }, [session?.id, session?.status, boundaryOpensIso, boundaryStartIso, boundaryClosesIso, fetchLiveStatus]);

  if (!session) return null;
  if (session.status === "CANCELLED") return null;

  const handleStart = async () => {
    setStarting(true);
    try {
      const res = await startSession(session.id);
      const startUrl = res.data?.start_url;
      if (startUrl) {
        window.open(startUrl, "_blank", "noopener,noreferrer");
        message.success("Opening Zoom meeting host window...");
      } else {
        message.error("Could not obtain Zoom host start URL.");
      }
    } catch (err) {
      notification.error({
        message: "Failed to Start Class",
        description: err?.response?.data?.detail || "Could not launch Zoom meeting.",
      });
    } finally {
      setStarting(false);
      fetchLiveStatus();
    }
  };

  const handleJoin = async () => {
    setJoining(true);
    try {
      const res = await joinSession(session.id);
      const joinUrl = res.data?.join_url;
      if (joinUrl) {
        window.open(joinUrl, "_blank", "noopener,noreferrer");
        message.success("Opening Zoom meeting window...");
      } else {
        message.error("Could not obtain Zoom join link.");
      }
    } catch (err) {
      notification.error({
        message: "Failed to Join Class",
        description: err?.response?.data?.detail || "Could not join live class.",
      });
    } finally {
      setJoining(false);
      fetchLiveStatus();
    }
  };

  const handleRetry = async () => {
    setRetrying(true);
    try {
      await retryZoomMeeting(session.id);
      message.success("Zoom meeting creation re-enqueued. Refreshing...");
      setTimeout(fetchLiveStatus, 2000);
    } catch (err) {
      notification.error({
        message: "Retry Failed",
        description: err?.response?.data?.detail || "Could not re-enqueue meeting.",
      });
    } finally {
      setRetrying(false);
    }
  };

  const handleCompleteOffline = async () => {
    setCompleting(true);
    try {
      await completeSession(session.id);
      message.success("Session marked as completed successfully.");
      fetchLiveStatus();
      if (onSessionUpdated) onSessionUpdated();
    } catch (err) {
      notification.error({
        message: "Completion Failed",
        description: err?.response?.data?.detail || "Could not mark session as completed.",
      });
    } finally {
      setCompleting(false);
    }
  };

  const handlePlayRecording = async (rec) => {
    setLoadingPlay(true);
    setPlayingRec(rec);
    setPlaySubtitleText("");
    try {
      const res = await getRecordingPlay(rec.id);
      setPlayUrl(res.data?.play_url || res.data?.stream_url);

      const storedTranscript = (liveData?.recordings || []).find(
        (r) => r.file_type !== "VIDEO" && r.status === "STORED"
      );
      if (storedTranscript?.id) {
        getRecordingTranscript(storedTranscript.id)
          .then((tRes) => setPlaySubtitleText(tRes?.data?.content || ""))
          .catch(() => { });
      }
    } catch (err) {
      notification.error({
        message: "Playback Failed",
        description: err?.response?.data?.detail || "Could not retrieve playback URL.",
      });
      setPlayingRec(null);
    } finally {
      setLoadingPlay(false);
    }
  };

  const handleOpenTranscript = async (rec) => {
    setLoadingTranscript(true);
    setTranscriptRec(rec);
    try {
      const res = await getRecordingTranscript(rec.id);
      setTranscriptContent(res.data?.content || "No speech-to-text transcription available.");
    } catch (err) {
      notification.error({
        message: "Speech-to-Text Failed",
        description: err?.response?.data?.detail || "Could not load session speech-to-text transcription.",
      });
      setTranscriptRec(null);
    } finally {
      setLoadingTranscript(false);
    }
  };

  const handleRetryRecordingDownload = async (recId) => {
    setRetryingRecId(recId);
    try {
      await retryRecordingDownload(recId);
      message.success("Recording download re-enqueued. Refreshing...");
      setTimeout(fetchLiveStatus, 2000);
    } catch (err) {
      notification.error({
        message: "Retry Failed",
        description: err?.response?.data?.detail || "Could not re-enqueue download.",
      });
    } finally {
      setRetryingRecId(null);
    }
  };

  const handleCopySummary = (text) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    message.success("Summary copied to clipboard.");
  };

  const handleOpenAttendanceLogs = async () => {
    setAttendanceDrawerOpen(true);
    setLoadingLogs(true);
    try {
      const res = await getSessionAttendanceLog(session.id);
      const rawLogs = res.data?.events || res.data?.logs || (Array.isArray(res.data) ? res.data : []);
      setAttendanceLogs(Array.isArray(rawLogs) ? rawLogs : []);
    } catch (err) {
      notification.error({
        message: "Failed to Load Attendance Log",
        description: err?.response?.data?.detail || "Could not retrieve attendance log.",
      });
      setAttendanceLogs([]);
    } finally {
      setLoadingLogs(false);
    }
  };

  const handleConfirmReopen = async () => {
    if (!reopenReason.trim()) {
      message.error("Please enter a reason for reopening this session.");
      return;
    }
    setReopening(true);
    try {
      await reopenLiveSession(session.id, { reason: reopenReason.trim() });
      message.success("Session reopened successfully. Students and faculty can now rejoin.");
      setReopenModalOpen(false);
      setReopenReason("");
      await fetchLiveStatus();
      if (onSessionUpdated) onSessionUpdated();
    } catch (err) {
      notification.error({
        message: "Failed to Reopen Session",
        description: err?.response?.data?.detail || "Could not reopen session.",
      });
    } finally {
      setReopening(false);
    }
  };

  const handleOpenResetLock = (participant) => {
    setResetLockUser(participant);
    setResetLockReason("");
    setResetLockModalOpen(true);
  };

  const handleConfirmResetLock = async () => {
    if (!resetLockUser) return;
    if (!resetLockReason.trim()) {
      message.error("Please enter an administrative reason for resetting the lock.");
      return;
    }
    setResettingLock(true);
    try {
      await resetAttendanceLock(session.id, {
        user_id: resetLockUser.user_id,
        reason: resetLockReason.trim(),
      });
      message.success(`Join lock reset for ${resetLockUser.name || "user"}.`);
      setResetLockModalOpen(false);
      setResetLockUser(null);
      setResetLockReason("");
      await fetchLiveStatus();
    } catch (err) {
      notification.error({
        message: "Failed to Reset Lock",
        description: err?.response?.data?.detail || "Could not reset participant lock.",
      });
    } finally {
      setResettingLock(false);
    }
  };

  if (loading && !liveData) {
    return (
      <div className="p-4 bg-gray-50 rounded-md flex items-center justify-center">
        <Spin size="small" />
      </div>
    );
  }

  const isOnline = session.mode === "ONLINE";
  const opensAtStr = liveData?.opens_at ? dayjs(liveData.opens_at).format("hh:mm A") : "";
  const now = dayjs();
  const opensAt = liveData?.opens_at ? dayjs(liveData.opens_at) : null;
  const sessionStartAt = session.start_at ? dayjs(session.start_at) : null;
  const sessionEndAt = session.end_at
    ? dayjs(session.end_at)
    : sessionStartAt
      ? sessionStartAt.add(session.duration_minutes || session.scheduled_minutes || 15, "minute")
      : null;
  const isBeforeOpen = opensAt ? now.isBefore(opensAt) : false;
  const endAt = session.end_at ? dayjs(session.end_at) : (liveData?.end_at ? dayjs(liveData.end_at) : null);
  const isPastEnd = endAt ? now.isAfter(endAt) : false;

  // Determine Live Status Badge
  let statusBadge = null;
  if (session.status === "COMPLETED") {
    // Summary Card 1 already displays ● COMPLETED; keep single badge to avoid duplicate tags
    statusBadge = null;
  } else if (session.status === "MISSED") {
    // Do NOT show "Ready to Join"; Summary Card 1 already displays ● MISSED
    statusBadge = null;
  } else if (session.status === "CANCELLED") {
    statusBadge = <Tag color="red" className="font-semibold text-xs px-2 py-0.5">Cancelled</Tag>;
  } else if (isOnline) {
    if (liveData?.meeting_status === "LIVE") {
      statusBadge = <Tag color="error" className="font-semibold text-xs px-2 py-0.5 animate-pulse">Live Now</Tag>;
    } else if (liveData?.meeting_status === "READY") {
      statusBadge = <Tag color="blue" className="font-semibold text-xs px-2 py-0.5">Ready to Join</Tag>;
    } else if (liveData?.meeting_status === "PENDING") {
      statusBadge = <Tag color="orange" className="font-semibold text-xs px-2 py-0.5">Link Preparing</Tag>;
    } else if (liveData?.meeting_status === "FAILED") {
      statusBadge = <Tag color="error" className="font-semibold text-xs px-2 py-0.5">Zoom Setup Failed</Tag>;
    } else {
      statusBadge = <Tag color="default" className="font-semibold text-xs px-2 py-0.5">Upcoming</Tag>;
    }
  } else {
    statusBadge = <Tag color="cyan" className="font-semibold text-xs px-2 py-0.5">In-Person</Tag>;
  }

  // Reopen session condition: only visible if session was created with duration 30 mins and not completed, and within 30 mins (never after 30 mins in any status)
  const canShowReopenSession = (() => {
    if (role !== "admin") return false;
    if (session.status === "COMPLETED" || session.status === "MISSED" || liveData?.is_completed) {
      return false;
    }
    const refTime = session.created_at ? dayjs(session.created_at) : (session.start_at ? dayjs(session.start_at) : null);
    if (!refTime) return false;
    const minutesElapsed = dayjs().diff(refTime, "minute");
    if (minutesElapsed > 30 || minutesElapsed < 0) return false;
    const duration = session.duration_minutes || session.scheduled_minutes || 30;
    return duration <= 30;
  })();

  // Do not render if not online session or if there is no live action or media content to display
  const hasContent = (() => {
    if (isOnline) {
      return true;
    }
    return false;
  })();

  if (!hasContent) {
    return null;
  }

  return (
    <div
      className={
        noCard
          ? "pt-3 border-t border-gray-100 space-y-3"
          : "border border-gray-200/80 bg-white rounded-2xl p-5 shadow-xs space-y-4"
      }
    >
      {/* Top Header (only when rendering standalone card and there is content to display) */}
      {!noCard && statusBadge && (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {statusBadge}
          </div>
        </div>
      )}

      {/* Main Action Section for Online Class */}
      {isOnline && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-gray-600">
            {session.status === "COMPLETED" || liveData?.is_completed ? (
              <span className="text-gray-500 font-medium">Session concluded</span>
            ) : session.status === "NO_SHOW" ? (
              <Tag color="error" className="font-semibold text-xs px-2.5 py-0.5 rounded-sm">
                ● Faculty No-Show (Pending Review)
              </Tag>
            ) : session.status === "MISSED" ? (
              <span className="text-gray-500 font-medium">
                Session was missed (scheduled for {dayjs(session.start_at).format("hh:mm A")})
              </span>
            ) : liveData?.is_already_joined ? (
              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                <CheckCircleOutlined className="text-emerald-600" /> You are currently inside the Zoom meeting
              </span>
            ) : liveData?.can_rejoin ? (
              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                <CheckCircleOutlined /> Session is live — You can rejoin the class
              </span>
            ) : (role === "admin" && liveData?.faculty_has_started && liveData?.can_join) || (role !== "admin" && liveData?.can_join) ? (
              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                <CheckCircleOutlined /> Class is live — Ready to join
              </span>
            ) : liveData?.can_start ? (
              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                <CheckCircleOutlined /> Start window is currently open
              </span>
            ) : isBeforeOpen ? (
              <span className="text-gray-500 flex items-center gap-1.5">
                <ClockCircleOutlined /> Opens at session start time (<strong>{opensAtStr}</strong>)
              </span>
            ) : role === "student" && !liveData?.faculty_has_started ? (
              <span className="text-gray-500 flex items-center gap-1.5">
                <ClockCircleOutlined /> Opens at session start time{opensAtStr ? <> (<strong>{opensAtStr}</strong>)</> : null}
              </span>
            ) : liveData?.meeting_status === "PENDING" ? (
              <span className="text-[#d97706] flex items-center gap-1.5 font-medium">
                <ClockCircleOutlined /> Zoom meeting link is preparing...
              </span>
            ) : liveData?.meeting_status === "FAILED" ? (
              <span className="text-red-500 flex items-center gap-1.5 font-medium">
                <ExclamationCircleOutlined /> Zoom meeting setup failed
              </span>
            ) : !liveData?.meeting_status ? (
              <span className="text-[#d97706] flex items-center gap-1.5 font-medium">
                <ClockCircleOutlined /> Zoom meeting link not ready
              </span>
            ) : (
              <span className="text-gray-500">Scheduled for {dayjs(session.start_at).format("hh:mm A")}</span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* If Session is Completed or Ended */}
            {session.status === "COMPLETED" || session.status === "NO_SHOW" || liveData?.is_completed ? (
              <>
                {role === "admin" && (
                  <>
                    <Button
                      icon={<HistoryOutlined />}
                      onClick={handleOpenAttendanceLogs}
                      className="rounded-xl text-xs h-8 px-3 border border-purple-200 text-purple-700 hover:bg-purple-50 font-medium"
                    >
                      Attendance Log
                    </Button>
                    {canShowReopenSession && (
                      <Button
                        icon={<ReloadOutlined />}
                        onClick={() => setReopenModalOpen(true)}
                        className="rounded-xl text-xs h-8 px-3 border border-amber-300 text-amber-700 bg-amber-50 hover:bg-amber-100 font-medium"
                      >
                        Reopen Session
                      </Button>
                    )}
                  </>
                )}
              </>
            ) : session.status === "MISSED" ? (
              /* Missed Session: Only Attendance Log for Admin & Faculty to inspect logs, NO Start/Join Class, NO Reopen */
              <>
                {(role === "admin" || role === "faculty") && (
                  <Button
                    icon={<HistoryOutlined />}
                    onClick={handleOpenAttendanceLogs}
                    className="rounded-xl text-xs h-8 px-3 border border-purple-200 text-purple-700 hover:bg-purple-50 font-medium"
                  >
                    Attendance Log
                  </Button>
                )}
              </>
            ) : (
              /* Active Session Buttons (SCHEDULED or LIVE) */
              <>
                {/* Faculty View */}
                {role === "faculty" && (
                  <>
                    {liveData?.is_already_joined ? (
                      <Button
                        disabled
                        className="rounded-xl font-medium text-xs h-8 px-4 bg-gray-100 text-gray-500 border border-gray-300 cursor-not-allowed"
                      >
                        Already Joined
                      </Button>
                    ) : (
                      <Button
                        type="primary"
                        icon={<PlayCircleOutlined />}
                        loading={starting}
                        disabled={!liveData?.can_start}
                        onClick={handleStart}
                        className={`rounded-xl font-medium text-xs h-8 px-4 border-none shadow-sm ${liveData?.can_start
                            ? "bg-[#0071BC] hover:bg-[#005a96] text-white"
                            : "bg-gray-100 text-gray-400"
                          }`}
                      >
                        {liveData?.can_start
                          ? "Start Class"
                          : isBeforeOpen
                            ? `Opens at ${opensAtStr}`
                            : liveData?.meeting_status === "PENDING"
                              ? "Preparing Link..."
                              : !liveData?.meeting_status || liveData?.meeting_status === "FAILED"
                                ? "Link Not Ready"
                                : "Start Class"}
                      </Button>
                    )}
                  </>
                )}

                {/* Student View */}
                {role === "student" && (
                  <>
                    {liveData?.is_already_joined ? (
                      <Button
                        disabled
                        className="rounded-xl font-medium text-xs h-8 px-4 bg-gray-100 text-gray-500 border border-gray-300 cursor-not-allowed"
                      >
                        Already Joined
                      </Button>
                    ) : liveData?.can_rejoin ? (
                      <Button
                        type="primary"
                        icon={<LoginOutlined />}
                        loading={joining}
                        onClick={handleJoin}
                        className="rounded-xl font-medium text-xs h-8 px-4 border-none shadow-sm bg-[#0071BC] hover:bg-[#005a96] text-white"
                      >
                        Rejoin Class
                      </Button>
                    ) : liveData?.can_join ? (
                      <Button
                        type="primary"
                        icon={<LoginOutlined />}
                        loading={joining}
                        onClick={handleJoin}
                        className="rounded-xl font-medium text-xs h-8 px-4 border-none shadow-sm bg-[#0071BC] hover:bg-[#005a96] text-white"
                      >
                        Join Class
                      </Button>
                    ) : !liveData?.faculty_has_started ? (
                      <Button
                        disabled
                        className="rounded-xl font-medium text-xs h-8 px-4 bg-gray-100 text-gray-400 border-none cursor-not-allowed"
                      >
                        Waiting for Faculty
                      </Button>
                    ) : (
                      <Button
                        disabled
                        className="rounded-xl font-medium text-xs h-8 px-4 bg-gray-100 text-gray-400 border-none cursor-not-allowed"
                      >
                        {isBeforeOpen && opensAtStr ? `Opens at ${opensAtStr}` : "Opens at Session Start Time"}
                      </Button>
                    )}
                  </>
                )}

                {/* Admin View */}
                {role === "admin" && (
                  <>
                    {liveData?.is_already_joined ? (
                      <Button
                        disabled
                        className="rounded-xl font-medium text-xs h-8 px-4 bg-gray-100 text-gray-500 border border-gray-300 cursor-not-allowed"
                      >
                        Already Joined
                      </Button>
                    ) : liveData?.can_rejoin ? (
                      <Button
                        type="primary"
                        icon={<LoginOutlined />}
                        loading={joining}
                        onClick={handleJoin}
                        className={`${SESSION_BTN_PRIMARY} !h-8 !px-4`}
                      >
                        Rejoin Class
                      </Button>
                    ) : liveData?.faculty_has_started ? (
                      <Button
                        type="primary"
                        icon={<LoginOutlined />}
                        loading={joining}
                        disabled={!liveData?.can_join}
                        onClick={handleJoin}
                        className={`!h-8 !px-4 ${
                          liveData?.can_join ? SESSION_BTN_PRIMARY : SESSION_BTN_DISABLED
                        }`}
                      >
                        Join Class
                      </Button>
                    ) : (
                      <Button
                        type="primary"
                        icon={<PlayCircleOutlined />}
                        loading={starting}
                        disabled={!liveData?.can_start}
                        onClick={handleStart}
                        className={`rounded-xl font-medium text-xs h-8 px-4 border-none shadow-sm ${liveData?.can_start
                            ? "bg-[#0071BC] hover:bg-[#005a96] text-white"
                            : "bg-gray-100 text-gray-400"
                          }`}
                      >
                        {liveData?.can_start ? "Start Class" : "Start Class"}
                      </Button>
                    )}

                    {/* Copy Meeting Link (Admin only) */}
                    {!hideZoomActions && liveData?.join_url && !isPastEnd && (
                      <Button
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => {
                          navigator.clipboard.writeText(liveData.join_url);
                          message.success("Zoom meeting link copied to clipboard");
                        }}
                        className="rounded-xl text-xs h-8 px-3 border border-blue-200 text-[#0071BC] hover:bg-blue-50 font-medium"
                      >
                        Copy Meeting Link
                      </Button>
                    )}

                    {/* Attendance Log Button (Admin only) */}
                    <Button
                      icon={<HistoryOutlined />}
                      onClick={handleOpenAttendanceLogs}
                      className="rounded-xl text-xs h-8 px-3 border border-purple-200 text-purple-700 hover:bg-purple-50 font-medium"
                    >
                      Attendance Log
                    </Button>

                    {/* Retry Zoom Setup if needed (only when Zoom setup failed) */}
                    {!hideZoomActions && liveData?.can_retry && liveData?.meeting_status === "FAILED" && (
                      <Button
                        danger
                        icon={<ReloadOutlined />}
                        loading={retrying}
                        onClick={handleRetry}
                        className="rounded-xl text-xs h-8"
                      >
                        Retry Zoom Setup
                      </Button>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Participant Attendance Roster for Group Sessions (1 on 1 displays in dedicated student section) */}
      {(role === "admin" || role === "faculty") && session.session_type === "GROUP" && liveData?.participants_attendance?.length > 0 && (
        <div className="pt-3 border-t border-gray-100">
          <div className="text-xs font-semibold text-gray-700 mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <UserOutlined className="text-[#F59403]" /> Live Participant Attendance Roster
            </span>
            <span className="text-xs text-gray-500 font-normal">
              {liveData.participants_attendance.filter((p) => p.is_in_meeting).length} / {liveData.participants_attendance.length} in meeting
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
            {liveData.participants_attendance.map((p) => {
              const statusColor =
                p.status === "JOINED" ? "success" : p.status === "LEFT" ? "warning" : p.status === "COMPLETED" ? "default" : "default";
              const statusText =
                p.status === "JOINED" ? "In Meeting" : p.status === "LEFT" ? "Left Meeting" : p.status === "COMPLETED" ? "Completed" : "Not Joined";

              return (
                <div
                  key={p.user_id || p.student_id || p.email}
                  className="p-2.5 rounded-md border border-gray-100 bg-white shadow-2xs flex items-center justify-between text-xs gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-gray-800 truncate flex items-center gap-1.5">
                      <span className="truncate">{p.name || p.email}</span>
                      <Tag color={p.role === "faculty" ? "purple" : "blue"} className="text-[10px] m-0 px-1 py-0 rounded">
                        {p.role === "faculty" ? "Host" : "Student"}
                      </Tag>
                    </div>
                    <div className="text-[13px] text-gray-400 truncate">{p.email}</div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <Tag color={statusColor} className="m-0 font-medium text-[10px] rounded-md">
                      {statusText}
                    </Tag>
                    <span className="text-[11px] font-semibold text-gray-600">
                      {p.attended_minutes ?? p.total_attended_minutes ?? 0}m attended
                    </span>
                    {role === "admin" && p.is_in_meeting && (
                      <Button
                        icon={<UnlockOutlined />}
                        onClick={() => handleOpenResetLock(p)}
                        className={`${SESSION_BTN_SECONDARY} !text-[10px] !h-7 !px-2.5`}
                        title="Reset Join Lock"
                      >
                        Unlock
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Notice when session is failed */}
      {isOnline && liveData?.meeting_status === "FAILED" && (
        <Alert
          type="error"
          showIcon
          message="Zoom meeting setup failed"
          description={liveData.last_error || "An administrator can retry Zoom setup."}
          className="rounded-md text-xs"
        />
      )}

      {/* Recordings Section (Video first, followed by Speech-to-Text) */}
      {isOnline && liveData?.recordings && liveData.recordings.length > 0 && (() => {
        const FILE_ORDER = { VIDEO: 0, TRANSCRIPT: 1 };
        const orderedRecordings = [...liveData.recordings].sort(
          (a, b) => (FILE_ORDER[a?.file_type] ?? 99) - (FILE_ORDER[b?.file_type] ?? 99)
        );
        return (
          <div className="pt-3 border-t border-gray-100 space-y-2.5">
            <div className="text-xs font-bold text-gray-800 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <VideoCameraOutlined className="text-[#F59403]" /> Session Recordings &amp; Media
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {orderedRecordings.map((rec) => {
                const isVideo = rec.file_type === "VIDEO";
                const isStored = rec.status === "STORED";
                const isFailed = rec.status === "FAILED";

                return (
                  <div
                    key={rec.id}
                    className="p-3 rounded-xl border border-gray-200/80 bg-gray-50/40 shadow-2xs flex items-center justify-between gap-2"
                  >
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold text-gray-800 flex items-center gap-1.5">
                        {isVideo ? (
                          <VideoCameraOutlined className="text-[#F59403]" />
                        ) : (
                          <FileTextOutlined className="text-[#F59403]" />
                        )}
                        <span>{isVideo ? "Recording Video" : "Speech-to-Text"}</span>
                      </div>
                    {!isStored && (
                      <div className="text-[11px] text-gray-500 flex items-center gap-2">
                        <Tag
                          color={isFailed ? "error" : "processing"}
                          className="rounded text-[10px] uppercase font-medium px-1.5 py-0"
                        >
                          {rec.status}
                        </Tag>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {isVideo && isStored && (
                      <Button
                        type="primary"
                        size="small"
                        icon={<PlayCircleOutlined />}
                        loading={loadingPlay && playingRec?.id === rec.id}
                        onClick={() => handlePlayRecording(rec)}
                        className="bg-[#0071BC] text-white rounded-lg text-xs h-7 px-3"
                      >
                        Play
                      </Button>
                    )}

                    {!isVideo && isStored && (
                      <Button
                        size="small"
                        icon={<FileTextOutlined />}
                        loading={loadingTranscript && transcriptRec?.id === rec.id}
                        onClick={() => handleOpenTranscript(rec)}
                        className="rounded-lg text-xs h-7 px-3"
                      >
                        Speech-to-Text
                      </Button>
                    )}

                      {role === "admin" && isFailed && (
                        <Button
                          danger
                          icon={<ReloadOutlined />}
                          loading={retryingRecId === rec.id}
                          onClick={() => handleRetryRecordingDownload(rec.id)}
                          className="!rounded-lg !text-xs !h-8 !px-3.5 !font-medium"
                        >
                          Retry
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {/* AI Session Summary Section (Half-preview + Read Full Summary + identical Copy position) */}
      {liveData?.ai_summary && (
        <div className="pt-3 border-t border-gray-100 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
              <RobotOutlined className="text-[#F59403]" /> AI Session Summary
            </span>
            <div className="flex items-center gap-2">
              <Tag
                color={
                  liveData.ai_summary.status === "READY"
                    ? "success"
                    : liveData.ai_summary.status === "GENERATING"
                    ? "processing"
                    : liveData.ai_summary.status === "SKIPPED"
                    ? "warning"
                    : liveData.ai_summary.status === "FAILED"
                    ? "error"
                    : "default"
                }
                className="rounded text-[10px] font-medium px-2 py-0.5 m-0"
              >
                {liveData.ai_summary.status === "GENERATING" && <Spin size="small" className="mr-1" />}
                {liveData.ai_summary.status}
              </Tag>
            </div>
          </div>

          <div className="border border-gray-200/80 rounded-xl p-4 bg-white shadow-2xs space-y-3">
            {liveData.ai_summary.status === "READY" && liveData.ai_summary.summary_text ? (
              <>
                {liveData.ai_summary.ai_title && (
                  <div className="text-xs sm:text-sm font-bold text-gray-900 border-b border-gray-100 pb-2">
                    {liveData.ai_summary.ai_title}
                  </div>
                )}
                <div className="max-h-36 overflow-hidden relative">
                  <FormattedSummary text={liveData.ai_summary.summary_text} />
                  <div className="absolute bottom-0 left-0 right-0 h-12 bg-gradient-to-t from-white via-white/85 to-transparent pointer-events-none" />
                </div>
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-gray-100">
                  <Button
                    type="link"
                    onClick={() => setSummaryModalOpen(true)}
                    className="!p-0 !h-auto !text-xs !font-semibold !text-[#F59403] hover:!text-[#e08500]"
                  >
                    Read Full Summary →
                  </Button>
                  <Button
                    icon={<CopyOutlined />}
                    onClick={() => handleCopySummary(liveData.ai_summary.summary_text)}
                    className={`${SESSION_BTN_SECONDARY} !h-8 !px-3.5`}
                  >
                    Copy
                  </Button>
                </div>
              </>
            ) : liveData.ai_summary.status === "GENERATING" ? (
              <div className="py-4 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
                <Spin size="small" /> AI is generating the educational summary from the speech-to-text transcription...
              </div>
            ) : liveData.ai_summary.status === "NO_TRANSCRIPT" ? (
              <div className="py-4 text-center text-xs text-gray-500">
                No summary generated: speech-to-text had fewer than 100 words or was not captured.
              </div>
            ) : liveData.ai_summary.status === "SKIPPED" ? (
              <div className="py-4 text-center text-xs text-amber-700">
                Summary generation skipped: privacy approval required in production.
              </div>
            ) : liveData.ai_summary.status === "FAILED" ? (
              <div className="py-4 text-center text-xs text-red-600">
                Summary generation failed.
              </div>
            ) : liveData.ai_summary.status === "PENDING" ? (
              <div className="py-4 text-center text-xs text-gray-500">
                Summary pending speech-to-text processing...
              </div>
            ) : (
              <div className="py-4 text-center text-xs text-gray-500">
                {liveData.ai_summary.status
                  ? `AI Summary is not available for display (Status: ${liveData.ai_summary.status}).`
                  : "No AI summary generated for this session."}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Video Player Modal */}
      <Modal
        title={
          <div className="flex items-center gap-2 font-bold text-gray-800">
            <VideoCameraOutlined className="text-[#F59403]" /> Session Recording Playback
          </div>
        }
        open={Boolean(playingRec && playUrl)}
        onCancel={() => {
          setPlayingRec(null);
          setPlayUrl(null);
          setPlaySubtitleText("");
        }}
        footer={null}
        width={720}
        destroyOnClose
        centered
      >
        <div className="my-2 space-y-3">
          {playUrl && (
            <WatermarkedVideoPlayer
              src={playUrl}
              subtitleText={playSubtitleText}
              viewerLabel={viewerName}
              showViewerMark={!viewerIsAdmin}
              isAdmin={viewerIsAdmin}
              allowDownload={false}
              controls
              playsInline
              autoPlay
              className="w-full rounded-2xl bg-black shadow-sm"
              videoClassName="max-h-[420px]"
            />
          )}
          <div className="text-xs text-gray-500 flex justify-between">
            <span>{session.course_name ? `${session.course_name}${session.subject_name ? ` — ${session.subject_name}` : ""}` : "Tutoring Session"}</span>
            <span>Private Stored Recording</span>
          </div>
        </div>
      </Modal>

      {/* Speech-to-Text Viewer Modal */}
      <Modal
        title={
          <div className="flex items-center gap-2 font-bold text-gray-800 text-base">
            <FileTextOutlined className="text-[#F59403]" /> Session Speech-to-Text
          </div>
        }
        open={Boolean(transcriptRec && transcriptContent)}
        onCancel={() => {
          setTranscriptRec(null);
          setTranscriptContent(null);
        }}
        footer={[
          <Button
            key="copy"
            icon={<CopyOutlined />}
            onClick={() => {
              const cleaned = cleanSpeechToTextContent(transcriptContent);
              navigator.clipboard.writeText(cleaned || transcriptContent);
              message.success("Speech-to-text copied to clipboard.");
            }}
            className="rounded-xl text-xs font-medium"
          >
            Copy Text
          </Button>,
          <Button
            key="close"
            type="primary"
            onClick={() => { setTranscriptRec(null); setTranscriptContent(null); }}
            className="rounded-xl text-xs font-semibold bg-[#0071BC] text-white border-none"
          >
            Close
          </Button>
        ]}
        width={720}
        destroyOnClose
        centered
      >
        <div className="my-2 space-y-3">
          <p className="text-xs text-gray-500">
            Below is the full speech-to-text transcription generated from the session recording for this session.
          </p>
          <div className="p-4 bg-gray-50/80 rounded-2xl text-sm leading-relaxed text-gray-800 max-h-[460px] overflow-y-auto border border-gray-100 shadow-2xs space-y-3">
            {cleanSpeechToTextContent(transcriptContent) ? (
              cleanSpeechToTextContent(transcriptContent)
                .split("\n\n")
                .map((paragraph, idx) => (
                  <p key={idx} className="m-0 text-gray-700 leading-relaxed font-normal">
                    {paragraph}
                  </p>
                ))
            ) : (
              <p className="text-xs text-gray-400 italic m-0">
                No speech-to-text transcription available.
              </p>
            )}
          </div>
        </div>
      </Modal>

      {/* Full AI Summary Modal */}
      <Modal
        title={
          <div className="flex items-center gap-2 font-bold text-gray-800 text-base">
            <RobotOutlined className="text-[#F59403]" />{" "}
            {liveData?.ai_summary?.ai_title || "AI Session Summary"}
          </div>
        }
        open={summaryModalOpen}
        onCancel={() => setSummaryModalOpen(false)}
        footer={[
          <Button
            key="copy"
            icon={<CopyOutlined />}
            onClick={() => handleCopySummary(liveData?.ai_summary?.summary_text)}
            className="rounded-xl text-xs"
          >
            Copy Summary
          </Button>,
          <Button
            key="close"
            type="primary"
            onClick={() => setSummaryModalOpen(false)}
            className="rounded-xl text-xs bg-[#0071BC]"
          >
            Close
          </Button>,
        ]}
        width={680}
        destroyOnClose
        centered
      >
        <div className="my-2 space-y-3">
          <div className="p-4 bg-gray-50 rounded-2xl border border-gray-100 max-h-[480px] overflow-y-auto">
            <FormattedSummary text={liveData?.ai_summary?.summary_text} />
          </div>
          <div className="text-[13px] text-gray-400 flex justify-between">
            <span>{session.course_name ? `${session.course_name}${session.subject_name ? ` — ${session.subject_name}` : ""}` : "Tutoring Session"}</span>
            {liveData?.ai_summary?.generated_at && (
              <span>Generated {dayjs(liveData.ai_summary.generated_at).format("DD MMM YYYY, hh:mm A")}</span>
            )}
          </div>
        </div>
      </Modal>

      {/* Admin Attendance Log Drawer */}
      <Drawer
        title={
          <div className="flex items-center gap-2 font-bold text-gray-800 text-base">
            <HistoryOutlined className="text-[#F59403]" /> Attendance Audit Log
          </div>
        }
        placement="right"
        width={680}
        onClose={() => setAttendanceDrawerOpen(false)}
        open={attendanceDrawerOpen}
        destroyOnClose
      >
        <div className="space-y-4">
          <p className="text-xs text-gray-500 m-0">
            Append-only Zoom attendance events and platform state transitions recorded for this session.
          </p>

          <Table
            dataSource={Array.isArray(attendanceLogs) ? attendanceLogs : []}
            rowKey={(r) => r.id || `${r.user_id || r.email || "anon"}-${r.zoom_event_time}`}
            loading={loadingLogs}
            size="small"
            pagination={{ pageSize: 15 }}
            columns={[
              {
                title: "Event Time",
                dataIndex: "zoom_event_time",
                key: "zoom_event_time",
                render: (t) => (
                  <div className="whitespace-nowrap text-xs font-mono text-gray-700">
                    {t ? dayjs(t).format("DD MMM, hh:mm:ss A") : "—"}
                  </div>
                ),
              },
              {
                title: "Event Type",
                dataIndex: "event_type",
                key: "event_type",
                render: (evt) => {
                  const evtStr = String(evt || "").toUpperCase();
                  let color = "default";
                  if (evtStr.includes("JOIN")) color = "green";
                  else if (evtStr.includes("LEFT")) color = "orange";
                  else if (evtStr.includes("END")) color = "red";
                  return (
                    <Tag color={color} className="font-mono text-[11px] rounded-md m-0">
                      {evt || "—"}
                    </Tag>
                  );
                },
              },
              {
                title: "Participant",
                key: "participant",
                render: (_, r) => (
                  <div className="text-xs">
                    <span className="font-semibold text-gray-800">
                      {r.user_name || r.name || r.participant_name || "Unknown"}
                    </span>
                    <span className="text-[10px] text-gray-400 block">
                      {r.email || r.user_email || r.participant_email || r.zoom_user_id || "—"}
                    </span>
                  </div>
                ),
              },
              {
                title: "Role",
                dataIndex: "role",
                key: "role",
                width: 80,
                render: (roleVal) => (
                  <Tag color={roleVal === "faculty" ? "purple" : "blue"} className="text-[10px] m-0 capitalize rounded">
                    {roleVal || "—"}
                  </Tag>
                ),
              },
            ]}
          />
        </div>
      </Drawer>

      {/* Admin Reopen Session Modal */}
      <Modal
        title={
          <div className="flex items-center gap-2 font-bold text-gray-800">
            <ReloadOutlined className="text-[#F59403]" /> Reopen Session
          </div>
        }
        open={reopenModalOpen}
        onCancel={() => setReopenModalOpen(false)}
        onOk={handleConfirmReopen}
        confirmLoading={reopening}
        okText="Reopen Session"
        okButtonProps={{ className: `${SESSION_BTN_PRIMARY} !h-8 !px-4` }}
        destroyOnClose
      >
        <div className="space-y-3 py-2 text-xs">
          <Alert
            type="warning"
            showIcon
            message="Administrative Reopen Action"
            description="Reopening will restore this session to LIVE status and allow participants to rejoin. This action is permanently audited."
          />
          <div>
            <label className="block font-semibold text-gray-700 mb-1">
              Reason for reopening <span className="text-red-500">*</span>
            </label>
            <Input.TextArea
              rows={3}
              placeholder="e.g. Faculty disconnected accidentally due to power cut, class resuming..."
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              className="rounded-md"
            />
          </div>
        </div>
      </Modal>

      {/* Admin Reset Participant Lock Modal */}
      <Modal
        title={
          <div className="flex items-center gap-2 font-bold text-gray-800">
            <UnlockOutlined className="text-[#F59403]" /> Reset Participant Lock
          </div>
        }
        open={resetLockModalOpen}
        onCancel={() => {
          setResetLockModalOpen(false);
          setResetLockUser(null);
        }}
        onOk={handleConfirmResetLock}
        confirmLoading={resettingLock}
        okText="Reset Lock"
        okButtonProps={{ danger: true }}
        destroyOnClose
      >
        <div className="space-y-3 py-2 text-xs">
          <p className="text-gray-600">
            Resetting the active meeting lock for <strong>{resetLockUser?.name || resetLockUser?.email}</strong> allows them to join from a different device/tab if their previous connection crashed.
          </p>
          <div>
            <label className="block font-semibold text-gray-700 mb-1">
              Reason for reset <span className="text-red-500">*</span>
            </label>
            <Input
              placeholder="e.g. Student browser crashed, resetting lock to let them rejoin..."
              value={resetLockReason}
              onChange={(e) => setResetLockReason(e.target.value)}
              className="rounded-md"
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}

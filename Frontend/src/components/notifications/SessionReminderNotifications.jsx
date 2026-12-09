"use client";

import React, { useEffect, useCallback, useRef } from "react";
import { notification, Tag, Button } from "antd";
import {
  CalendarOutlined,
  ClockCircleOutlined,
  UserOutlined,
  VideoCameraOutlined,
  EnvironmentOutlined,
  BellOutlined,
  ArrowRightOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { useRouter } from "next/navigation";
import { getSessionReminders } from "@/app/services/tutoringService";

dayjs.extend(relativeTime);

/**
 * SessionReminderNotifications
 * 
 * Displays soft, non-intrusive notifications for upcoming sessions
 * starting between 24 hours (1 day) and 1 hour from now.
 * 
 * - Triggers ONLY when student logs in (visible after logout and login).
 * - Does NOT trigger on normal page refresh or session creation while logged in.
 * - Shows a separate notification card for EACH qualifying session.
 * - Clean UI layout with clear spacing between status badge and the close 'X' icon.
 */
export default function SessionReminderNotifications({ studentId }) {
  const router = useRouter();
  const checkingRef = useRef(false);

  const showNotificationForSession = useCallback(
    (session) => {
      const key = `session-reminder-${session.id}`;
      const startAt = dayjs(session.start_at);
      const endAt = dayjs(session.end_at);
      const now = dayjs();
      const diffHours = startAt.diff(now, "hour", true);
      const diffMinutes = startAt.diff(now, "minute");

      // Badge logic based on time remaining
      let badgeColor = "blue";
      let badgeText = "Upcoming";
      if (diffMinutes <= 120) {
        badgeColor = "red";
        badgeText = `Starts in ~${Math.max(1, Math.round(diffMinutes / 60))}h`;
      } else if (diffHours <= 6) {
        badgeColor = "orange";
        badgeText = `Starts in ${Math.round(diffHours)} hours`;
      } else if (startAt.isSame(now, "day")) {
        badgeColor = "purple";
        badgeText = "Today";
      } else if (startAt.isSame(now.add(1, "day"), "day")) {
        badgeColor = "blue";
        badgeText = "Tomorrow";
      } else {
        badgeColor = "cyan";
        badgeText = `In ${Math.round(diffHours)} hrs`;
      }

      const isGroup = session.session_type === "GROUP";

      const handleViewSession = () => {
        notification.destroy(key);
        const sid = studentId || window.localStorage.getItem("id");
        if (sid) {
          router.push(`/tstp/student/${sid}/sessions?sessionId=${session.id}`);
        } else {
          router.push(`/tstp/student/sessions?sessionId=${session.id}`);
        }
      };

      const handleDismiss = () => {
        notification.destroy(key);
      };

      notification.open({
        key: key,
        message: null,
        placement: "topRight",
        duration: 12, // Soft, non-intrusive auto-dismiss (12s)
        className: "session-reminder-notification-popup",
        closeIcon: (
          <span className="text-gray-400 hover:text-gray-700 transition-colors text-xs font-bold leading-none p-1 cursor-pointer">
            ✕
          </span>
        ),
        style: {
          width: 380,
          borderRadius: 16,
          padding: 0,
          overflow: "hidden",
          boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.05)",
          border: "1px solid #E2E8F0",
          background: "#FFFFFF",
        },
        description: (
          <div className="p-4 space-y-3 font-sans text-gray-800">
            {/* Header with Title and Time Badge: pr-8 ensures no overlap with the close 'X' button */}
            <div className="flex items-center justify-between gap-2 border-b border-gray-100 pb-2.5 pr-8">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0071BC] flex items-center justify-center text-sm shadow-sm flex-shrink-0">
                  <BellOutlined />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-gray-900 leading-tight">
                    Session Reminder
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {isGroup ? "Group Class" : "1 on 1 Tutoring Session"}
                  </div>
                </div>
              </div>
              <Tag
                color={badgeColor}
                className="font-semibold text-[11px] rounded-full px-2.5 py-0.5 m-0 border-none shadow-xs flex-shrink-0 mr-1"
              >
                {badgeText}
              </Tag>
            </div>

            {/* Course & Subject Details */}
            <div className="space-y-1.5 pt-0.5">
              <div className="text-sm font-bold text-gray-900 flex items-center justify-between gap-2">
                <span className="truncate">{session.course_name || "Enrolled Course"}</span>
                <Tag color={isGroup ? "blue" : "purple"} className="font-semibold text-[10px] rounded px-1.5 m-0">
                  {isGroup ? "GROUP" : "1 on 1"}
                </Tag>
              </div>

              {session.subject_name && (
                <div className="text-xs text-gray-600 font-medium">
                  {session.subject_name}
                </div>
              )}

              {/* Faculty Info */}
              <div className="flex items-center gap-1.5 text-xs text-gray-600 pt-1">
                <UserOutlined className="text-gray-400" />
                <span>
                  Faculty: <strong className="text-gray-800">{session.faculty_name || "Assigned Faculty"}</strong>
                </span>
              </div>

              {/* Schedule Info */}
              <div className="flex items-center gap-1.5 text-xs text-gray-600">
                <ClockCircleOutlined className="text-gray-400" />
                <span>
                  {startAt.format("ddd, DD MMM")} •{" "}
                  <strong>{startAt.format("hh:mm A")}</strong> – {endAt.format("hh:mm A")}
                </span>
              </div>

              {/* Mode & Location */}
              <div className="flex items-center gap-1.5 text-xs text-gray-500">
                {session.mode === "ONLINE" ? (
                  <>
                    <VideoCameraOutlined className="text-blue-500" />
                    <span>Online Class</span>
                  </>
                ) : (
                  <>
                    <EnvironmentOutlined className="text-orange-500" />
                    <span>Offline {session.location ? `• ${session.location}` : ""}</span>
                  </>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-between pt-2 border-t border-gray-100">
              <span className="text-[11px] text-gray-400">
                Starts {startAt.fromNow()}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="small"
                  onClick={handleDismiss}
                  className="rounded-lg text-xs text-gray-500 hover:text-gray-700 h-7 px-2.5"
                >
                  Dismiss
                </Button>
                <Button
                  type="primary"
                  size="small"
                  icon={<CalendarOutlined />}
                  onClick={handleViewSession}
                  className="bg-[#0071BC] hover:bg-[#005a96] text-white rounded-lg text-xs font-medium h-7 px-3 shadow-xs border-none flex items-center gap-1"
                >
                  <span>View Details</span>
                  <ArrowRightOutlined className="text-[10px]" />
                </Button>
              </div>
            </div>
          </div>
        ),
      });
    },
    [router, studentId]
  );

  const checkAndNotify = useCallback(async () => {
    if (checkingRef.current) return;

    // ONLY display notifications when the student logs in (just_logged_in flag is true in sessionStorage)
    const isJustLoggedIn =
      typeof window !== "undefined" &&
      window.sessionStorage.getItem("just_logged_in") === "true";

    // If NOT just logged in (e.g. student refreshed the page or created a session while logged in), do NOT show!
    if (!isJustLoggedIn) {
      return;
    }

    checkingRef.current = true;

    // Clear the just_logged_in flag so subsequent page refreshes while logged in will NOT trigger notifications
    if (typeof window !== "undefined") {
      window.sessionStorage.removeItem("just_logged_in");
    }

    try {
      const res = await getSessionReminders();
      const sessions = Array.isArray(res.data) ? res.data : res.data?.results || [];

      if (!sessions || sessions.length === 0) {
        return;
      }

      const now = dayjs();

      sessions.forEach((session) => {
        if (!session.start_at || session.status !== "SCHEDULED") return;

        const startAt = dayjs(session.start_at);
        const diffMinutes = startAt.diff(now, "minute");

        // Rule: Start 1 day before (1440 min) until 1 hour before (60 min)
        if (diffMinutes < 60 || diffMinutes > 1440) {
          return;
        }

        showNotificationForSession(session);
      });
    } catch (err) {
      console.error("Error fetching session reminder notifications:", err);
    } finally {
      checkingRef.current = false;
    }
  }, [showNotificationForSession]);

  useEffect(() => {
    // Only check once when mounting after login
    const timer = setTimeout(() => {
      checkAndNotify();
    }, 800);

    return () => {
      clearTimeout(timer);
    };
  }, [checkAndNotify]);

  return null;
}

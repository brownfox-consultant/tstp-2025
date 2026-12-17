"use client";

import React, { useState, useEffect } from "react";
import { Modal, Button, Input, Tag, message, notification, Alert, Radio } from "antd";
import {
  VideoCameraOutlined,
  EnvironmentOutlined,
  UserOutlined,
  FontSizeOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  CalendarOutlined,
  TeamOutlined,
  ApartmentOutlined,
  UserSwitchOutlined,
  SyncOutlined,
  CloseOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { useRouter } from "next/navigation";
import { cancelSession, lookupSeriesForSessions } from "@/app/services/tutoringService";
import LiveClassPanel from "@/components/liveclass/LiveClassPanel";
import SeriesDetailModal from "@/components/SeriesDetailModal";

/**
 * EventDetailModal
 * Single unified card layout with full session details, clean typography,
 * properly formatted recording badge, and seamless inline Zoom actions.
 */
export default function EventDetailModal({
  session,
  open,
  onClose,
  role = "admin",
  currentUserId,
  onCancelSuccess,
}) {
  const router = useRouter();
  const [cancelModalVisible, setCancelModalVisible] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelScope, setCancelScope] = useState("THIS");
  const [cancelling, setCancelling] = useState(false);
  const [reasonError, setReasonError] = useState("");
  const [seriesInfo, setSeriesInfo] = useState(null);
  const [seriesModalOpen, setSeriesModalOpen] = useState(false);

  useEffect(() => {
    if (!open || !session?.id) {
      setSeriesInfo(null);
      return;
    }
    lookupSeriesForSessions([session.id])
      .then((res) => {
        const info = res?.data?.[String(session.id)] || res?.data?.[session.id] || null;
        setSeriesInfo(info);
      })
      .catch(() => setSeriesInfo(null));
  }, [open, session?.id]);

  if (!session) return null;

  const isCompleted = session.status === "COMPLETED";
  const isCancelled = session.status === "CANCELLED";
  const isScheduled = session.status === "SCHEDULED";
  const isMissed = session.status === "MISSED";
  const isOnline = session.mode === "ONLINE";
  const is1to1 = session.session_type === "ONE_TO_ONE";

  // Check if current user has permission to cancel
  const canCancel =
    isScheduled &&
    (role === "admin" ||
      (role === "faculty" && session.faculty_id === currentUserId));

  const dateStr = session.start_at
    ? dayjs(session.start_at).format("dddd, DD MMMM YYYY")
    : "";
  const startTimeStr = session.start_at
    ? dayjs(session.start_at).format("hh:mm A")
    : "";
  const endTimeStr = session.end_at
    ? dayjs(session.end_at).format("hh:mm A")
    : "";

  // Student name(s)
  const studentNames = (session.participants || [])
    .map((p) => p.student_name || p.name || p.student?.name || p.student?.email)
    .filter(Boolean);
  const studentDisplayName = is1to1
    ? (studentNames[0] || session.student_name || session.student?.name || (session.participants?.[0] ? `Student #${session.participants[0].student_id}` : "Student"))
    : studentNames.length > 0
    ? `${studentNames.length} enrolled (${studentNames.join(", ")})`
    : `${session.participant_count || 0} enrolled learner(s)`;

  // Faculty name
  const facultyDisplayName = session.faculty_name || "Faculty Member";

  // Title matching Reference UI
  const mainTitle = is1to1
    ? `${studentDisplayName} with ${facultyDisplayName}`
    : `${session.course_name || "Group Class"} - ${session.subject_name || "Tutoring"}`;

  const subtitle = session.course_name
    ? `${session.course_name} • ${session.subject_name || "Tutoring"}`
    : (session.subject_name || "Tutoring");

  // Created By Name
  const createdByDisplayName =
    session.created_by_name ||
    (session.created_by?.name || session.created_by?.email) ||
    "Admin";

  const handleConfirmCancel = async () => {
    const isStudent1to1 = role === "student" && is1to1;
    if (isStudent1to1 && !cancelReason.trim()) {
      setReasonError("Cancellation reason is mandatory for 1 on 1 sessions.");
      message.error("Please enter a reason for cancelling this 1 on 1 session.");
      return;
    }

    setCancelling(true);
    setReasonError("");
    try {
      const payload = { reason: cancelReason.trim() };
      if (seriesInfo && cancelScope === "THIS_AND_FUTURE") {
        payload.scope = "THIS_AND_FUTURE";
      }
      const res = await cancelSession(session.id, payload);
      const refundNotice = res.data?.refund_applied
        ? "Full refund has been credited to your balance."
        : "No refund applied (cancellation was made within 1 hour of the session start).";
      message.success(`Session cancelled successfully. ${refundNotice}`);
      setCancelModalVisible(false);
      setCancelReason("");
      onClose();
      if (onCancelSuccess) onCancelSuccess();
    } catch (err) {
      notification.error({
        message: "Cancellation Failed",
        description:
          err?.response?.data?.detail || "Could not cancel this session.",
      });
    } finally {
      setCancelling(false);
    }
  };

  const handleViewSession = () => {
    onClose();
    const effectiveUserId =
      currentUserId ||
      (typeof window !== "undefined"
        ? window.localStorage.getItem("userId") ||
          window.localStorage.getItem("id") ||
          window.localStorage.getItem("user_id")
        : null) ||
      "1";

    const targetSessionId = session?.id || session?.session_id;
    const query = targetSessionId ? `?sessionId=${targetSessionId}` : "";

    if (role === "admin") {
      router.push(`/tstp/admin/${effectiveUserId}/sessions${query}`);
    } else if (role === "faculty") {
      router.push(`/tstp/faculty/${effectiveUserId}/sessions${query}`);
    } else if (role === "student") {
      router.push(`/tstp/student/${effectiveUserId}/sessions${query}`);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        footer={null}
        closable={false}
        width={680}
        centered
        styles={{
          mask: {
            backdropFilter: "blur(4px)",
            backgroundColor: "rgba(15, 23, 42, 0.45)",
          },
          content: {
            padding: 0,
            borderRadius: "12px",
            border: "1px solid #E2E8F0",
            overflow: "hidden",
            boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.12), 0 8px 10px -6px rgba(0, 0, 0, 0.08)",
          },
          body: {
            padding: 0,
          },
        }}
        className="wise-event-detail-modal max-w-2xl"
      >
        <div className="flex flex-col max-h-[85vh] bg-white">
          {/* Sticky Header Section */}
          <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-sm border-b pb-3 border-slate-200 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">
                {mainTitle}
              </h3>

              <div className="flex items-center gap-2 flex-shrink-0">
                {isCompleted && (
                  <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border border-emerald-200 text-emerald-700 bg-emerald-50">
                    Completed
                  </span>
                )}
                {isScheduled && (
                  <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border border-blue-200 text-blue-700 bg-blue-50">
                    Scheduled
                  </span>
                )}
                {isMissed && (
                  <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border border-amber-200 text-amber-700 bg-amber-50">
                    Missed
                  </span>
                )}
                {isCancelled && (
                  <span className="inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded-full border border-red-200 text-red-700 bg-red-50">
                    Cancelled
                  </span>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close modal"
                  className="px-2 py-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                >
                  <CloseOutlined className="text-sm" />
                </button>
              </div>
            </div>

            {/* Compact Metadata Badges Row */}
            <div className="flex items-center flex-wrap gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-sm text-xs font-medium bg-slate-100 text-slate-700 border border-slate-200">
                {subtitle}
              </span>

              {isOnline ? (
                <Tag
                  color="geekblue"
                  icon={<VideoCameraOutlined />}
                  className="font-medium text-xs px-2.5 py-0.5 rounded-sm m-0"
                >
                  Online Class
                </Tag>
              ) : (
                <Tag
                  color="orange"
                  icon={<EnvironmentOutlined />}
                  className="font-medium text-xs px-2.5 py-0.5 rounded-sm m-0"
                >
                  In-Person
                </Tag>
              )}

              <Tag
                color={is1to1 ? "blue" : "purple"}
                className="font-medium text-xs px-2.5 py-0.5 rounded-sm m-0"
              >
                {is1to1 ? "1 on 1 Session" : "Group Class"}
              </Tag>

              {seriesInfo && (
                <Tag
                  color="purple"
                  icon={<SyncOutlined />}
                  className="cursor-pointer m-0 rounded-sm"
                  onClick={() => setSeriesModalOpen(true)}
                >
                  Recurring {seriesInfo.sequence} of {seriesInfo.total}
                </Tag>
              )}
            </div>
          </div>

          {/* Scrollable Modal Body */}
          <div className="flex-1 overflow-y-auto space-y-3 py-3">
            {/* Key Session Metadata (2-Column Grid) */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs sm:text-sm">
              {/* Date & Time */}
              <div className="flex items-start gap-2.5 sm:col-span-2">
                <CalendarOutlined className="text-base text-[#0071BC] mt-0.5 flex-shrink-0" />
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Date & Time
                  </div>
                  <div className="font-semibold text-slate-900">
                    {dateStr} <span className="text-slate-400 mx-1">•</span> {startTimeStr} - {endTimeStr}
                  </div>
                </div>
              </div>

              {/* Student */}
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-full bg-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center flex-shrink-0">
                  {(studentDisplayName || "S").charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Student
                  </div>
                  <div className="font-semibold text-slate-900 truncate">{studentDisplayName}</div>
                </div>
              </div>

              {/* Faculty */}
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-full bg-amber-100 text-amber-700 font-bold text-xs flex items-center justify-center flex-shrink-0">
                  {(facultyDisplayName || "F").charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Faculty
                  </div>
                  <div className="font-semibold text-slate-900 truncate">{facultyDisplayName}</div>
                </div>
              </div>

              {/* Course & Subject */}
              <div className="flex items-start gap-2.5">
                <FontSizeOutlined className="text-base text-[#0071BC] mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Course & Subject
                  </div>
                  <div className="font-semibold text-slate-900 truncate">
                    {session.course_name ? `${session.course_name} - ${session.subject_name}` : (session.subject_name || "Tutoring")}
                  </div>
                </div>
              </div>

              {/* Created By */}
              <div className="flex items-start gap-2.5">
                <UserSwitchOutlined className="text-base text-[#0071BC] mt-0.5 flex-shrink-0" />
                <div className="min-w-0">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    Created By
                  </div>
                  <div className="font-medium text-slate-900 truncate">{createdByDisplayName}</div>
                </div>
              </div>

              {/* Offline Location (if in-person) */}
              {!isOnline && session.location && (
                <div className="flex items-start gap-2.5 sm:col-span-2">
                  <EnvironmentOutlined className="text-base text-[#0071BC] mt-0.5 flex-shrink-0" />
                  <div>
                    <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                      Location
                    </div>
                    <div className="font-medium text-slate-900">{session.location}</div>
                  </div>
                </div>
              )}
            </div>

            {/* Cancellation Reason (if cancelled) */}
            {isCancelled && session.cancel_reason && (() => {
              const isLeave = /faculty leave/i.test(session.cancel_reason);
              const isHoliday = /holiday/i.test(session.cancel_reason);

              if (isLeave) {
                return (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs mt-1">
                    <InfoCircleOutlined className="mt-0.5 text-sm text-gray-500 flex-shrink-0" />
                    <div>
                      <div className="font-bold text-amber-800">Cancelled due to Faculty Leave</div>
                      <div className="text-amber-700 mt-0.5 leading-relaxed">
                        {role === "student"
                          ? "This session was automatically cancelled as the assigned faculty is on leave. Any credits charged have been fully refunded to your account."
                          : `Reason: ${session.cancel_reason}`}
                      </div>
                    </div>
                  </div>
                );
              }

              if (isHoliday) {
                const holidayName = session.cancel_reason.replace(/^Institute Holiday\s*[:-]?\s*/i, "").trim();
                return (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs mt-1">
                    <InfoCircleOutlined className="mt-0.5 text-sm text-gray-500 flex-shrink-0" />
                    <div>
                      <div className="font-bold text-blue-800">Cancelled due to Institute Holiday{holidayName ? `: ${holidayName}` : ""}</div>
                      <div className="text-blue-700 mt-0.5 leading-relaxed">
                        {role === "student"
                          ? "This session was automatically cancelled due to an institute holiday. Any credits charged have been fully refunded to your account."
                          : session.cancel_reason}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs mt-1">
                  <InfoCircleOutlined className="mt-0.5 text-sm text-gray-500 flex-shrink-0" />
                  <div>
                    <span className="font-bold">Reason:</span> {session.cancel_reason}
                  </div>
                </div>
              );
            })()}

            {/* Inline Live Class Controls */}
            {!isCancelled && (
              <div>
                <LiveClassPanel
                  session={session}
                  role={role}
                  noCard={true}
                  hideZoomActions={true}
                  onSessionUpdated={() => {
                    if (onCancelSuccess) onCancelSuccess();
                  }}
                />
              </div>
            )}
          </div>

          {/* Sticky Footer Action Bar */}
          <div className="sticky bottom-0 z-10 bg-white/95 backdrop-blur-sm flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {canCancel && (
                <Button
                  type="primary"
                  danger
                  onClick={() => {
                    setCancelReason("");
                    setReasonError("");
                    setCancelModalVisible(true);
                  }}
                  className="rounded-lg text-xs sm:text-sm font-medium px-3.5 py-1.5 h-auto bg-red-600 hover:bg-red-700 text-white border-none shadow-sm"
                >
                  Cancel Session
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <Button
                onClick={onClose}
                className="rounded-lg text-xs sm:text-sm font-medium px-4 py-1.5 h-auto text-slate-700 border-slate-300 hover:bg-slate-100"
              >
                Close
              </Button>
              <Button
                type="primary"
                onClick={handleViewSession}
                className="rounded-lg text-xs sm:text-sm font-medium px-4 py-1.5 h-auto !bg-[#FFB12B] hover:!bg-[#0F172A] !text-white border-none shadow-sm"
              >
                View Full Session
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Cancellation Confirmation Modal with Mandatory Reason for Student 1:1 */}
      <Modal
        title={
          <span className="flex items-center gap-2 text-red-600 text-sm font-bold">
            <ExclamationCircleOutlined /> Cancel Session
          </span>
        }
        open={cancelModalVisible}
        onCancel={() => {
          setCancelModalVisible(false);
          setReasonError("");
        }}
        onOk={handleConfirmCancel}
        confirmLoading={cancelling}
        okText="Confirm Cancellation"
        okButtonProps={{ danger: true }}
      >
        <p className="text-xs text-gray-600 mb-2">
          Are you sure you want to cancel this session?
        </p>
        {seriesInfo && (role === "admin" || role === "faculty") && (
          <div className="mb-3 rounded-lg bg-purple-50 border border-purple-200 p-2.5">
            <div className="text-xs font-semibold text-purple-900 mb-1.5">
              Recurring Session ({seriesInfo.sequence} of {seriesInfo.total})
            </div>
            <Radio.Group
              value={cancelScope}
              onChange={(e) => setCancelScope(e.target.value)}
              className="flex flex-col gap-1 text-xs"
            >
              <Radio value="THIS">This session only</Radio>
              <Radio value="THIS_AND_FUTURE">This and future scheduled sessions</Radio>
            </Radio.Group>
          </div>
        )}
        {role === "student" && session && (() => {
          const startVal = session.start_at || session.start;
          const diffSec = startVal ? dayjs(startVal).diff(dayjs(), "second") : 0;
          const isEligible = session.refundable_now !== undefined
            ? Boolean(session.refundable_now)
            : diffSec > 3600;

          return isEligible ? (
            <Alert
              type="success"
              showIcon
              message="Eligible for Full Refund"
              description="You are cancelling more than 1 hour before the session starts. Charged credits will be fully refunded to your balance."
              className="mb-3 rounded-lg text-xs"
            />
          ) : (
            <Alert
              type="warning"
              showIcon
              message="No Refund Notice"
              description="This session starts in less than 1 hour. Cancellations within 1 hour of start are non-refundable. No credits will be refunded."
              className="mb-3 rounded-lg text-xs"
            />
          );
        })()}
        <div className="space-y-1">
          <label className="block text-xs font-semibold text-gray-700">
            Cancellation Reason{" "}
            {role === "student" && session.session_type === "ONE_TO_ONE" && (
              <span className="text-red-500">* (mandatory)</span>
            )}
          </label>
          <Input.TextArea
            rows={3}
            placeholder={
              role === "student" && session.session_type === "ONE_TO_ONE"
                ? "Please enter the reason for cancellation (required)"
                : "Reason for cancellation"
            }
            value={cancelReason}
            onChange={(e) => {
              setCancelReason(e.target.value);
              if (e.target.value.trim()) setReasonError("");
            }}
            className="text-xs"
            status={reasonError ? "error" : undefined}
          />
          {reasonError && (
            <p className="text-xs text-red-500 font-medium mt-1">{reasonError}</p>
          )}
        </div>
      </Modal>
      {seriesInfo && (
        <SeriesDetailModal
          open={seriesModalOpen}
          seriesId={seriesInfo.series_id}
          onClose={() => setSeriesModalOpen(false)}
        />
      )}
    </>
  );
}

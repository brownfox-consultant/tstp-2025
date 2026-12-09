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
      (role === "faculty" && session.faculty_id === currentUserId) ||
      (role === "student" &&
        session.session_type === "ONE_TO_ONE" &&
        session.participants?.some((p) => p.student_id === currentUserId)));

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
        width={460}
        centered
        styles={{
          content: {
            padding: "24px",
            borderRadius: "16px",
            border: "none",
            boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.12), 0 8px 10px -6px rgba(0, 0, 0, 0.08)",
          },
          body: {
            padding: 0,
          },
        }}
        className="wise-event-detail-modal"
      >
        {/* Simple single box card - no double card, no borders */}
        <div className="space-y-4">
          {/* Header Section */}
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold text-gray-900 leading-tight">
                  {mainTitle}
                </h3>
                <p className="text-sm text-gray-500 font-normal mt-0.5">
                  {subtitle}
                </p>
              </div>

              {/* Status Pill */}
              <div className="flex-shrink-0">
                {isCompleted && (
                  <span className="inline-block px-3 py-1 text-xs font-semibold rounded-lg border border-emerald-500 text-emerald-600 bg-emerald-50/60">
                    Completed
                  </span>
                )}
                {isScheduled && (
                  <span className="inline-block px-3 py-1 text-xs font-semibold rounded-lg border border-blue-500 text-blue-600 bg-blue-50/60">
                    Scheduled
                  </span>
                )}
                {isMissed && (
                  <span className="inline-block px-3 py-1 text-xs font-semibold rounded-lg border border-amber-500 text-amber-700 bg-amber-50/60">
                    Missed
                  </span>
                )}
                {isCancelled && (
                  <span className="inline-block px-3 py-1 text-xs font-semibold rounded-lg border border-red-400 text-red-600 bg-red-50/60">
                    Cancelled
                  </span>
                )}
              </div>
            </div>

            {/* Quick Badges Row */}
            <div className="flex items-center flex-wrap gap-2 pt-1">
              {/* Delivery Mode Badge */}
              {isOnline ? (
                <Tag
                  color="geekblue"
                  icon={<VideoCameraOutlined />}
                  className="font-medium text-xs px-2.5 py-0.5 rounded-md m-0"
                >
                  Online Class
                </Tag>
              ) : (
                <Tag
                  color="orange"
                  icon={<EnvironmentOutlined />}
                  className="font-medium text-xs px-2.5 py-0.5 rounded-md m-0"
                >
                  In-Person
                </Tag>
              )}

              {/* Session Type Badge */}
              <Tag
                color={is1to1 ? "blue" : "purple"}
                className="font-medium text-xs px-2.5 py-0.5 rounded-md m-0"
              >
                {is1to1 ? "1 on 1 Session" : "Group Class"}
              </Tag>

              {/* Recording Badge (Properly displayed only for non-cancelled online sessions) */}
              {isOnline && !isCancelled && !isMissed && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-full whitespace-nowrap">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse flex-shrink-0" />
                  This session is recorded
                </span>
              )}

              {seriesInfo && (
                <Tag
                  color="purple"
                  icon={<SyncOutlined />}
                  className="cursor-pointer m-0"
                  onClick={() => setSeriesModalOpen(true)}
                >
                  Recurring {seriesInfo.sequence} of {seriesInfo.total}
                </Tag>
              )}
            </div>
          </div>

          {/* Details Section directly on card without extra background box or border */}
          <div className="space-y-3 pt-1 text-xs sm:text-sm text-gray-700">
            {/* Row 1: Date & Time combined */}
            <div className="flex items-center gap-3">
              <CalendarOutlined className="text-base text-[#0071BC] flex-shrink-0" />
              <div className="flex flex-wrap items-center gap-1">
                <span className="font-semibold text-gray-900">{dateStr}</span>
                <span className="text-gray-400 font-bold">•</span>
                <span className="font-semibold text-gray-900">{startTimeStr} - {endTimeStr}</span>
              </div>
            </div>

            {/* Row 2: Student */}
            <div className="flex items-center gap-3">
              <UserOutlined className="text-base text-[#0071BC] flex-shrink-0" />
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-gray-500 font-medium">Student:</span>
                <span className="text-gray-900 font-semibold">{studentDisplayName}</span>
              </div>
            </div>

            {/* Row 3: Faculty */}
            <div className="flex items-center gap-3">
              <TeamOutlined className="text-base text-[#0071BC] flex-shrink-0" />
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-gray-500 font-medium">Faculty:</span>
                <span className="text-gray-900 font-semibold">{facultyDisplayName}</span>
              </div>
            </div>

            {/* Row 4: Course & Subject */}
            <div className="flex items-center gap-3">
              <FontSizeOutlined className="text-base text-[#0071BC] flex-shrink-0" />
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-gray-500 font-medium">Course & Subject:</span>
                <span className="text-gray-900 font-semibold">
                  {session.course_name ? `${session.course_name} - ${session.subject_name}` : (session.subject_name || "Tutoring")}
                </span>
              </div>
            </div>

            {/* Row 5: Created By (Session Type label removed as requested) */}
            <div className="flex items-center gap-3">
              <UserSwitchOutlined className="text-base text-[#0071BC] flex-shrink-0" />
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-gray-500 font-medium">Created by:</span>
                <span className="text-gray-900 font-medium">{createdByDisplayName}</span>
              </div>
            </div>

            {/* Offline Location (if in-person) */}
            {!isOnline && session.location && (
              <div className="flex items-center gap-3">
                <EnvironmentOutlined className="text-base text-[#0071BC] flex-shrink-0" />
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-gray-500 font-medium">Location:</span>
                  <span className="text-gray-900 font-medium">{session.location}</span>
                </div>
              </div>
            )}

            {/* Cancellation Reason (if cancelled) */}
            {isCancelled && session.cancel_reason && (() => {
              const isLeave = /faculty leave/i.test(session.cancel_reason);
              const isHoliday = /holiday/i.test(session.cancel_reason);

              if (isLeave) {
                return (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs mt-1">
                    <InfoCircleOutlined className="mt-0.5 text-amber-600 flex-shrink-0" />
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
                    <InfoCircleOutlined className="mt-0.5 text-blue-600 flex-shrink-0" />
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
                  <InfoCircleOutlined className="mt-0.5 text-red-500 flex-shrink-0" />
                  <div>
                    <span className="font-bold">Reason:</span> {session.cancel_reason}
                  </div>
                </div>
              );
            })()}

            {/* Inline Live Class Controls */}
            {!isCancelled && (
              <div className="pt-1">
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

          {/* Footer Actions */}
          <div className="pt-2 flex items-center justify-between gap-3">
            <Button
              onClick={handleViewSession}
              className="rounded-xl text-xs sm:text-sm font-medium px-4 py-1.5 h-auto text-gray-800 border-gray-300 hover:bg-gray-100 shadow-sm"
            >
              View Session
            </Button>

            <div className="flex items-center gap-2">
              {canCancel ? (
                <Button
                  type="primary"
                  danger
                  onClick={() => {
                    setCancelReason("");
                    setReasonError("");
                    setCancelModalVisible(true);
                  }}
                  className="rounded-xl text-xs sm:text-sm font-medium px-4 py-1.5 h-auto bg-red-600 hover:bg-red-700 text-white border-none shadow-sm"
                >
                  Cancel Session
                </Button>
              ) : (
                <Button
                  onClick={onClose}
                  style={{ backgroundColor: "#1E293B", color: "#FFFFFF", borderColor: "#1E293B" }}
                  className="rounded-xl text-xs sm:text-sm font-medium px-5 py-1.5 h-auto !bg-[#1E293B] hover:!bg-[#0F172A] !text-white border-none shadow-sm"
                >
                  Close
                </Button>
              )}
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
                : "Reason for cancellation (optional)"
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

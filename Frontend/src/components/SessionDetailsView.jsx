"use client";

import React from "react";
import { Button, Empty, Popconfirm, Spin, Tag } from "antd";
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  EnvironmentOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  TeamOutlined,
  UserOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import LiveClassPanel from "@/components/liveclass/LiveClassPanel";
import SessionParticipantCredits from "@/components/SessionParticipantCredits";
import SessionHomeworkSection from "@/components/homework/SessionHomeworkSection";
import { SESSION_BTN_PRIMARY } from "@/components/sessionViewTheme";

const STATUS_TAG_COLOR = {
  COMPLETED: "success",
  LIVE: "processing",
  CANCELLED: "error",
  MISSED: "default",
};

/**
 * Shared Session Details page view reused identically across Admin, Faculty, and Student portals.
 * Role-specific capabilities are passed via permissions/action callbacks without duplicating layout.
 */
export default function SessionDetailsView({
  session,
  loading = false,
  role = "admin",
  onBack,
  onSessionUpdated,
  headerActions = null,
  extraBanners = null,
  onAddParticipant,
  onRemoveParticipant,
  onViewStudentLedger,
}) {
  const isOnline = session?.session_mode === "ONLINE" || session?.mode === "ONLINE";
  const isAdmin = role === "admin";
  const isFaculty = role === "faculty";
  const canManageParticipants = isAdmin || isFaculty;

  const canAddParticipant =
    canManageParticipants &&
    session?.status === "SCHEDULED" &&
    session?.start_at &&
    dayjs(session.start_at).isAfter(dayjs());

  const canRemoveParticipant = (participant) => {
    if (!canManageParticipants || participant?.status !== "BOOKED" || session?.status !== "SCHEDULED") {
      return false;
    }
    if (isFaculty) {
      return Boolean(session?.start_at && dayjs(session.start_at).isAfter(dayjs()));
    }
    return true;
  };

  const renderCancellationBanner = () => {
    if (session?.status !== "CANCELLED" || !session?.cancel_reason) return null;

    const isLeave = /faculty leave/i.test(session.cancel_reason);
    const isHoliday = /holiday/i.test(session.cancel_reason);

    if (isLeave) {
      const leaveText = isFaculty
        ? "This session was automatically cancelled due to your scheduled leave."
        : "This session was automatically cancelled because the assigned faculty is on leave.";
      return (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-1 shadow-xs">
          <div className="font-semibold flex items-center gap-1.5 text-amber-800 text-sm">
            <InfoCircleOutlined className="text-sm text-gray-500" />
            Cancelled due to Faculty Leave
          </div>
          <p className="text-amber-800 m-0">{leaveText}</p>
        </div>
      );
    }

    if (isHoliday) {
      const holidayName = session.cancel_reason.replace(/^Institute Holiday\s*[:-]?\s*/i, "").trim();
      const holidayText = isFaculty
        ? "This session was automatically cancelled because the institute is observing a holiday."
        : "This session was automatically cancelled due to an institute holiday.";
      return (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 space-y-1 shadow-xs">
          <div className="font-semibold flex items-center gap-1.5 text-amber-800 text-sm">
            <InfoCircleOutlined className="text-sm text-gray-500" />
            Cancelled due to Institute Holiday{holidayName ? `: ${holidayName}` : ""}
          </div>
          <p className="text-amber-800 m-0">{holidayText}</p>
        </div>
      );
    }

    return (
      <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 space-y-1 shadow-xs">
        <span className="font-semibold text-sm">Cancellation Reason:</span> {session.cancel_reason}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Unified Header with Back Button */}
      <div className="flex items-center gap-2 justify-between">
        <div className="text-xl sm:text-2xl font-bold text-gray-800 flex items-center gap-2">
          <CalendarOutlined className="text-[#F59403]" /> Tutoring Session Details
        </div>
        <div
          onClick={onBack}
          className="cursor-pointer bg-white px-3.5 py-1.5 rounded-lg shadow-xs border border-gray-200 hover:border-[#F59403] hover:text-[#F59403] transition-colors flex items-center text-sm font-medium text-gray-700"
        >
          <ArrowLeftOutlined className="text-sm me-2" />
          Back
        </div>
      </div>

      {loading && !session ? (
        <div className="py-20 flex justify-center items-center">
          <Spin size="large" tip="Loading session details..." />
        </div>
      ) : session ? (
        <>
          {/* Hero Card */}
          <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-gray-100">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-200/70 flex items-center justify-center text-xl font-bold text-[#F59403] shrink-0 shadow-2xs">
                  {isOnline ? <VideoCameraOutlined /> : <EnvironmentOutlined />}
                </div>
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className="text-lg sm:text-xl font-bold text-gray-800 m-0">
                      {session.title || session.course_name || "Tutoring Session"}
                    </h2>
                    <Tag
                      color={STATUS_TAG_COLOR[session.status] || "warning"}
                      className="rounded-lg font-semibold text-xs sm:text-[13px] px-3 py-1 m-0 capitalize"
                    >
                      {session.status_display || session.status}
                    </Tag>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-xs text-gray-500">
                    <span>
                      {session.course_name}
                      {session.subject_name ? ` — ${session.subject_name}` : ""}
                    </span>
                    {session.topic_name && (
                      <Tag className="rounded-md text-[11px] font-semibold bg-amber-50 border-amber-200 text-amber-800 m-0">
                        Topic: {session.topic_name}
                        {session.subtopic_name ? ` / ${session.subtopic_name}` : ""}
                      </Tag>
                    )}
                  </div>
                </div>
              </div>

              {headerActions && (
                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {headerActions}
                </div>
              )}
            </div>

            {/* Unified 4-Tile Info Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Tile 1: Session Type */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                <span className="w-8 h-8 rounded-lg bg-amber-50 text-[#F59403] flex items-center justify-center shrink-0 text-sm">
                  <CheckCircleOutlined />
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                    Session Type
                  </div>
                  <div className="text-xs font-bold text-gray-900 truncate">
                    {(session.session_type_display &&
                      session.session_type_display.replace(/1:1/g, "1 on 1")) ||
                      (session.session_type === "GROUP" ? "Group Session" : "1 on 1 Session")}
                  </div>
                  <div className="text-[11px] text-gray-500 truncate mt-0.5 font-medium">
                    {session.completed_minutes !== null && session.completed_minutes !== undefined
                      ? `${session.completed_minutes}m`
                      : `${session.scheduled_minutes || session.duration_minutes || 60}m`}
                  </div>
                </div>
              </div>

              {/* Tile 2: Date & Time */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                <span className="w-8 h-8 rounded-lg bg-amber-50 text-[#F59403] flex items-center justify-center shrink-0 text-sm">
                  <CalendarOutlined />
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                    Date &amp; Time
                  </div>
                  <div className="text-xs font-bold text-gray-900 truncate">
                    {dayjs(session.start_at).format("DD MMM YYYY")}
                  </div>
                  <div className="text-[11px] text-gray-500 truncate flex items-center gap-1 flex-wrap mt-0.5">
                    <span>
                      {dayjs(session.start_at).format("hh:mm A")} –{" "}
                      {dayjs(session.end_at).format("hh:mm A")}
                    </span>
                    {session.zoom_reconciled ? (
                      <Tag
                        color="orange"
                        className="text-[10px] py-0 px-1.5 font-semibold rounded m-0"
                      >
                        Actual Time ({session.actual_duration_minutes ?? session.completed_minutes}m)
                      </Tag>
                    ) : session.is_duration_adjusted ? (
                      <Tag
                        color="orange"
                        className="text-[10px] py-0 px-1.5 font-semibold rounded m-0"
                      >
                        Adjusted
                      </Tag>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Tile 3: Classroom Mode */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                <span className="w-8 h-8 rounded-lg bg-amber-50 text-[#F59403] flex items-center justify-center shrink-0 text-sm">
                  {isOnline ? <VideoCameraOutlined /> : <EnvironmentOutlined />}
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                    Classroom Mode
                  </div>
                  <div className="text-xs font-bold text-gray-900 truncate">
                    {isOnline ? "Online Class" : "In-Person"}
                  </div>
                  <div className="text-[11px] text-gray-500 truncate">
                    {isOnline ? "Zoom Meeting" : session.location || "On-campus"}
                  </div>
                </div>
              </div>

              {/* Tile 4: Faculty */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-gray-50/70 border border-gray-100">
                <span className="w-8 h-8 rounded-lg bg-amber-50 text-[#F59403] flex items-center justify-center shrink-0 text-sm">
                  <UserOutlined />
                </span>
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-gray-700 uppercase tracking-wider">
                    Faculty
                  </div>
                  <div className="text-xs font-bold text-gray-900 truncate">
                    {session.faculty_name || "Assigned Faculty"}
                  </div>
                  <div className="text-[11px] text-gray-500 truncate">
                    {session.faculty_email || "Assigned Faculty"}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Cancellation Alert Banner */}
          {renderCancellationBanner()}

          {/* Extra Role-Specific Banners (e.g. Student Refund Request details) */}
          {extraBanners}

          {/* Live Class & Recordings / AI Summary Panel */}
          <LiveClassPanel
            session={session}
            role={role}
            onSessionUpdated={onSessionUpdated}
          />

          {/* Participants / 1 on 1 Student Details Section */}
          {session.session_type === "GROUP" ? (
            <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="text-base font-bold text-gray-800 flex items-center gap-2 m-0">
                    <TeamOutlined className="text-[#F59403]" /> Enrolled Participants (
                    {session.participants?.length || 0})
                  </h3>
                  <p className="text-xs text-gray-500 m-0 mt-0.5">
                    Students participating in this group session
                  </p>
                </div>
                {canAddParticipant && onAddParticipant && (
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => onAddParticipant(session)}
                    className={`${SESSION_BTN_PRIMARY} !h-9 !px-4`}
                  >
                    Add Participant
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {session.participants && session.participants.length > 0 ? (
                  session.participants.map((p) => (
                    <div
                      key={p.id}
                      className="p-4 border border-gray-100 rounded-xl flex items-center justify-between gap-3 hover:bg-gray-50 transition bg-gray-50/40"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-gray-800 text-sm truncate">
                          {p.student_name}
                        </div>
                        <div className="text-xs text-gray-400 truncate">{p.student_email}</div>
                        <div className="mt-2">
                          <Tag
                            color={p.status === "BOOKED" ? "success" : "default"}
                            className="text-xs rounded-md"
                          >
                            {p.status}
                          </Tag>
                          <SessionParticipantCredits
                            participant={p}
                            fallbackCharged={0}
                            compact
                          />
                        </div>
                      </div>

                      {(isAdmin && onViewStudentLedger) || (canRemoveParticipant(p) && onRemoveParticipant) ? (
                        <div className="flex items-center gap-2 shrink-0">
                          {isAdmin && onViewStudentLedger && (
                            <Button
                              type="primary"
                              onClick={() => onViewStudentLedger(p.student_id)}
                              className={`${SESSION_BTN_PRIMARY} !h-9 !px-3.5`}
                            >
                              View Student Ledger
                            </Button>
                          )}
                          {canRemoveParticipant(p) && onRemoveParticipant && (
                            <Popconfirm
                              title="Remove Participant?"
                              description="If this student was charged credits, they will receive a full credit refund automatically."
                              onConfirm={() => onRemoveParticipant(p.student_id)}
                              okText="Yes, Remove"
                              cancelText="No"
                              okButtonProps={{ danger: true }}
                            >
                              <Button
                                danger
                                icon={<DeleteOutlined />}
                                className="!rounded-lg !text-xs !h-8 !px-3"
                              >
                                Remove
                              </Button>
                            </Popconfirm>
                          )}
                        </div>
                      ) : null}
                    </div>
                  ))
                ) : (
                  <div className="col-span-full py-8 text-center">
                    <Empty
                      image={Empty.PRESENTED_IMAGE_SIMPLE}
                      description="No participants enrolled in this group session yet."
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200/80 p-5 shadow-xs space-y-4">
              <div>
                <h3 className="text-base font-bold text-gray-800 flex items-center gap-2 m-0">
                  <UserOutlined className="text-[#F59403]" /> 1 on 1 Student Details
                </h3>
                <p className="text-xs text-gray-500 m-0 mt-0.5">
                  Enrolled student and credit consumption for this 1 on 1 session
                </p>
              </div>
              {session.participants?.[0] ? (
                <div className="p-4 border border-gray-100 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gray-50/50">
                  <div className="space-y-1">
                    <div className="font-semibold text-gray-900 text-sm">
                      {session.participants[0].student_name}
                    </div>
                    <div className="text-xs text-gray-500">
                      {session.participants[0].student_email}
                    </div>
                    <SessionParticipantCredits
                      participant={session.participants[0]}
                      fallbackCharged={60}
                    />
                  </div>
                  {isAdmin && onViewStudentLedger && (
                    <div>
                      <Button
                        type="primary"
                        onClick={() => onViewStudentLedger(session.participants[0].student_id)}
                        className={`${SESSION_BTN_PRIMARY} !h-9 !px-4`}
                      >
                        View Student Ledger
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <span className="text-xs text-gray-400">No student enrolled</span>
              )}
            </div>
          )}

          {/* Linked Session Homework (Backdoor-gated automatically) */}
          <SessionHomeworkSection session={session} role={role} />
        </>
      ) : null}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card, Empty, Modal, Spin, Table, Tabs, Tag } from "antd";
import {
  CalendarOutlined,
  EnvironmentOutlined,
  EyeOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getSessionDetail, getSessions } from "@/app/services/tutoringService";
import SessionOverviewTab from "@/components/SessionOverviewTab";
import SessionReportsTab from "@/components/SessionReportsTab";
import SessionFilterBar from "@/components/SessionFilterBar";
import useSessionModuleControls from "@/hooks/useSessionModuleControls";

const STATUS_BADGE = {
  SCHEDULED: { label: "Scheduled", color: "blue" },
  COMPLETED: { label: "Completed", color: "green" },
  CANCELLED: { label: "Cancelled", color: "red" },
  MISSED: { label: "Missed", color: "default" },
};

export default function ParentSessionsPage() {
  const controls = useSessionModuleControls({ role: "PARENT", defaultTab: "overview" });
  const {
    mainTab,
    setMainTab,
    monthValue,
    setMonthValue,
    facultyId,
    setFacultyId,
    search,
    setSearch,
    debouncedSearch,
    sessionType: sessionTypeFilter,
    setSessionType: setSessionTypeFilter,
    status: statusFilter,
    setStatus: setStatusFilter,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    courseId,
    handleCourseChange,
    courseSubjectId,
    handleCourseSubjectChange,
    topicId,
    handleTopicChange,
    subtopicId,
    setSubtopicId,
    reportType,
    setReportType,
    exporting,
    handleExportAnalytics,
    filterOptions,
    setFilterOptions,
    handleReset,
  } = controls;
  const sessionsReqRef = useRef(0);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [pagination, setPagination] = useState({ current: 1, pageSize: 15, total: 0 });
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedSession, setSelectedSession] = useState(null);

  const fetchSessions = useCallback(async (page = 1) => {
    const reqId = ++sessionsReqRef.current;
    setLoading(true);
    const reqParams = { page, page_size: pagination.pageSize };
    if (debouncedSearch && debouncedSearch.trim()) {
      reqParams.search = debouncedSearch.trim();
    }
    if (statusFilter) {
      reqParams.status = statusFilter;
    }
    if (sessionTypeFilter) {
      reqParams.session_type = sessionTypeFilter;
    }
    if (startDate) {
      reqParams.start_date = startDate.format("YYYY-MM-DD");
    }
    if (endDate) {
      reqParams.end_date = endDate.format("YYYY-MM-DD");
    }
    if (facultyId) {
      reqParams.faculty = facultyId;
    }
    if (courseId) {
      reqParams.course_id = courseId;
    }
    if (courseSubjectId) {
      reqParams.course_subject_id = courseSubjectId;
    }
    if (topicId) {
      reqParams.topic_id = topicId;
    }
    if (subtopicId) {
      reqParams.subtopic_id = subtopicId;
    }
    try {
      const res = await getSessions(reqParams);
      if (sessionsReqRef.current !== reqId) return;
      const results = res.data?.results || res.data || [];
      setSessions(Array.isArray(results) ? results : []);
      setPagination((prev) => ({
        ...prev,
        current: res.data?.current_page || page,
        total: res.data?.count ?? (Array.isArray(results) ? results.length : 0),
      }));
    } catch (err) {
      if (sessionsReqRef.current !== reqId) return;
      console.error("Failed to fetch child sessions:", err);
      setSessions([]);
    } finally {
      if (sessionsReqRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [
    pagination.pageSize,
    debouncedSearch,
    statusFilter,
    sessionTypeFilter,
    startDate,
    endDate,
    facultyId,
    courseId,
    courseSubjectId,
    topicId,
    subtopicId,
  ]);

  useEffect(() => {
    if (mainTab === "sessions") {
      fetchSessions(1);
    }
  }, [mainTab, fetchSessions]);

  const handleViewDetail = async (record) => {
    setDetailModalOpen(true);
    setDetailLoading(true);
    setSelectedSession(record);
    try {
      const res = await getSessionDetail(record.id);
      if (res.data) setSelectedSession(res.data);
    } catch (err) {
      console.error("Failed to load session detail:", err);
    } finally {
      setDetailLoading(false);
    }
  };

  const columns = [
    {
      title: "Type",
      dataIndex: "session_type",
      key: "session_type",
      render: (t) => (
        <span className="font-medium text-gray-800 whitespace-nowrap">
          {t === "GROUP" ? "Group" : "1 on 1"}
        </span>
      ),
    },
    {
      title: "Session Name",
      key: "title",
      render: (_, r) => (
        <div className="max-w-[220px]">
          <div className="font-semibold text-gray-900 truncate" title={r.title || ""}>
            {r.title || "—"}
          </div>
          {(r.topic_name || r.subtopic_name) && (
            <div className="text-[11px] font-semibold text-gray-800 truncate">
              {r.topic_name}
              {r.subtopic_name ? ` / ${r.subtopic_name}` : ""}
            </div>
          )}
        </div>
      ),
    },
    {
      title: "Course & Subject",
      key: "course_subject",
      render: (_, r) => (
        <div className="whitespace-nowrap font-medium text-gray-800">
          <span>{r.course_name}</span>
          {r.subject_name && (
            <>
              <span className="text-gray-400 mx-1.5">-</span>
              <span className="text-gray-600">{r.subject_name}</span>
            </>
          )}
        </div>
      ),
    },
    {
      title: "Faculty",
      dataIndex: "faculty_name",
      key: "faculty_name",
      render: (name, r) => (
        <span className="text-gray-700">{name || r.faculty_email || "—"}</span>
      ),
    },
    {
      title: "Date & Time",
      key: "start_at",
      render: (_, r) => (
        <div className="whitespace-nowrap text-xs text-gray-700">
          <div className="font-medium">{dayjs(r.start_at).format("DD MMM YYYY")}</div>
          <div className="text-gray-500">
            {dayjs(r.start_at).format("hh:mm A")} – {dayjs(r.end_at).format("hh:mm A")}
          </div>
        </div>
      ),
    },
    {
      title: "Mode",
      dataIndex: "mode",
      key: "mode",
      render: (m) => (
        <Tag color={m === "ONLINE" ? "blue" : "default"} className="m-0">
          {m === "ONLINE" ? "Online" : "Offline"}
        </Tag>
      ),
    },
    {
      title: "Status",
      key: "status",
      render: (_, r) => {
        const isMissed =
          r.status === "SCHEDULED" && r.end_at && dayjs(r.end_at).isBefore(dayjs());
        const key = isMissed ? "MISSED" : r.status;
        const meta = STATUS_BADGE[key] || { label: r.status, color: "default" };
        return <Tag color={meta.color} className="m-0 font-medium">{meta.label}</Tag>;
      },
    },
    {
      title: "View",
      key: "view",
      align: "center",
      render: (_, r) => (
        <Button
          size="small"
          icon={<EyeOutlined />}
          onClick={() => handleViewDetail(r)}
          className="rounded-lg"
        >
          View
        </Button>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
          <CalendarOutlined className="text-[#0071BC]" /> Tutoring Sessions
        </h1>
        <p className="text-sm text-gray-500">
          View your child&apos;s scheduled, completed, and upcoming tutoring sessions.
        </p>
      </div>

      <SessionFilterBar
        activeTab={mainTab}
        role="PARENT"
        monthValue={monthValue}
        onMonthChange={setMonthValue}
        facultyId={facultyId}
        onFacultyChange={setFacultyId}
        search={search}
        onSearchChange={setSearch}
        sessionType={sessionTypeFilter}
        onSessionTypeChange={setSessionTypeFilter}
        status={statusFilter}
        onStatusChange={setStatusFilter}
        startDate={startDate}
        onStartDateChange={setStartDate}
        endDate={endDate}
        onEndDateChange={setEndDate}
        courseId={courseId}
        onCourseChange={handleCourseChange}
        courseSubjectId={courseSubjectId}
        onCourseSubjectChange={handleCourseSubjectChange}
        topicId={topicId}
        onTopicChange={handleTopicChange}
        subtopicId={subtopicId}
        onSubtopicChange={setSubtopicId}
        onExport={handleExportAnalytics}
        exporting={exporting}
        filterOptions={filterOptions}
        onReset={handleReset}
      />

      <Card className="rounded-2xl shadow-sm border border-gray-100 p-0">
        <Tabs
          activeKey={mainTab}
          onChange={setMainTab}
          size="middle"
          className="px-4 py-2 [&_.ant-tabs-tab]:!pt-0"
          items={[
            {
              key: "overview",
              label: <span className="font-semibold px-1">Overview</span>,
              children: (
                <SessionOverviewTab
                  role="PARENT"
                  monthValue={monthValue}
                  facultyId={facultyId}
                  onFilterOptionsLoaded={setFilterOptions}
                />
              ),
            },
            {
              key: "sessions",
              label: <span className="font-semibold px-1">Sessions</span>,
              children: (
                <Table
                  columns={columns}
                  dataSource={sessions}
                  rowKey="id"
                  loading={loading}
                  size="small"
                  pagination={{
                    current: pagination.current,
                    pageSize: pagination.pageSize,
                    total: pagination.total,
                    onChange: (page) => fetchSessions(page),
                  }}
                  locale={{
                    emptyText: (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="No sessions found."
                      />
                    ),
                  }}
                />
              ),
            },
            {
              key: "analytics",
              label: <span className="font-semibold px-1">Analytics</span>,
              children: (
                <SessionReportsTab
                  role="PARENT"
                  monthValue={monthValue}
                  search={debouncedSearch}
                  reportType={reportType}
                  onReportTypeChange={setReportType}
                />
              ),
            },
          ]}
        />
      </Card>

      <Modal
        title={selectedSession?.title || selectedSession?.course_name || "Session Details"}
        open={detailModalOpen}
        onCancel={() => setDetailModalOpen(false)}
        footer={[
          <Button key="close" onClick={() => setDetailModalOpen(false)}>
            Close
          </Button>,
        ]}
      >
        {detailLoading && !selectedSession ? (
          <div className="py-8 flex justify-center">
            <Spin />
          </div>
        ) : selectedSession ? (
          <div className="space-y-3 text-sm text-gray-700 pt-2">
            <div>
              <span className="text-gray-500">Course &amp; Subject: </span>
              <span className="font-semibold text-gray-900">
                {selectedSession.course_name}
                {selectedSession.subject_name ? ` — ${selectedSession.subject_name}` : ""}
              </span>
            </div>
            {selectedSession.topic_name && (
              <div>
                <span className="text-gray-500">Topic: </span>
                <span className="font-semibold text-gray-900">
                  {selectedSession.topic_name}
                  {selectedSession.subtopic_name ? ` / ${selectedSession.subtopic_name}` : ""}
                </span>
              </div>
            )}
            <div>
              <span className="text-gray-500">Faculty: </span>
              <span className="font-medium text-gray-900">
                {selectedSession.faculty_name || selectedSession.faculty_email || "—"}
              </span>
            </div>
            <div>
              <span className="text-gray-500">Date &amp; Time: </span>
              <span className="font-medium text-gray-900">
                {dayjs(selectedSession.start_at).format("DD MMM YYYY, hh:mm A")} –{" "}
                {dayjs(selectedSession.end_at).format("hh:mm A")}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-gray-500">Mode: </span>
              {selectedSession.mode === "ONLINE" ? (
                <Tag color="blue" icon={<VideoCameraOutlined />} className="m-0">
                  Online
                </Tag>
              ) : (
                <Tag icon={<EnvironmentOutlined />} className="m-0">
                  Offline{selectedSession.location ? ` (${selectedSession.location})` : ""}
                </Tag>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

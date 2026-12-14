"use client";

import React, { useState, useEffect } from "react";
import {
  Table,
  Tag,
  Button,
  Spin,
  Alert,
  Card,
  Typography,
  Space,
  Input,
  notification,
} from "antd";
import {
  WarningOutlined,
  CheckCircleOutlined,
  ReloadOutlined,
  CalendarOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getSessionConflicts } from "@/app/services/tutoringService";

const { Text, Title } = Typography;

export default function SessionConflicts({ facultyId = null, role = "admin" }) {
  const [loading, setLoading] = useState(true);
  const [conflicts, setConflicts] = useState([]);
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const fetchConflicts = async () => {
    setLoading(true);
    try {
      const res = await getSessionConflicts(facultyId);
      setConflicts(res.data || []);
    } catch (err) {
      console.error("Failed to load session conflicts:", err);
      notification.error({
        message: "Failed to load conflicts",
        description: err?.response?.data?.detail || "Could not retrieve session conflicts.",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchConflicts();
  }, [facultyId]);

  const columns = [
    {
      title: "Session Name",
      key: "session_name",
      sorter: (a, b) =>
        (a.session_title || a.course_name || "").localeCompare(
          b.session_title || b.course_name || ""
        ),
      render: (_, r) => {
        const displayName =
          r.session_title ||
          (r.course_name && r.subject_name
            ? `${r.course_name} - ${r.subject_name}`
            : r.course_name || r.subject_name || "Tutoring Session");
        return (
          <div>
            <Text strong>{displayName}</Text>
            {r.start_at && (
              <div style={{ fontSize: 12, color: "#8c8c8c" }}>
                {dayjs(r.start_at).format("DD MMM YYYY")}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Type",
      dataIndex: "session_type",
      key: "session_type",
      width: 100,
      sorter: (a, b) => (a.session_type || "").localeCompare(b.session_type || ""),
      render: (type) => (
        <Tag color={type === "GROUP" ? "cyan" : "blue"}>
          {type === "GROUP" ? "Group" : "1 on 1"}
        </Tag>
      ),
    },
    ...(role === "admin"
      ? [
          {
            title: "Faculty",
            key: "faculty",
            sorter: (a, b) => (a.faculty_name || "").localeCompare(b.faculty_name || ""),
            render: (_, r) => (
              <div>
                <div style={{ fontWeight: 500 }}>{r.faculty_name}</div>
                <div style={{ fontSize: 12, color: "#8c8c8c" }}>{r.faculty_email}</div>
              </div>
            ),
          },
        ]
      : []),
    {
      title: "Course & Subject",
      key: "course_subject",
      sorter: (a, b) => (a.course_name || "").localeCompare(b.course_name || ""),
      render: (_, r) => (
        <div>
          <div>{r.course_name}</div>
          <div style={{ fontSize: 12, color: "#8c8c8c" }}>{r.subject_name}</div>
        </div>
      ),
    },
    {
      title: "Scheduled Time",
      key: "scheduled_time",
      sorter: (a, b) => dayjs(a.start_at).unix() - dayjs(b.start_at).unix(),
      render: (_, r) => {
        const start = dayjs(r.start_at);
        const end = dayjs(r.end_at);
        return (
          <div>
            <div>{start.format("DD MMM YYYY")}</div>
            <div style={{ fontSize: 12, color: "#8c8c8c" }}>
              {start.format("hh:mm A")} - {end.format("hh:mm A")}
            </div>
          </div>
        );
      },
    },
    {
      title: "Conflict Type",
      dataIndex: "conflict_type",
      key: "conflict_type",
      sorter: (a, b) => (a.conflict_type || "").localeCompare(b.conflict_type || ""),
      render: (ctype) => {
        if (ctype === "HOLIDAY_CONFLICT") {
          return <Tag color="error">Holiday Conflict</Tag>;
        }
        if (ctype === "LEAVE_CONFLICT") {
          return <Tag color="warning">Leave Conflict</Tag>;
        }
        return <Tag color="orange">Outside Hours</Tag>;
      },
    },
    {
      title: "Details",
      dataIndex: "conflict_detail",
      key: "conflict_detail",
      sorter: (a, b) => (a.conflict_detail || "").localeCompare(b.conflict_detail || ""),
      render: (detail) => <Text type="secondary" style={{ fontSize: 13 }}>{detail}</Text>,
    },
  ];

  const displayedConflicts = search.trim()
    ? conflicts.filter(
        (c) =>
          (c.session_title || "").toLowerCase().includes(search.toLowerCase()) ||
          (c.faculty_name || "").toLowerCase().includes(search.toLowerCase()) ||
          (c.course_name || "").toLowerCase().includes(search.toLowerCase()) ||
          (c.subject_name || "").toLowerCase().includes(search.toLowerCase()) ||
          (c.conflict_detail || "").toLowerCase().includes(search.toLowerCase()) ||
          (c.start_at ? dayjs(c.start_at).format("DD MMM YYYY").toLowerCase().includes(search.toLowerCase()) : false)
      )
    : conflicts;

  return (
    <div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div>
          <Title level={4} style={{ margin: 0 }}>
            Session Conflicts
          </Title>
          <Text type="secondary">
            Upcoming sessions that fall inside leaves, holidays, or modified working hours.
          </Text>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Input
            placeholder="Search conflicts by session, faculty, course..."
            prefix={<SearchOutlined className="text-gray-400" />}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            allowClear
            style={{ width: 280, borderRadius: 8 }}
          />
          <Button
            icon={<ReloadOutlined />}
            onClick={fetchConflicts}
            loading={loading}
          >
            Refresh
          </Button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <Alert
          type="warning"
          showIcon
          icon={<WarningOutlined />}
          message={`${conflicts.length} conflicting upcoming session(s) detected.`}
          description="These sessions require attention. Please reschedule or cancel them if the faculty is unavailable."
          style={{ marginBottom: 16 }}
        />
      )}

      <Table
        dataSource={displayedConflicts}
        columns={columns}
        rowKey="session_id"
        loading={loading}
        rowClassName={(record, index) => (index % 2 === 0 ? "bg-even-color" : "bg-odd-color")}
        pagination={{
          current: currentPage,
          pageSize: 10,
          total: displayedConflicts.length,
          onChange: (p) => setCurrentPage(p),
          showSizeChanger: false,
          position: ["bottomRight"],
          showTotal: (totalCount, range) => {
            let inputValue = "";
            const maxPages = Math.ceil(totalCount / 10) || 1;

            const handleGoToPage = () => {
              const p = Number(inputValue);
              if (p >= 1 && p <= maxPages) {
                setCurrentPage(p);
              }
            };

            return (
              <div className="flex items-center gap-2 text-xs">
                <span>
                  Showing {range[0]}–{range[1]} of {totalCount}
                </span>
                <span>| Go to page:</span>
                <Input
                  type="number"
                  min={1}
                  max={maxPages}
                  size="small"
                  style={{ width: 65 }}
                  onChange={(e) => (inputValue = e.target.value)}
                  onPressEnter={handleGoToPage}
                />
                <Button
                  type="primary"
                  size="small"
                  onClick={handleGoToPage}
                  className="bg-[#F59403] hover:bg-[#e08500] border-none text-white text-xs px-2"
                >
                  Go
                </Button>
              </div>
            );
          },
        }}
        locale={{
          emptyText: (
            <div style={{ padding: "30px 0" }}>
              <CheckCircleOutlined style={{ fontSize: 32, color: "#52c41a", marginBottom: 8 }} />
              <div>No upcoming session conflicts found. All sessions match current availability!</div>
            </div>
          ),
        }}
      />
    </div>
  );
}

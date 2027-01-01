"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Input,
  Modal,
  Select,
  Skeleton,
  Table,
  Tag,
  Tooltip,
  message,
} from "antd";
import {
  ArrowLeftOutlined,
  EyeOutlined,
  SearchOutlined,
  SettingOutlined,
  StarFilled,
  TeamOutlined,
  TrophyOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getCoursesInsideAuth } from "@/app/services/courseService";
import {
  getStaffRedemptions,
  getStaffStudentStarEntries,
  getStaffStudentStars,
  getStaffStudentsStars,
} from "@/app/services/starsService";
import AdminStarRulesPanel from "./AdminStarRulesPanel";
import StudentStarsView from "./StudentStarsView";
import TopScorerBoard from "./TopScorerBoard";

export default function StaffStarsView({ isAdmin = false }) {
  const [activeMainTab, setActiveMainTab] = useState("top_scorers");
  const [students, setStudents] = useState([]);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [courseFilter, setCourseFilter] = useState(undefined);
  const [sortBy, setSortBy] = useState("stars");
  const [sortDir, setSortDir] = useState("desc");
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [total, setTotal] = useState(0);
  const [goToPageInput, setGoToPageInput] = useState("");

  // Drill-down to individual student view
  const [selectedStudentId, setSelectedStudentId] = useState(null);
  const [selectedSummary, setSelectedSummary] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [courseDetailRecord, setCourseDetailRecord] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    getCoursesInsideAuth()
      .then((res) => setCourses(res.data || []))
      .catch(() => {});
  }, []);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getStaffStudentsStars({
        search: debouncedSearch || undefined,
        course_id: courseFilter || undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: pageSize,
      });
      const d = res?.data || {};
      setStudents(d.results || []);
      setTotal(d.count || 0);
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load students' stars.");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, courseFilter, sortBy, sortDir, page, pageSize]);

  useEffect(() => {
    if (activeMainTab === "students" && !selectedStudentId) {
      loadStudents();
    }
  }, [activeMainTab, selectedStudentId, loadStudents]);

  const loadStudentDetail = useCallback(async (sid) => {
    setDetailLoading(true);
    try {
      const res = await getStaffStudentStars(sid);
      setSelectedSummary(res?.data || null);
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to load student details.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedStudentId) {
      loadStudentDetail(selectedStudentId);
    }
  }, [selectedStudentId, loadStudentDetail]);

  const fetchSelectedEntries = useCallback(
    (params) => getStaffStudentStarEntries(selectedStudentId, params),
    [selectedStudentId]
  );

  const fetchSelectedRedemptions = useCallback(
    () => getStaffRedemptions({ student_id: selectedStudentId, page_size: 50 }),
    [selectedStudentId]
  );

  const columns = [
    {
      title: "Student",
      dataIndex: "student_name",
      key: "name",
      sorter: true,
      sortOrder: sortBy === "name" ? (sortDir === "asc" ? "ascend" : "descend") : null,
      render: (_, record) => (
        <div>
          <div className="font-semibold text-gray-900">{record.student_name}</div>
          <div className="text-xs text-gray-700">{record.student_email}</div>
        </div>
      ),
    },
    {
      title: "Course",
      key: "courses",
      width: 230,
      render: (_, record) => {
        const list = record.courses || [];
        if (list.length === 0) {
          return <span className="text-gray-500 font-normal">—</span>;
        }
        const firstCourseName = list[0]?.name || "";
        if (list.length === 1) {
          return (
            <span
              className="text-gray-700 font-medium text-sm truncate max-w-[205px] block"
              title={firstCourseName}
            >
              {firstCourseName}
            </span>
          );
        }
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="text-gray-700 font-medium text-sm truncate max-w-[125px]"
              title={list.map((c) => c.name).join(", ")}
            >
              {firstCourseName}
            </span>
            <Tooltip title={`Click to view all ${list.length} courses`}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCourseDetailRecord(record);
                }}
                className="inline-flex items-center px-1.5 py-0.5 rounded-md text-xs font-semibold bg-orange-50 text-[#f59403] border border-orange-200 hover:bg-orange-100 transition cursor-pointer shrink-0"
              >
                +{list.length - 1} more
              </button>
            </Tooltip>
          </div>
        );
      },
    },
    {
      title: "Stars",
      dataIndex: "balance",
      key: "stars",
      sorter: true,
      sortOrder: sortBy === "stars" ? (sortDir === "asc" ? "ascend" : "descend") : null,
      render: (val, record) => (
        <div>
          <span className="inline-flex items-center gap-1 font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
            <StarFilled style={{ color: "#F59E0B" }} aria-hidden="true" />
            {(val ?? 0).toLocaleString()}
          </span>
          {(record.total_redeemed_stars || 0) > 0 ? (
            <div className="text-[11px] text-gray-700 mt-0.5">
              Lifetime: {(record.lifetime_earned_stars ?? val ?? 0).toLocaleString()} · Redeemed:{" "}
              {(record.total_redeemed_stars ?? 0).toLocaleString()}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      title: "Progress",
      key: "progress",
      render: (_, record) => (
        <div className="min-w-[130px]">
          <div className="h-2 rounded-full bg-amber-100 overflow-hidden">
            <div
              className="h-full rounded-full bg-amber-500"
              style={{ width: `${Math.min(100, record.progress_percent || 0)}%` }}
            />
          </div>
          <div className="text-[11px] text-gray-700 mt-1">
            {record.progress_percent}% ({(record.balance || 0).toLocaleString()} /{" "}
            {(record.max_stars || 5000).toLocaleString()})
          </div>
        </div>
      ),
    },
    {
      title: "Full length",
      dataIndex: "full_length_stars",
      key: "full_length_stars",
      render: (v) => <span className="font-medium text-blue-800">{(v ?? 0).toLocaleString()}</span>,
    },
    {
      title: "Practice",
      dataIndex: "practice_stars",
      key: "practice_stars",
      render: (v) => (
        <span className="font-medium text-emerald-800">{(v ?? 0).toLocaleString()}</span>
      ),
    },
    {
      title: "Last earned",
      dataIndex: "last_earned_at",
      key: "last_earned_at",
      render: (val) =>
        val ? (
          <span className="text-xs text-gray-800">{dayjs(val).format("MMM D, YYYY")}</span>
        ) : (
          <span className="text-xs text-gray-700">No entries yet</span>
        ),
    },
    {
      title: "Action",
      key: "action",
      align: "center",
      width: 90,
      render: (_, record) => (
        <div className="flex items-center justify-center whitespace-nowrap">
          <Tooltip title="View star details">
            <Button
              size="small"
              icon={<EyeOutlined />}
              onClick={() => setSelectedStudentId(record.student_id)}
              className="rounded-lg text-gray-600 hover:text-[#F59403] hover:border-[#F59403]"
              aria-label={`View star details for ${record.student_name}`}
            />
          </Tooltip>
        </div>
      ),
    },
  ];

  const totalPages = Math.max(1, Math.ceil((total || 0) / pageSize));

  const handleGoToPage = () => {
    const targetPage = Number(goToPageInput);
    if (targetPage >= 1 && targetPage <= totalPages) {
      setPage(targetPage);
      setGoToPageInput("");
    }
  };

  const paginationConfig = {
    current: page,
    total: total,
    pageSize: pageSize,
    showSizeChanger: false,
    position: ["bottomRight"],
    showTotal: (totalCount, range) => (
      <div className="flex items-center gap-2 text-xs text-gray-800 flex-wrap">
        <span>
          Showing {range[0]}–{range[1]} of {totalCount}
        </span>
        <span>| Go to page:</span>
        <Input
          type="number"
          min={1}
          max={totalPages}
          size="small"
          value={goToPageInput}
          style={{ width: 70 }}
          onChange={(e) => setGoToPageInput(e.target.value)}
          onPressEnter={handleGoToPage}
        />
        <Button type="primary" size="small" onClick={handleGoToPage}>
          Go
        </Button>
      </div>
    ),
  };

  // Detail drill-down view
  if (selectedStudentId && activeMainTab === "students") {
    return (
      <div className="space-y-4">
        <StudentStarsView
          summaryData={selectedSummary}
          fetchEntriesFn={fetchSelectedEntries}
          fetchRedemptionsFn={fetchSelectedRedemptions}
          loading={detailLoading}
          onRetry={() => loadStudentDetail(selectedStudentId)}
          title={`Leaderboard Gamification — ${selectedSummary?.student_name || "Student"}`}
          subtitle="Track earned stars, milestones, and test achievements."
          extraHeaderActions={
            <Button
              icon={<ArrowLeftOutlined />}
              onClick={() => {
                setSelectedStudentId(null);
                setSelectedSummary(null);
              }}
            >
              Back to students
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Centered Tabs */}
      <div className="space-y-4">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 m-0 flex items-center gap-2">
            <StarFilled style={{ color: "#F59E0B" }} aria-hidden="true" />
            <span>Leaderboard Gamification</span>
          </h1>
          <p className="text-sm text-gray-700 mt-1 mb-0">
            Track student star progress
            {isAdmin ? " and configure earning rules." : "."}
          </p>
        </div>

        <div className="flex justify-center">
          <div
            className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1.5 gap-1.5 flex-wrap justify-center shadow-sm"
            role="tablist"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMainTab === "top_scorers"}
              onClick={() => setActiveMainTab("top_scorers")}
              className={`px-6 py-2.5 rounded-lg text-sm font-semibold flex items-center gap-2 border-none cursor-pointer transition ${
                activeMainTab === "top_scorers"
                  ? "bg-[#f59403] text-white shadow-sm"
                  : "bg-transparent text-gray-700 hover:text-gray-900 hover:bg-white/70"
              }`}
            >
              <TrophyOutlined className="text-base" />
              <span>Top Scorer Board</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMainTab === "students"}
              onClick={() => setActiveMainTab("students")}
              className={`px-6 py-2.5 rounded-lg text-sm font-semibold flex items-center gap-2 border-none cursor-pointer transition ${
                activeMainTab === "students"
                  ? "bg-[#f59403] text-white shadow-sm"
                  : "bg-transparent text-gray-700 hover:text-gray-900 hover:bg-white/70"
              }`}
            >
              <TeamOutlined className="text-base" />
              <span>Students progress</span>
            </button>
            {isAdmin ? (
              <button
                type="button"
                role="tab"
                aria-selected={activeMainTab === "rules"}
                onClick={() => setActiveMainTab("rules")}
                className={`px-6 py-2.5 rounded-lg text-sm font-semibold flex items-center gap-2 border-none cursor-pointer transition ${
                  activeMainTab === "rules"
                    ? "bg-[#f59403] text-white shadow-sm"
                    : "bg-transparent text-gray-700 hover:text-gray-900 hover:bg-white/70"
                }`}
              >
                <SettingOutlined className="text-base" />
                <span>Gamification rules</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {activeMainTab === "rules" && isAdmin ? (
        <AdminStarRulesPanel />
      ) : activeMainTab === "top_scorers" ? (
        <TopScorerBoard role={isAdmin ? "admin" : "faculty"} />
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <Input
              allowClear
              placeholder="Search student name or email..."
              prefix={<SearchOutlined className="text-gray-600" />}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="md:max-w-xs"
            />
            <Select
              allowClear
              placeholder="Filter by course"
              value={courseFilter}
              onChange={(val) => {
                setCourseFilter(val);
                setPage(1);
              }}
              className="w-full md:w-56"
              options={courses.map((c) => ({ label: c.name, value: c.id }))}
            />
            <Select
              value={`${sortBy}:${sortDir}`}
              onChange={(val) => {
                const [by, dir] = val.split(":");
                setSortBy(by);
                setSortDir(dir);
                setPage(1);
              }}
              className="w-full md:w-52"
              options={[
                { label: "Sort: Stars (high–low)", value: "stars:desc" },
                { label: "Sort: Stars (low–high)", value: "stars:asc" },
                { label: "Sort: Name (A–Z)", value: "name:asc" },
                { label: "Sort: Name (Z–A)", value: "name:desc" },
              ]}
            />
          </div>

          {error ? (
            <Alert type="error" showIcon message={error} />
          ) : loading && students.length === 0 ? (
            <Skeleton active paragraph={{ rows: 5 }} />
          ) : (
            <>
              <Table
                rowKey="student_id"
                columns={columns}
                dataSource={students}
                loading={loading}
                size="small"
                pagination={paginationConfig}
                scroll={{ x: 800 }}
                rowClassName="hover:bg-gray-100 transition-colors"
                className="tablestyles [&_.ant-table-container_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2 [&_.ant-table-container_.ant-table-thead>tr>th]:!py-2.5 [&_.ant-table-container_.ant-table-thead>tr>th]:!font-semibold [&_.ant-table-container_.ant-table-thead>tr>th]:!text-gray-800 [&_.ant-table-container_.ant-table-tbody>tr>td.ant-table-column-sort]:!bg-transparent [&_.ant-table-container_.ant-table-thead>tr>th.ant-table-column-sort]:!bg-white [&_.ant-table-container_.ant-table-tbody>tr:hover>td]:!bg-gray-100 [&_.ant-table-container_.ant-table-tbody>tr:hover>td.ant-table-column-sort]:!bg-gray-100"
                onChange={(pag, _, sorter) => {
                  const nextBy =
                    sorter?.columnKey && sorter?.order
                      ? sorter.columnKey === "stars"
                        ? "stars"
                        : "name"
                      : "stars";
                  const nextDir =
                    sorter?.columnKey && sorter?.order
                      ? sorter.order === "descend"
                        ? "desc"
                        : "asc"
                      : "desc";

                  if (nextBy !== sortBy || nextDir !== sortDir) {
                    setSortBy(nextBy);
                    setSortDir(nextDir);
                    setPage(1);
                  } else if (pag?.current && pag.current !== page) {
                    setPage(pag.current);
                  }
                }}
              />
            </>
          )}
        </div>
      )}

      {/* Enrolled Courses Details Popup */}
      <Modal
        open={Boolean(courseDetailRecord)}
        onCancel={() => setCourseDetailRecord(null)}
        footer={null}
        width={480}
        centered
        destroyOnClose
        title={
          courseDetailRecord && (
            <div className="flex items-center gap-2 pr-6">
              <span className="font-semibold text-gray-800">
                {courseDetailRecord.student_name || courseDetailRecord.student_email || "Student"}
              </span>
              <Tag color="green" className="m-0 capitalize">
                Student
              </Tag>
              <span className="text-xs font-normal text-gray-500">
                Enrolled Courses ({courseDetailRecord.courses?.length || 0})
              </span>
            </div>
          )
        }
      >
        {courseDetailRecord && (
          <div className="max-h-[360px] overflow-y-auto space-y-2 pt-2">
            {(courseDetailRecord.courses || []).map((c, idx) => (
              <div
                key={c.id ?? idx}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-gray-100 bg-gray-50/70"
              >
                <span className="text-sm font-semibold text-gray-800">{c.name}</span>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}

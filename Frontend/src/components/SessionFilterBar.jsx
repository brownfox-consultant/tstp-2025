"use client";

import React, { useMemo } from "react";
import { Button, DatePicker, Input, Select } from "antd";
import {
  DownloadOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

const { RangePicker } = DatePicker;

export default function SessionFilterBar({
  activeTab = "overview",
  role = "ADMIN",
  // Overview & Analytics shared month/period state
  monthValue = "6m",
  onMonthChange,
  // Overview & Sessions faculty/student
  facultyId = undefined,
  onFacultyChange,
  studentId = undefined,
  onStudentChange,
  // Sessions tab controls
  search = "",
  onSearchChange,
  sessionType = undefined,
  onSessionTypeChange,
  status = undefined,
  onStatusChange,
  startDate = null,
  onStartDateChange,
  endDate = null,
  onEndDateChange,
  courseId = undefined,
  onCourseChange,
  courseSubjectId = undefined,
  onCourseSubjectChange,
  topicId = undefined,
  onTopicChange,
  subtopicId = undefined,
  onSubtopicChange,
  // Analytics Export
  onExport,
  exporting = false,
  // Filter options ({ faculties, students, courses })
  filterOptions = {},
  // Common Reset
  onReset,
}) {
  const isAdmin = role === "ADMIN";
  const isFaculty = role === "FACULTY";
  const isStudentOrParent = role === "STUDENT" || role === "PARENT";

  const showFaculty = isAdmin || isStudentOrParent;
  const showStudent = isAdmin || isFaculty;

  const monthOptions = useMemo(() => {
    const curYear = dayjs().year();
    const recentMonths = [];
    for (let i = 0; i < 12; i += 1) {
      const d = dayjs().subtract(i, "month");
      recentMonths.push({
        label: d.format("MMM YYYY"),
        value: `month:${d.format("YYYY-MM")}`,
      });
    }
    return [
      { label: "Last 6 Months", value: "6m" },
      { label: "Last 12 Months", value: "12m" },
      { label: `This Year (${curYear})`, value: "year" },
      { label: "Specific Month", options: recentMonths },
    ];
  }, []);

  const facultyOptions = useMemo(
    () =>
      (filterOptions?.faculties || []).map((f) => ({
        value: f.id,
        label: f.name || f.email,
      })),
    [filterOptions?.faculties]
  );

  const studentOptions = useMemo(
    () =>
      (filterOptions?.students || []).map((s) => ({
        value: s.id,
        label: s.name || s.email,
      })),
    [filterOptions?.students]
  );

  const courseOptions = useMemo(
    () =>
      (filterOptions?.courses || []).map((c) => ({
        value: c.course_id,
        label: c.course_name,
      })),
    [filterOptions?.courses]
  );

  const subjectOptions = useMemo(() => {
    const courses = filterOptions?.courses || [];
    if (courseId) {
      const found = courses.find((c) => String(c.course_id) === String(courseId));
      return (found?.subjects || []).map((s) => ({
        value: s.course_subject_id,
        label: s.subject_name,
      }));
    }
    const all = [];
    courses.forEach((c) => {
      (c.subjects || []).forEach((s) => {
        all.push({
          value: s.course_subject_id,
          label: `${c.course_name} — ${s.subject_name}`,
        });
      });
    });
    return all;
  }, [filterOptions?.courses, courseId]);

  const filteredTopics = useMemo(() => {
    const rawTopics = filterOptions?.topics || [];
    if (courseSubjectId) {
      return rawTopics.filter(
        (t) => String(t.course_subject_id) === String(courseSubjectId)
      );
    }
    if (courseId) {
      return rawTopics.filter(
        (t) => String(t.course_id) === String(courseId)
      );
    }
    return rawTopics;
  }, [filterOptions?.topics, courseId, courseSubjectId]);

  const topicOptions = useMemo(() => {
    return filteredTopics.map((t) => {
      if (courseSubjectId) {
        return { value: t.id, label: t.name };
      }
      if (courseId) {
        return {
          value: t.id,
          label: t.subject_name ? `${t.subject_name} — ${t.name}` : t.name,
        };
      }
      const prefix = [t.course_name, t.subject_name].filter(Boolean).join(" — ");
      return {
        value: t.id,
        label: prefix ? `${prefix} · ${t.name}` : t.name,
      };
    });
  }, [filteredTopics, courseId, courseSubjectId]);

  const subtopicOptions = useMemo(() => {
    if (topicId) {
      const selectedTopic = filteredTopics.find(
        (t) => String(t.id) === String(topicId)
      );
      return (selectedTopic?.subtopics || []).map((st) => ({
        value: st.id,
        label: st.name,
      }));
    }
    const all = [];
    filteredTopics.forEach((t) => {
      (t.subtopics || []).forEach((st) => {
        all.push({
          value: st.id,
          label: `${t.name} — ${st.name}`,
        });
      });
    });
    return all;
  }, [filteredTopics, topicId]);

  const isAnalyticsTab = activeTab === "analytics" || activeTab === "reports";
  const selectCls = "!h-8 [&_.ant-select-selector]:!h-8";
  const pickerCls = "!h-8 rounded-lg";

  const hasActiveControls = useMemo(() => {
    if (activeTab === "overview") {
      return monthValue !== "6m" || Boolean(facultyId) || Boolean(studentId);
    }
    if (isAnalyticsTab) {
      return Boolean(search && search.trim()) || monthValue !== "6m";
    }
    return Boolean(
      (search && search.trim()) ||
        sessionType ||
        status ||
        startDate ||
        endDate ||
        facultyId ||
        studentId ||
        courseId ||
        courseSubjectId ||
        topicId ||
        subtopicId
    );
  }, [
    activeTab,
    isAnalyticsTab,
    monthValue,
    facultyId,
    studentId,
    search,
    sessionType,
    status,
    startDate,
    endDate,
    courseId,
    courseSubjectId,
    topicId,
    subtopicId,
  ]);

  return (
    <div className="bg-white rounded-lg border border-gray-200 p-4 shadow-2xs space-y-1.5">
      <div className="text-xs font-semibold text-gray-600">
        Search & Controls
      </div>

      {/* Consistent Order: Search -> Dropdown/Date Controls -> Export -> Reset */}
      <div className="flex flex-wrap items-center gap-2">
        {/* 1. Search (Sessions & Analytics) */}
        {(activeTab === "sessions" || isAnalyticsTab) && (
          <Input
            size="middle"
            placeholder={
              isAnalyticsTab
                ? "Search analytics..."
                : "Search session, topic, course, faculty..."
            }
            prefix={<SearchOutlined className="text-gray-400 text-xs" />}
            value={search}
            onChange={(e) => onSearchChange?.(e.target.value)}
            allowClear
            className="!w-full sm:!w-52 shrink-0 rounded-lg !h-8"
          />
        )}

        {/* 2a. Overview Controls: Month, Faculty, Student */}
        {activeTab === "overview" && (
          <>
            <Select
              size="middle"
              value={monthValue}
              onChange={onMonthChange}
              options={monthOptions}
              className={`w-40 ${selectCls}`}
              placeholder="Month"
            />
            {showFaculty && (
              <Select
                size="middle"
                allowClear
                showSearch
                placeholder="Faculty"
                value={facultyId}
                onChange={onFacultyChange}
                options={facultyOptions}
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                className={`w-44 ${selectCls}`}
              />
            )}
            {showStudent && (
              <Select
                size="middle"
                allowClear
                showSearch
                placeholder="Student"
                value={studentId}
                onChange={onStudentChange}
                options={studentOptions}
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                className={`w-44 ${selectCls}`}
              />
            )}
          </>
        )}

        {/* 2b. Sessions Controls: Type, Status, Start Date, End Date, Faculty, Student, Course, Subject */}
        {activeTab === "sessions" && (
          <>
            <Select
              size="middle"
              allowClear
              placeholder="Type"
              value={sessionType}
              onChange={onSessionTypeChange}
              className={`w-28 ${selectCls}`}
              options={[
                { value: "ONE_TO_ONE", label: "1 on 1" },
                { value: "GROUP", label: "Group" },
              ]}
            />
            <Select
              size="middle"
              allowClear
              placeholder="Status"
              value={status}
              onChange={onStatusChange}
              className={`w-32 ${selectCls}`}
              options={[
                { value: "SCHEDULED", label: "Scheduled" },
                { value: "COMPLETED", label: "Completed" },
                { value: "MISSED", label: "Missed" },
                { value: "CANCELLED", label: "Cancelled" },
              ]}
            />
            <RangePicker
              size="middle"
              placeholder={["Start Date", "End Date"]}
              value={startDate || endDate ? [startDate, endDate] : null}
              onChange={(dates) => {
                onStartDateChange?.(dates?.[0] || null);
                onEndDateChange?.(dates?.[1] || null);
              }}
              format="YYYY-MM-DD"
              allowClear
              className={`!w-full sm:!w-[264px] shrink-0 ${pickerCls}`}
            />
            {showFaculty && (
              <Select
                size="middle"
                allowClear
                showSearch
                placeholder="Faculty"
                value={facultyId}
                onChange={onFacultyChange}
                options={facultyOptions}
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                className={`w-40 ${selectCls}`}
              />
            )}
            {showStudent && (
              <Select
                size="middle"
                allowClear
                showSearch
                placeholder="Student"
                value={studentId}
                onChange={onStudentChange}
                options={studentOptions}
                filterOption={(input, option) =>
                  (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                }
                className={`w-40 ${selectCls}`}
              />
            )}
            <Select
              size="middle"
              allowClear
              showSearch
              placeholder="Course"
              value={courseId}
              onChange={onCourseChange}
              options={courseOptions}
              filterOption={(input, option) =>
                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
              }
              className={`w-36 ${selectCls}`}
            />
            <Select
              size="middle"
              allowClear
              showSearch
              placeholder="Subject"
              disabled={!courseId}
              value={courseSubjectId}
              onChange={onCourseSubjectChange}
              options={subjectOptions}
              filterOption={(input, option) =>
                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
              }
              className={`w-40 ${selectCls}`}
            />
            <Select
              size="middle"
              allowClear
              showSearch
              placeholder="Topic"
              disabled={!courseSubjectId}
              value={topicId}
              onChange={onTopicChange}
              options={topicOptions}
              filterOption={(input, option) =>
                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
              }
              className={`w-40 ${selectCls}`}
            />
            <Select
              size="middle"
              allowClear
              showSearch
              placeholder="Subtopic"
              disabled={!topicId}
              value={subtopicId}
              onChange={onSubtopicChange}
              options={subtopicOptions}
              filterOption={(input, option) =>
                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
              }
              className={`w-44 ${selectCls}`}
            />
          </>
        )}

        {/* 2c. Analytics Controls: Month */}
        {isAnalyticsTab && (
          <Select
            size="middle"
            value={monthValue}
            onChange={onMonthChange}
            options={monthOptions}
            className={`w-40 ${selectCls}`}
            placeholder="Month"
          />
        )}

        {/* 3. Export (Analytics only) */}
        {isAnalyticsTab && onExport && (
          <Button
            size="middle"
            icon={<DownloadOutlined />}
            onClick={onExport}
            loading={exporting}
            className="!h-8 px-3 rounded-lg bg-[#f59403] hover:bg-[#e08500] text-white border-none shrink-0 inline-flex items-center"
          >
            Export
          </Button>
        )}

        {/* 4. Common Reset */}
        <Button
          size="middle"
          icon={<ReloadOutlined />}
          onClick={onReset}
          disabled={!hasActiveControls}
          className="!h-8 px-3 rounded-lg shrink-0 inline-flex items-center"
        >
          Reset
        </Button>
      </div>
    </div>
  );
}

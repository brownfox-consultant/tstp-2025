"use client";

import { useCallback, useEffect, useState } from "react";
import { message } from "antd";
import dayjs from "dayjs";
import {
  exportSessionAnalytics,
  getSessionOverview,
} from "@/app/services/tutoringService";
import { buildOverviewParams } from "@/components/SessionOverviewTab";

export default function useSessionModuleControls({
  role = "ADMIN",
  defaultTab = "overview",
} = {}) {
  const [mainTab, setMainTab] = useState(defaultTab);
  const [monthValue, setMonthValue] = useState("6m");
  const [facultyId, setFacultyId] = useState(undefined);
  const [studentId, setStudentId] = useState(undefined);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sessionType, setSessionType] = useState(undefined);
  const [status, setStatus] = useState(undefined);
  const [startDate, setStartDate] = useState(null);
  const [endDate, setEndDate] = useState(null);
  const [courseId, setCourseId] = useState(undefined);
  const [courseSubjectId, setCourseSubjectId] = useState(undefined);
  const [topicId, setTopicId] = useState(undefined);
  const [subtopicId, setSubtopicId] = useState(undefined);
  const [reportType, setReportType] = useState("COURSE");
  const [exporting, setExporting] = useState(false);
  const [filterOptions, setFilterOptions] = useState({
    faculties: [],
    students: [],
    courses: [],
    topics: [],
  });

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  // Ensure dropdown options are loaded even if user jumps straight to Sessions tab
  useEffect(() => {
    let cancelled = false;
    getSessionOverview({ period: "12m" })
      .then((res) => {
        if (!cancelled && res.data?.filter_options) {
          setFilterOptions(res.data.filter_options);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [role]);

  const handleCourseChange = useCallback((val) => {
    setCourseId(val);
    setCourseSubjectId(undefined);
    setTopicId(undefined);
    setSubtopicId(undefined);
  }, []);

  const handleCourseSubjectChange = useCallback((val) => {
    setCourseSubjectId(val);
    setTopicId(undefined);
    setSubtopicId(undefined);
  }, []);

  const handleTopicChange = useCallback((val) => {
    setTopicId(val);
    setSubtopicId(undefined);
  }, []);

  const handleReset = useCallback(() => {
    if (mainTab === "overview") {
      setMonthValue("6m");
      setFacultyId(undefined);
      setStudentId(undefined);
    } else if (mainTab === "analytics" || mainTab === "reports") {
      setSearch("");
      setDebouncedSearch("");
      setMonthValue("6m");
    } else {
      setSearch("");
      setDebouncedSearch("");
      setSessionType(undefined);
      setStatus(undefined);
      setStartDate(null);
      setEndDate(null);
      setFacultyId(undefined);
      setStudentId(undefined);
      setCourseId(undefined);
      setCourseSubjectId(undefined);
      setTopicId(undefined);
      setSubtopicId(undefined);
    }
  }, [mainTab]);

  const handleExportAnalytics = useCallback(async () => {
    setExporting(true);
    try {
      const ovParams = buildOverviewParams(monthValue);
      const res = await exportSessionAnalytics({
        report_type: reportType,
        ...ovParams,
        search: search.trim(),
      });
      const blob = new Blob([res.data], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute(
        "download",
        `session_analytics_${reportType.toLowerCase()}_${dayjs().format("YYYY-MM-DD")}.xlsx`
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("Failed to download session analytics:", err);
      message.error("Failed to export analytics.");
    } finally {
      setExporting(false);
    }
  }, [monthValue, reportType, search]);

  return {
    mainTab,
    setMainTab,
    monthValue,
    setMonthValue,
    facultyId,
    setFacultyId,
    studentId,
    setStudentId,
    search,
    setSearch,
    debouncedSearch,
    sessionType,
    setSessionType,
    status,
    setStatus,
    startDate,
    setStartDate,
    endDate,
    setEndDate,
    courseId,
    handleCourseChange,
    courseSubjectId,
    setCourseSubjectId,
    handleCourseSubjectChange,
    topicId,
    setTopicId,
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
  };
}

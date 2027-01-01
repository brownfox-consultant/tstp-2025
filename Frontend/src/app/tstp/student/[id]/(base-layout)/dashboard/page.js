"use client";

import React, { useState, useEffect } from "react";
import { usePathname, useRouter, useParams } from "next/navigation";
import { Tabs, Select, notification } from "antd";
import dayjs from "dayjs";
import axios from "axios";

// Components
import DashBoardStatsComponent from "@/components/DashBoardStatsComponent";
import TestScoresChart from "@/components/TestScoresChart";
import DashBoardImprovementStrengthComponent from "@/components/DashBoardImprovementStrengthComponent";
import DashboardHeader from "@/components/DashboardHeader";
import FreeUserPage from "@/components/FreeUserPage";
import Heatmap from "@/components/student_report/Heatmap";
import LastTestActivity from "@/components/student_report/LastTestActivity";
import {
  RocketIcon,
  PracticeIcon,
  ReportIcon,
} from "@/components/icons/dashboard-icons";

// Context & Services
import { useGlobalContext } from "@/context/store";
import {
  getTestsList,
  getPracticeTests,
  getPracticeInactivityStatus,
} from "@/app/services/authService";
import { BASE_URL } from "@/app/constants/apiConstants";

// Styles
import "@/app/Dashboard.css";
import StudentDashboardImprovement from "@/components/StudentDashboardImprovement";
import NewTestAvailableAlert from "@/components/NewTestAvailableAlert";
import PracticeInactivityAlert from "@/components/PracticeInactivityAlert";
import DashboardLeaderboardGoal from "@/components/DashboardLeaderboardGoal";
import HomeworkDashboardAlert from "@/components/homework/HomeworkDashboardAlert";
import StudentTopicInsights from "@/components/StudentTopicInsights";

/**
 * Student Dashboard Page Component
 * 
 * This component displays the main dashboard for students with:
 * - Performance statistics and charts
 * - Test activity heatmap
 * - Recent test history
 * - Quick action buttons
 * - Smart notifications for test reminders
 */
function DashboardPage() {
  // ==================== ROUTER & PARAMS ====================
  const pathname = usePathname();
  const router = useRouter();
  const { id } = useParams(); // Student ID from URL

  // ==================== GLOBAL CONTEXT ====================
  const { subscriptionType } = useGlobalContext();
  const isFreeUser = subscriptionType === "FREE";

  // ==================== STATE MANAGEMENT ====================
  
  // User Information
  const [name, setName] = useState("");
  const [currentDate, setCurrentDate] = useState("");
  const [isBackdoorLogin, setIsBackdoorLogin] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsBackdoorLogin(window.localStorage.getItem("backdoor_login") === "true");
    }
  }, []);

  // Time Filter State
  const [selectedTab, setSelectedTab] = useState("last_month");
  const [isLoading, setIsLoading] = useState(false);

  // Heatmap & Activity State
  const [heatmapTab, setHeatmapTab] = useState("fullLength"); // 'fullLength' or 'practiceTest'
  const [heatmapData, setHeatmapData] = useState([]);
  const [fullLengthData, setFullLengthData] = useState([]);
  const [practiceData, setPracticeData] = useState([]);

  // Test Lists State
  const [latestFullLengthTests, setLatestFullLengthTests] = useState([]);
  const [latestPracticeTests, setLatestPracticeTests] = useState([]);
  const [availableNewTests, setAvailableNewTests] = useState([]);
  const [practiceInactivity, setPracticeInactivity] = useState(null);

  // Course Filter State
  const [coursesList, setCoursesList] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState("all");

  // ==================== CONSTANTS ====================
  const TIME_FILTERS = [
    { key: "today", label: "Today" },
    { key: "last_week", label: "Last Week" },
    { key: "last_month", label: "Last Month" },
    { key: "last_six_month", label: "Last Six Month" },
  ];

  // ==================== INITIALIZATION ====================
  
  /**
   * Initialize user data from localStorage
   * Sets student name and current date
   */
  useEffect(() => {
    if (typeof window !== "undefined") {
      const studentName = window.localStorage.getItem("name") || "Student";
      setName(studentName);

      const today = new Date();
      const dateOptions = {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      };
      setCurrentDate(today.toLocaleDateString("en-US", dateOptions));
    }
  }, []);

  // ==================== DATA FETCHING ====================

  /**
   * Fetch latest test activity (both full-length and practice tests)
   * Filters by selected course if applicable
   */
  useEffect(() => {
    async function loadLastActivity() {
      try {
        const params = { page: 1, page_size: 5 };

        // Add course filter if specific course is selected
        if (selectedCourseId !== "all") {
          params.course_id = selectedCourseId;
        }

        // Fetch Full-Length Tests
        const fullLengthResponse = await getTestsList(params);
        if (fullLengthResponse.data?.results) {
          setLatestFullLengthTests(fullLengthResponse.data.results.slice(0, 5));
        } else {
          setLatestFullLengthTests([]);
        }

        // Fetch Practice Tests
        const practiceResponse = await getPracticeTests(params);
        if (practiceResponse.data?.results) {
          setLatestPracticeTests(practiceResponse.data.results.slice(0, 5));
        } else {
          setLatestPracticeTests([]);
        }
      } catch (error) {
        console.error("Error loading last activity:", error);
        setLatestFullLengthTests([]);
        setLatestPracticeTests([]);
      }
    }

    loadLastActivity();
  }, [selectedCourseId]);

  /**
   * Fetch overall Practice Test inactivity status (independent of course filter)
   */
  useEffect(() => {
    if (isFreeUser) return;
    let active = true;
    getPracticeInactivityStatus()
      .then((res) => {
        if (active && res?.data) {
          setPracticeInactivity(res.data);
        }
      })
      .catch(() => {
        if (active) setPracticeInactivity(null);
      });
    return () => {
      active = false;
    };
  }, [isFreeUser]);

  /**
   * Fetch heatmap data for all courses
   * Loads date-wise time spent data for both test types
   */
  useEffect(() => {
    if (!id) return;

    async function loadHeatmapData() {
      try {
        // Step 1: Fetch student's enrolled courses
        const courseResponse = await axios.get(
          `${BASE_URL}/api/course/student-courses/?user_id=${id}`,
          { withCredentials: true }
        );

        const courses = courseResponse.data;
        if (!courses || courses.length === 0) return;

        setCoursesList(courses);

        // Step 2: Fetch time data for all courses (parallel requests)
        const dataPromises = [];
        
        courses.forEach((course) => {
          // Full-length test data
          dataPromises.push(
            axios
              .get(
                `${BASE_URL}/api/result/Date_Wise_Time/?student_id=${id}&course_id=${course.id}&test_type=fullLength`,
                { withCredentials: true }
              )
              .then((response) => ({
                type: "fullLength",
                courseId: course.id,
                data: response.data,
              }))
              .catch(() => ({
                type: "fullLength",
                courseId: course.id,
                data: [],
              }))
          );

          // Practice test data
          dataPromises.push(
            axios
              .get(
                `${BASE_URL}/api/result/Date_Wise_Time/?student_id=${id}&course_id=${course.id}&test_type=practiceTest`,
                { withCredentials: true }
              )
              .then((response) => ({
                type: "practiceTest",
                courseId: course.id,
                data: response.data,
              }))
              .catch(() => ({
                type: "practiceTest",
                courseId: course.id,
                data: [],
              }))
          );
        });

        // Step 3: Wait for all requests and aggregate data
        const results = await Promise.all(dataPromises);

        let aggregatedFullLength = [];
        let aggregatedPractice = [];

        results.forEach((result) => {
          if (result.data && Array.isArray(result.data)) {
            // Add courseId to each data item for filtering
            const dataWithCourseId = result.data.map((item) => ({
              ...item,
              courseId: result.courseId,
            }));

            if (result.type === "fullLength") {
              aggregatedFullLength = [...aggregatedFullLength, ...dataWithCourseId];
            } else {
              aggregatedPractice = [...aggregatedPractice, ...dataWithCourseId];
            }
          }
        });

        setFullLengthData(aggregatedFullLength);
        setPracticeData(aggregatedPractice);
      } catch (error) {
        console.error("Error loading heatmap data:", error);
      }
    }

    loadHeatmapData();
  }, [id]);

  /**
   * Process and transform heatmap data based on selected filters
   * Aggregates time spent by date and formats for heatmap display
   */
  useEffect(() => {
  // Select data based on active tab
  let dataToProcess = [];

  if (heatmapTab === "fullLength") {
    dataToProcess = fullLengthData || [];
  } else if (heatmapTab === "practiceTest") {
    dataToProcess = practiceData || [];
  } else if (heatmapTab === "overall") {
    dataToProcess = [
      ...(fullLengthData || []),
      ...(practiceData || []),
    ];
  }

  // Apply course filter
  if (selectedCourseId !== "all") {
    dataToProcess = dataToProcess.filter(
      (item) => String(item.courseId) === String(selectedCourseId)
    );
  }

  const dateMap = {};

  dataToProcess.forEach((item) => {
    if (!item?.date) return;

    // IMPORTANT:
    // Keep date as YYYY-MM-DD to avoid timezone shifting
    const dateKey = String(item.date).substring(0, 10);

    if (!dateMap[dateKey]) {
      dateMap[dateKey] = {
        date: dateKey,
        tests: [],
        total_time_seconds: 0,
      };
    }

    // Add individual tests
    if (Array.isArray(item.tests)) {
      dateMap[dateKey].tests.push(...item.tests);
    }

    // Add total time
    dateMap[dateKey].total_time_seconds += Number(
      item.total_time_seconds || 0
    );
  });

  const transformedData = Object.values(dateMap).map((item) => {
    const totalSeconds = Number(item.total_time_seconds || 0);

    return {
      date: item.date,

      // Individual tests for tooltip
      tests: item.tests,

      // Number of tests
      testCount: item.tests.length,

      // Time
      total_time_seconds: totalSeconds,

      total_time_minutes: Math.round((totalSeconds / 60) * 10) / 10,
    };
  });

  console.log("🔥 HEATMAP DATA:", transformedData);

  setHeatmapData(transformedData);
}, [
  fullLengthData,
  practiceData,
  heatmapTab,
  selectedCourseId,
]);

  // ==================== NOTIFICATIONS ====================

  /**
   * Show notification if student hasn't attempted practice test in 5 days
   * Only shows once per session on large screens
   */
  useEffect(() => {
    const hasShownNotification = sessionStorage.getItem("practiceTestNotificationShown");

    // Don't show if already shown or no tests available
    if (hasShownNotification || latestPracticeTests.length === 0) return;

    const lastPracticeTest = latestPracticeTests[0];

    if (lastPracticeTest?.created_at) {
      const testDate = dayjs(lastPracticeTest.created_at);
      const fiveDaysAgo = dayjs().subtract(5, "days");

      // Show warning if last test was more than 5 days ago
      if (testDate.isBefore(fiveDaysAgo)) {
        notification.warning({
          message: "Practice Test Alert!",
          description:
            "You haven't attempted a practice test in the last 5 days. Keep practicing to improve your skills!",
          placement: "topRight",
          duration: 10,
          style: {
            backgroundColor: "#fff1f0",
            border: "1px solid #ffccc7",
            borderRadius: "8px",
          },
        });

        sessionStorage.setItem("practiceTestNotificationShown", "true");
      }
    }
  }, [latestPracticeTests]);

  /**
   * Show notification when a new unstarted & non-expired full-length test is assigned.
   * Uses localStorage per student+submission ID so completed/expired tests never alert.
   */
  useEffect(() => {
    if (!id || isFreeUser) return;
    let active = true;

    getTestsList({ page: 1, page_size: 10 })
      .then((res) => {
        if (!active) return;
        const rows = res?.data?.results || [];
        const now = dayjs();
        const availableTests = rows.filter((t) => {
          const isUnstarted = t.status === "YET_TO_START";
          const notExpired =
            !t.expiration_date || dayjs(t.expiration_date).isAfter(now);
          return isUnstarted && notExpired;
        });

        setAvailableNewTests(availableTests);
        if (availableTests.length === 0) return;

        const storageKey = `fullLengthNewTestNotified_${id}`;
        const notifiedIds = JSON.parse(
          window.localStorage.getItem(storageKey) || "[]"
        );
        const unnotified = availableTests.filter((t) => {
          const keyId = t.id || t.test_id;
          return keyId && !notifiedIds.includes(keyId);
        });

        if (unnotified.length === 0) return;

        const newest = unnotified[0];
        const newestName = newest.test_name || newest.name || "Full-Length Test";
        notification.info({
          key: `new-fl-test-${newest.id || newest.test_id}`,
          message:
            unnotified.length > 1
              ? `${unnotified.length} New Full Length Tests Available`
              : "New Full Length Test Available",
          description:
            unnotified.length > 1
              ? `"${newestName}" and ${unnotified.length - 1} more Full Length test(s) are ready for you to start.`
              : `"${newestName}" Full Length Test has been assigned and is ready to attempt.`,
          placement: "topRight",
          duration: 8,
          onClick: () => handleNavigation("/test?tab=full"),
          style: {
            cursor: "pointer",
            backgroundColor: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: "8px",
          },
        });

        const updatedIds = [
          ...new Set([
            ...notifiedIds,
            ...unnotified.map((t) => t.id || t.test_id).filter(Boolean),
          ]),
        ];
        window.localStorage.setItem(storageKey, JSON.stringify(updatedIds));
      })
      .catch(() => {
        // Ignore silent background notification errors
      });

    return () => {
      active = false;
    };
  }, [id, isFreeUser]);

  // ==================== EVENT HANDLERS ====================

  /**
   * Navigate to different sections of the app
   */
  const handleNavigation = (path) => {
    const basePath = pathname.split("/").slice(0, 4).join("/");
    router.push(`${basePath}${path}`);
  };

  /**
   * Handle time filter tab change with loading state
   */
  const handleTabChange = (key) => {
    if (key === selectedTab) return;

    setIsLoading(true);
    setSelectedTab(key);

    setTimeout(() => {
      setIsLoading(false);
    }, 600);
  };

  /**
   * Navigate to full test list page based on active tab
   */
  const handleViewAllActivity = () => {
    if (heatmapTab === "fullLength") {
      router.push(`/tstp/student/${id}/test/full`);
    } else {
      router.push(`/tstp/student/${id}/test/practice`);
    }
  };

  /**
   * Navigate to test result page when test is clicked
   */
  const handleTestClick = (test, type) => {
    if (type === "fullLength") {
      if (test.test_submission_id) {
        router.push(`/tstp/student/${id}/test/full/${test.test_submission_id}/result`);
      }
    } else {
      if (test.id) {
        router.push(`/tstp/student/${id}/test/practice/${test.id}/result`);
      }
    }
  };

  // ==================== RENDER ====================

  // Show free user page if subscription is FREE
  if (isFreeUser) {
    return <FreeUserPage />;
  }

  return (
    <div>
      {/* Header Section */}
      <DashboardHeader name={name} />

      {/* Time Filters & Quick Actions */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-4 mb-8">
        {/* Time Filter Tabs */}
        <div className="w-full xl:w-auto overflow-x-auto pb-2 xl:pb-0">
          <div className="inline-flex bg-white p-1.5 rounded-2xl shadow-sm border border-gray-100 whitespace-nowrap">
            {TIME_FILTERS.map((filter) => (
              <button
                key={filter.key}
                className={`dashboard-tab-button ${
                  selectedTab === filter.key
                    ? "dashboard-tab-active"
                    : "dashboard-tab-inactive"
                }`}
                onClick={() => handleTabChange(filter.key)}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {/* Quick Action Buttons */}
        <div className="flex flex-wrap gap-3 w-full xl:w-auto">
          <button
            className="dashboard-action-button flex-1 sm:flex-none justify-center"
            onClick={() => handleNavigation("/test?tab=full")}
          >
            <RocketIcon />
            <span className="whitespace-nowrap">Start Full-Length Test</span>
          </button>
          <button
            className="dashboard-action-button flex-1 sm:flex-none justify-center"
            onClick={() => handleNavigation("/test?tab=self")}
          >
            <PracticeIcon />
            <span className="whitespace-nowrap">Practice Questions</span>
          </button>
          <button
            className="dashboard-action-button flex-1 sm:flex-none justify-center"
            onClick={() => handleNavigation("/report")}
          >
            <ReportIcon />
            <span className="whitespace-nowrap">View AI generated Reports</span>
          </button>
        </div>
      </div>

      {/* Main Dashboard Content */}
      <div className="grid gap-5 mb-8">
        {/* Statistics Component */}
        <DashBoardStatsComponent date={selectedTab} />

        {/* New Test Available Alert above Practice Test Reminder */}
        <NewTestAvailableAlert
          availableTests={availableNewTests}
          onStartTest={() => handleNavigation("/test?tab=full")}
        />

        {/* Practice Test Inactivity Alert */}
        <PracticeInactivityAlert
          status={practiceInactivity}
          onStartPractice={() => handleNavigation("/test?tab=self")}
        />

        {/* Homework Pending / Due Soon / Overdue Alert (Backdoor login only) */}
        {isBackdoorLogin ? <HomeworkDashboardAlert userId={id} role="student" /> : null}

        {/* Leaderboard & Rewards Goal Section */}
        <DashboardLeaderboardGoal studentId={id} />

        {/* Topic & Test Performance Analysis (above Areas of Improvement) */}
        <StudentTopicInsights studentId={id} />

        <StudentDashboardImprovement />

        {/* Test Scores Chart */}
        <TestScoresChart dateRange={selectedTab} />

        {/* Heatmap Controls (Tab & Course Filter) */}
        <div className="-mb-5 -mt-2 px-1 flex flex-col md:flex-row md:items-center justify-between gap-4">
         <Tabs
  activeKey={heatmapTab}
  onChange={setHeatmapTab}
  items={[
    {
      key: "fullLength",
      label: "Full Length Test",
    },
    {
      key: "practiceTest",
      label: "Practice Test",
    },
    {
      key: "overall",
      label: "Overall Performance",
    },
  ]}
/>

          <Select
            value={selectedCourseId}
            onChange={setSelectedCourseId}
            style={{ width: 220 }}
            options={[
              { value: "all", label: "All Courses" },
              ...coursesList.map((course) => ({
                value: course.id,
                label: course.name,
              })),
            ]}
          />
        </div>

        {/* Heatmap & Last Activity Section */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-8">
          <Heatmap dateWise={heatmapData} />
          <LastTestActivity
            activeTab={heatmapTab}
            fullLengthData={latestFullLengthTests}
            practiceData={latestPracticeTests}
            onViewAll={handleViewAllActivity}
            onTestClick={handleTestClick}
          />
        </div>

        {/* Improvement & Strength Analysis */}
        <DashBoardImprovementStrengthComponent date={selectedTab} />
      </div>
    </div>
  );
}

export default DashboardPage;

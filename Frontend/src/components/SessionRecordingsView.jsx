"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  Card,
  DatePicker,
  Empty,
  Input,
  Modal,
  Pagination,
  Select,
  Spin,
  Table,
  Tabs,
  Tag,
  Tooltip,
  message,
} from "antd";
import {
  CalendarOutlined,
  FileTextOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RobotOutlined,
  SearchOutlined,
  TeamOutlined,
  UserOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getRecordingPlay,
  getRecordingTranscript,
  getStudentRecordings,
} from "@/app/services/liveclassService";
import WatermarkedVideoPlayer from "@/components/WatermarkedVideoPlayer";

const { RangePicker } = DatePicker;

function parseVttCues(rawText) {
  if (!rawText || typeof rawText !== "string") return [];
  const normalized = rawText.replace(/\r\n/g, "\n").trim();
  const blocks = normalized.split(/\n\s*\n/);
  const cues = [];
  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0 || lines[0].startsWith("WEBVTT")) continue;
    const arrowIdx = lines.findIndex((l) => l.includes("-->"));
    if (arrowIdx !== -1) {
      const timeRange = lines[arrowIdx];
      const text = lines.slice(arrowIdx + 1).join(" ");
      if (text) cues.push({ time: timeRange, text });
    } else {
      cues.push({ time: "", text: lines.join(" ") });
    }
  }
  return cues;
}

function renderInlineMarkdown(text) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-gray-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={idx} className="italic text-gray-800">
          {part.slice(1, -1)}
        </em>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function FormattedSummary({ text }) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  return (
    <div className="space-y-1.5 text-xs sm:text-[13px] text-gray-700 leading-relaxed">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith("### ") || line.startsWith("## ") || line.startsWith("# ")) {
          const heading = line.replace(/^#{1,3}\s+/, "");
          return (
            <div key={idx} className="text-sm font-bold text-gray-900 pt-2 first:pt-0">
              {renderInlineMarkdown(heading)}
            </div>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="w-1.5 h-1.5 rounded-full bg-[#F59403] shrink-0 mt-1.5" />
              <div>{renderInlineMarkdown(line.slice(2))}</div>
            </div>
          );
        }
        return <p key={idx} className="m-0">{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

export default function SessionRecordingsView({ role = "" }) {
  const [resolvedRole, setResolvedRole] = useState(() => String(role || "").toLowerCase());
  const [viewerName, setViewerName] = useState("");
  const [coursesTree, setCoursesTree] = useState([]);
  const [topicsTree, setTopicsTree] = useState([]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (role) {
      setResolvedRole(String(role).toLowerCase());
    } else {
      const path = String(window.location.pathname || "").toLowerCase();
      if (path.includes("/admin/")) {
        setResolvedRole("admin");
      } else if (path.includes("/faculty/")) {
        setResolvedRole("faculty");
      } else if (path.includes("/student/")) {
        setResolvedRole("student");
      }
    }
    const storedName =
      window.localStorage.getItem("name") ||
      window.localStorage.getItem("email") ||
      "";
    const storedRole = String(window.localStorage.getItem("role_name") || "").toLowerCase();
    if (storedRole === "admin") {
      setResolvedRole("admin");
    }
    setViewerName(storedName.trim());
  }, [role]);

  const viewerIsAdmin = resolvedRole === "admin";
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(false);

  const [selectedCourseId, setSelectedCourseId] = useState(undefined);
  const [selectedCourseSubjectId, setSelectedCourseSubjectId] = useState(undefined);
  const [selectedTopicId, setSelectedTopicId] = useState(undefined);
  const [selectedSubtopicId, setSelectedSubtopicId] = useState(undefined);
  const [dateRange, setDateRange] = useState(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const pageSize = 12;

  const recordingsReqRef = useRef(0);

  const [participantsModalItem, setParticipantsModalItem] = useState(null);
  const [viewMode, setViewMode] = useState("grid");
  const [activeItem, setActiveItem] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewerTab, setViewerTab] = useState("summary");
  const [playUrl, setPlayUrl] = useState("");
  const [loadingVideo, setLoadingVideo] = useState(false);
  const [videoError, setVideoError] = useState("");
  const [transcriptRaw, setTranscriptRaw] = useState("");
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [transcriptError, setTranscriptError] = useState("");
  const [transcriptSearch, setTranscriptSearch] = useState("");

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const fetchRecordings = useCallback(async (targetPage = page) => {
    const reqId = ++recordingsReqRef.current;
    setLoading(true);
    try {
      const params = { page: targetPage, page_size: pageSize };
      if (selectedCourseId) params.course_id = selectedCourseId;
      if (selectedCourseSubjectId) params.course_subject_id = selectedCourseSubjectId;
      if (selectedTopicId) params.topic_id = selectedTopicId;
      if (selectedSubtopicId) params.subtopic_id = selectedSubtopicId;
      if (dateRange && dateRange[0]) {
        params.start_date = dateRange[0].format("YYYY-MM-DD");
      }
      if (dateRange && dateRange[1]) {
        params.end_date = dateRange[1].format("YYYY-MM-DD");
      }
      if (debouncedSearch.trim()) params.search = debouncedSearch.trim();

      const res = await getStudentRecordings(params);
      if (recordingsReqRef.current !== reqId) return;
      setCoursesTree(res.data?.courses || []);
      setTopicsTree(res.data?.topics || []);
      setSessions(res.data?.results || []);
      setTotalCount(res.data?.count ?? 0);
    } catch (err) {
      if (recordingsReqRef.current !== reqId) return;
      console.error("Failed to load session recordings:", err);
      message.error("Could not load session recordings.");
      setSessions([]);
      setTotalCount(0);
    } finally {
      if (recordingsReqRef.current === reqId) setLoading(false);
    }
  }, [
    page,
    pageSize,
    selectedCourseId,
    selectedCourseSubjectId,
    selectedTopicId,
    selectedSubtopicId,
    dateRange,
    debouncedSearch,
  ]);

  useEffect(() => {
    fetchRecordings(page);
  }, [fetchRecordings, page]);

  const courseOptions = useMemo(
    () =>
      coursesTree.map((c) => ({
        value: c.course_id,
        label: c.course_name,
      })),
    [coursesTree]
  );

  const subjectOptions = useMemo(() => {
    const courses = coursesTree || [];
    if (selectedCourseId) {
      const found = courses.find((c) => String(c.course_id) === String(selectedCourseId));
      return (found?.subjects || []).map((s) => ({
        value: s.course_subject_id,
        label: s.subject_name,
      }));
    }

    return courses.flatMap((course) =>
      (course.subjects || []).map((subject) => ({
        value: subject.course_subject_id,
        label: `${course.course_name} — ${subject.subject_name}`,
      }))
    );
  }, [coursesTree, selectedCourseId]);

  const filteredTopics = useMemo(() => {
    const topics = topicsTree || [];
    if (selectedCourseSubjectId) {
      return topics.filter(
        (topic) => String(topic.course_subject_id) === String(selectedCourseSubjectId)
      );
    }
    if (selectedCourseId) {
      return topics.filter(
        (topic) => String(topic.course_id) === String(selectedCourseId)
      );
    }
    return topics;
  }, [topicsTree, selectedCourseId, selectedCourseSubjectId]);

  const topicOptions = useMemo(
    () => filteredTopics.map((topic) => {
      if (selectedCourseSubjectId) {
        return { value: topic.id, label: topic.name };
      }
      if (selectedCourseId) {
        return {
          value: topic.id,
          label: topic.subject_name ? `${topic.subject_name} — ${topic.name}` : topic.name,
        };
      }
      const prefix = [topic.course_name, topic.subject_name].filter(Boolean).join(" — ");
      return {
        value: topic.id,
        label: prefix ? `${prefix} · ${topic.name}` : topic.name,
      };
    }),
    [filteredTopics, selectedCourseId, selectedCourseSubjectId]
  );

  const subtopicOptions = useMemo(() => {
    if (selectedTopicId) {
      const selectedTopic = filteredTopics.find(
        (topic) => String(topic.id) === String(selectedTopicId)
      );
      return (selectedTopic?.subtopics || []).map((subtopic) => ({
        value: subtopic.id,
        label: subtopic.name,
      }));
    }

    return filteredTopics.flatMap((topic) =>
      (topic.subtopics || []).map((subtopic) => ({
        value: subtopic.id,
        label: `${topic.name} — ${subtopic.name}`,
      }))
    );
  }, [filteredTopics, selectedTopicId]);

  const hasActiveControls = useMemo(
    () =>
      Boolean(
        (search && search.trim()) ||
          selectedCourseId ||
          selectedCourseSubjectId ||
          selectedTopicId ||
          selectedSubtopicId ||
          (dateRange && (dateRange[0] || dateRange[1]))
      ),
    [
      search,
      selectedCourseId,
      selectedCourseSubjectId,
      selectedTopicId,
      selectedSubtopicId,
      dateRange,
    ]
  );

  const handleReset = () => {
    setSearch("");
    setDebouncedSearch("");
    setSelectedCourseId(undefined);
    setSelectedCourseSubjectId(undefined);
    setSelectedTopicId(undefined);
    setSelectedSubtopicId(undefined);
    setDateRange(null);
    setPage(1);
  };

  const handleOpenViewer = async (item) => {
    setActiveItem(item);
    setModalOpen(true);
    setViewerTab(item.ai_summary?.summary_text ? "summary" : "transcript");
    setPlayUrl("");
    setVideoError("");
    setTranscriptRaw("");
    setTranscriptError("");
    setTranscriptSearch("");

    if (item.mp4_recording?.id && item.mp4_recording.status === "STORED") {
      setLoadingVideo(true);
      try {
        const res = await getRecordingPlay(item.mp4_recording.id);
        setPlayUrl(res.data?.play_url || "");
      } catch (err) {
        setVideoError(err?.response?.data?.detail || "Video recording is currently unavailable.");
      } finally {
        setLoadingVideo(false);
      }
    } else if (item.mp4_recording?.status) {
      setVideoError(`Video status: ${item.mp4_recording.status}`);
    } else {
      setVideoError("No video recording available for this session.");
    }

    if (item.transcript_recording?.id && item.transcript_recording.status === "STORED") {
      setLoadingTranscript(true);
      try {
        const res = await getRecordingTranscript(item.transcript_recording.id);
        setTranscriptRaw(res.data?.content || "");
      } catch (err) {
        setTranscriptError(
          err?.response?.data?.detail || "Speech-to-text transcript is unavailable."
        );
      } finally {
        setLoadingTranscript(false);
      }
    } else if (item.transcript_recording?.status) {
      setTranscriptError(`Speech-to-text status: ${item.transcript_recording.status}`);
    } else {
      setTranscriptError("No speech-to-text transcript available for this session.");
    }
  };

  const parsedCues = useMemo(() => {
    const cues = parseVttCues(transcriptRaw);
    const q = transcriptSearch.trim().toLowerCase();
    if (!q) return cues;
    return cues.filter((c) => c.text.toLowerCase().includes(q));
  }, [transcriptRaw, transcriptSearch]);

  const selectCls = "!h-8 [&_.ant-select-selector]:!h-8";

  const tableColumns = useMemo(
    () => [
      {
        title: "Course",
        dataIndex: "course_name",
        key: "course_name",
        render: (val) => (
          <span className="text-xs font-semibold text-[#F59403] whitespace-nowrap">{val || "—"}</span>
        ),
      },
      {
        title: "Session Title",
        dataIndex: "title",
        key: "title",
        render: (val) => (
          <span className="text-xs font-semibold text-gray-900 line-clamp-1">{val}</span>
        ),
      },
      {
        title: "Subject",
        dataIndex: "subject_name",
        key: "subject_name",
        render: (val) => <span className="text-xs text-gray-700 whitespace-nowrap">{val || "—"}</span>,
      },
      {
        title: "Topic",
        dataIndex: "topic_name",
        key: "topic_name",
        render: (val) => <span className="text-xs text-gray-700">{val || "—"}</span>,
      },
      {
        title: "Subtopic",
        dataIndex: "subtopic_name",
        key: "subtopic_name",
        render: (val) => <span className="text-xs text-gray-700">{val || "—"}</span>,
      },
      {
        title: "Type & Participants",
        key: "participants",
        render: (_, item) => {
          const isGroup = item.session_type === "GROUP";
          const participants = Array.isArray(item.participants) ? item.participants : [];
          const count = item.participant_count ?? participants.length;
          const firstStudent = participants[0]?.name || "";
          return (
            <div className="space-y-0.5">
              <div className="flex items-center gap-1 flex-wrap">
                <Tag color={isGroup ? "purple" : "blue"} className="m-0 text-[10px] leading-4 px-1.5 py-0 font-medium">
                  {isGroup ? "Group" : "1 on 1"}
                </Tag>
                {isGroup && (
                  <button
                    type="button"
                    onClick={() => setParticipantsModalItem(item)}
                    className="inline-flex items-center gap-1 text-[10px] font-medium text-[#0071BC] hover:text-[#005a96] bg-blue-50 hover:bg-blue-100 border border-blue-200/80 rounded px-1.5 py-0.5 cursor-pointer transition whitespace-nowrap"
                  >
                    <TeamOutlined />
                    <span>
                      {count} {count === 1 ? "Student" : "Students"}
                    </span>
                  </button>
                )}
              </div>
              {!isGroup && (
                <div className="text-[11px] text-gray-700 truncate max-w-[140px]">
                  {firstStudent || "—"}
                </div>
              )}
            </div>
          );
        },
      },
      {
        title: "Faculty",
        dataIndex: "faculty_name",
        key: "faculty_name",
        render: (val) => <span className="text-xs text-gray-800 font-medium whitespace-nowrap">{val || "—"}</span>,
      },
      {
        title: "Date",
        key: "start_at",
        render: (_, item) => (
          <div className="text-[11px] text-gray-600 whitespace-nowrap leading-tight">
            <div>{item.start_at ? dayjs(item.start_at).format("DD MMM YYYY") : "—"}</div>
            <div className="text-[10px] text-gray-400">
              {item.start_at ? dayjs(item.start_at).format("hh:mm A") : ""}
              {item.duration_minutes ? ` · ${item.duration_minutes}m` : ""}
            </div>
          </div>
        ),
      },
      {
        title: "Media",
        key: "media",
        render: (_, item) => {
          const hasVideo = item.mp4_recording?.status === "STORED";
          const hasTranscript = item.transcript_recording?.status === "STORED";
          const hasSummary = Boolean(item.ai_summary?.summary_text);
          return (
            <div className="flex items-center gap-1 flex-wrap">
              {hasVideo && (
                <Tag color="blue" icon={<VideoCameraOutlined />} className="m-0 text-[10px] px-1.5 py-0">
                  Video
                </Tag>
              )}
              {hasSummary && (
                <Tag color="green" icon={<RobotOutlined />} className="m-0 text-[10px] px-1.5 py-0">
                  Summary
                </Tag>
              )}
              {hasTranscript && (
                <Tag color="orange" icon={<FileTextOutlined />} className="m-0 text-[10px] px-1.5 py-0">
                  Text
                </Tag>
              )}
            </div>
          );
        },
      },
      {
        title: "Action",
        key: "action",
        align: "center",
        render: (_, item) => (
          <Button
            size="small"
            type="primary"
            icon={<PlayCircleOutlined />}
            onClick={() => handleOpenViewer(item)}
            className="bg-[#f59403] hover:bg-[#e08500] border-none text-[11px] h-6 px-2 rounded-md"
          >
            Open
          </Button>
        ),
      },
    ],
    []
  );

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 flex items-center gap-2 m-0">
            <PlayCircleOutlined className="text-[#F59403]" /> Session Recordings
          </h1>
          <p className="text-sm text-gray-500 mt-1 mb-0">
            Watch recorded tutoring sessions, read AI summaries, and search speech-to-text transcripts by course, subject, topic, and subtopic.
          </p>
        </div>

        {/* Grid / Table View Toggle */}
        <div className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-2xs shrink-0">
          <Tooltip title="Grid View">
            <button
              type="button"
              aria-label="Grid View"
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-lg transition cursor-pointer flex items-center justify-center ${
                viewMode === "grid"
                  ? "bg-orange-50 text-[#F59403]"
                  : "text-gray-800 hover:bg-gray-100"
              }`}
            >
              <svg width="16" height="16" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                <rect x="1" y="1" width="4" height="4" rx="1" />
                <rect x="7" y="1" width="4" height="4" rx="1" />
                <rect x="13" y="1" width="4" height="4" rx="1" />
                <rect x="1" y="7" width="4" height="4" rx="1" />
                <rect x="7" y="7" width="4" height="4" rx="1" />
                <rect x="13" y="7" width="4" height="4" rx="1" />
                <rect x="1" y="13" width="4" height="4" rx="1" />
                <rect x="7" y="13" width="4" height="4" rx="1" />
                <rect x="13" y="13" width="4" height="4" rx="1" />
              </svg>
            </button>
          </Tooltip>
          <Tooltip title="Table View">
            <button
              type="button"
              aria-label="Table View"
              onClick={() => setViewMode("table")}
              className={`p-1.5 rounded-lg transition cursor-pointer flex items-center justify-center ${
                viewMode === "table"
                  ? "bg-orange-50 text-[#F59403]"
                  : "text-gray-800 hover:bg-gray-100"
              }`}
            >
              <svg width="16" height="16" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                <rect x="1" y="2" width="3.5" height="3.5" rx="0.9" />
                <rect x="6.5" y="2.5" width="10.5" height="2.5" rx="1" />
                <rect x="1" y="7.25" width="3.5" height="3.5" rx="0.9" />
                <rect x="6.5" y="7.75" width="10.5" height="2.5" rx="1" />
                <rect x="1" y="12.5" width="3.5" height="3.5" rx="0.9" />
                <rect x="6.5" y="13" width="10.5" height="2.5" rx="1" />
              </svg>
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Unified Compact Search & Controls Bar (Single Row on Desktop) */}
      <div className="bg-white rounded-md border border-gray-200 p-4 shadow-2xs space-y-1.5">
        <div className="text-xs font-semibold text-gray-600">
          Search &amp; Controls
        </div>

        {/* Order: Search -> Course -> Subject -> Topic -> Subtopic -> Date Range -> Reset */}
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-2">
          <Input
            size="middle"
            placeholder="Search session, topic, student, faculty..."
            prefix={<SearchOutlined className="text-gray-400 text-xs" />}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            allowClear
            className="!w-full lg:!w-auto lg:flex-1 lg:min-w-[150px] rounded-lg !h-8"
          />

          <Select
            size="middle"
            allowClear
            showSearch
            placeholder="Course"
            value={selectedCourseId}
            onChange={(val) => {
              setSelectedCourseId(val);
              setSelectedCourseSubjectId(undefined);
              setSelectedTopicId(undefined);
              setSelectedSubtopicId(undefined);
              setPage(1);
            }}
            options={courseOptions}
            filterOption={(input, option) =>
              (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
            }
            className={`w-[calc(50%-4px)] sm:w-32 lg:w-28 shrink-0 ${selectCls}`}
          />

          <Select
            size="middle"
            allowClear
            showSearch
            placeholder="Subject"
            disabled={!selectedCourseId}
            value={selectedCourseSubjectId}
            onChange={(val) => {
              setSelectedCourseSubjectId(val);
              setSelectedTopicId(undefined);
              setSelectedSubtopicId(undefined);
              setPage(1);
            }}
            options={subjectOptions}
            filterOption={(input, option) =>
              (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
            }
            className={`w-[calc(50%-4px)] sm:w-36 lg:w-32 shrink-0 ${selectCls}`}
          />

          <Select
            size="middle"
            allowClear
            showSearch
            placeholder="Topic"
            disabled={!selectedCourseSubjectId}
            value={selectedTopicId}
            onChange={(val) => {
              setSelectedTopicId(val);
              setSelectedSubtopicId(undefined);
              setPage(1);
            }}
            options={topicOptions}
            filterOption={(input, option) =>
              (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
            }
            className={`w-[calc(50%-4px)] sm:w-36 lg:w-32 shrink-0 ${selectCls}`}
          />

          <Select
            size="middle"
            allowClear
            showSearch
            placeholder="Subtopic"
            disabled={!selectedTopicId}
            value={selectedSubtopicId}
            onChange={(val) => {
              setSelectedSubtopicId(val);
              setPage(1);
            }}
            options={subtopicOptions}
            filterOption={(input, option) =>
              (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
            }
            className={`w-[calc(50%-4px)] sm:w-36 lg:w-32 shrink-0 ${selectCls}`}
          />

          <RangePicker
            size="middle"
            placeholder={["Start Date", "End Date"]}
            value={dateRange}
            onChange={(dates) => {
              setDateRange(dates);
              setPage(1);
            }}
            format="YYYY-MM-DD"
            allowClear
            className="!w-full sm:!w-48 lg:!w-48 shrink-0 !h-8 rounded-lg"
          />

          <Button
            size="middle"
            icon={<ReloadOutlined />}
            onClick={handleReset}
            disabled={!hasActiveControls}
            className="!h-8 px-3 rounded-lg shrink-0 inline-flex items-center"
          >
            Reset
          </Button>
        </div>
      </div>

      {loading && sessions.length === 0 ? (
        <div className="py-20 flex justify-center">
          <Spin size="large" tip="Loading session recordings..." />
        </div>
      ) : sessions.length === 0 ? (
        <Card className="rounded-2xl shadow-sm border border-gray-200 py-10">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="No recorded sessions with video, transcript, or AI summary found."
          />
        </Card>
      ) : (
        <div className="space-y-4">
          <Spin spinning={loading}>
            {viewMode === "table" ? (
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs overflow-x-auto">
                <Table
                  columns={tableColumns}
                  dataSource={sessions}
                  rowKey="session_id"
                  size="small"
                  pagination={false}
                  rowClassName="hover:bg-orange-50/30 transition-colors"
                  className="tablestyles [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-2 [&_.ant-table-cell]:!px-2.5 [&_.ant-table-thead>tr>th]:!py-2 [&_.ant-table-thead>tr>th]:!whitespace-nowrap [&_.ant-table]:!border-0"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {sessions.map((item) => {
                  const hasVideo = item.mp4_recording?.status === "STORED";
                  const hasTranscript = item.transcript_recording?.status === "STORED";
                  const hasSummary = Boolean(item.ai_summary?.summary_text);
                  const isGroup = item.session_type === "GROUP";
                  const participants = Array.isArray(item.participants) ? item.participants : [];
                  const participantCount = item.participant_count ?? participants.length;
                  const firstStudentName = participants[0]?.name || "";

                  return (
                    <div
                      key={item.session_id}
                      className="bg-white border border-gray-200 hover:border-[#F59403] rounded-xl p-3 shadow-2xs hover:shadow-md transition-all flex flex-col justify-between gap-2"
                    >
                      <div className="space-y-1.5">
                        {/* 1. Course */}
                        <div className="text-[11px] font-semibold text-[#F59403] leading-tight truncate">
                          {item.course_name || "Course"}
                        </div>

                        {/* 2. Session Title */}
                        <h3 className="text-[13px] font-bold text-gray-900 m-0 truncate leading-snug">
                          {item.title}
                        </h3>

                        {/* 3. Subject, 4. Topic, 5. Subtopic */}
                        <div className="space-y-0.5 text-[11px] text-gray-600">
                          <div className="flex items-baseline gap-1">
                            <span className="text-gray-400 shrink-0">Subject:</span>
                            <span className="font-medium text-gray-800 truncate">
                              {item.subject_name || "—"}
                            </span>
                          </div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-gray-400 shrink-0">Topic:</span>
                            <span className="font-medium text-gray-800 truncate">
                              {item.topic_name || "—"}
                            </span>
                          </div>
                          <div className="flex items-baseline gap-1">
                            <span className="text-gray-400 shrink-0">Subtopic:</span>
                            <span className="font-medium text-gray-800 truncate">
                              {item.subtopic_name || "—"}
                            </span>
                          </div>
                        </div>

                        {/* 6. Session Type & Participant Details */}
                        <div className="pt-1.5 border-t border-gray-100 space-y-1 text-[11px] text-gray-600">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <Tag
                              color={isGroup ? "purple" : "blue"}
                              className="m-0 text-[10px] leading-4 px-1.5 py-0 font-medium"
                            >
                              {isGroup ? "Group" : "1 on 1"}
                            </Tag>

                            {isGroup && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setParticipantsModalItem(item);
                                }}
                                className="inline-flex items-center gap-1 text-[10px] font-medium text-[#0071BC] hover:text-[#005a96] bg-blue-50 hover:bg-blue-100 border border-blue-200/80 rounded px-1.5 py-0.5 cursor-pointer transition"
                              >
                                <TeamOutlined />
                                <span>
                                  {participantCount}{" "}
                                  {participantCount === 1 ? "Student" : "Students"}
                                </span>
                              </button>
                            )}
                          </div>

                          {item.faculty_name && (
                            <div className="flex items-center gap-1 min-w-0">
                              <UserOutlined className="text-gray-400 shrink-0 text-[10px]" />
                              <span className="text-gray-500 shrink-0">Faculty:</span>
                              <span className="font-medium text-gray-800 truncate">
                                {item.faculty_name}
                              </span>
                            </div>
                          )}

                          {!isGroup && (
                            <div className="flex items-center gap-1 min-w-0">
                              <UserOutlined className="text-gray-400 shrink-0 text-[10px]" />
                              <span className="text-gray-500 shrink-0">Student:</span>
                              <span className="font-medium text-gray-800 truncate">
                                {firstStudentName || "—"}
                              </span>
                            </div>
                          )}

                          <div className="flex items-center gap-1 text-gray-500">
                            <CalendarOutlined className="text-gray-400 shrink-0 text-[10px]" />
                            <span className="truncate">
                              {item.start_at
                                ? dayjs(item.start_at).format("DD MMM YYYY, hh:mm A")
                                : "—"}
                              {item.duration_minutes ? ` · ${item.duration_minutes}m` : ""}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1 flex-wrap">
                          {hasVideo && (
                            <Tag color="blue" icon={<VideoCameraOutlined />} className="m-0 text-[10px] px-1.5 py-0">
                              Video
                            </Tag>
                          )}
                          {hasSummary && (
                            <Tag color="green" icon={<RobotOutlined />} className="m-0 text-[10px] px-1.5 py-0">
                              Summary
                            </Tag>
                          )}
                          {hasTranscript && (
                            <Tag color="orange" icon={<FileTextOutlined />} className="m-0 text-[10px] px-1.5 py-0">
                              Text
                            </Tag>
                          )}
                        </div>
                        <Button
                          size="small"
                          type="primary"
                          icon={<PlayCircleOutlined />}
                          onClick={() => handleOpenViewer(item)}
                          className="bg-[#f59403] hover:bg-[#e08500] border-none text-[11px] h-6 px-2 rounded-md shrink-0"
                        >
                          Open
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Spin>

          {totalCount > pageSize && (
            <div className="flex justify-end pt-2">
              <Pagination
                current={page}
                pageSize={pageSize}
                total={totalCount}
                showSizeChanger={false}
                onChange={(p) => setPage(p)}
                showTotal={(total, range) => (
                  <span className="text-xs text-gray-600 mr-2">
                    Showing {range[0]}–{range[1]} of {total}
                  </span>
                )}
              />
            </div>
          )}
        </div>
      )}

      {/* Group Session Participants Popup */}
      <Modal
        open={Boolean(participantsModalItem)}
        onCancel={() => setParticipantsModalItem(null)}
        footer={null}
        width={520}
        centered
        destroyOnClose
        title={
          <div className="flex items-center gap-2 text-base font-bold text-gray-900">
            <TeamOutlined className="text-[#F59403]" />
            <span>
              Participants ({participantsModalItem?.participant_count ?? participantsModalItem?.participants?.length ?? 0})
            </span>
          </div>
        }
      >
        {participantsModalItem && (
          <div className="space-y-3 pt-1">
            <div className="text-xs text-gray-500 font-medium flex flex-wrap items-center gap-1.5 pb-1 border-b border-gray-100">
              {participantsModalItem.course_name && (
                <span className="text-[#F59403] font-semibold">
                  {participantsModalItem.course_name}
                </span>
              )}
              {participantsModalItem.course_name && <span>·</span>}
              <span className="text-gray-700 font-semibold">{participantsModalItem.title}</span>
            </div>
            {(participantsModalItem.participants || []).length === 0 ? (
              <div className="py-8 text-center text-sm text-gray-500">
                No students enrolled in this session.
              </div>
            ) : (
              <div className="max-h-80 overflow-y-auto divide-y divide-gray-100 border border-gray-200 rounded-xl bg-gray-50/30">
                {participantsModalItem.participants.map((student, idx) => (
                  <div
                    key={student.id || idx}
                    className="flex items-center gap-3 px-4 py-2.5 text-sm text-gray-800 bg-white"
                  >
                    <span className="w-6 h-6 rounded-full bg-orange-50 text-[#F59403] text-xs font-semibold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <span className="font-medium truncate">{student.name}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={modalOpen}
        onCancel={() => {
          setModalOpen(false);
          setPlayUrl("");
        }}
        footer={null}
        width={1280}
        centered
        destroyOnClose
        title={
          activeItem ? (
            <div>
              <div className="text-base font-bold text-gray-900">{activeItem.title}</div>
              <div className="text-xs font-normal text-gray-500 flex flex-wrap items-center gap-2 mt-0.5">
                <span>
                  {activeItem.course_name} — {activeItem.subject_name}
                </span>
                {activeItem.topic_name && (
                  <span>
                    · {activeItem.topic_name}
                    {activeItem.subtopic_name ? ` / ${activeItem.subtopic_name}` : ""}
                  </span>
                )}
                {activeItem.faculty_name && <span>· {activeItem.faculty_name}</span>}
                {activeItem.start_at && (
                  <span>· {dayjs(activeItem.start_at).format("DD MMM YYYY, hh:mm A")}</span>
                )}
              </div>
            </div>
          ) : null
        }
      >
        {activeItem && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2">
            <div className="lg:col-span-7">
              {loadingVideo ? (
                <div className="aspect-video rounded-xl bg-gray-900 flex items-center justify-center">
                  <Spin />
                </div>
              ) : playUrl ? (
                <WatermarkedVideoPlayer
                  src={playUrl}
                  subtitleText={transcriptRaw}
                  viewerLabel={viewerName}
                  showViewerMark={!viewerIsAdmin}
                  isAdmin={viewerIsAdmin}
                  allowDownload={false}
                  className="w-full aspect-video rounded-xl bg-black"
                />
              ) : (
                <div className="aspect-video rounded-xl bg-gray-50 border border-gray-200 flex flex-col items-center justify-center p-6 text-center text-gray-500">
                  <VideoCameraOutlined className="text-3xl text-gray-300 mb-2" />
                  <div className="text-sm font-medium">{videoError || "Video not available"}</div>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 border border-gray-200 rounded-xl p-3 bg-gray-50/40 flex flex-col h-[540px] overflow-hidden">
              <Tabs
                activeKey={viewerTab}
                onChange={setViewerTab}
                size="small"
                className="flex-1 flex flex-col min-h-0"
                items={[
                  {
                    key: "summary",
                    label: (
                      <span className="font-medium">
                        <RobotOutlined className="mr-1.5" />
                        AI Summary
                      </span>
                    ),
                    children: (
                      <div className="h-[460px] overflow-y-auto pr-2">
                        {activeItem.ai_summary?.summary_text ? (
                          <FormattedSummary text={activeItem.ai_summary.summary_text} />
                        ) : (
                          <div className="py-10 text-center text-xs text-gray-500">
                            {activeItem.ai_summary?.status
                              ? `AI Summary is not available for display (Status: ${activeItem.ai_summary.status}).`
                              : "No AI summary generated for this session."}
                          </div>
                        )}
                      </div>
                    ),
                  },
                  {
                    key: "transcript",
                    label: (
                      <span className="font-medium">
                        <FileTextOutlined className="mr-1.5" />
                        Speech-to-Text
                      </span>
                    ),
                    children: (
                      <div className="h-[460px] overflow-y-auto pr-2 space-y-2.5">
                        <Input
                          size="small"
                          placeholder="Search in transcript..."
                          prefix={<SearchOutlined className="text-gray-400 text-xs" />}
                          value={transcriptSearch}
                          onChange={(e) => setTranscriptSearch(e.target.value)}
                          allowClear
                        />
                        {loadingTranscript ? (
                          <div className="py-10 flex justify-center">
                            <Spin />
                          </div>
                        ) : transcriptError ? (
                          <div className="py-8 text-center text-xs text-gray-500">
                            {transcriptError}
                          </div>
                        ) : parsedCues.length === 0 ? (
                          <div className="py-8 text-center text-xs text-gray-500">
                            No transcript lines found.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {parsedCues.map((cue, idx) => (
                              <div
                                key={idx}
                                className="bg-white border border-gray-100 rounded-lg p-2.5 text-xs"
                              >
                                <div className="text-gray-700 leading-relaxed">{cue.text}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

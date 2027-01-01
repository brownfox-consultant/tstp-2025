"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Dropdown,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Skeleton,
  Switch,
  Table,
  Tag,
  Tooltip,
  Upload,
  message,
} from "antd";
import {
  BellOutlined,
  BookOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeOutlined,
  HistoryOutlined,
  InfoCircleOutlined,
  MoreOutlined,
  PaperClipOutlined,
  PlusOutlined,
  SearchOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  HOMEWORK_ATTACHMENT_FILE_URL,
  HOMEWORK_SUBMISSION_FILE_URL,
} from "@/app/constants/apiConstants";
import {
  changeHomeworkStatus,
  deleteHomework,
  duplicateHomework,
  getHomeworkDetail,
  getHomeworkList,
  getHomeworkMeta,
  gradeHomeworkSubmission,
  requestHomeworkResubmission,
  sendHomeworkReminder,
} from "@/app/services/homeworkService";
import HomeworkAssignModal from "./HomeworkAssignModal";
import {
  HOMEWORK_STATUS_META,
  SUBMISSION_STATUS_META,
  formatFileSize,
  validateHomeworkFile,
} from "./homeworkUtils";

export default function HomeworkStaffView({ role = "admin", sessionFilterId = null }) {
  const [meta, setMeta] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [courseFilter, setCourseFilter] = useState(undefined);
  const [subjectFilter, setSubjectFilter] = useState(undefined);
  const [facultyFilter, setFacultyFilter] = useState(undefined);

  // Create / Edit modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [editingHomework, setEditingHomework] = useState(null);
  const [copySourceHomework, setCopySourceHomework] = useState(null);

  // Review submissions modal
  const [reviewHw, setReviewHw] = useState(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [subSearch, setSubSearch] = useState("");
  const [subStatusFilter, setSubStatusFilter] = useState("ALL");
  const [selectedReminderStudentIds, setSelectedReminderStudentIds] = useState([]);
  const [reminding, setReminding] = useState(false);

  // Individual submission grading modal
  const [activeSub, setActiveSub] = useState(null);
  const [gradeMarks, setGradeMarks] = useState(null);
  const [criteriaScores, setCriteriaScores] = useState([]);
  const [gradeFeedback, setGradeFeedback] = useState("");
  const [isBestSolution, setIsBestSolution] = useState(false);
  const [correctedFiles, setCorrectedFiles] = useState([]);
  const [gradingAction, setGradingAction] = useState(null); // "grade" | "resubmit" | null

  const loadMeta = useCallback(async () => {
    try {
      const res = await getHomeworkMeta();
      setMeta(res?.data || null);
    } catch {
      // handled gracefully
    }
  }, []);

  const loadHomework = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getHomeworkList({
        search: search.trim() || undefined,
        status: statusFilter !== "ALL" ? statusFilter : undefined,
        course_id: courseFilter || undefined,
        subject_id: subjectFilter || undefined,
        faculty_id: facultyFilter || undefined,
        session_id: sessionFilterId || undefined,
      });
      setItems(res?.data?.results || []);
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load homework.");
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, courseFilter, subjectFilter, facultyFilter, sessionFilterId]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadHomework();
    }, 250);
    return () => clearTimeout(t);
  }, [loadHomework]);

  const openReviewModal = async (hwId) => {
    setReviewLoading(true);
    setSubSearch("");
    setSubStatusFilter("ALL");
    setSelectedReminderStudentIds([]);
    try {
      const res = await getHomeworkDetail(hwId);
      setReviewHw(res?.data || null);
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to load submissions.");
    } finally {
      setReviewLoading(false);
    }
  };

  const openGradeModal = (sub) => {
    setActiveSub(sub);
    setGradeMarks(sub.marks_obtained != null ? Number(sub.marks_obtained) : null);
    setGradeFeedback(sub.evaluation_feedback || "");
    setIsBestSolution(Boolean(sub.is_best_solution));
    setCorrectedFiles([]);
    if (reviewHw?.enable_marking_criteria && reviewHw?.marking_criteria?.length) {
      const existing = sub.criteria_scores || [];
      setCriteriaScores(
        reviewHw.marking_criteria.map((c) => {
          const found = existing.find((e) => e.name === c.name);
          return {
            name: c.name,
            max_marks: Number(c.max_marks || 0),
            marks: found ? Number(found.marks || 0) : 0,
          };
        })
      );
    } else {
      setCriteriaScores([]);
    }
  };

  const handleSaveGrade = async () => {
    if (!activeSub || !reviewHw) return;
    const fd = new FormData();
    fd.append("evaluation_feedback", gradeFeedback);
    fd.append("is_best_solution", String(isBestSolution));
    if (reviewHw.grading_mode === "GRADED") {
      if (reviewHw.enable_marking_criteria && criteriaScores.length > 0) {
        fd.append("criteria_scores", JSON.stringify(criteriaScores));
      } else {
        if (gradeMarks == null) {
          message.error("Please enter marks obtained.");
          return;
        }
        fd.append("marks_obtained", String(gradeMarks));
      }
    }
    correctedFiles.forEach((f) => {
      if (f.originFileObj) fd.append("corrected_files", f.originFileObj);
    });

    setGradingAction("grade");
    try {
      await gradeHomeworkSubmission(activeSub.id, fd);
      message.success("Evaluation saved and student notified.");
      setActiveSub(null);
      await openReviewModal(reviewHw.id);
      loadHomework();
    } catch (err) {
      message.error(err?.response?.data?.detail || "Failed to save grade.");
    } finally {
      setGradingAction(null);
    }
  };

  const handleRequestResubmit = async () => {
    if (!activeSub || !reviewHw) return;
    const fd = new FormData();
    fd.append("evaluation_feedback", gradeFeedback);
    correctedFiles.forEach((f) => {
      if (f.originFileObj) fd.append("corrected_files", f.originFileObj);
    });

    setGradingAction("resubmit");
    try {
      await requestHomeworkResubmission(activeSub.id, fd);
      message.success("Resubmission requested and student notified.");
      setActiveSub(null);
      await openReviewModal(reviewHw.id);
      loadHomework();
    } catch (err) {
      message.error(err?.response?.data?.detail || "Failed to request resubmission.");
    } finally {
      setGradingAction(null);
    }
  };

  const handleStatusChange = async (hw, action) => {
    try {
      await changeHomeworkStatus(hw.id, action);
      message.success(`Homework ${action.toLowerCase()}ed.`);
      loadHomework();
      if (reviewHw?.id === hw.id) openReviewModal(hw.id);
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to update status.");
    }
  };

  const handleDuplicate = async (hw) => {
    try {
      const res = await getHomeworkDetail(hw.id);
      if (res?.data?.id) {
        setEditingHomework(null);
        setCopySourceHomework(res.data);
        setAssignModalOpen(true);
      }
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to load homework to copy.");
    }
  };

  const handleDelete = (hw) => {
    Modal.confirm({
      title: `Delete "${hw.title}"?`,
      content: "This permanently removes this homework and all related student submissions and files.",
      okText: "Delete",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await deleteHomework(hw.id);
          message.success("Homework deleted.");
          if (reviewHw?.id === hw.id) setReviewHw(null);
          loadHomework();
        } catch (err) {
          message.error(err?.response?.data?.detail || "Unable to delete homework.");
        }
      },
    });
  };

  const handleRemind = async (hw, includeParents = false, studentIds = null) => {
    setReminding(true);
    try {
      const res = await sendHomeworkReminder(hw.id, includeParents, studentIds);
      const count = res?.data?.reminded_count || 0;
      if (studentIds?.length) setSelectedReminderStudentIds([]);
      message.success(
        count > 0
          ? `Reminder sent to ${count} pending/overdue student(s).`
          : "No pending or overdue students to remind."
      );
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to send reminder.");
    } finally {
      setReminding(false);
    }
  };

  const columns = [
    {
      title: "Homework",
      key: "title",
      render: (_, r) => (
        <div className="space-y-1 py-0.5">
          <div className="text-[15px] font-semibold text-gray-900">{r.title}</div>
          <div className="text-[13px] text-gray-600">
            {r.course_name} — {r.subject_name}
            {r.topic_name ? ` · ${r.topic_name}` : ""}
          </div>
          {r.session_title && (
            <div className="text-[13px] font-medium text-[#0071BC]">
              Linked Session: {r.session_title}
            </div>
          )}
        </div>
      ),
    },
    ...(role === "admin"
      ? [
          {
            title: "Faculty",
            dataIndex: "faculty_name",
            key: "faculty_name",
            width: 155,
            render: (v) => <span className="text-sm text-gray-800">{v}</span>,
          },
        ]
      : []),
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 150,
      render: (val) => {
        const metaObj = HOMEWORK_STATUS_META[val] || { label: val, color: "default" };
        return <Tag color={metaObj.color} className="m-0 text-xs px-2 py-0.5">{metaObj.label}</Tag>;
      },
    },
    {
      title: "Due Date",
      dataIndex: "due_at",
      key: "due_at",
      width: 175,
      render: (v) =>
        v ? (
          <span className="text-[13px] text-gray-800">{dayjs(v).format("MMM D, YYYY h:mm A")}</span>
        ) : (
          <span className="text-[13px] text-gray-500">No deadline</span>
        ),
    },
    {
      title: "Submissions",
      key: "stats",
      width: 225,
      render: (_, r) => {
        const s = r.stats || {};
        return (
          <div className="text-[13px] space-y-1">
            <div className="font-semibold text-gray-800">
              {s.submitted + s.graded} / {s.total} turned in · {s.graded} graded
            </div>
            <div className="flex flex-wrap gap-1">
              {s.pending > 0 && <Tag color="blue" className="m-0 text-xs">Pending {s.pending}</Tag>}
              {s.overdue > 0 && <Tag color="red" className="m-0 text-xs">Overdue {s.overdue}</Tag>}
              {s.late_submitted > 0 && (
                <Tag color="orange" className="m-0 text-xs">Late {s.late_submitted}</Tag>
              )}
              {s.resubmit_requested > 0 && (
                <Tag color="magenta" className="m-0 text-xs">Resubmit {s.resubmit_requested}</Tag>
              )}
            </div>
          </div>
        );
      },
    },
    {
      title: "Action",
      key: "action",
      width: 150,
      align: "right",
      render: (_, r) => {
        const menuItems = [
          {
            key: "edit",
            label: "Edit",
            icon: <EditOutlined />,
            onClick: () => {
              getHomeworkDetail(r.id)
                .then((res) => {
                  setEditingHomework(res.data);
                  setAssignModalOpen(true);
                })
                .catch(() => message.error("Unable to open homework."));
            },
          },
          {
            key: "duplicate",
            label: "Duplicate",
            icon: <CopyOutlined />,
            onClick: () => handleDuplicate(r),
          },
          ...(r.status === "DRAFT"
            ? [{ key: "publish", label: "Publish", onClick: () => handleStatusChange(r, "PUBLISH") }]
            : []),
          ...(r.status === "PUBLISHED"
            ? [
                {
                  key: "remind",
                  label: "Send Reminder",
                  icon: <BellOutlined />,
                  onClick: () => handleRemind(r, false),
                },
                { key: "close", label: "Close Submissions", onClick: () => handleStatusChange(r, "CLOSE") },
              ]
            : []),
          ...(r.status === "CLOSED"
            ? [
                { key: "reopen", label: "Reopen", onClick: () => handleStatusChange(r, "REOPEN") },
                { key: "archive", label: "Archive", onClick: () => handleStatusChange(r, "ARCHIVE") },
              ]
            : []),
          { type: "divider" },
          {
            key: "delete",
            label: "Delete",
            icon: <DeleteOutlined />,
            danger: true,
            onClick: () => handleDelete(r),
          },
        ];

        return (
          <div className="flex items-center justify-end gap-1.5">
            <Tooltip title="View & Grade Submissions">
              <Button
                size="small"
                icon={<EyeOutlined />}
                onClick={() => openReviewModal(r.id)}
              >
                Review
              </Button>
            </Tooltip>
            <Dropdown menu={{ items: menuItems }} trigger={["click"]}>
              <Button size="small" icon={<MoreOutlined />} />
            </Dropdown>
          </div>
        );
      },
    },
  ];

  const filteredSubs = (reviewHw?.submissions || []).filter((s) => {
    const matchText =
      !subSearch.trim() ||
      (s.student_name || "").toLowerCase().includes(subSearch.toLowerCase()) ||
      (s.student_email || "").toLowerCase().includes(subSearch.toLowerCase());
    const matchStatus =
      subStatusFilter === "ALL" ||
      (subStatusFilter === "OVERDUE"
        ? s.display_status === "OVERDUE"
        : subStatusFilter === "PENDING"
          ? s.display_status === "PENDING"
          : s.status === subStatusFilter);
    return matchText && matchStatus;
  });

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 m-0 flex items-center gap-2">
            <BookOutlined className="text-[#f59403]" />
            <span>Homework</span>
          </h1>
          <p className="text-sm text-gray-600 mt-1 mb-0">
            {role === "admin"
              ? "Manage homework across all courses, track submissions, and review evaluations."
              : "Assign homework, review student uploads, return feedback, and send reminders."}
          </p>
        </div>

        <Button
          type="primary"
          size="large"
          icon={<PlusOutlined />}
          className="bg-[#f59403] hover:bg-[#e08500] border-none"
          onClick={() => {
            setEditingHomework(null);
            setAssignModalOpen(true);
          }}
        >
          Assign Homework
        </Button>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center gap-2.5 flex-nowrap overflow-x-auto pb-0.5">
          <Input
            allowClear
            prefix={<SearchOutlined className="text-gray-500" />}
            placeholder="Search homework..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="!w-full md:!w-60 shrink-0"
          />
          <Select
            value={statusFilter}
            onChange={setStatusFilter}
            className="!w-full md:!w-40 shrink-0"
            options={[
              { label: "All Statuses", value: "ALL" },
              { label: "Draft", value: "DRAFT" },
              { label: "Published (Open)", value: "PUBLISHED" },
              { label: "Closed", value: "CLOSED" },
              { label: "Archived", value: "ARCHIVED" },
            ]}
          />
          <Select
            allowClear
            placeholder="Filter by Course"
            value={courseFilter}
            onChange={(val) => {
              setCourseFilter(val);
              setSubjectFilter(undefined);
            }}
            className="!w-full md:!w-44 shrink-0"
            showSearch
            optionFilterProp="label"
            options={Array.from(
              new Map(
                (meta?.course_subjects || []).map((cs) => [
                  cs.course_id,
                  { label: cs.course_name, value: cs.course_id },
                ])
              ).values()
            )}
          />
          <Select
            allowClear
            placeholder="Filter by Subject"
            value={subjectFilter}
            onChange={setSubjectFilter}
            className="!w-full md:!w-44 shrink-0"
            showSearch
            optionFilterProp="label"
            options={Array.from(
              new Map(
                (meta?.course_subjects || [])
                  .filter((cs) => !courseFilter || cs.course_id === courseFilter)
                  .map((cs) => [
                    cs.subject_id,
                    { label: cs.subject_name, value: cs.subject_id },
                  ])
              ).values()
            )}
          />
          {role === "admin" && (
            <Select
              allowClear
              placeholder="Filter by Faculty"
              value={facultyFilter}
              onChange={setFacultyFilter}
              className="!w-full md:!w-44 shrink-0"
              showSearch
              optionFilterProp="label"
              options={(meta?.faculties || []).map((f) => ({
                label: f.name,
                value: f.id,
              }))}
            />
          )}
        </div>

        {error ? (
          <Alert type="error" showIcon message={error} />
        ) : loading && items.length === 0 ? (
          <Skeleton active paragraph={{ rows: 5 }} />
        ) : (
          <Table
            rowKey="id"
            columns={columns}
            dataSource={items}
            loading={loading}
            size="small"
            scroll={{ x: 860 }}
            pagination={{ pageSize: 10, showSizeChanger: false }}
            locale={{ emptyText: <Empty description="No homework assigned yet." /> }}
          />
        )}
      </div>

      {/* Create / Edit Modal */}
      <HomeworkAssignModal
        open={assignModalOpen}
        onClose={() => {
          setAssignModalOpen(false);
          setEditingHomework(null);
          setCopySourceHomework(null);
        }}
        onSaved={() => {
          loadHomework();
          if (reviewHw?.id) openReviewModal(reviewHw.id);
        }}
        meta={meta}
        role={role}
        editingHomework={editingHomework}
        copyFromHomework={copySourceHomework}
      />

      {/* Submissions Review Modal */}
      <Modal
        open={Boolean(reviewHw) || reviewLoading}
        onCancel={() => setReviewHw(null)}
        footer={null}
        width={900}
        centered
        destroyOnClose
        title={
          reviewHw ? (
            <div className="flex flex-wrap items-center gap-2 pr-6">
              <span className="font-semibold text-gray-900">{reviewHw.title}</span>
              <Tag color={HOMEWORK_STATUS_META[reviewHw.status]?.color || "default"} className="m-0">
                {HOMEWORK_STATUS_META[reviewHw.status]?.label || reviewHw.status}
              </Tag>
            </div>
          ) : (
            "Loading Homework..."
          )
        }
      >
        {reviewLoading && !reviewHw ? (
          <Skeleton active paragraph={{ rows: 6 }} />
        ) : reviewHw ? (
          <div className="space-y-4">
            <div className="text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-1.5">
              <div>
                <strong>{reviewHw.course_name}</strong> — {reviewHw.subject_name}
                {reviewHw.topic_name ? ` · ${reviewHw.topic_name}` : ""}
                {reviewHw.due_at ? ` · Due: ${dayjs(reviewHw.due_at).format("MMM D, YYYY h:mm A")}` : ""}
                {reviewHw.grading_mode === "GRADED" && reviewHw.max_marks != null
                  ? ` · Max Marks: ${reviewHw.max_marks}`
                  : " · Ungraded"}
              </div>
              {reviewHw.description && <p className="m-0 text-gray-700">{reviewHw.description}</p>}
              {reviewHw.attachments?.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {reviewHw.attachments.map((att) => (
                    <a
                      key={att.id}
                      href={HOMEWORK_ATTACHMENT_FILE_URL(att.id, true)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs bg-white border border-gray-200 rounded-md px-2 py-1 text-[#0071BC] hover:bg-blue-50"
                    >
                      <PaperClipOutlined />
                      {att.original_filename} ({formatFileSize(att.file_size)})
                    </a>
                  ))}
                </div>
              )}
            </div>

            {/* Summary cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {[
                { label: "Total Assigned", value: reviewHw.stats?.total || 0, cls: "bg-gray-50 text-gray-900" },
                { label: "Submitted", value: reviewHw.stats?.submitted || 0, cls: "bg-cyan-50 text-cyan-800" },
                { label: "Pending", value: reviewHw.stats?.pending || 0, cls: "bg-blue-50 text-blue-800" },
                { label: "Overdue", value: reviewHw.stats?.overdue || 0, cls: "bg-red-50 text-red-800" },
                { label: "Graded", value: reviewHw.stats?.graded || 0, cls: "bg-emerald-50 text-emerald-800" },
              ].map((card) => (
                <div key={card.label} className={`rounded-lg border border-gray-200 p-2.5 text-center ${card.cls}`}>
                  <div className="text-lg font-bold leading-none">{card.value}</div>
                  <div className="text-[11px] mt-1">{card.label}</div>
                </div>
              ))}
            </div>

            {/* Sub filters + Remind button */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-nowrap">
                <Input
                  allowClear
                  size="small"
                  prefix={<SearchOutlined />}
                  placeholder="Search student..."
                  value={subSearch}
                  onChange={(e) => setSubSearch(e.target.value)}
                  className="!w-52 shrink-0"
                />
                <Select
                  size="small"
                  value={subStatusFilter}
                  onChange={setSubStatusFilter}
                  className="!w-44 shrink-0"
                  options={[
                    { label: "All Students", value: "ALL" },
                    { label: "Pending", value: "PENDING" },
                    { label: "Overdue", value: "OVERDUE" },
                    { label: "Submitted", value: "SUBMITTED" },
                    { label: "Late Submitted", value: "LATE_SUBMITTED" },
                    { label: "Resubmit Requested", value: "RESUBMIT_REQUESTED" },
                    { label: "Graded", value: "GRADED" },
                  ]}
                />
              </div>

              {reviewHw.status === "PUBLISHED" && (
                <div className="inline-flex items-center gap-1.5 shrink-0">
                  <Button
                    size="small"
                    icon={<BellOutlined />}
                    loading={reminding}
                    onClick={() =>
                      handleRemind(
                        reviewHw,
                        false,
                        selectedReminderStudentIds.length > 0
                          ? selectedReminderStudentIds
                          : null
                      )
                    }
                  >
                    {selectedReminderStudentIds.length > 0
                      ? `Send Reminder (${selectedReminderStudentIds.length})`
                      : "Send Reminder"}
                  </Button>
                  <Tooltip
                    placement="topRight"
                    overlayStyle={{ maxWidth: 280 }}
                    title="This reminder is for pending and overdue students (plus resubmission requested). Select checkboxes to remind specific students only, or leave unchecked to remind all eligible students."
                  >
                    <InfoCircleOutlined
                      className="text-sm text-gray-500 cursor-default"
                      aria-label="Send reminder info"
                    />
                  </Tooltip>
                </div>
              )}
            </div>

            <Table
              rowKey="student"
              size="small"
              pagination={{ pageSize: 8, showSizeChanger: false }}
              dataSource={filteredSubs}
              scroll={{ x: 640 }}
              rowSelection={
                reviewHw.status === "PUBLISHED"
                  ? {
                      selectedRowKeys: selectedReminderStudentIds,
                      onChange: (keys) => setSelectedReminderStudentIds(keys),
                      getCheckboxProps: (record) => ({
                        disabled: ![
                          "PENDING",
                          "OVERDUE",
                          "RESUBMIT_REQUESTED",
                        ].includes(record.display_status),
                      }),
                    }
                  : undefined
              }
              columns={[
                {
                  title: "Student",
                  key: "student",
                  render: (_, s) => (
                    <div>
                      <div className="font-medium text-gray-900 text-xs">{s.student_name}</div>
                      <div className="text-[11px] text-gray-500">{s.student_email}</div>
                    </div>
                  ),
                },
                {
                  title: "Status",
                  key: "status",
                  render: (_, s) => {
                    const m = SUBMISSION_STATUS_META[s.display_status] || { label: s.display_status, color: "default" };
                    return (
                      <div className="flex items-center gap-1 flex-wrap">
                        <Tag color={m.color} className="m-0 text-[11px]">{m.label}</Tag>
                        {s.resubmission_count > 0 && s.status !== "RESUBMIT_REQUESTED" && (
                          <Tag color="orange" className="m-0 text-[10px]">
                            {s.resubmission_count > 1 ? `Resubmitted ×${s.resubmission_count}` : "Resubmitted"}
                          </Tag>
                        )}
                        {s.is_best_solution && (
                          <Tag color="gold" className="m-0 text-[10px]">Best Solution</Tag>
                        )}
                      </div>
                    );
                  },
                },
                {
                  title: "Submitted On",
                  dataIndex: "submitted_at",
                  render: (v, s) => {
                    if (!v && !s.resubmitted_at) return "—";
                    return (
                      <div className="flex flex-col leading-tight gap-0.5">
                        {v ? (
                          <span className="text-xs text-gray-800">
                            {dayjs(v).format("MMM D, h:mm A")}
                          </span>
                        ) : null}
                        {s.resubmitted_at ? (
                          <span className="text-[11px] text-amber-700 font-medium">
                            Resubmitted: {dayjs(s.resubmitted_at).format("MMM D, h:mm A")}
                          </span>
                        ) : null}
                      </div>
                    );
                  },
                },
                {
                  title: "Evaluated On",
                  dataIndex: "evaluated_at",
                  render: (v) => (v ? <span className="text-xs">{dayjs(v).format("MMM D, h:mm A")}</span> : "—"),
                },
                {
                  title: "Marks",
                  key: "marks",
                  render: (_, s) =>
                    reviewHw.grading_mode === "UNGRADED"
                      ? s.status === "GRADED"
                        ? <Tag color="green" className="m-0">Complete</Tag>
                        : "—"
                      : s.marks_obtained != null
                        ? <span className="font-semibold text-gray-900">{Number(s.marks_obtained)} / {Number(reviewHw.max_marks || 0)}</span>
                        : "—",
                },
                {
                  title: "Action",
                  key: "action",
                  align: "right",
                  render: (_, s) => (
                    <Button size="small" onClick={() => openGradeModal(s)}>
                      {s.status === "GRADED" ? "Edit Grade" : "Evaluate"}
                    </Button>
                  ),
                },
              ]}
            />
          </div>
        ) : null}
      </Modal>

      {/* Individual Student Evaluation Modal */}
      <Modal
        open={Boolean(activeSub)}
        onCancel={() => {
          if (!gradingAction) setActiveSub(null);
        }}
        title={activeSub ? `Evaluate — ${activeSub.student_name}` : "Evaluate"}
        width={620}
        centered
        destroyOnClose
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              danger
              loading={gradingAction === "resubmit"}
              disabled={gradingAction === "grade"}
              onClick={handleRequestResubmit}
            >
              Request Resubmission
            </Button>
            <div className="flex items-center gap-2">
              <Button disabled={Boolean(gradingAction)} onClick={() => setActiveSub(null)}>
                Cancel
              </Button>
              <Button
                type="primary"
                className="bg-[#f59403] hover:bg-[#e08500] border-none"
                loading={gradingAction === "grade"}
                disabled={gradingAction === "resubmit"}
                onClick={handleSaveGrade}
              >
                Save Grade
              </Button>
            </div>
          </div>
        }
      >
        {activeSub && reviewHw && (
          <div className="space-y-4">
            <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-semibold text-gray-800">Student Submission</span>
                <div className="flex items-center gap-1 flex-wrap">
                  <Tag color={SUBMISSION_STATUS_META[activeSub.display_status]?.color || "default"} className="m-0">
                    {SUBMISSION_STATUS_META[activeSub.display_status]?.label || activeSub.display_status}
                  </Tag>
                  {activeSub.resubmission_count > 0 && activeSub.status !== "RESUBMIT_REQUESTED" && (
                    <Tag color="orange" className="m-0 text-[10px]">
                      {activeSub.resubmission_count > 1
                        ? `Resubmitted ×${activeSub.resubmission_count}`
                        : "Resubmitted"}
                    </Tag>
                  )}
                </div>
              </div>
              {(activeSub.submitted_at || activeSub.resubmitted_at) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-600">
                  {activeSub.submitted_at && (
                    <span>
                      <strong>First Submitted:</strong>{" "}
                      {dayjs(activeSub.submitted_at).format("MMM D, YYYY h:mm A")}
                    </span>
                  )}
                  {activeSub.resubmitted_at && (
                    <span className="text-amber-800">
                      <strong>Last Resubmitted:</strong>{" "}
                      {dayjs(activeSub.resubmitted_at).format("MMM D, YYYY h:mm A")}
                    </span>
                  )}
                </div>
              )}
              {activeSub.student_note ? (
                <p className="text-xs text-gray-700 m-0 whitespace-pre-wrap">{activeSub.student_note}</p>
              ) : (
                <p className="text-xs text-gray-400 m-0">No written note provided.</p>
              )}
              {activeSub.student_files?.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {activeSub.student_files.map((f) => (
                    <a
                      key={f.id}
                      href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs bg-white border border-gray-200 rounded px-2 py-1 text-[#0071BC]"
                    >
                      <DownloadOutlined /> {f.original_filename} ({formatFileSize(f.file_size)})
                    </a>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-gray-400">No files uploaded by student yet.</div>
              )}
            </div>

            {activeSub.history?.length > 0 && (
              <div className="bg-white border border-gray-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-gray-800 inline-flex items-center gap-1.5">
                    <HistoryOutlined className="text-gray-500" />
                    Submission History ({activeSub.history.length})
                  </span>
                </div>
                <div className="max-h-52 overflow-y-auto space-y-2 pr-1">
                  {activeSub.history.map((item) => {
                    const actionMeta = {
                      SUBMITTED: { label: "Submitted", color: "blue", dot: "bg-blue-500" },
                      RESUBMITTED: { label: "Resubmitted", color: "orange", dot: "bg-amber-500" },
                      RESUBMIT_REQUESTED: { label: "Resubmission Requested", color: "gold", dot: "bg-yellow-500" },
                      GRADED: { label: "Graded", color: "green", dot: "bg-emerald-500" },
                    }[item.action] || { label: item.action, color: "default", dot: "bg-gray-400" };
                    return (
                      <div
                        key={item.id}
                        className="relative pl-4 border-l-2 border-gray-200 py-0.5 space-y-1"
                      >
                        <span
                          className={`absolute -left-[5px] top-2 w-2 h-2 rounded-full ${actionMeta.dot}`}
                        />
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Tag color={actionMeta.color} className="m-0 text-[10px] leading-tight px-1.5 py-0">
                              {actionMeta.label}
                            </Tag>
                            {item.is_late && (
                              <Tag color="red" className="m-0 text-[10px] leading-tight px-1.5 py-0">
                                Late
                              </Tag>
                            )}
                            {item.action === "GRADED" && (
                              reviewHw.grading_mode === "UNGRADED" ? (
                                <Tag color="green" className="m-0 text-[10px] leading-tight px-1.5 py-0">
                                  Complete
                                </Tag>
                              ) : item.marks_obtained != null ? (
                                <span className="text-[11px] font-semibold text-emerald-800">
                                  {Number(item.marks_obtained)} / {Number(reviewHw.max_marks || 0)}
                                </span>
                              ) : null
                            )}
                            {item.actor_name && (
                              <span className="text-[11px] text-gray-600">{item.actor_name}</span>
                            )}
                          </div>
                          <span className="text-[11px] text-gray-500 shrink-0">
                            {dayjs(item.created_at).format("MMM D, YYYY h:mm A")}
                          </span>
                        </div>
                        {item.note && (
                          <p className="text-[11px] text-gray-700 m-0 whitespace-pre-wrap">
                            {item.note}
                          </p>
                        )}
                        {item.files_snapshot?.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {item.files_snapshot.map((f) => (
                              <a
                                key={`${item.id}-${f.id}`}
                                href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                                target="_blank"
                                rel="noreferrer"
                                className={`inline-flex items-center gap-1 text-[11px] rounded px-1.5 py-0.5 border ${
                                  f.file_role === "CORRECTED_RETURN"
                                    ? "bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100/60"
                                    : "bg-gray-50 border-gray-200 text-[#0071BC] hover:bg-blue-50"
                                }`}
                              >
                                <DownloadOutlined /> {f.original_filename}
                                {f.file_size ? ` (${formatFileSize(f.file_size)})` : ""}
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {reviewHw.grading_mode === "GRADED" && (
              reviewHw.enable_marking_criteria && criteriaScores.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-gray-800">Marks by Criteria</div>
                  {criteriaScores.map((c, idx) => (
                    <div key={c.name} className="flex items-center justify-between gap-3">
                      <span className="text-xs text-gray-700">
                        {c.name} (max {c.max_marks})
                      </span>
                      <InputNumber
                        min={0}
                        max={c.max_marks}
                        value={c.marks}
                        onChange={(v) =>
                          setCriteriaScores((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, marks: v ?? 0 } : item))
                          )
                        }
                        className="w-28"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <span className="text-xs font-semibold text-gray-800">Marks Obtained</span>
                  <InputNumber
                    min={0}
                    max={reviewHw.max_marks != null ? Number(reviewHw.max_marks) : 10000}
                    value={gradeMarks}
                    onChange={setGradeMarks}
                    className="w-32"
                  />
                  {reviewHw.max_marks != null && (
                    <span className="text-xs text-gray-600">/ {Number(reviewHw.max_marks)}</span>
                  )}
                </div>
              )
            )}

            <div>
              <div className="text-xs font-semibold text-gray-800 mb-1">Evaluation Feedback</div>
              <Input.TextArea
                rows={3}
                value={gradeFeedback}
                onChange={(e) => setGradeFeedback(e.target.value)}
                placeholder="Write constructive feedback for the student & parent..."
              />
            </div>

            <div>
              <div className="text-xs font-semibold text-gray-800 mb-1">
                Upload Corrected / Marked-up File (Optional, Max 25 MB each)
              </div>
              <Upload
                multiple
                fileList={correctedFiles}
                beforeUpload={(file) => {
                  const err = validateHomeworkFile(file);
                  if (err) {
                    message.error(err);
                    return Upload.LIST_IGNORE;
                  }
                  return false;
                }}
                onChange={({ fileList: next }) => setCorrectedFiles(next)}
              >
                <Button size="small" icon={<UploadOutlined />}>Upload corrected file</Button>
              </Upload>
              {activeSub.corrected_files?.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {activeSub.corrected_files.map((f) => (
                    <a
                      key={f.id}
                      href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs bg-emerald-50 border border-emerald-200 rounded px-2 py-1 text-emerald-800"
                    >
                      <DownloadOutlined /> {f.original_filename}
                    </a>
                  ))}
                </div>
              )}
            </div>

            <Checkbox
              checked={isBestSolution}
              onChange={(e) => setIsBestSolution(e.target.checked)}
            >
              <span className="text-xs text-gray-700">
                Mark as Best Solution (highlight as an exemplary submission)
              </span>
            </Checkbox>
          </div>
        )}
      </Modal>
    </div>
  );
}

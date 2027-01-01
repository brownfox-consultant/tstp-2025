"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Empty,
  Input,
  Modal,
  Select,
  Skeleton,
  Table,
  Tag,
  Upload,
  message,
} from "antd";
import {
  BookOutlined,
  DownloadOutlined,
  ExclamationCircleFilled,
  PaperClipOutlined,
  SearchOutlined,
  StarFilled,
  UploadOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  HOMEWORK_ATTACHMENT_FILE_URL,
  HOMEWORK_SUBMISSION_FILE_URL,
} from "@/app/constants/apiConstants";
import {
  getHomeworkList,
  getHomeworkMeta,
  submitHomework,
} from "@/app/services/homeworkService";
import {
  SUBMISSION_STATUS_META,
  formatFileSize,
  validateHomeworkFile,
} from "./homeworkUtils";

export default function HomeworkStudentParentView({ role = "student", sessionFilterId = null }) {
  const isParent = role === "parent";
  const [meta, setMeta] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [courseFilter, setCourseFilter] = useState(undefined);
  const [subjectFilter, setSubjectFilter] = useState(undefined);
  const [childFilter, setChildFilter] = useState(undefined);

  const [activeHw, setActiveHw] = useState(null);
  const [studentNote, setStudentNote] = useState("");
  const [uploadFiles, setUploadFiles] = useState([]);
  const [submitting, setSubmitting] = useState(false);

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
        student_id: isParent && childFilter ? childFilter : undefined,
        session_id: sessionFilterId || undefined,
      });
      setItems(res?.data?.results || []);
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load homework.");
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, courseFilter, subjectFilter, childFilter, isParent, sessionFilterId]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    const t = setTimeout(() => {
      loadHomework();
    }, 250);
    return () => clearTimeout(t);
  }, [loadHomework]);

  const openHomework = (record) => {
    setActiveHw(record);
    setStudentNote(record.submission?.student_note || "");
    setUploadFiles([]);
  };

  const canSubmit = (hw) => {
    if (isParent || !hw) return false;
    if (hw.status !== "PUBLISHED") return false;
    const sub = hw.submission || {};
    if (sub.status === "GRADED") return false;
    if (
      (sub.status === "SUBMITTED" || sub.status === "LATE_SUBMITTED") &&
      !hw.allow_resubmission
    ) {
      return false;
    }
    const isPastDue = hw.due_at && dayjs().isAfter(dayjs(hw.due_at));
    if (isPastDue && !hw.allow_late_submission && sub.status !== "RESUBMIT_REQUESTED") {
      return false;
    }
    return true;
  };

  const handleSubmit = async () => {
    if (!activeHw) return;
    if (
      uploadFiles.length === 0 &&
      !studentNote.trim() &&
      !(activeHw.submission?.student_files?.length > 0)
    ) {
      message.error("Please upload at least one file or add a note before submitting.");
      return;
    }

    const fd = new FormData();
    fd.append("student_note", studentNote.trim());
    uploadFiles.forEach((f) => {
      if (f.originFileObj) fd.append("files", f.originFileObj);
    });

    setSubmitting(true);
    try {
      await submitHomework(activeHw.id, fd);
      message.success("Homework submitted successfully.");
      setActiveHw(null);
      loadHomework();
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to submit homework.");
    } finally {
      setSubmitting(false);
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
            <div className="text-[13px] font-medium text-[#0071BC]">Session: {r.session_title}</div>
          )}
          {r.best_solutions?.length > 0 && (
            <div className="inline-flex items-center gap-1 text-[12px] font-medium text-amber-700 mt-0.5">
              <StarFilled className="text-amber-500 text-[11px]" />
              <span>Sample Best Solution available</span>
            </div>
          )}
        </div>
      ),
    },
    ...(isParent
      ? [
          {
            title: "Student",
            key: "student_name",
            width: 155,
            render: (_, r) => (
              <span className="text-sm font-medium text-gray-800">
                {r.submission?.student_name || "—"}
              </span>
            ),
          },
        ]
      : []),
    {
      title: "Faculty",
      dataIndex: "faculty_name",
      key: "faculty_name",
      width: 155,
      render: (v) => <span className="text-sm text-gray-700">{v}</span>,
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
          <span className="text-[13px] text-gray-400">No deadline</span>
        ),
    },
    {
      title: "Status",
      key: "status",
      width: 165,
      render: (_, r) => {
        const eff = r.submission?.display_status || "PENDING";
        const m = SUBMISSION_STATUS_META[eff] || { label: eff, color: "default" };
        return (
          <div className="flex items-center gap-1 flex-wrap">
            <Tag color={m.color} className="m-0 text-xs px-2 py-0.5">{m.label}</Tag>
            {r.submission?.is_best_solution && (
              <Tag color="gold" className="m-0 text-xs">Best Solution</Tag>
            )}
          </div>
        );
      },
    },
    {
      title: "Marks",
      key: "marks",
      width: 120,
      render: (_, r) =>
        r.grading_mode === "UNGRADED"
          ? r.submission?.status === "GRADED"
            ? <Tag color="green" className="m-0 text-xs">Complete</Tag>
            : "—"
          : r.submission?.marks_obtained != null
            ? (
                <span className="font-semibold text-gray-900 text-sm">
                  {Number(r.submission.marks_obtained)} / {Number(r.max_marks || 0)}
                </span>
              )
            : "—",
    },
    {
      title: "Attachments",
      key: "attachments",
      width: 245,
      render: (_, r) => {
        const atts = r.attachments || [];
        const feedbackFiles = r.submission?.corrected_files || [];
        const isResubmit = r.submission?.status === "RESUBMIT_REQUESTED";
        if (atts.length === 0 && feedbackFiles.length === 0) {
          return <span className="text-[13px] text-gray-400">—</span>;
        }
        return (
          <div className="flex flex-col gap-1">
            {atts.map((att) => (
              <a
                key={`att-${att.id}`}
                href={HOMEWORK_ATTACHMENT_FILE_URL(att.id, true)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[13px] text-[#0071BC] hover:underline max-w-[230px]"
                title={`Download ${att.original_filename}`}
              >
                <PaperClipOutlined className="shrink-0" />
                <span className="truncate">{att.original_filename}</span>
              </a>
            ))}
            {feedbackFiles.length > 0 && (
              <div className="flex flex-col gap-0.5 pt-0.5">
                <span
                  className={`text-[11px] font-semibold leading-tight ${
                    isResubmit ? "text-amber-800" : "text-emerald-700"
                  }`}
                >
                  {isResubmit ? "Corrected file for resubmission" : "Corrected file"}
                </span>
                {feedbackFiles.map((f) => (
                  <a
                    key={`cf-${f.id}`}
                    href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                    target="_blank"
                    rel="noreferrer"
                    className={`inline-flex items-center gap-1 text-[13px] hover:underline max-w-[230px] ${
                      isResubmit ? "text-amber-800" : "text-emerald-800"
                    }`}
                    title={`Download ${f.original_filename}`}
                  >
                    <DownloadOutlined className="shrink-0" />
                    <span className="truncate">{f.original_filename}</span>
                  </a>
                ))}
              </div>
            )}
          </div>
        );
      },
    },
    {
      title: "Action",
      key: "action",
      width: 110,
      align: "right",
      render: (_, r) => (
        <Button
          size="small"
          type={canSubmit(r) && (r.submission?.display_status === "PENDING" || r.submission?.display_status === "OVERDUE" || r.submission?.display_status === "RESUBMIT_REQUESTED") ? "primary" : "default"}
          className={
            canSubmit(r) && (r.submission?.display_status === "PENDING" || r.submission?.display_status === "OVERDUE" || r.submission?.display_status === "RESUBMIT_REQUESTED")
              ? "bg-[#f59403] hover:bg-[#e08500] border-none"
              : ""
          }
          onClick={() => openHomework(r)}
        >
          {canSubmit(r)
            ? r.submission?.submitted_at
              ? "Update"
              : "Submit"
            : "View"}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 m-0 flex items-center gap-2">
          <BookOutlined className="text-[#f59403]" />
          <span>Homework</span>
        </h1>
        <p className="text-sm text-gray-600 mt-1 mb-0">
          {isParent
            ? "Track your child's assigned homework, due dates, submissions, marks, and faculty feedback."
            : "View assigned homework, download instructions, upload your work, and check faculty feedback."}
        </p>
      </div>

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
            className="!w-full md:!w-44 shrink-0"
            options={[
              { label: "All Statuses", value: "ALL" },
              { label: "Pending", value: "PENDING" },
              { label: "Overdue", value: "OVERDUE" },
              { label: "Submitted", value: "SUBMITTED" },
              { label: "Late Submitted", value: "LATE_SUBMITTED" },
              { label: "Resubmit Requested", value: "RESUBMIT_REQUESTED" },
              { label: "Graded", value: "GRADED" },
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
          {isParent && (meta?.children || []).length > 1 && (
            <Select
              allowClear
              placeholder="Filter by Child"
              value={childFilter}
              onChange={setChildFilter}
              className="!w-full md:!w-44 shrink-0"
              options={(meta?.children || []).map((c) => ({
                label: c.name,
                value: c.id,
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
            rowKey={(r) => `${r.id}-${r.submission?.id || 0}`}
            columns={columns}
            dataSource={items}
            loading={loading}
            size="small"
            scroll={{ x: 780 }}
            pagination={{ pageSize: 10, showSizeChanger: false }}
            locale={{ emptyText: <Empty description="No homework assigned yet." /> }}
          />
        )}
      </div>

      {/* Homework Detail & Submit Modal */}
      <Modal
        open={Boolean(activeHw)}
        onCancel={() => setActiveHw(null)}
        width={680}
        centered
        destroyOnClose
        title={
          activeHw && (
            <div className="flex flex-wrap items-center gap-2 pr-6">
              <span className="font-semibold text-gray-900">{activeHw.title}</span>
              <Tag
                color={SUBMISSION_STATUS_META[activeHw.submission?.display_status]?.color || "default"}
                className="m-0"
              >
                {SUBMISSION_STATUS_META[activeHw.submission?.display_status]?.label || "Pending"}
              </Tag>
            </div>
          )
        }
        footer={
          activeHw && canSubmit(activeHw) ? (
            <div className="flex items-center justify-end gap-2">
              <Button onClick={() => setActiveHw(null)}>Cancel</Button>
              <Button
                type="primary"
                className="bg-[#f59403] hover:bg-[#e08500] border-none"
                loading={submitting}
                onClick={handleSubmit}
              >
                {activeHw.submission?.submitted_at ? "Resubmit Homework" : "Submit Homework"}
              </Button>
            </div>
          ) : (
            <Button onClick={() => setActiveHw(null)}>Close</Button>
          )
        }
      >
        {activeHw && (
          <div className="space-y-4">
            <div className="text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg p-3 space-y-1.5">
              <div>
                <strong>{activeHw.course_name}</strong> — {activeHw.subject_name}
                {activeHw.topic_name ? ` · ${activeHw.topic_name}` : ""}
              </div>
              <div>
                <strong>Faculty:</strong> {activeHw.faculty_name}
                {activeHw.due_at ? (
                  <>
                    {" · "}<strong>Due:</strong> {dayjs(activeHw.due_at).format("MMM D, YYYY h:mm A")}
                  </>
                ) : null}
                {activeHw.grading_mode === "GRADED" && activeHw.max_marks != null ? (
                  <>
                    {" · "}<strong>Max Marks:</strong> {Number(activeHw.max_marks)}
                  </>
                ) : (
                  " · Ungraded"
                )}
              </div>
              {activeHw.description && (
                <p className="text-xs text-gray-800 m-0 pt-1 whitespace-pre-wrap">
                  {activeHw.description}
                </p>
              )}
              {activeHw.enable_marking_criteria && activeHw.marking_criteria?.length > 0 && (
                <div className="pt-1">
                  <div className="font-semibold text-gray-800 mb-1">Marking Criteria:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeHw.marking_criteria.map((c) => (
                      <Tag key={c.name} className="m-0 text-[11px]">
                        {c.name}: {c.max_marks} marks
                      </Tag>
                    ))}
                  </div>
                </div>
              )}
              {activeHw.attachments?.length > 0 && (
                <div className="pt-2">
                  <div className="font-semibold text-gray-800 mb-1">Teacher Attachments:</div>
                  <div className="flex flex-wrap gap-2">
                    {activeHw.attachments.map((att) => (
                      <a
                        key={att.id}
                        href={HOMEWORK_ATTACHMENT_FILE_URL(att.id, true)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs bg-white border border-gray-200 rounded px-2 py-1 text-[#0071BC] hover:bg-blue-50"
                      >
                        <PaperClipOutlined /> {att.original_filename} ({formatFileSize(att.file_size)})
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Existing submission & Evaluation */}
            {activeHw.submission?.status === "RESUBMIT_REQUESTED" && (
              <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 flex items-start gap-2">
                <ExclamationCircleFilled className="text-amber-500 text-sm mt-0.5 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-semibold text-amber-900 leading-tight">
                    Resubmission Requested
                  </div>
                  <div className="text-xs text-amber-800 whitespace-pre-wrap leading-snug">
                    {activeHw.submission?.evaluation_feedback || "Please review and upload your updated work."}
                  </div>
                  {activeHw.submission?.corrected_files?.length > 0 && (
                    <div className="pt-1 space-y-1">
                      <div className="text-[11px] font-semibold text-amber-900">
                        Corrected file for resubmission:
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {activeHw.submission.corrected_files.map((f) => (
                          <a
                            key={f.id}
                            href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] bg-white border border-amber-300 rounded px-2 py-0.5 text-amber-900 hover:bg-amber-100/60"
                          >
                            <DownloadOutlined /> {f.original_filename} ({formatFileSize(f.file_size)})
                          </a>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeHw.submission?.status === "GRADED" && (
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-emerald-900">Evaluation</span>
                  {activeHw.grading_mode === "UNGRADED" ? (
                    <Tag color="green" className="m-0">Complete</Tag>
                  ) : (
                    <span className="text-sm font-bold text-emerald-900">
                      {Number(activeHw.submission.marks_obtained || 0)} / {Number(activeHw.max_marks || 0)}
                    </span>
                  )}
                </div>
                {activeHw.submission.criteria_scores?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeHw.submission.criteria_scores.map((cs) => (
                      <Tag key={cs.name} color="green" className="m-0 text-[11px]">
                        {cs.name}: {cs.marks}/{cs.max_marks}
                      </Tag>
                    ))}
                  </div>
                )}
                {activeHw.submission.evaluation_feedback && (
                  <p className="text-xs text-gray-800 m-0 whitespace-pre-wrap">
                    <strong>Feedback:</strong> {activeHw.submission.evaluation_feedback}
                  </p>
                )}
                {activeHw.submission.corrected_files?.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {activeHw.submission.corrected_files.map((f) => (
                      <a
                        key={f.id}
                        href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs bg-white border border-emerald-200 rounded px-2 py-1 text-emerald-800"
                      >
                        <DownloadOutlined /> {f.original_filename} ({formatFileSize(f.file_size)})
                      </a>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Existing student uploaded files */}
            {(activeHw.submission?.student_files?.length > 0 || (isParent && activeHw.submission?.student_note)) && (
              <div className="bg-blue-50/50 border border-blue-100 rounded-lg p-3 space-y-2">
                <div className="text-xs font-semibold text-gray-800">Submitted Work</div>
                {activeHw.submission.student_note && (
                  <p className="text-xs text-gray-700 m-0 whitespace-pre-wrap">
                    {activeHw.submission.student_note}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {(activeHw.submission.student_files || []).map((f) => (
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
              </div>
            )}

            {/* Anonymous Sample Best Solution (Option A: after graded / due date / closed; Option B: anonymous) */}
            {activeHw.best_solutions?.length > 0 && (
              <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-amber-900 inline-flex items-center gap-1.5">
                    <StarFilled className="text-amber-500" />
                    Sample Best Solution
                  </span>
                  <span className="text-[11px] text-amber-800/80">
                    Shared anonymously for reference
                  </span>
                </div>
                {activeHw.best_solutions.map((bs) => (
                  <div
                    key={bs.id}
                    className="space-y-1.5 border-t border-amber-200/70 first:border-t-0 pt-2 first:pt-0"
                  >
                    {activeHw.best_solutions.length > 1 && (
                      <div className="text-[11px] font-semibold text-amber-900">
                        {bs.label}
                      </div>
                    )}
                    {bs.student_note && (
                      <p className="text-xs text-gray-800 m-0 whitespace-pre-wrap">
                        {bs.student_note}
                      </p>
                    )}
                    {bs.student_files?.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {bs.student_files.map((f) => (
                          <a
                            key={f.id}
                            href={HOMEWORK_SUBMISSION_FILE_URL(f.id, true)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs bg-white border border-amber-300 rounded px-2 py-1 text-amber-900 hover:bg-amber-100/60"
                          >
                            <DownloadOutlined /> {f.original_filename} ({formatFileSize(f.file_size)})
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Upload / submit form (Student only) */}
            {canSubmit(activeHw) && (
              <div className="space-y-3 pt-1">
                <div>
                  <div className="text-xs font-semibold text-gray-800 mb-1">
                    Upload Your Work (Max 25 MB per file)
                  </div>
                  <Upload
                    multiple
                    fileList={uploadFiles}
                    beforeUpload={(file) => {
                      const err = validateHomeworkFile(file);
                      if (err) {
                        message.error(err);
                        return Upload.LIST_IGNORE;
                      }
                      return false;
                    }}
                    onChange={({ fileList: next }) => setUploadFiles(next)}
                  >
                    <Button icon={<UploadOutlined />}>Upload files (Max 25 MB each)</Button>
                  </Upload>
                </div>

                <div>
                  <div className="text-xs font-semibold text-gray-800 mb-1">
                    Note / Written Answer
                  </div>
                  <Input.TextArea
                    rows={3}
                    value={studentNote}
                    onChange={(e) => setStudentNote(e.target.value)}
                    placeholder="Add a note or short answer for your faculty..."
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Switch,
  Tag,
  Upload,
  message,
} from "antd";
import {
  DeleteOutlined,
  PlusOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  createHomework,
  deleteHomeworkAttachment,
  updateHomework,
} from "@/app/services/homeworkService";
import { formatFileSize, validateHomeworkFile } from "./homeworkUtils";

export default function HomeworkAssignModal({
  open,
  onClose,
  onSaved,
  meta,
  role = "faculty",
  editingHomework = null,
  copyFromHomework = null,
  presetSession = null,
}) {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [fileList, setFileList] = useState([]);
  const [existingAttachments, setExistingAttachments] = useState([]);
  const [enableCriteria, setEnableCriteria] = useState(false);
  const [criteria, setCriteria] = useState([{ name: "Concept Clarity", max_marks: 10 }]);

  // Separation between Regular and Session-Linked homework
  const [homeworkMode, setHomeworkMode] = useState("REGULAR"); // "REGULAR" | "SESSION"
  const [sessionTypeFilter, setSessionTypeFilter] = useState("ONE_TO_ONE"); // "ONE_TO_ONE" | "GROUP"

  const selectedCourseId = Form.useWatch("course_id", form);
  const selectedSubjectId = Form.useWatch("subject_id", form);
  const selectedTopicId = Form.useWatch("topic", form);
  const selectedAudience = Form.useWatch("audience_type", form);
  const selectedSessionId = Form.useWatch("session", form);
  const selectedGradingMode = Form.useWatch("grading_mode", form);
  const selectedStartAt = Form.useWatch("start_at", form);

  const isEdit = Boolean(editingHomework);
  const isCopy = Boolean(!isEdit && copyFromHomework);
  const isSessionMode = homeworkMode === "SESSION";
  const isSessionLinked = isSessionMode && Boolean(selectedSessionId);

  // Selected session metadata object
  const selectedSessionObj = useMemo(() => {
    if (!selectedSessionId) return null;
    return (meta?.sessions || []).find((s) => s.id === selectedSessionId) || null;
  }, [meta?.sessions, selectedSessionId]);

  // Derive matching CourseSubjects entry from Course + Subject
  const selectedCsObj = useMemo(() => {
    if (!selectedCourseId || !selectedSubjectId) return null;
    return (
      (meta?.course_subjects || []).find(
        (cs) => cs.course_id === selectedCourseId && cs.subject_id === selectedSubjectId
      ) || null
    );
  }, [meta?.course_subjects, selectedCourseId, selectedSubjectId]);

  const selectedCsId = selectedCsObj?.id || null;

  const courseOptions = useMemo(() => {
    const map = new Map();
    (meta?.course_subjects || []).forEach((cs) => {
      if (!map.has(cs.course_id)) {
        map.set(cs.course_id, { label: cs.course_name, value: cs.course_id });
      }
    });
    return Array.from(map.values());
  }, [meta?.course_subjects]);

  const subjectOptions = useMemo(() => {
    const map = new Map();
    (meta?.course_subjects || [])
      .filter((cs) => !selectedCourseId || cs.course_id === selectedCourseId)
      .forEach((cs) => {
        if (!map.has(cs.subject_id)) {
          map.set(cs.subject_id, { label: cs.subject_name, value: cs.subject_id });
        }
      });
    return Array.from(map.values());
  }, [meta?.course_subjects, selectedCourseId]);

  useEffect(() => {
    if (!open) return;
    setFileList([]);

    const findCs = (csId) => (meta?.course_subjects || []).find((c) => c.id === csId);
    const findSession = (sid) => (meta?.sessions || []).find((s) => s.id === sid);

    if (editingHomework) {
      const cs = findCs(editingHomework.course_subject);
      const existingSession = editingHomework.session ? findSession(editingHomework.session) : null;
      if (editingHomework.session) {
        setHomeworkMode("SESSION");
        setSessionTypeFilter(
          editingHomework.session_type || existingSession?.session_type || "ONE_TO_ONE"
        );
      } else {
        setHomeworkMode("REGULAR");
        setSessionTypeFilter("ONE_TO_ONE");
      }

      setExistingAttachments(editingHomework.attachments || []);
      setEnableCriteria(Boolean(editingHomework.enable_marking_criteria));
      setCriteria(
        editingHomework.marking_criteria?.length
          ? editingHomework.marking_criteria.map((c) => ({
              name: c.name,
              max_marks: Number(c.max_marks || 0),
            }))
          : [{ name: "", max_marks: 0 }]
      );
      form.setFieldsValue({
        title: editingHomework.title,
        description: editingHomework.description || "",
        course_id: cs?.course_id || undefined,
        subject_id: cs?.subject_id || undefined,
        topic: editingHomework.topic || undefined,
        subtopic: editingHomework.subtopic || undefined,
        session: editingHomework.session || undefined,
        faculty: editingHomework.faculty || undefined,
        audience_type: editingHomework.session
          ? "SESSION"
          : editingHomework.audience_type || "SELECTED_STUDENTS",
        student_ids: (editingHomework.submissions || []).map((s) => s.student),
        start_at: editingHomework.start_at ? dayjs(editingHomework.start_at) : null,
        due_at: editingHomework.due_at ? dayjs(editingHomework.due_at) : null,
        allow_late_submission: undefined,
        grading_mode: editingHomework.grading_mode || "GRADED",
        max_marks: editingHomework.max_marks != null ? Number(editingHomework.max_marks) : undefined,
      });
    } else if (copyFromHomework) {
      const cs = findCs(copyFromHomework.course_subject);
      const existingSession = copyFromHomework.session ? findSession(copyFromHomework.session) : null;
      if (copyFromHomework.session) {
        setHomeworkMode("SESSION");
        setSessionTypeFilter(
          copyFromHomework.session_type || existingSession?.session_type || "ONE_TO_ONE"
        );
      } else {
        setHomeworkMode("REGULAR");
        setSessionTypeFilter("ONE_TO_ONE");
      }

      setExistingAttachments(copyFromHomework.attachments || []);
      setEnableCriteria(Boolean(copyFromHomework.enable_marking_criteria));
      setCriteria(
        copyFromHomework.marking_criteria?.length
          ? copyFromHomework.marking_criteria.map((c) => ({
              name: c.name,
              max_marks: Number(c.max_marks || 0),
            }))
          : [{ name: "", max_marks: 0 }]
      );

      // Keep valid future dates from source if available; otherwise default to future dates
      const todayStart = dayjs().startOf("day");
      const srcStart = copyFromHomework.start_at ? dayjs(copyFromHomework.start_at) : null;
      const srcDue = copyFromHomework.due_at ? dayjs(copyFromHomework.due_at) : null;
      const useSrcDates =
        srcStart &&
        srcDue &&
        !srcStart.isBefore(todayStart) &&
        !srcDue.isBefore(todayStart) &&
        srcDue.isAfter(srcStart);

      form.setFieldsValue({
        title: `${copyFromHomework.title} (Copy)`,
        description: copyFromHomework.description || "",
        course_id: cs?.course_id || undefined,
        subject_id: cs?.subject_id || undefined,
        topic: copyFromHomework.topic || undefined,
        subtopic: copyFromHomework.subtopic || undefined,
        session: copyFromHomework.session || undefined,
        faculty: copyFromHomework.faculty || undefined,
        audience_type: copyFromHomework.session
          ? "SESSION"
          : copyFromHomework.audience_type || "SELECTED_STUDENTS",
        student_ids: (copyFromHomework.submissions || []).map((s) => s.student),
        start_at: useSrcDates ? srcStart : dayjs().add(5, "minute").second(0),
        due_at: useSrcDates ? srcDue : dayjs().add(3, "day").hour(23).minute(59).second(0),
        allow_late_submission: undefined,
        grading_mode: copyFromHomework.grading_mode || "GRADED",
        max_marks: copyFromHomework.max_marks != null ? Number(copyFromHomework.max_marks) : undefined,
      });
    } else if (presetSession) {
      const fullSession = findSession(presetSession.id) || presetSession;
      const cs = findCs(fullSession.course_subject_id || fullSession.course_subject);
      setHomeworkMode("SESSION");
      setSessionTypeFilter(fullSession.session_type || "ONE_TO_ONE");
      setExistingAttachments([]);
      setEnableCriteria(false);
      setCriteria([{ name: "", max_marks: 0 }]);
      form.setFieldsValue({
        title: "",
        description: "",
        course_id: cs?.course_id || undefined,
        subject_id: cs?.subject_id || undefined,
        topic: fullSession.topic_id || fullSession.topic || undefined,
        subtopic: fullSession.subtopic_id || fullSession.subtopic || undefined,
        session: fullSession.id,
        faculty: fullSession.faculty_id || fullSession.faculty || undefined,
        audience_type: "SESSION",
        student_ids: fullSession.participant_ids || [],
        start_at: dayjs().add(5, "minute").second(0),
        due_at: dayjs().add(3, "day").hour(23).minute(59).second(0),
        allow_late_submission: true,
        grading_mode: "GRADED",
        max_marks: 20,
      });
    } else {
      setHomeworkMode("REGULAR");
      setSessionTypeFilter("ONE_TO_ONE");
      setExistingAttachments([]);
      setEnableCriteria(false);
      setCriteria([{ name: "", max_marks: 0 }]);
      form.setFieldsValue({
        title: "",
        description: "",
        course_id: undefined,
        subject_id: undefined,
        topic: undefined,
        subtopic: undefined,
        session: undefined,
        faculty: undefined,
        audience_type: "SELECTED_STUDENTS",
        student_ids: [],
        start_at: dayjs().add(5, "minute").second(0),
        due_at: dayjs().add(3, "day").hour(23).minute(59).second(0),
        allow_late_submission: true,
        grading_mode: "GRADED",
        max_marks: 20,
      });
    }
  }, [open, editingHomework, copyFromHomework, presetSession, meta?.course_subjects, meta?.sessions, form]);

  // Filter sessions strictly by selected session type (1 on 1 vs Group)
  const sessionsOptions = useMemo(
    () =>
      (meta?.sessions || [])
        .filter((s) => s.session_type === sessionTypeFilter)
        .map((s) => ({
          label: `${s.title} (${dayjs(s.start_at).format("MMM D, YYYY h:mm A")})`,
          value: s.id,
        })),
    [meta?.sessions, sessionTypeFilter]
  );

  const topicsOptions = useMemo(
    () =>
      (meta?.topics || [])
        .filter((t) => !selectedCsId || t.course_subject_id === selectedCsId)
        .map((t) => ({ label: t.name, value: t.id })),
    [meta?.topics, selectedCsId]
  );

  const subtopicsOptions = useMemo(
    () =>
      (meta?.subtopics || [])
        .filter((st) => !selectedTopicId || st.topic_id === selectedTopicId)
        .map((st) => ({ label: st.name, value: st.id })),
    [meta?.subtopics, selectedTopicId]
  );

  // Student dropdown options:
  // Always include all active students enrolled in the selected Course (plus any session participants)
  // so admins/faculty can add or remove students even in Session-Linked mode.
  const studentOptions = useMemo(() => {
    const allStudents = meta?.students || [];
    const pIds = new Set(selectedSessionObj?.participant_ids || []);
    return allStudents
      .filter(
        (s) =>
          !selectedCourseId ||
          (s.course_ids || []).includes(selectedCourseId) ||
          pIds.has(s.id)
      )
      .map((s) => ({ label: `${s.name} (${s.email})`, value: s.id }));
  }, [meta?.students, selectedSessionObj, selectedCourseId]);

  const handleModeSwitch = (nextMode) => {
    setHomeworkMode(nextMode);
    if (nextMode === "REGULAR") {
      form.setFieldsValue({
        session: undefined,
        course_id: undefined,
        subject_id: undefined,
        topic: undefined,
        subtopic: undefined,
        faculty: undefined,
        audience_type: "SELECTED_STUDENTS",
        student_ids: [],
      });
    } else {
      form.setFieldsValue({
        session: undefined,
        course_id: undefined,
        subject_id: undefined,
        topic: undefined,
        subtopic: undefined,
        faculty: undefined,
        audience_type: "SESSION",
        student_ids: [],
      });
    }
  };

  const handleSessionTypeSwitch = (nextType) => {
    setSessionTypeFilter(nextType);
    form.setFieldsValue({
      session: undefined,
      course_id: undefined,
      subject_id: undefined,
      topic: undefined,
      subtopic: undefined,
      faculty: undefined,
      audience_type: "SESSION",
      student_ids: [],
    });
  };

  const handleSessionChange = (sid) => {
    if (!sid) {
      form.setFieldsValue({
        session: undefined,
        course_id: undefined,
        subject_id: undefined,
        topic: undefined,
        subtopic: undefined,
        faculty: undefined,
        audience_type: "SESSION",
        student_ids: [],
      });
      return;
    }
    const s = (meta?.sessions || []).find((x) => x.id === sid);
    if (!s) return;
    const cs = (meta?.course_subjects || []).find((c) => c.id === s.course_subject_id);
    form.setFieldsValue({
      course_id: cs?.course_id || undefined,
      subject_id: cs?.subject_id || undefined,
      topic: s.topic_id || undefined,
      subtopic: s.subtopic_id || undefined,
      faculty: s.faculty_id || undefined,
      audience_type: "SESSION",
      student_ids: [...(s.participant_ids || [])],
    });
  };

  const handleRemoveExistingAttachment = async (attId) => {
    if (isCopy) {
      // In copy mode, just exclude this attachment from the new homework without deleting the original
      setExistingAttachments((prev) => prev.filter((a) => a.id !== attId));
      return;
    }
    try {
      await deleteHomeworkAttachment(attId);
      setExistingAttachments((prev) => prev.filter((a) => a.id !== attId));
      message.success("Attachment removed.");
    } catch (err) {
      message.error(err?.response?.data?.detail || "Unable to remove attachment.");
    }
  };

  const handleSubmit = async (publishStatus) => {
    let values;
    try {
      values = await form.validateFields();
    } catch {
      return;
    }

    const resolvedCs = (meta?.course_subjects || []).find(
      (cs) => cs.course_id === values.course_id && cs.subject_id === values.subject_id
    );
    if (!resolvedCs) {
      message.error("Please select a valid Course and Subject combination.");
      return;
    }

    if (homeworkMode === "SESSION" && !values.session) {
      message.error("Please select a session or switch to Regular Homework.");
      return;
    }

    if (values.grading_mode === "GRADED" && enableCriteria) {
      const cleaned = criteria.filter((c) => c.name?.trim());
      if (!cleaned.length) {
        message.error("Add at least one marking criterion.");
        return;
      }
      const sum = cleaned.reduce((acc, c) => acc + Number(c.max_marks || 0), 0);
      if (values.max_marks != null && Math.abs(sum - Number(values.max_marks)) > 0.01) {
        message.error(`Criteria marks (${sum}) must equal Maximum Marks (${values.max_marks}).`);
        return;
      }
    }

    // In Session mode when participants were edited in the dropdown, send the exact selected list
    // via SELECTED_STUDENTS while still storing the linked session ID.
    const submitAudience =
      values.audience_type === "SESSION"
        ? "SELECTED_STUDENTS"
        : values.audience_type || "SELECTED_STUDENTS";

    if (submitAudience === "SELECTED_STUDENTS" && (!values.student_ids || values.student_ids.length === 0)) {
      message.error("Select at least one student.");
      return;
    }

    const fd = new FormData();
    fd.append("title", values.title.trim());
    fd.append("description", values.description || "");
    fd.append("course_subject", resolvedCs.id);
    fd.append("audience_type", submitAudience);
    if (!isEdit) {
      fd.append("status", publishStatus);
    }
    if (role === "admin" && values.faculty) fd.append("faculty", values.faculty);
    fd.append("topic", values.topic || "");
    fd.append("subtopic", values.subtopic || "");
    fd.append("session", homeworkMode === "SESSION" && values.session ? values.session : "");
    if (submitAudience !== "COURSE") {
      fd.append("student_ids", JSON.stringify(values.student_ids || []));
    }
    if (values.start_at) fd.append("start_at", values.start_at.toISOString());
    if (values.due_at) fd.append("due_at", values.due_at.toISOString());
    // Allow Late Submissions & Allow Student Resubmission managed by backend defaults (enabled)
    fd.append(
      "allow_late_submission",
      String(isEdit ? Boolean(editingHomework.allow_late_submission ?? true) : true)
    );
    fd.append(
      "allow_resubmission",
      String(isEdit ? Boolean(editingHomework.allow_resubmission ?? true) : true)
    );
    fd.append("grading_mode", values.grading_mode || "GRADED");
    if (values.grading_mode === "GRADED") {
      if (values.max_marks != null) fd.append("max_marks", String(values.max_marks));
      fd.append("enable_marking_criteria", String(enableCriteria));
      if (enableCriteria) {
        fd.append(
          "marking_criteria",
          JSON.stringify(
            criteria
              .filter((c) => c.name?.trim())
              .map((c) => ({ name: c.name.trim(), max_marks: Number(c.max_marks || 0) }))
          )
        );
      }
    }
    if (isCopy) {
      fd.append("copy_from_homework_id", String(copyFromHomework.id));
      fd.append("copy_attachment_ids", JSON.stringify(existingAttachments.map((a) => a.id)));
    }
    fileList.forEach((f) => {
      if (f.originFileObj) fd.append("attachments", f.originFileObj);
    });

    setSubmitting(true);
    try {
      if (isEdit) {
        await updateHomework(editingHomework.id, fd);
        message.success("Homework updated.");
      } else {
        await createHomework(fd);
        message.success(
          publishStatus === "DRAFT"
            ? "Homework saved as draft."
            : "Homework published and assigned students notified."
        );
      }
      onSaved?.();
      onClose?.();
    } catch (err) {
      message.error(err?.response?.data?.detail || "Failed to save homework.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title={isEdit ? "Edit Homework" : isCopy ? "Copy Homework" : "Assign Homework"}
      width={1120}
      style={{ top: 20 }}
      centered
      destroyOnClose
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          {!isEdit && (
            <Button onClick={() => handleSubmit("DRAFT")} loading={submitting}>
              Save as Draft
            </Button>
          )}
          <Button
            type="primary"
            className="bg-[#f59403] hover:bg-[#e08500] border-none"
            loading={submitting}
            onClick={() => handleSubmit(isEdit ? editingHomework.status : "PUBLISHED")}
          >
            {isEdit ? "Save Changes" : "Publish Homework"}
          </Button>
        </div>
      }
    >
      <Form
        form={form}
        layout="vertical"
        className="mt-1 [&_.ant-form-item]:!mb-2.5 [&_.ant-form-item-label]:!pb-1 [&_.ant-form-item-label>label]:!text-xs [&_.ant-form-item-label>label]:!font-medium"
      >
        {/* Row 1: Title + Instructions */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-x-4 items-start">
          <Form.Item
            name="title"
            label="Homework Title"
            rules={[{ required: true, message: "Please enter a homework title." }]}
            className="lg:col-span-2"
          >
            <Input placeholder="e.g., Linear Equations Worksheet" maxLength={255} />
          </Form.Item>

          <Form.Item
            name="description"
            label="Instructions"
            className="lg:col-span-2"
          >
            <Input.TextArea
              autoSize={{ minRows: 1, maxRows: 3 }}
              placeholder="Explain clearly what students should complete and upload..."
            />
          </Form.Item>
        </div>

        {/* Row 2: Compact Homework Type + Session Type + Linked Session (pixel-centered via noStyle) */}
        <div className="mb-2.5 px-3 py-2 rounded-lg border border-gray-200 bg-gray-50/80 flex flex-wrap lg:flex-nowrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs font-semibold text-gray-800 whitespace-nowrap leading-none">
              Homework Type:
            </span>
            <Radio.Group
              value={homeworkMode}
              onChange={(e) => handleModeSwitch(e.target.value)}
              optionType="button"
              buttonStyle="solid"
              size="small"
              className="flex items-center"
              options={[
                { label: "Regular", value: "REGULAR" },
                { label: "Session-Linked", value: "SESSION" },
              ]}
            />
          </div>

          {homeworkMode === "SESSION" && (
            <>
              <div className="hidden lg:block h-5 w-px bg-gray-200 shrink-0" />
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-medium text-gray-700 whitespace-nowrap leading-none">
                  Session:
                </span>
                <Radio.Group
                  value={sessionTypeFilter}
                  onChange={(e) => handleSessionTypeSwitch(e.target.value)}
                  className="flex items-center gap-3 whitespace-nowrap [&_.ant-radio-wrapper]:!mr-0 [&_.ant-radio-wrapper]:!inline-flex [&_.ant-radio-wrapper]:!items-center [&_.ant-radio-wrapper]:!leading-none"
                >
                  <Radio value="ONE_TO_ONE">1 on 1</Radio>
                  <Radio value="GROUP">Group</Radio>
                </Radio.Group>
              </div>

              <div className="flex-1 min-w-[240px] max-w-[380px] flex items-center">
                <Form.Item name="session" noStyle>
                  <Select
                    allowClear
                    size="small"
                    showSearch
                    optionFilterProp="label"
                    className="w-full"
                    placeholder={
                      sessionsOptions.length > 0
                        ? `Select ${sessionTypeFilter === "ONE_TO_ONE" ? "1 on 1" : "Group"} session`
                        : `No ${sessionTypeFilter === "ONE_TO_ONE" ? "1 on 1" : "Group"} sessions available`
                    }
                    options={sessionsOptions}
                    onChange={handleSessionChange}
                  />
                </Form.Item>
              </div>

              {selectedSessionObj && (
                <Tag
                  color="blue"
                  className="!m-0 text-[11px] leading-none px-2 py-1 shrink-0 inline-flex items-center"
                >
                  Auto-filled
                </Tag>
              )}
            </>
          )}
        </div>

        {/* Row 3: Course, Subject, Topic, Subtopic */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 items-start">
          <Form.Item
            name="course_id"
            label="Course"
            rules={[{ required: true, message: "Select a course." }]}
          >
            <Select
              disabled={isSessionLinked}
              placeholder="Select course"
              showSearch
              optionFilterProp="label"
              options={courseOptions}
              onChange={() => {
                form.setFieldsValue({
                  subject_id: undefined,
                  topic: undefined,
                  subtopic: undefined,
                  student_ids: [],
                });
              }}
            />
          </Form.Item>

          <Form.Item
            name="subject_id"
            label="Subject"
            rules={[{ required: true, message: "Select a subject." }]}
          >
            <Select
              disabled={isSessionLinked}
              placeholder="Select subject"
              showSearch
              optionFilterProp="label"
              options={subjectOptions}
              onChange={() => {
                form.setFieldsValue({
                  topic: undefined,
                  subtopic: undefined,
                });
              }}
            />
          </Form.Item>

          <Form.Item name="topic" label="Topic">
            <Select
              allowClear
              disabled={isSessionLinked && Boolean(selectedSessionObj?.topic_id)}
              showSearch
              optionFilterProp="label"
              placeholder="Select topic"
              options={topicsOptions}
              onChange={() => form.setFieldValue("subtopic", undefined)}
            />
          </Form.Item>

          <Form.Item name="subtopic" label="Subtopic">
            <Select
              allowClear
              disabled={isSessionLinked && Boolean(selectedSessionObj?.subtopic_id)}
              showSearch
              optionFilterProp="label"
              placeholder="Select subtopic"
              options={subtopicsOptions}
            />
          </Form.Item>
        </div>

        {/* Row 4: Faculty (Admin) + Start + Due */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 items-start">
          {role === "admin" && (
            <Form.Item name="faculty" label="Assigning Faculty" className="lg:col-span-2">
              <Select
                allowClear
                disabled={isSessionLinked}
                showSearch
                optionFilterProp="label"
                placeholder="Defaults to you"
                options={(meta?.faculties || []).map((f) => ({
                  label: `${f.name} (${f.email})`,
                  value: f.id,
                }))}
              />
            </Form.Item>
          )}

          <Form.Item
            name="start_at"
            label="Start Date & Time"
            rules={[{ required: true, message: "Select a start date & time." }]}
            className={role === "admin" ? "" : "lg:col-span-2"}
          >
            <DatePicker
              showTime={{ format: "h:mm A", hideDisabledOptions: true }}
              format="MMM D, YYYY h:mm A"
              className="w-full"
              disabledDate={(current) =>
                !isEdit && current && current.isBefore(dayjs().startOf("day"))
              }
              disabledTime={(current) => {
                if (isEdit || !current) return {};
                const now = dayjs();
                if (!current.isSame(now, "day")) return {};
                return {
                  disabledHours: () =>
                    Array.from({ length: now.hour() }, (_, i) => i),
                  disabledMinutes: (selectedHour) =>
                    selectedHour === now.hour()
                      ? Array.from({ length: now.minute() }, (_, i) => i)
                      : [],
                };
              }}
              onChange={() => {
                if (form.getFieldValue("due_at")) {
                  form.validateFields(["due_at"]).catch(() => {});
                }
              }}
            />
          </Form.Item>

          <Form.Item
            name="due_at"
            label="Due Date & Time"
            dependencies={["start_at"]}
            rules={[
              { required: true, message: "Select a due date & time." },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value) return Promise.resolve();
                  if (!isEdit && value.isBefore(dayjs().startOf("day"))) {
                    return Promise.reject(new Error("Due date cannot be in the past."));
                  }
                  const startVal = getFieldValue("start_at");
                  if (startVal && !value.isAfter(startVal)) {
                    return Promise.reject(
                      new Error("Due date & time must be after Start date & time.")
                    );
                  }
                  return Promise.resolve();
                },
              }),
            ]}
            className={role === "admin" ? "" : "lg:col-span-2"}
          >
            <DatePicker
              showTime={{ format: "h:mm A", hideDisabledOptions: true }}
              format="MMM D, YYYY h:mm A"
              className="w-full"
              disabledDate={(current) => {
                if (!current || isEdit) return false;
                const todayStart = dayjs().startOf("day");
                const minDay =
                  selectedStartAt && selectedStartAt.isAfter(todayStart)
                    ? selectedStartAt.startOf("day")
                    : todayStart;
                return current.isBefore(minDay);
              }}
              disabledTime={(current) => {
                if (isEdit || !current) return {};
                const now = dayjs();
                const refTime =
                  selectedStartAt && selectedStartAt.isAfter(now) ? selectedStartAt : now;
                if (!current.isSame(refTime, "day")) return {};
                return {
                  disabledHours: () =>
                    Array.from({ length: refTime.hour() }, (_, i) => i),
                  disabledMinutes: (selectedHour) =>
                    selectedHour === refTime.hour()
                      ? Array.from({ length: refTime.minute() + 1 }, (_, i) => i)
                      : [],
                };
              }}
            />
          </Form.Item>
        </div>

        {/* Row 5: Assign To + Select Students (same structure in Add & Edit) */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-x-4 items-start">
          <Form.Item name="audience_type" label="Assign To" className="lg:col-span-2">
            <Radio.Group
              className="flex flex-wrap items-center gap-x-4 gap-y-1 min-h-[32px]"
              onChange={(e) => {
                const val = e.target.value;
                if (val === "SESSION" && selectedSessionObj) {
                  form.setFieldValue("student_ids", [...(selectedSessionObj.participant_ids || [])]);
                }
              }}
            >
              <Radio value="SELECTED_STUDENTS" disabled={isSessionMode}>
                Selected Students
              </Radio>
              <Radio value="SESSION" disabled={!isSessionMode}>
                Session Participants
              </Radio>
              <Radio value="COURSE" disabled={isSessionMode}>
                Entire Course
              </Radio>
            </Radio.Group>
          </Form.Item>

          {(selectedAudience === "SELECTED_STUDENTS" || selectedAudience === "SESSION") && (
            <Form.Item
              name="student_ids"
              label={
                selectedAudience === "SESSION"
                  ? "Session Participants (select or remove)"
                  : "Select Students"
              }
              rules={[
                { required: true, message: "Select at least one student." },
              ]}
              className="lg:col-span-2"
            >
              <Select
                mode="multiple"
                showSearch
                optionFilterProp="label"
                placeholder="Choose student(s)"
                options={studentOptions}
              />
            </Form.Item>
          )}
        </div>

        {/* Row 6: Grading Mode + Maximum Marks + Reference Attachments */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 items-start">
          <Form.Item name="grading_mode" label="Grading Mode">
            <Select
              options={[
                { label: "Graded (with Maximum Marks)", value: "GRADED" },
                { label: "Ungraded (Complete / Incomplete)", value: "UNGRADED" },
              ]}
            />
          </Form.Item>

          {selectedGradingMode !== "UNGRADED" && (
            <Form.Item name="max_marks" label="Maximum Marks">
              <InputNumber min={1} max={10000} className="w-full" placeholder="e.g., 20" />
            </Form.Item>
          )}

          <Form.Item
            label="Reference Attachments (Max 25 MB)"
            className={selectedGradingMode === "UNGRADED" ? "sm:col-span-1 lg:col-span-3" : "sm:col-span-2 lg:col-span-2"}
          >
            <Upload
              multiple
              className="w-full [&_.ant-upload]:!w-full"
              fileList={fileList}
              beforeUpload={(file) => {
                const err = validateHomeworkFile(file);
                if (err) {
                  message.error(err);
                  return Upload.LIST_IGNORE;
                }
                return false;
              }}
              onChange={({ fileList: next }) => setFileList(next)}
            >
              <Button icon={<UploadOutlined />} className="w-full">
                Upload files
              </Button>
            </Upload>

            {existingAttachments.length > 0 && (
              <div className="mt-1.5 space-y-1">
                {existingAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between text-xs bg-blue-50/60 border border-blue-100 rounded-md px-2 py-0.5"
                  >
                    <span className="truncate text-gray-800">
                      {att.original_filename} ({formatFileSize(att.file_size)})
                    </span>
                    <Button
                      type="text"
                      danger
                      size="small"
                      icon={<DeleteOutlined />}
                      onClick={() => handleRemoveExistingAttachment(att.id)}
                    />
                  </div>
                ))}
              </div>
            )}
          </Form.Item>
        </div>

        {/* Row 7: Compact Marking Criteria */}
        {selectedGradingMode !== "UNGRADED" && (
          <div className="pt-1 space-y-2">
            <div className="inline-flex flex-wrap items-center gap-2.5">
              <Switch checked={enableCriteria} onChange={setEnableCriteria} size="small" />
              <span className="text-xs font-semibold text-gray-800">
                Enable Marking Criteria
              </span>
              {enableCriteria && (
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() => setCriteria((prev) => [...prev, { name: "", max_marks: 0 }])}
                >
                  Add Criterion
                </Button>
              )}
            </div>
            {enableCriteria && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 pt-0.5">
                {criteria.map((c, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-lg px-2 py-1.5"
                  >
                    <Input
                      size="small"
                      placeholder="Criterion name"
                      value={c.name}
                      onChange={(e) =>
                        setCriteria((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, name: e.target.value } : item
                          )
                        )
                      }
                    />
                    <InputNumber
                      size="small"
                      min={1}
                      placeholder="Max"
                      className="w-20 shrink-0"
                      value={c.max_marks}
                      onChange={(v) =>
                        setCriteria((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, max_marks: v ?? 0 } : item
                          )
                        )
                      }
                    />
                    <Button
                      danger
                      type="text"
                      size="small"
                      icon={<DeleteOutlined />}
                      disabled={criteria.length <= 1}
                      onClick={() => setCriteria((prev) => prev.filter((_, i) => i !== idx))}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Form>
    </Modal>
  );
}

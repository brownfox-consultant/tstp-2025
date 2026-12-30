"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert, Button, Checkbox, Input, InputNumber, Select, Spin, Tag, notification } from "antd";
import {
  CheckCircleOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  InboxOutlined,
  PaperClipOutlined,
  PlusOutlined,
  RobotOutlined,
  SendOutlined,
  StopOutlined,
  UpOutlined,
} from "@ant-design/icons";
import axios from "axios";
import { getSubjectTopics } from "@/app/services/authService";
import { getCoursesInsideAuth } from "@/app/services/courseService";
import { BASE_URL } from "@/app/constants/apiConstants";
import {
  cancelAiQuestionGeneration,
  generateAiQuestionDrafts,
  getAiQuestionGenerationState,
  listAiQuestionGenerationJobs,
  openAiQuestionGenerationJob,
  recoverLatestAiQuestionJob,
  removeAiQuestionGenerationJob,
  subscribeToAiQuestionGeneration,
  updateAiQuestionDrafts,
} from "@/lib/aiQuestionGeneration";

const option = (value, label = value) => ({ value, label });

export default function AiGeneratedQuestions() {
  const generationState = useSyncExternalStore(
    subscribeToAiQuestionGeneration,
    getAiQuestionGenerationState,
    getAiQuestionGenerationState,
  );
  const [courses, setCourses] = useState([]);
  const [topics, setTopics] = useState([]);
  const [course, setCourse] = useState();
  const [subject, setSubject] = useState();
  const [topic, setTopic] = useState();
  const [subTopic, setSubTopic] = useState();
  const [difficulty, setDifficulty] = useState("MODERATE");
  const [subjectId, setSubjectId] = useState(null);
  const [prompt, setPrompt] = useState("");
  const [files, setFiles] = useState([]);
  const [count, setCount] = useState(10);
  const [questions, setQuestions] = useState(generationState.questions);
  const [verified, setVerified] = useState({});
  const [transferring, setTransferring] = useState({});
  const [transferred, setTransferred] = useState({});
  const [loading, setLoading] = useState(true);
  const [savedJobs, setSavedJobs] = useState([]);
  const [historyError, setHistoryError] = useState("");
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [expandedExplanations, setExpandedExplanations] = useState({});
  const [isDragging, setIsDragging] = useState(false);
  const [bulkTransferring, setBulkTransferring] = useState(false);
  const fileInput = useRef(null);
  const generating = generationState.generating;

  useEffect(() => {
    setQuestions(generationState.questions);
    if (generationState.error) setError(generationState.error);
  }, [generationState.questions, generationState.error]);

  useEffect(() => {
    recoverLatestAiQuestionJob();
  }, []);

  useEffect(() => {
    let active = true;
    listAiQuestionGenerationJobs()
      .then((jobs) => {
        if (active) {
          setSavedJobs(jobs);
          setHistoryError("");
        }
      })
      .catch((historyLoadError) => {
        if (active) {
          setHistoryError(
            historyLoadError?.response?.data?.detail
            || historyLoadError.message
            || "Could not load saved generations.",
          );
        }
      });
    return () => { active = false; };
  }, [generating, generationState.jobId]);

  useEffect(() => {
    getCoursesInsideAuth()
      .then((response) => setCourses(response?.data || []))
      .catch(() => setError("Could not load courses. Please try again."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!subjectId) return;
    let active = true;
    getSubjectTopics(subjectId)
      .then((response) => {
        if (active) setTopics(response?.data || []);
      })
      .catch(() => {
        if (active) setError("Could not load topics for this subject.");
      });
    return () => { active = false; };
  }, [subjectId]);

  const selectedCourse = courses.find((item) => item.name === course);
  const subjectOptions = (selectedCourse?.subjects || []).map((item) => option(item.name));
  const selectedTopic = topics.find((item) => item.name === topic);
  const subTopicOptions = (selectedTopic?.subtopics || []).map((item) => option(item.name));
  const difficultyOptions = [
    option("VERY_EASY", "Very Easy"),
    option("EASY", "Easy"),
    option("MODERATE", "Moderate"),
    option("HARD", "Hard"),
    option("VERY_HARD", "Very Hard"),
  ];

  const selectCourse = (value) => {
    setCourse(value); setSubject(undefined); setTopic(undefined); setSubTopic(undefined); setSubjectId(null); setTopics([]);
  };

  const selectSubject = (value) => {
    const selected = selectedCourse?.subjects?.find((item) => item.name === value);
    setSubject(value); setTopic(undefined); setSubTopic(undefined); setSubjectId(selected?.course_subject_id || null); setTopics([]);
  };

  const processFiles = (selected) => {
    if (!selected.length) return;
    const supportedExtensions = /\.(txt|md|markdown|docx|pdf|xlsx|xls|csv)$/i;
    const unsupported = selected.find((file) => !supportedExtensions.test(file.name));
    if (unsupported) {
      setError("Supported files: .txt, .md, .docx, .pdf, .xlsx, .xls, and .csv.");
      return;
    }
    setFiles((current) => [...current, ...selected]);
    setError("");
  };

  const addFiles = async (event) => {
    const selected = Array.from(event.target.files || []);
    event.target.value = "";
    processFiles(selected);
  };

  const handleDrop = async (event) => {
    event.preventDefault();
    setIsDragging(false);
    const dropped = Array.from(event.dataTransfer?.files || []);
    processFiles(dropped);
  };

  const generateQuestions = (event) => {
    event.preventDefault();
    if (!subjectId || !topic) {
      setError("Choose a course, subject, and topic so questions can be transferred to the right place.");
      return;
    }
    if (!prompt.trim() && files.length === 0) {
      setError("Enter a prompt or attach a source file to get started.");
      return;
    }
    setError(""); setQuestions([]); setVerified({}); setTransferred({}); setEditingId(null);
    const formData = new FormData();
    formData.append("course_subject_id", subjectId);
    formData.append("topic", topic);
    formData.append("sub_topic", subTopic || "");
    formData.append("count", count);
    formData.append("prompt", prompt.trim());
    formData.append("filters", JSON.stringify({ difficulty }));
    files.forEach((file) => formData.append("source_files", file));
    const destination = { subjectId, course, subject, topic, subTopic, difficulty };
    formData.append("destination", JSON.stringify(destination));
    generateAiQuestionDrafts(formData, destination);
  };

  const transferQuestion = async (item) => {
    if (!verified[item.id] || transferred[item.id]) return;
    let options;
    if (item.question_type === "MCQ" && item.question_subtype === "FILL_IN_BLANKS") options = item.correct_answers;
    else if (item.question_type === "MCQ") options = (item.options || []).map((description) => ({ description, is_correct: item.correct_answers.includes(description) }));
    else if (item.question_subtype === "RANGE_BASED_ANSWER") options = [{ gte: item.range_min, lte: item.range_max }];
    else options = item.correct_answers;
    const payload = {
      description: item.question, options, question_type: item.question_type, question_subtype: item.question_subtype,
      reading_comprehension_passage: item.passage || null, explanation: item.explanation || "",
      questions_data: [{
        course_subject: item.destination.subjectId,
        topic: item.destination.topic,
        sub_topic: item.destination.subTopic || null,
        difficulty: item.destination.difficulty,
        test_type: "SELF_PRACTICE_TEST",
        is_active: true,
        show_calculator: false,
      }],
    };
    setTransferring((current) => ({ ...current, [item.id]: true }));
    try {
      await axios.post(`${BASE_URL}/api/question/create-multiple/`, payload, {
        withCredentials: true,
        headers: { "X-CSRFToken": window.localStorage.getItem("csrfToken") },
      });
      setTransferred((current) => ({ ...current, [item.id]: true }));
    } catch (err) {
      const duplicate = err?.response?.data?.duplicate_question;
      notification.error({ message: duplicate ? "This question is already in the question bank." : (err?.response?.data?.detail || "Could not transfer this question.") });
    } finally {
      setTransferring((current) => ({ ...current, [item.id]: false }));
    }
  };

  const handleBulkTransfer = async () => {
    const targets = questions.filter((q) => verified[q.id] && !transferred[q.id]);
    if (!targets.length) return;
    setBulkTransferring(true);
    for (const item of targets) {
      await transferQuestion(item);
    }
    setBulkTransferring(false);
  };

  const handleSelectAll = (checked) => {
    const next = { ...verified };
    questions.forEach((q) => {
      if (!transferred[q.id]) next[q.id] = checked;
    });
    setVerified(next);
  };

  const handleDeleteDraft = (id) => {
    const nextQuestions = questions.filter((q) => q.id !== id);
    setQuestions(nextQuestions);
    updateAiQuestionDrafts(nextQuestions);
    setVerified((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  };

  const handleOpenSavedJob = async (jobId) => {
    try {
      await openAiQuestionGenerationJob(jobId);
      setError("");
    } catch (openError) {
      setError(openError?.response?.data?.detail || openError.message || "Could not open this saved generation.");
    }
  };

  const handleRemoveSavedJob = async (jobId) => {
    try {
      await removeAiQuestionGenerationJob(jobId);
      setSavedJobs((current) => current.filter((job) => job.job_id !== jobId));
      if (generationState.jobId === jobId) {
        setQuestions([]);
        updateAiQuestionDrafts([]);
        recoverLatestAiQuestionJob();
      }
    } catch (removeError) {
      notification.error({
        message: removeError?.response?.data?.detail || "Could not remove this saved generation.",
      });
    }
  };

  const updateQuestionText = (id, text) => {
    const nextQuestions = questions.map((q) => (q.id === id ? { ...q, question: text } : q));
    setQuestions(nextQuestions);
    updateAiQuestionDrafts(nextQuestions);
  };

  const selectedCount = questions.filter((q) => verified[q.id] && !transferred[q.id]).length;
  const selectableCount = questions.filter((q) => !transferred[q.id]).length;
  const allSelected = selectableCount > 0 && selectedCount === selectableCount;
  return (
    <main className="w-full space-y-5">
      {/* Compact Top Page Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">AI question studio</h1>
          <p className="mt-1 text-sm text-gray-600">
            Describe what you need, review each draft, then choose which verified questions to add to your bank.
          </p>
        </div>

      </header>

      {/* 2-Column Split Workspace */}
      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Left Panel — Generation Studio (~38%, sticky on desktop) */}
        <aside className="w-full lg:w-[38%] lg:sticky lg:top-4 bg-white rounded-xl border border-gray-200 p-5 shadow-sm space-y-5">
          <form onSubmit={generateQuestions} className="space-y-5">
            {/* Configuration Section (2x2 Grid with explicit labels) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Course</label>
                <Select
                  className="w-full"
                  aria-label="Course"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select course"
                  value={course}
                  options={courses.map((item) => option(item.name))}
                  onChange={selectCourse}
                  loading={loading}
                  disabled={generating}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Subject</label>
                <Select
                  className="w-full"
                  aria-label="Subject"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select subject"
                  value={subject}
                  options={subjectOptions}
                  onChange={selectSubject}
                  disabled={!course || generating}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Topic</label>
                <Select
                  className="w-full"
                  aria-label="Topic"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select topic"
                  value={topic}
                  options={topics.map((item) => option(item.name))}
                  onChange={(value) => { setTopic(value); setSubTopic(undefined); }}
                  disabled={!subject || generating}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Subtopic</label>
                <Select
                  className="w-full"
                  aria-label="Subtopic"
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select subtopic (optional)"
                  value={subTopic}
                  options={subTopicOptions}
                  onChange={setSubTopic}
                  disabled={!topic || subTopicOptions.length === 0 || generating}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Difficulty Level</label>
                <Select
                  className="w-full"
                  aria-label="Difficulty level"
                  value={difficulty}
                  options={difficultyOptions}
                  onChange={setDifficulty}
                  disabled={generating}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">Question Count</label>
                <InputNumber
                  className="w-full"
                  aria-label="Number of questions"
                  value={count}
                  min={1}
                  max={30}
                  precision={0}
                  step={1}
                  onChange={(value) => setCount(value ?? 1)}
                  disabled={generating}
                />
              </div>
            </div>

            {/* Prompt Input Section */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-gray-700">Prompt instructions</label>
                <span className="text-xs text-gray-400">{prompt.length} / 4000</span>
              </div>
              <Input.TextArea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Describe the questions you want… e.g., Create questions about photosynthesis."
                autoSize={{ minRows: 4, maxRows: 8 }}
                maxLength={4000}
                aria-label="Describe the questions to generate"
              />

            </div>

            {/* Source Material Upload */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Source material </label>
              <div
                onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInput.current?.click()}
                className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-3 text-center cursor-pointer transition ${isDragging ? "border-amber-500 bg-amber-50/60" : "border-gray-300 bg-gray-50/50 hover:border-amber-400 hover:bg-amber-50/30"
                  }`}
              >
                <InboxOutlined className="text-xl text-amber-600 mb-1" />
                <p className="text-xs font-medium text-gray-700">
                  Click or drag &amp; drop text, Word (.docx), PDF, Excel, or CSV files
                </p>
                <input ref={fileInput} type="file" accept=".txt,.md,.markdown,.docx,.pdf,.xlsx,.xls,.csv" multiple className="hidden" onChange={addFiles} />
              </div>

              {files.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {files.map((file, index) => (
                    <Tag
                      key={`${file.name}-${index}`}
                      icon={<PaperClipOutlined />}
                      closable
                      onClose={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}
                    >
                      {file.name}
                    </Tag>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[13px] text-gray-400">
                Prompt and extracted file contents are sent to your configured local Ollama model.
              </p>
            </div>

            {/* Action Footer */}
            <div className="pt-1 space-y-3">
              <Button
                type="primary"
                htmlType="submit"
                size="large"
                block
                icon={<SendOutlined />}
                loading={generating}
                className="font-semibold"
              >
                Generate questions
              </Button>
              {error && <Alert type="error" showIcon message={error} />}
            </div>
          </form>
        </aside>

        {/* Right Panel — Drafts & Verification Workspace (~62%) */}
        <section aria-live="polite" className="w-full lg:w-[62%] space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-gray-900">Saved generations</h2>
              <span className="text-xs text-gray-500">Saved to your account</span>
            </div>
            {historyError && <Alert className="mb-3" type="error" showIcon message={historyError} />}
            {savedJobs.length === 0 && !historyError && (
              <p className="text-sm text-gray-500">Your generation history will appear here.</p>
            )}
            <div className="space-y-2">
              {savedJobs.map((job) => {
                const destination = job.destination || {};
                const label = [
                  destination.course,
                  destination.subject,
                  destination.topic,
                ].filter(Boolean).join(" / ") || "Question generation";
                return (
                  <div
                    key={job.job_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-100 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-gray-800">{label}</p>
                      <p className="text-xs text-gray-500">
                        {job.status} · {new Date(job.created_at).toLocaleString()}
                      </p>
                      {job.status === "FAILED" && job.detail && (
                        <p className="mt-1 text-xs text-red-600">{job.detail}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="small"
                        onClick={() => handleOpenSavedJob(job.job_id)}
                        disabled={generating}
                      >
                        Open
                      </Button>
                      <Button
                        size="small"
                        danger
                        onClick={() => handleRemoveSavedJob(job.job_id)}
                        disabled={job.status === "QUEUED" || job.status === "RUNNING"}
                      >
                        Remove
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {generating && (
            <div className="bg-white rounded-xl border border-gray-200 p-12 text-center shadow-sm">
              <Spin size="large" />
              <p className="mt-3 text-sm font-medium text-gray-600">Creating draft questions…</p>
              <Button
                className="mt-4"
                danger
                icon={<StopOutlined />}
                loading={generationState.cancelling}
                disabled={generationState.cancelling}
                onClick={cancelAiQuestionGeneration}
              >
                Cancel generation
              </Button>
            </div>
          )}

          {!generating && questions.length === 0 && (
            <div className="bg-white rounded-xl border border-gray-200 p-10 text-center shadow-sm">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-50 text-amber-600 mb-4">
                <RobotOutlined className="text-2xl" />
              </div>
              <h2 className="text-base font-semibold text-gray-900">No question drafts yet</h2>
              <p className="mt-1 text-sm text-gray-500 max-w-md mx-auto">
                Configure your course and prompt on the left to generate verified question drafts.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-xs text-gray-600">
                <span className="rounded-md bg-gray-100 px-2.5 py-1 font-medium">1. Configure &amp; prompt</span>
                <span className="text-gray-400">→</span>
                <span className="rounded-md bg-gray-100 px-2.5 py-1 font-medium">2. Review &amp; edit drafts</span>
                <span className="text-gray-400">→</span>
                <span className="rounded-md bg-gray-100 px-2.5 py-1 font-medium">3. Approve to question bank</span>
              </div>
            </div>
          )}

          {!generating && questions.length > 0 && (
            <>
              {/* Sticky Toolbar */}
              <div className="sticky top-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white/95 backdrop-blur px-4 py-3 shadow-sm">
                <div className="flex items-center gap-3">
                  <Checkbox
                    checked={allSelected}
                    indeterminate={selectedCount > 0 && selectedCount < selectableCount}
                    onChange={(e) => handleSelectAll(e.target.checked)}
                    disabled={selectableCount === 0}
                  >
                    <span className="text-sm font-medium text-gray-700">Select All</span>
                  </Checkbox>
                  <Tag color="gold" className="m-0 font-medium">
                    {questions.length} {questions.length === 1 ? "draft" : "drafts"}
                  </Tag>
                  <span className="hidden sm:inline text-xs text-gray-400">
                    {questions[0].destination.course} / {questions[0].destination.subject} / {questions[0].destination.topic}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="small"
                    onClick={() => { setQuestions([]); updateAiQuestionDrafts([]); setVerified({}); setTransferred({}); }}
                  >
                    Clear drafts
                  </Button>
                  <Button
                    type="primary"
                    size="small"
                    icon={<PlusOutlined />}
                    disabled={selectedCount === 0}
                    loading={bulkTransferring}
                    onClick={handleBulkTransfer}
                  >
                    Add selected to Question Bank ({selectedCount})
                  </Button>
                </div>
              </div>

              {/* Draft Question Cards */}
              <div className="space-y-4">
                {questions.map((item, index) => {
                  const isExpanded = Boolean(expandedExplanations[item.id]);
                  const isEditing = editingId === item.id;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-xl border bg-white p-5 shadow-sm transition ${verified[item.id] ? "border-amber-300 ring-1 ring-amber-100" : "border-gray-200"
                        }`}
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <Checkbox
                            checked={Boolean(verified[item.id])}
                            disabled={transferred[item.id]}
                            onChange={(event) => setVerified((current) => ({ ...current, [item.id]: event.target.checked }))}
                          />
                          <Tag className="m-0 font-semibold">Q{index + 1}</Tag>
                          <Tag className="m-0 text-xs">{item.question_type} · {item.question_subtype}</Tag>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="small"
                            type="text"
                            icon={<EditOutlined />}
                            onClick={() => setEditingId(isEditing ? null : item.id)}
                            disabled={transferred[item.id]}
                          >
                            {isEditing ? "Done" : "Edit"}
                          </Button>
                          <Button
                            size="small"
                            type="text"
                            danger
                            icon={<DeleteOutlined />}
                            onClick={() => handleDeleteDraft(item.id)}
                            disabled={transferred[item.id]}
                          />
                          <Button
                            type="primary"
                            size="small"
                            icon={transferred[item.id] ? <CheckCircleOutlined /> : <PlusOutlined />}
                            disabled={!verified[item.id] || transferred[item.id]}
                            loading={transferring[item.id]}
                            onClick={() => transferQuestion(item)}
                          >
                            {transferred[item.id] ? "Added" : "Add"}
                          </Button>
                        </div>
                      </div>

                      {item.passage && (
                        <div className="mb-3 rounded-lg bg-gray-50 border border-gray-100 p-3.5 text-sm text-gray-700">
                          {item.passage}
                        </div>
                      )}

                      {isEditing ? (
                        <Input.TextArea
                          value={item.question}
                          onChange={(e) => updateQuestionText(item.id, e.target.value)}
                          autoSize={{ minRows: 2, maxRows: 6 }}
                          className="mb-3"
                        />
                      ) : (
                        <p className="font-medium text-gray-900 leading-relaxed">{item.question}</p>
                      )}

                      {item.options?.length > 0 && (
                        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {item.options.map((answer, answerIndex) => {
                            const isCorrect = item.correct_answers?.includes(answer);
                            const letter = String.fromCharCode(65 + answerIndex);
                            return (
                              <div
                                key={`${answer}-${answerIndex}`}
                                className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm ${isCorrect
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-900 font-medium"
                                    : "border-gray-200 bg-gray-50/60 text-gray-700"
                                  }`}
                              >
                                <span className={`font-semibold ${isCorrect ? "text-emerald-700" : "text-gray-500"}`}>
                                  {letter}.
                                </span>
                                <span>{answer}</span>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {!item.options?.length && (
                        <p className="mt-3 text-sm text-emerald-700 font-medium">
                          Answer: {item.correct_answers?.join(", ") || `${item.range_min} to ${item.range_max}`}
                        </p>
                      )}

                      {item.explanation && (
                        <div className="mt-3 border-t border-gray-100 pt-2.5">
                          <button
                            type="button"
                            onClick={() => setExpandedExplanations((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
                            className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 hover:text-gray-900 cursor-pointer bg-transparent"
                          >
                            {isExpanded ? <UpOutlined className="text-[10px]" /> : <DownOutlined className="text-[10px]" />}
                            {isExpanded ? "Hide explanation" : "Show explanation"}
                          </button>
                          {isExpanded && (
                            <p className="mt-2 rounded-lg bg-gray-50 p-3 text-xs text-gray-600 leading-relaxed">
                              {item.explanation}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}

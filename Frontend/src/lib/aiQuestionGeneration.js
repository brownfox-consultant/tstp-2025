import axios from "axios";
import { BASE_URL } from "@/app/constants/apiConstants";

const initialState = {
  generating: false,
  questions: [],
  error: "",
  jobId: null,
};

const jobStorageKey = "ai-question-generation-job";
const pollIntervalMs = 10000;
let state = initialState;
const listeners = new Set();
let activePoll = null;
let resumeChecked = false;

function publish(nextState) {
  state = { ...state, ...nextState };
  listeners.forEach((listener) => listener());
}

function mapQuestions(questions, destination) {
  return questions.map((question, index) => ({
    ...question,
    id: `${Date.now()}-${index}`,
    destination,
  }));
}

function pollGeneration(jobId, destination) {
  if (activePoll?.jobId === jobId) return activePoll.promise;

  const promise = (async () => {
    try {
      while (true) {
        const response = await axios.get(`${BASE_URL}/api/question/generate-ai/`, {
          params: { job_id: jobId },
          withCredentials: true,
        });
        const job = response.data;

        if (job.status === "SUCCEEDED") {
          if (!Array.isArray(job.questions)) {
            throw new Error("The completed job did not contain a question list.");
          }
          publish({
            generating: false,
            questions: mapQuestions(job.questions, destination),
            error: "",
            jobId,
          });
          return;
        }

        if (job.status === "FAILED") {
          publish({
            generating: false,
            questions: [],
            error: job.detail || "Question generation failed. Please try again.",
            jobId,
          });
          return;
        }

        if (job.status !== "QUEUED" && job.status !== "RUNNING") {
          throw new Error("The question generation job has an unknown status.");
        }
        await new Promise((resolve) => window.setTimeout(resolve, pollIntervalMs));
      }
    } catch (error) {
      publish({
        generating: false,
        questions: [],
        error: error?.response?.data?.detail || error.message || "Could not check question generation status.",
        jobId,
      });
    } finally {
      if (activePoll?.jobId === jobId) activePoll = null;
    }
  })();
  activePoll = { jobId, promise };
  return promise;
}

function resumeStoredJob() {
  if (typeof window === "undefined" || resumeChecked) return;
  resumeChecked = true;
  try {
    const savedJob = JSON.parse(window.localStorage.getItem(jobStorageKey) || "null");
    if (!savedJob?.jobId || !savedJob?.destination) return;

    state = { ...state, generating: true, jobId: savedJob.jobId, error: "" };
    pollGeneration(savedJob.jobId, savedJob.destination);
  } catch {
    window.localStorage.removeItem(jobStorageKey);
  }
}

export function subscribeToAiQuestionGeneration(listener) {
  listeners.add(listener);
  resumeStoredJob();
  return () => listeners.delete(listener);
}

export function getAiQuestionGenerationState() {
  return state;
}

export function updateAiQuestionDrafts(questions) {
  publish({ questions });
  if (questions.length === 0 && typeof window !== "undefined") {
    window.localStorage.removeItem(jobStorageKey);
  }
}

export function generateAiQuestionDrafts(formData, destination) {
  if (state.generating) return;

  publish({ generating: true, questions: [], error: "", jobId: null });
  axios.post(`${BASE_URL}/api/question/generate-ai/`, formData, {
    withCredentials: true,
    headers: { "X-CSRFToken": window.localStorage.getItem("csrfToken") },
  })
    .then((response) => {
      const jobId = response.data?.job_id;
      if (!jobId) throw new Error("The server did not return a generation job ID.");
      window.localStorage.setItem(jobStorageKey, JSON.stringify({ jobId, destination }));
      publish({ jobId });
      pollGeneration(jobId, destination);
    })
    .catch((error) => {
      publish({
        generating: false,
        questions: [],
        error: error?.response?.data?.detail || error.message || "Could not queue question generation.",
      });
    });
}

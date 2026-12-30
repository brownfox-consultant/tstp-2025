import axios from "axios";
import { BASE_URL } from "@/app/constants/apiConstants";

const initialState = {
  generating: false,
  cancelling: false,
  questions: [],
  error: "",
  jobId: null,
};

const pollIntervalMs = 10000;
let state = initialState;
const listeners = new Set();
let activePoll = null;
let recoveryPromise = null;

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

  const poll = { jobId, promise: null, cancelled: false };
  const promise = (async () => {
    try {
      while (!poll.cancelled) {
        const response = await axios.get(`${BASE_URL}/api/question/generate-ai/`, {
          params: { job_id: jobId },
          withCredentials: true,
        });
        if (poll.cancelled) return;
        const job = response.data;

        if (job.status === "SUCCEEDED") {
          if (!Array.isArray(job.questions)) {
            throw new Error("The completed job did not contain a question list.");
          }
          publish({
            generating: false,
            cancelling: false,
            questions: mapQuestions(job.questions, destination),
            error: "",
            jobId,
          });
          return;
        }

        if (job.status === "FAILED") {
          publish({
            generating: false,
            cancelling: false,
            questions: [],
            error: job.detail || "Question generation failed. Please try again.",
            jobId,
          });
          return;
        }

        if (job.status === "CANCELLED") {
          publish({ generating: false, cancelling: false, questions: [], error: "", jobId });
          return;
        }

        if (job.status !== "QUEUED" && job.status !== "RUNNING") {
          throw new Error("The question generation job has an unknown status.");
        }
        await new Promise((resolve) => window.setTimeout(resolve, pollIntervalMs));
      }
    } catch (error) {
      if (poll.cancelled) return;
      publish({
        generating: false,
        cancelling: false,
        questions: [],
        error: error?.response?.data?.detail || error.message || "Could not check question generation status.",
        jobId,
      });
    } finally {
      if (activePoll?.jobId === jobId) activePoll = null;
    }
  })();
  poll.promise = promise;
  activePoll = poll;
  return promise;
}

export function subscribeToAiQuestionGeneration(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getAiQuestionGenerationState() {
  return state;
}

export function updateAiQuestionDrafts(questions) {
  publish({ questions });
}

export function recoverLatestAiQuestionJob() {
  if (typeof window === "undefined" || state.generating || recoveryPromise) return recoveryPromise;

  recoveryPromise = axios.get(`${BASE_URL}/api/question/generate-ai/`, {
    params: { latest: "true" },
    withCredentials: true,
  })
    .then((response) => {
      const job = response.data;
      if (job.status === "NONE") {
        publish({ generating: false, cancelling: false, questions: [], error: "", jobId: null });
        return;
      }

      const destination = job.destination;
      if (job.status === "SUCCEEDED") {
        if (!Array.isArray(job.questions)) {
          throw new Error("The completed job did not contain a question list.");
        }
        publish({
          generating: false,
          cancelling: false,
          questions: mapQuestions(job.questions, destination),
          error: "",
          jobId: job.job_id,
        });
        return;
      }

      if (job.status === "QUEUED" || job.status === "RUNNING") {
        if (!destination) throw new Error("The active job is missing its question destination.");
        publish({ generating: true, cancelling: false, questions: [], error: "", jobId: job.job_id });
        pollGeneration(job.job_id, destination);
        return;
      }

      if (job.status === "CANCELLED") {
        publish({ generating: false, cancelling: false, questions: [], error: "", jobId: job.job_id });
        return;
      }

      publish({
        generating: false,
        cancelling: false,
        questions: [],
        error: job.detail || "The latest question generation did not complete successfully.",
        jobId: job.job_id,
      });
    })
    .catch((error) => {
      publish({
        generating: false,
        cancelling: false,
        questions: [],
        error: error?.response?.data?.detail || error.message || "Could not restore your latest generated questions.",
      });
    })
    .finally(() => {
      recoveryPromise = null;
    });

  return recoveryPromise;
}

export async function listAiQuestionGenerationJobs() {
  const response = await axios.get(`${BASE_URL}/api/question/generate-ai/`, {
    params: { history: "true" },
    withCredentials: true,
  });
  return response.data.jobs;
}

export async function openAiQuestionGenerationJob(jobId) {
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
      cancelling: false,
      questions: mapQuestions(job.questions, job.destination),
      error: "",
      jobId,
    });
  } else if (job.status === "QUEUED" || job.status === "RUNNING") {
    if (!job.destination) throw new Error("The active job is missing its question destination.");
    publish({ generating: true, cancelling: false, questions: [], error: "", jobId });
    pollGeneration(jobId, job.destination);
  } else {
    publish({
      generating: false,
      cancelling: false,
      questions: [],
      error: job.status === "FAILED" ? (job.detail || "Question generation failed.") : "",
      jobId,
    });
  }
}

export async function removeAiQuestionGenerationJob(jobId) {
  await axios.delete(`${BASE_URL}/api/question/generate-ai/`, {
    params: { job_id: jobId },
    withCredentials: true,
    headers: { "X-CSRFToken": window.localStorage.getItem("csrfToken") },
  });
}

export function generateAiQuestionDrafts(formData, destination) {
  if (state.generating) return;

  publish({ generating: true, cancelling: false, questions: [], error: "", jobId: null });
  axios.post(`${BASE_URL}/api/question/generate-ai/`, formData, {
    withCredentials: true,
    headers: { "X-CSRFToken": window.localStorage.getItem("csrfToken") },
  })
    .then((response) => {
      const jobId = response.data?.job_id;
      if (!jobId) throw new Error("The server did not return a generation job ID.");
      publish({ jobId });
      pollGeneration(jobId, destination);
    })
    .catch((error) => {
      publish({
        generating: false,
        cancelling: false,
        questions: [],
        error: error?.response?.data?.detail || error.message || "Could not queue question generation.",
      });
    });
}

export async function cancelAiQuestionGeneration() {
  const { jobId } = state;
  if (!state.generating || !jobId || state.cancelling) return;

  publish({ cancelling: true, error: "" });
  try {
    const response = await axios.post(
      `${BASE_URL}/api/question/generate-ai/`,
      { action: "cancel", job_id: jobId },
      {
        withCredentials: true,
        headers: { "X-CSRFToken": window.localStorage.getItem("csrfToken") },
      },
    );
    if (response.data?.status === "CANCELLED") {
      if (activePoll?.jobId === jobId) activePoll.cancelled = true;
      publish({ generating: false, cancelling: false, questions: [], error: "", jobId });
      return;
    }
    publish({ cancelling: false });
  } catch (error) {
    publish({
      cancelling: false,
      error: error?.response?.data?.detail || error.message || "Could not cancel question generation.",
    });
  }
}

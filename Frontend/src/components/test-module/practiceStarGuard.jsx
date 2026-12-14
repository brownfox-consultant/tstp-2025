"use client";

import React from "react";
import { StarFilled } from "@ant-design/icons";

export const MIN_PRACTICE_STAR_QUESTIONS = 10;

/**
 * Count questions in `questions` that currently have a non-empty answer in `answerMap`.
 */
export function countAttemptedPracticeQuestions(questions = [], answerMap = {}) {
  if (!Array.isArray(questions) || questions.length === 0) {
    return 0;
  }

  let attempted = 0;
  for (const question of questions) {
    if (!question?.id) continue;
    const entry = answerMap?.[question.id];
    if (!entry) continue;

    if (question.question_type === "GRIDIN") {
      if ((entry.gridinAnswer || "").trim() !== "") {
        attempted += 1;
      }
      continue;
    }

    const selected = entry.selected_options;
    const hasSelection = Array.isArray(selected)
      ? selected.length > 0
      : Object.values(selected || {}).some((val) => Number(val) === 1);

    if (hasSelection) {
      attempted += 1;
    }
  }

  return attempted;
}

/**
 * Determine whether exiting/finishing a practice test should display the 10-question star alert.
 */
export function shouldWarnPracticeStarEligibility(testType, questions = [], answerMap = {}) {
  const totalQuestions = Array.isArray(questions) ? questions.length : 0;
  const attemptedCount = countAttemptedPracticeQuestions(questions, answerMap);
  const isPractice = testType === "practice";
  const shouldWarn =
    isPractice &&
    totalQuestions >= MIN_PRACTICE_STAR_QUESTIONS &&
    attemptedCount < MIN_PRACTICE_STAR_QUESTIONS;

  return {
    shouldWarn,
    totalQuestions,
    attemptedCount,
    remainingCount: Math.max(0, MIN_PRACTICE_STAR_QUESTIONS - attemptedCount),
  };
}

export function PracticeStarExitAlertContent({
  totalQuestions,
  attemptedCount,
  remainingCount,
  isFinishFlow = false,
}) {
  return (
    <div className="space-y-3 pt-1 text-sm text-gray-900">
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2">
        <div className="flex items-center gap-2 font-semibold text-gray-900">
          <StarFilled className="text-amber-500 text-base flex-shrink-0" aria-hidden="true" />
          <span>
            You have attempted {attemptedCount} of {MIN_PRACTICE_STAR_QUESTIONS} required questions
            {totalQuestions ? ` (out of ${totalQuestions})` : ""}.
          </span>
        </div>
        <p className="m-0 text-gray-800 leading-relaxed">
          {isFinishFlow
            ? `You must attempt at least ${MIN_PRACTICE_STAR_QUESTIONS} questions in this practice test to earn stars. Finishing now with fewer than ${MIN_PRACTICE_STAR_QUESTIONS} attempted questions will award 0 stars.`
            : `You must attempt at least ${MIN_PRACTICE_STAR_QUESTIONS} questions and finish this practice test to earn stars. Exiting now will award 0 stars and you won't be able to resume this test.`}
        </p>
      </div>

      <div className="rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-2.5 text-gray-900 font-medium">
        Keep going — complete just{" "}
        <span className="font-bold text-amber-900">
          {remainingCount} more question{remainingCount === 1 ? "" : "s"}
        </span>{" "}
        to earn your <span className="font-bold text-amber-900">5 bonus stars</span> plus{" "}
        <span className="font-bold text-amber-900">1 star for every correct answer</span>!
      </div>
    </div>
  );
}

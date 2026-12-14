import { Button, Dropdown } from "antd";
import React, { useEffect, useState } from "react";
import SectionMapDropdown from "./section-map-dropdown";
import { useSelector, useDispatch } from "react-redux";
import {
  saveAndMove,
  sectionComplete,
  setTestRunning,
   updateCurrentQuestion,
} from "@/lib/features/test/testSlice";
import { useParams, useRouter } from "next/navigation";
import useFullScreen from "@/utils/useFullScreen";
import { useHotkeys } from "react-hotkeys-hook";
import Report from "@/components/report-module";
import ReportNew from "../report-module/Report_New";
import TestFeedbackModal from "@/components/test-module/test-feedback-modal";
import { Modal } from "antd";
import { insideAuthInstance } from "@/lib/AxiosInstance";
import {
  PracticeStarExitAlertContent,
  shouldWarnPracticeStarEligibility,
} from "./practiceStarGuard";


function TestFooter() {
  const router = useRouter();
  const { id, testType, testId } = useParams();
  const [showResult, setShowResult] = useState(false);
  const [submissionId, setSubmissionId] = useState();
  const [practiceFinishWarningOpen, setPracticeFinishWarningOpen] = useState(false);
  const [completingPractice, setCompletingPractice] = useState(false);
  const username = useSelector((state) => state.test.username);
  const questions = useSelector((state) => state.test.questions);
  const answerMap = useSelector((state) => state.test.answerMap);
  const isReviewPage = useSelector((state) => state.test.isReviewPage);
  const { exitFullScreen } = useFullScreen();
  const [finishTriggered, setFinishTriggered] = useState(false);
  const isSectionCompleted = useSelector(
    (state) => state.test.isSectionCompleted
  );
  const isTestCompleted = useSelector((state) => state.test.isTestCompleted);
  const currentQuestionIndex = useSelector(
    (state) => state.test.currentQuestionIndex
  );
  const isTimeUp = useSelector((state) => state.test.isTimeUp);
  const testSubmissionId = useSelector((state) => state.test.testSubmissionId);

  const totalQuestionsCount = questions.length;

  const dispatch = useDispatch();

  const courseSubject = useSelector(
  (state) => state.test.courseSubject
);

const sectionId = useSelector(
  (state) => state.test.sectionId
);

useEffect(() => {
  if (testType === "practice") return;

  if (!questions.length) return;
  if (!questions[currentQuestionIndex]) return;

  dispatch(
    updateCurrentQuestion({
      testId,
      testSubmissionId,
      courseSubject,
      sectionId,
      questionId: questions[currentQuestionIndex].id,
    })
  );
}, [
  testType,
  currentQuestionIndex,
  questions,
  courseSubject,
  sectionId,
  testSubmissionId,
  testId,
]);

  useEffect(() => {
    if (questions.length == 0 && !isSectionCompleted) {
      router.replace(
        testType == "practice"
          ? `/tstp/student/${id}/test/practice/create`
          : `/tstp/student/${id}/test/${testId}/begin`
      );
      return;
    }
  }, [questions, isSectionCompleted]);

  async function handleClick(type, toIndex = null) {
  await dispatch(
    saveAndMove({
      operation: type,
      questionIndex: toIndex,
    })
  ).unwrap();

}




  const submitPracticeComplete = async () => {
    setCompletingPractice(true);
    try {
      await insideAuthInstance.post(`/practice/${testId}/complete-test/`);

      exitFullScreen();

      router.replace(`/tstp/student/${id}/test/practice/${testId}/result`);
    } catch (err) {
      console.error(err);
      Modal.error({
        title: "Unable to complete practice test",
        content: "Please try again.",
      });
    } finally {
      setCompletingPractice(false);
    }
  };

  async function handleFinish() {
    if (testType === "practice") {
      const starGuard = shouldWarnPracticeStarEligibility(
        testType,
        questions,
        answerMap
      );
      if (starGuard.shouldWarn) {
        setPracticeFinishWarningOpen(true);
        return;
      }

      await submitPracticeComplete();
      return;
    } else {
      if (!isTimeUp) {
        Modal.warning({
          title: "⏳ Time is not over",
          content: (
            <div style={{ fontSize: "18px", textAlign: "center" }}>
              Please wait until the timer finishes to submit the test.
            </div>
          ),
          centered: true, 
          width: 500, 
          okText: "Okay",
          okButtonProps: {
            style: { fontSize: "16px", padding: "6px 20px" },
          },
        });
        return;
      }
    }

    try {
      await dispatch(sectionComplete({ via: "FINISH" })).unwrap();
      setFinishTriggered(true);
    } catch (error) {
      console.log("Exit Error", error);
    }
  }


  useEffect(() => {
    if (!finishTriggered) return;

    const timer = setTimeout(() => {
      if (isTestCompleted && isSectionCompleted) {
        if (testType == "practice") {
          exitFullScreen();
          router.replace(`/tstp/student/${id}/test/practice/${testId}/result`);
        } else {
          exitFullScreen();
          window.sessionStorage.setItem("test_submission_id", testSubmissionId);
          setSubmissionId(testSubmissionId);
        }
      } else if (isSectionCompleted) {
        router.replace(`/tstp/student/${id}/test/${testId}/begin`);
      }
      setFinishTriggered(false);
    }, 500); // 0.5 second delay for Redux state update

    return () => clearTimeout(timer);
  }, [finishTriggered, isTestCompleted, isSectionCompleted]);



  useHotkeys("alt+b", () => {
    if (currentQuestionIndex != 0) handleClick("PREVIOUS");
  });

  useHotkeys("alt+n", () => {
    if (!isReviewPage) handleClick("NEXT");
  });

  useHotkeys("alt+f", () => {
    if (isReviewPage) handleFinish();
  });

  return (
    <>
      {showResult ? (
        <ReportNew testSubmissionId={submissionId} />
      ) : (
        <>
         <footer className="w-full py-3 bg-white grid grid-cols-3 border-t-2 border-dashed border-black px-2 lg:px-10">
             {/* Left side (empty or username) */}
  <div className="flex items-center">
    {/* <div className="user-name text-black">{username}</div> */}
  </div>
            <div className="flex justify-center items-center">
    <SectionMapDropdown onChangeQuestion={handleClick} />
  </div>
            <div className="flex justify-end items-center">
              <Button
                disabled={
                  isReviewPage ? isReviewPage : currentQuestionIndex == 0
                }
                onClick={() => handleClick("PREVIOUS")}
                className="mx-1"
                shape="round-md"
                type="primary"
              >
                Back
              </Button>
              {currentQuestionIndex == totalQuestionsCount - 1 &&
                isReviewPage ? (
                <Button
                  onClick={handleFinish}
                  className="mx-1"
                  shape="round-md"
                  type="primary"
                // disabled={!isTimeUp}
                >
                  Finish
                </Button>
              ) : (
                <Button
                  disabled={isReviewPage}
                  onClick={() => handleClick("NEXT")}
                  className="mx-1"
                  shape="round-md"
                  type="primary"
                >
                  Next
                </Button>
              )}
            </div>
            {testType !== "practice" && (
              <TestFeedbackModal
                modalOpen={isTestCompleted && isSectionCompleted}
                test_submission_id={testSubmissionId}
                onClose={() => {
                  exitFullScreen();
                  if (testType === "practice") {
                    router.replace(`/tstp/student/${id}/test/practice/${testId}/result`);
                  } else {
                    router.replace(
                      `/tstp/student/${id}/test/full/${testId}/result?test_submission_id=${testSubmissionId}`
                    );
                  }
                }}
              />
            )}
            {testType === "practice" && (
              <Modal
                style={{ top: "calc(50% - 100px)" }}
                open={practiceFinishWarningOpen}
                onCancel={() => setPracticeFinishWarningOpen(false)}
                onOk={async () => {
                  await submitPracticeComplete();
                  setPracticeFinishWarningOpen(false);
                }}
                confirmLoading={completingPractice}
                okText="Finish anyway"
                cancelText="Keep practicing"
                okButtonProps={{ danger: true }}
                cancelButtonProps={{ type: "primary" }}
                title="Attempt at least 10 questions to earn stars"
              >
                <PracticeStarExitAlertContent
                  {...shouldWarnPracticeStarEligibility(
                    testType,
                    questions,
                    answerMap
                  )}
                  isFinishFlow={true}
                />
              </Modal>
            )}
          </footer>
        </>
      )}
    </>
  );
}

export default TestFooter;

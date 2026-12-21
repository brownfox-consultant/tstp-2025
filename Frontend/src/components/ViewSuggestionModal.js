import { Alert, Button, Col, Modal, Row, Skeleton } from "antd";
import React, { useEffect, useState } from "react";
import {
  approveSuggestion,
  getSuggestionForQuestion,
  rejectSuggestion,
} from "@/app/services/authService";
import SuggestionStatusTag from "./SuggestionStatusTag";
import SuggestionComponent from "./SuggestionComponent";
import SuggestionComponent_S from "./SuggestionComponent_S";

function ViewSuggestionModal({
  questionId,
  data,
  updated,
  setUpdated,
  icon,
  role,
}) {
  const [open, setOpen] = useState(false);
  const [suggestionData, setSuggestionData] = useState(data || {});
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const handleApprove = () => {
    approveSuggestion(suggestionData.id)
      .then((res) => {
        setUpdated(!updated);
        Modal.success({
          title: "Suggestion approved",
          onOk: () => {
            setOpen(false);
            setSuggestionData({});
          },
        });
      })
      .catch((err) => console.log(err));
  };

  const handleReject = () => {
    rejectSuggestion(suggestionData.id)
      .then((res) => {
        setUpdated(!updated);
        Modal.success({
          title: "Suggestion rejected",
          onOk: () => {
            setOpen(false);
          },
        });
      })
      .catch((err) => console.log(err));
  };

  useEffect(() => {
    if (!open) {
      return;
    }

    if (data) {
      setSuggestionData(data);
      setLoading(false);
      setLoadError(null);
      return;
    }

    let active = true;
    setLoading(true);
    setLoadError(null);

    getSuggestionForQuestion(questionId)
      .then((res) => {
        if (active) {
          setSuggestionData(res.data);
        }
      })
      .catch((error) => {
        if (active) {
          const detail = error?.response?.data?.detail;
          setLoadError(
            typeof detail === "string"
              ? detail
              : "Unable to load the suggestion."
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [open, data, questionId]);

  function handleClose() {
    setOpen(false);
  }

  return (
    <>
      {React.cloneElement(icon, { onClick: () => setOpen(true), className: "cursor-pointer" })}
      <Modal
        width={1400}
        className="top-5"
        onCancel={handleClose}
        open={open}
        title={
          <div className="flex items-center gap-3 pb-2">
            <span className="text-base font-medium text-gray-700">
              Status:
            </span>
            <SuggestionStatusTag status={suggestionData?.status} />
          </div>
        }
        footer={null}
      >
        {loading ? (
          <Skeleton active />
        ) : loadError ? (
          <Alert type="error" message={loadError} />
        ) : !suggestionData?.question || !suggestionData?.suggestion ? (
          <Alert
            type="info"
            message="No pending suggestion was found for this question."
          />
        ) : (
          <>
            <Row gutter={[20, 20]}>
              <Col xs={24} lg={12}>
                <SuggestionComponent
                  title="Question"
                  data={suggestionData.question}
                />
              </Col>
              <Col xs={24} lg={12}>
                <SuggestionComponent
                  title="Suggestion"
                  data={suggestionData.suggestion}
                />
              </Col>
            </Row>

            <div className="flex justify-center mt-4">
              {suggestionData.status === "IN_REVIEW" && role === "admin" ? (
                <div className="flex gap-3">
                  <button
                    onClick={handleApprove}
                    type="primary"
                    size="large"
                    className="min-w-[120px] h-11 rounded-lg font-medium bg-green-500 border-green-500 hover:bg-green-600 hover:border-green-600"
                  >
                    Approve
                  </button>
                  <button
                    onClick={handleReject}
                    danger
                    size="large"
                    className="min-w-[120px] h-11 rounded-lg font-medium"
                  >
                    Reject
                  </button>
                </div>
              ) : (
                <Button
                  onClick={() => setOpen(false)}
                  type="primary"
                  size="large"
                  className="min-w-[100px] h-11 rounded-lg font-medium bg-amber-500 border-amber-500 hover:bg-amber-600 hover:border-amber-600"
                >
                  Ok
                </Button>
              )}
            </div>
          </>
        )}
      </Modal>
    </>
  );
}

export default ViewSuggestionModal;

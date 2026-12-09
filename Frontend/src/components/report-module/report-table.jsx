import Loading from "@/app/loading";
import { getQuestionDetails } from "@/app/services/authService";
import {
  alphatbetArray,
  questionSubTypeMap,
  questionTypeMap,
  timeInMMSS,
} from "@/utils/utils";
import { CheckCircleTwoTone, CloseCircleTwoTone } from "@ant-design/icons";
import { Modal, Popover, Table, Button, Radio, Checkbox } from "antd";
import React, { useEffect, useState } from "react";
import MathContent from "../MathContent";
import BookmarkIcon from "../../../public/bookmark2.svg";
import Image from "next/image";
import RaiseDoubtModal from "../RaiseDoubtModal";
import { usePathname } from "next/navigation";
import GridInOptions from "../question-list/gridin-options";
import "./ReportNew.css";
import { CommentOutlined } from "@ant-design/icons";
import {  Tooltip } from "antd";
import Comment from "../Comment";

const buildOptions = (data, field) =>
  [...new Set(data.map((q) => q[field]).filter(Boolean))].map((t) => ({
    label: t,
    value: t,
  }));

function ReportTable({ sectionData, testSubmissionId }) {
  const pathname = usePathname();
  const role = pathname.split("/")[2];
  const { questions_data = [], section_id, test_id, course_subject_id, test_type } =
    sectionData || {};

  const [showModal, setShowModal] = useState(null);
  const [currentQuestionId, setCurrentQuestionId] = useState(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(null); // NEW
  const [modalData, setModalData] = useState({});
  const [selectedOptions, setSelectedOptions] = useState([]);
  const [commentOpen, setCommentOpen] = useState(false);

  // Fetch details of the selected question
  const fetchQuestionDetails = async (questionId) => {
    if (!questionId) return;

    const params = {};

    if (sectionData?.test_type === "FULL_LENGTH_TEST") {
      params.test_submission_id = testSubmissionId;
    } else {
      params.practice_test_result_id = testSubmissionId;
    }

    try {
      const res = await getQuestionDetails(questionId, params);

      setModalData({
        ...res.data.detail,
        doubt_created: Boolean(res.data.doubt_created),
        doubt: res.data.doubt ?? null,
        doubt_id:
          res.data.doubt_id ??
          res.data.doubt?.id ??
          res.data.doubt?.pk ??
          res.data.doubt?.doubt_id ??
          res.data.detail?.doubt_id ??
          null,
      });
    } catch (error) {
      console.error("Failed to fetch question details:", error);
    }
  };

  useEffect(() => {
    if (currentQuestionId) {
      fetchQuestionDetails(currentQuestionId);
    }
  }, [currentQuestionId, testSubmissionId, sectionData?.test_type]);

  if (!sectionData) {
    console.warn("ReportTable: sectionData is undefined");
    return null;
  }


  

  // Open modal & set index when question is clicked
  const handleQuestionClick = (record, index) => {
    setShowModal(record.sr_no);
    setCurrentQuestionId(record.question_id);
    setCurrentQuestionIndex(index);
    let selectedQuestion = questions_data.find(
      (question) => question.question_id === record.question_id
    );
    setSelectedOptions(selectedQuestion.selected_options);
  };

  // Navigate between questions
  const handleNavigation = (direction) => {
    const newIndex = currentQuestionIndex + direction;
    if (newIndex >= 0 && newIndex < questions_data.length) {
      const newQuestion = questions_data[newIndex];
      setShowModal(newQuestion.sr_no);
      setCurrentQuestionId(newQuestion.question_id);
      setCurrentQuestionIndex(newIndex);
      setSelectedOptions(newQuestion.selected_options);
    }
  };


  const handleQuestionNumberClick = (question, index) => {
  setShowModal(question.sr_no);
  setCurrentQuestionId(question.question_id);
  setCurrentQuestionIndex(index);
  setSelectedOptions(question.selected_options || []);
};

  const questionViewCols = [
   (role === "admin" || role === "faculty") && {
title: "Question Id",
dataIndex: "db_Srno",
key: "db_Srno",
align: "center",
sorter: (a, b) => Number(a.db_Srno || 0) - Number(b.db_Srno || 0),

filterDropdown: ({
setSelectedKeys,
selectedKeys,
confirm,
clearFilters,
}) => (
<div style={{ padding: 8, width: 220 }}>
<input
type="text"
placeholder="Search Question Id"
value={selectedKeys[0] || ""}
onChange={(e) =>
setSelectedKeys(e.target.value ? [e.target.value] : [])
}
onPressEnter={() => confirm()}
style={{
width: "100%",
marginBottom: 8,
padding: "6px 8px",
border: "1px solid #d9d9d9",
borderRadius: 6,
}}
/>

  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
    <Button
      size="small"
      onClick={() => {
        clearFilters();
        confirm();
      }}
    >
      Reset
    </Button>

    <Button type="primary" size="small" onClick={() => confirm()}>
      Search
    </Button>
  </div>
</div>

),

onFilter: (value, record) =>
String(record.db_Srno ?? "")
.toLowerCase()
.includes(String(value).toLowerCase()),

render: (value) => (
<span className="font-semibold text-gray-700">{value}</span>
),
},
    {
      title: "Q#",
      dataIndex: "sr_no",
      key: "sr_no",
      align: "center",
      sorter: (a, b) => a.sr_no - b.sr_no,
      render: (value) => (
        <div className=" text-blue-600 cursor-pointer">
          <Popover content="Click to see the question details">
            {value}
          </Popover>
        </div>
      ),
    },
    {
  title: "Difficulty",
  dataIndex: "difficulty",
  key: "difficulty",
  align: "center",
  filterMultiple: true,

  filterDropdown: ({
    setSelectedKeys,
    selectedKeys,
    confirm,
    clearFilters,
  }) => (
    <div style={{ padding: 8, width: 180 }}>
      <Checkbox.Group
        value={selectedKeys}
        options={[
          { label: "Very Easy", value: "VERY_EASY" },
          { label: "Easy", value: "EASY" },
          { label: "Moderate", value: "MODERATE" },
          { label: "Hard", value: "HARD" },
          { label: "Very Hard", value: "VERY_HARD" },
        ]}
        onChange={(values) => setSelectedKeys(values)}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      />

      <div
        style={{
          marginTop: 10,
          textAlign: "right",
          borderTop: "1px solid #f0f0f0",
          paddingTop: 8,
        }}
      >
        <Button
          size="small"
          onClick={() => {
            clearFilters();
            confirm();
          }}
          style={{ marginRight: 8 }}
        >
          Reset
        </Button>

        <Button
          type="primary"
          size="small"
          onClick={() => confirm()}
        >
          OK
        </Button>
      </div>
    </div>
  ),

  onFilter: (value, record) =>
    record.difficulty === value,
},
    // {
    //     title: "Test Type",
    //     dataIndex: "test_type",
    //     key: "test_type",
    //     align: "center",

    //     render: (value) =>
    //       value === "SELF_PRACTICE_TEST" ? "Practice Questions" : value,
    //     filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters }) => (
    //       <div style={{ padding: 8 }}>
    //         <Radio.Group
    //           value={selectedKeys[0]}
    //           onChange={(e) => setSelectedKeys(e.target.value ? [e.target.value] : [])}
    //           style={{ display: "flex", flexDirection: "column", gap: 4 }}
    //         >
    //           {[...new Set(questions_data.map((q) => q.test_type))].map((t) => (
    //             <Radio key={t} value={t}>
    //               {t === "SELF_PRACTICE_TEST" ? "Practice Questions" : t}
    //             </Radio>
    //           ))}
    //         </Radio.Group>
    //         <div style={{ marginTop: 8, textAlign: "right" }}>
    //           <Button size="small" onClick={() => { clearFilters(); confirm(); }} style={{ marginRight: 8 }}>
    //             Reset
    //           </Button>
    //           <Button type="primary" size="small" onClick={() => confirm()}>
    //             OK
    //           </Button>
    //         </div>
    //       </div>
    //     ),
    //     onFilter: (value, record) => record.test_type === value,
    //   },

   {
  title: "Sub Topic",
  dataIndex: "sub_topic",
  key: "sub_topic",
  align: "center",
  filterMultiple: true,

  render: (value) => value || "-",

  filterDropdown: ({
    setSelectedKeys,
    selectedKeys,
    confirm,
    clearFilters,
  }) => (
    <div style={{ padding: 8, width: 200 }}>
      <Checkbox.Group
        value={selectedKeys}
        options={buildOptions(
          questions_data,
          "sub_topic"
        )}
        onChange={(vals) =>
          setSelectedKeys(vals)
        }
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      />

      <div
        style={{
          marginTop: 8,
          textAlign: "right",
        }}
      >
        <Button
          size="small"
          onClick={() => {
            clearFilters();
            confirm();
          }}
          style={{ marginRight: 8 }}
        >
          Reset
        </Button>

        <Button
          type="primary"
          size="small"
          onClick={() => confirm()}
        >
          OK
        </Button>
      </div>
    </div>
  ),

  onFilter: (value, record) =>
    record.sub_topic === value,
},

    {
      title: "Question Type",
      dataIndex: "question_type",
      key: "question_type",
      align: "center",
      render: (text) => questionTypeMap[text],

      filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters }) => (
        <div style={{ padding: 8, width: 200 }}>
          <Checkbox.Group
            value={selectedKeys}
            options={buildOptions(questions_data, "question_type")}
            onChange={(vals) => setSelectedKeys(vals)}
            style={{ display: "flex", flexDirection: "column", gap: 4 }}
          />
          <div style={{ marginTop: 8, textAlign: "right" }}>
            <Button size="small" onClick={() => { clearFilters(); confirm(); }} style={{ marginRight: 8 }}>
              Reset
            </Button>
            <Button type="primary" size="small" onClick={() => confirm()}>
              OK
            </Button>
          </div>
        </div>
      ),
      onFilter: (value, record) => record.question_type === value,
    },
    {
      title: "Topic Area",
      dataIndex: "topic",
      key: "topic",
      align: "center",

      filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters }) => (
        <div style={{ padding: 8, width: 200 }}>
          <Checkbox.Group
            value={selectedKeys}
            options={buildOptions(questions_data, "topic")}
            onChange={(vals) => setSelectedKeys(vals)}
            style={{ display: "flex", flexDirection: "column", gap: 4 }}
          />
          <div style={{ marginTop: 8, textAlign: "right" }}>
            <Button size="small" onClick={() => { clearFilters(); confirm(); }} style={{ marginRight: 8 }}>
              Reset
            </Button>
            <Button type="primary" size="small" onClick={() => confirm()}>
              OK
            </Button>
          </div>
        </div>
      ),
      onFilter: (value, record) => record.topic === value,
    },
    {
  title: "Result",
  dataIndex: "result",
  key: "result",
  align: "center",
  filterMultiple: true,

  render: (value, rowData) => {
    return rowData.is_skipped ? (
      <div className="h-3 w-3 border border-black rounded-full mx-auto"></div>
    ) : value ? (
      <CheckCircleTwoTone twoToneColor="#52c41a" />
    ) : (
      <CloseCircleTwoTone twoToneColor="#ff0000" />
    );
  },

  filterDropdown: ({
    setSelectedKeys,
    selectedKeys,
    confirm,
    clearFilters,
  }) => (
    <div style={{ padding: 8, width: 140 }}>
      <Checkbox.Group
        value={selectedKeys}
        options={[
          {
            label: "Correct",
            value: "CORRECT",
          },
          {
            label: "Wrong",
            value: "WRONG",
          },
          {
            label: "Skipped",
            value: "SKIPPED",
          },
        ]}
        onChange={(values) => setSelectedKeys(values)}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      />

      <div
        style={{
          marginTop: 10,
          textAlign: "right",
          borderTop: "1px solid #f0f0f0",
          paddingTop: 8,
        }}
      >
        <Button
          size="small"
          onClick={() => {
            clearFilters();
            confirm();
          }}
          style={{ marginRight: 8 }}
        >
          Reset
        </Button>

        <Button
          type="primary"
          size="small"
          onClick={() => confirm()}
        >
          OK
        </Button>
      </div>
    </div>
  ),

  onFilter: (value, record) => {
    if (value === "CORRECT") {
      return (
        record.result === true &&
        !record.is_skipped
      );
    }

    if (value === "WRONG") {
      return (
        record.result === false &&
        !record.is_skipped
      );
    }

    if (value === "SKIPPED") {
      return record.is_skipped === true;
    }

    return true;
  },
},
    {
      title: "Times Viewed",
      dataIndex: "times_visited",
      key: "times_visited",
      align: "center",
      sorter: (a, b) => a.times_visited - b.times_visited,
    },
    {
      title: (
        <div>
          Time on 1<sup>st</sup> Visit
        </div>
      ),
      dataIndex: "first_time_taken",
      key: "first_time_taken",
      align: "center",
      render: (value, rowData) => {
        return rowData.times_visited ? timeInMMSS(value) : "-";
      },
      sorter: (a, b) => (a.first_time_taken || 0) - (b.first_time_taken || 0),
    },
    {
      title: (
        <div>
          Time on 2<sup>nd</sup> Visit
        </div>
      ),
      dataIndex: "second_time_taken",
      key: "second_time_taken",
      align: "center",
      render: (value, rowData) => {
        return rowData.times_visited > 1 ? timeInMMSS(value) : "-";
      },
      sorter: (a, b) => a.second_time_taken - b.second_time_taken,
      hidden: test_type === "PRACTICE_TEST",
    },
    {
      title: (
        <div>
          Time on 3<sup>rd</sup> Visit
        </div>
      ),
      dataIndex: "third_time_taken",
      key: "third_time_taken",
      align: "center",
      render: (value, rowData) => {
        return rowData.times_visited > 2 ? timeInMMSS(value) : "-";
      },
      sorter: (a, b) => a.third_time_taken - b.third_time_taken,
      hidden: test_type === "PRACTICE_TEST",
    },
    {
  title: "Total Time",
  dataIndex: "total_time",
  key: "total_time",
  align: "center",
  render: (value, rowData) => {
    return rowData.times_visited ? timeInMMSS(value || 0) : "-";
  },
  sorter: (a, b) => (a.total_time || 0) - (b.total_time || 0),
},

    {
  title: "Selection History",
  dataIndex: "selection_history",
  key: "selection_history",
  render: (selection_history) => {
    if (!selection_history || selection_history.length === 0) {
      return "-";
    }

    const alphabets = ["A", "B", "C", "D", "E"];

    return selection_history
      .map((item) => {
        if (!item.selected_options || item.selected_options.length === 0) {
          return item.action_type === "SKIPPED"
            ? "Skipped"
            : item.action_type === "DESELECT"
            ? "Answer Removed"
            : "-";
        }

        return item.selected_options
          .map((opt) => {
            // MCQ option index
            if (typeof opt === "number") {
              return alphabets[opt];
            }

            // GRID-IN value
            return String(opt);
          })
          .join(",");
      })
      .join(" → ");
  },
},

    {
      title: "Marked",
      dataIndex: "marked",
      align: "center",
      key: "marked",
      render: (value) =>
        value ? (
          <Image
            src={BookmarkIcon}
            height={14}
            width={14}
            className="mx-auto"
          />
        ) : (
          "-"
        ),
    },
  ].filter(Boolean);;

  return (
    <>
      <div className="overflow-x-auto">
        <Table
          pagination={false}
          className="border-gray-200 border rounded report-table-custom [&_.ant-table-thead>tr>th]:!py-1.5 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1.5 [&_.ant-table-tbody>tr.ant-table-measure-row>td]:!p-0 [&_.ant-table-tbody>tr.ant-table-measure-row]:!h-0 [&_.ant-table-tbody>tr.report-row-white>td]:!bg-white [&_.ant-table-tbody>tr.report-row-orange>td]:!bg-[#FFF8EB] [&_.ant-table-tbody>tr.report-row-white:hover>td]:!bg-[#F9FAFB] [&_.ant-table-tbody>tr.report-row-orange:hover>td]:!bg-[#FFEED4]"
          columns={questionViewCols}
          dataSource={questions_data}
          scroll={{ x: 'max-content' }}
          rowClassName={(record, index) =>
            index % 2 === 0
              ? "report-row-white cursor-pointer"
              : "report-row-orange cursor-pointer"
          }
          onRow={(record, rowIndex) => ({
            onClick: () => handleQuestionClick(record, rowIndex),
          })}
        />
      </div>
      <Modal
        width="80rem"
        open={showModal}
       title={
  <div className="w-full pr-5">

    {/* Title */}
    <div className="flex items-center gap-2 text-sm font-medium mb-2">
      <span>
        Reviewing Question {currentQuestionIndex + 1}
      </span>

      
{(role === "admin" || role === "faculty") && modalData?.srno && (
  <>
    <span className="text-gray-400">|</span>

    <span className="text-sm text-gray-500">
      Question Id: {modalData.srno}
    </span>
  </>
)}

    </div>

    {/* Question Number Navigation */}
    <div className="w-full border-b border-gray-300 pb-3">
      <div className="flex justify-center items-center gap-2 overflow-x-auto">

        {questions_data.map((question, index) => {

          const isCurrent =
            index === currentQuestionIndex;

          const isSkipped =
            question.is_skipped === true;

          const isCorrect =
            question.result === true &&
            !isSkipped;

          const isWrong =
            question.result === false &&
            !isSkipped;

          let circleClass =
            "bg-gray-300 text-white";

          if (isCorrect) {
            circleClass =
              "bg-green-500 text-white";
          }

          if (isWrong) {
            circleClass =
              "bg-red-500 text-white";
          }

          if (isSkipped) {
            circleClass =
              "bg-gray-400 text-white";
          }

          return (
            <button
              key={question.question_id}
              type="button"
              onClick={() =>
                handleQuestionNumberClick(
                  question,
                  index
                )
              }
              className={`
                flex-shrink-0
                w-7
                h-7
                rounded-full
                flex
                items-center
                justify-center
                text-xs
                font-semibold
                transition-all
                duration-150
                

                ${circleClass}

                ${
                  isCurrent
                    ? "ring-4 ring-yellow-300"
                    : ""
                }
              `}
              title={`Question ${index + 1}`}
            >
              {index + 1}
            </button>
          );
        })}

      </div>
    </div>

  </div>
}
        centered
        onCancel={() => {
          setShowModal(false);
          setModalData({});
          setCurrentQuestionId(null);
          setSelectedOptions([]);
          setCurrentQuestionIndex(null);
        }}
        styles={{
  content: {
    height: "85vh",
  },
  body: {
    height: "calc(85vh - 150px)",
    overflowY: "auto",
    overflowX: "hidden",
  },
}}
        footer={
          <div className="flex justify-between items-center w-full">
            <button
              disabled={!questions_data.length || currentQuestionIndex === 0}
              onClick={() => handleNavigation(-1)}
              className="bg-gray-500 hover:bg-gray-600 text-white px-4 py-2 rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              ← Previous
            </button>

            

{role === "student" && (
  <div className="flex items-center gap-3">
    {/* Show Raise a doubt only if no doubt exists */}
    {!modalData.doubt_created && (
      
<RaiseDoubtModal
  question={currentQuestionId}
  section={section_id}
  course_subject={course_subject_id}
  test={test_id}
  onSuccess={() => fetchQuestionDetails(currentQuestionId)}
/>

    )}

    {/* Show backend message after a doubt is raised */}
    {modalData.doubt_created && (
      <span className="text-red-600 text-sm font-medium">
        {typeof modalData.doubt === "string" && modalData.doubt
          ? modalData.doubt
          : "You have already created a doubt about this question."}
      </span>
    )}

    {/* Comment button */}
    <Tooltip
      title={
        !modalData.doubt_created
          ? "Raise a doubt first to enable comments"
          : "Open doubt discussion"
      }
    >
      <Button
        icon={<CommentOutlined />}
        disabled={!modalData.doubt_created || !modalData.doubt_id}
        onClick={() => setCommentOpen(true)}
      >
        Comment
      </Button>
    </Tooltip>
  </div>
)}



            <button
              disabled={
                !questions_data.length ||
                currentQuestionIndex === questions_data.length - 1
              }
              onClick={() => handleNavigation(1)}
              className="bg-gray-500 hover:bg-gray-600 text-white px-4 py-2 rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Next →
            </button>
          </div>
        }
      >
        {Object.keys(modalData).length === 0 ? (
          <Loading />
        ) : (
          <>

            {/* Question Metadata */}
            <div className="border-b border-gray-200 pb-3 mb-4">
              <div className="flex items-center flex-wrap gap-x-3 gap-y-1.5 text-sm text-gray-700">
                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-gray-900">Difficulty:</span>
                  <span className="px-2 py-0.5 bg-gray-100 rounded text-xs font-medium">
                    {modalData.difficulty || "N/A"}
                  </span>
                </div>

                <span className="text-gray-300">•</span>

                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-gray-900">Question Type:</span>
                  <span>{modalData.question_type || "N/A"}</span>
                </div>

                <span className="text-gray-300">•</span>

                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-gray-900">Topic:</span>
                  <span>{modalData.topic || "N/A"}</span>
                </div>

                <span className="text-gray-300">•</span>

                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-gray-900">Sub Topic:</span>
                  <span>{modalData.sub_topic || "N/A"}</span>
                </div>

                <span className="text-gray-300">•</span>

                <div className="flex items-center gap-1.5">
                  <span className="font-semibold text-gray-900">Time Taken:</span>
                  <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded text-xs font-medium">
                    {modalData.time_taken ? timeInMMSS(modalData.time_taken) : "0s"}
                  </span>
                </div>

                {(test_type === "FULL_LENGTH_TEST" || sectionData?.test_type === "FULL_LENGTH_TEST" || sectionData?.test_type === "PRACTICE_TEST" || modalData.fastest_solve_time !== undefined) && (
                  <>
                    <span className="text-gray-300">•</span>

                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-gray-900">Fastest Solve Time:</span>
                      <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 rounded text-xs font-medium">
                        {modalData.fastest_solve_time ? timeInMMSS(modalData.fastest_solve_time) : "-"}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>




            <div className="w-full flex gap-8">
              {/* Reading Comprehension Passage */}
              {modalData.question_subtype === "READING_COMPREHENSION" && (
                <div className="flex-1 mx-auto border overflow-y-scroll overflow-x-hidden max-h-full">
                  <MathContent
                    cls="p-4"
                    content={modalData?.reading_comprehension_passage}
                  />
                </div>
              )}

              {/* Question Description */}
              <div className="flex-1 my-4 question-desc">
                <MathContent cls="px-2" content={modalData.description} />
              </div>
            </div>

            {/* MCQ Options */}
            {modalData.question_type === "MCQ" && (
              <div>
                <div className="font-bold my-3">Options:</div>

                <div className="grid grid-cols-1 lg:grid-cols-2 auto-rows-fr gap-x-8 gap-y-2">
                  {modalData.options?.map(({ description, is_correct }, index) => {
                    const isSelected = (selectedOptions ?? []).includes(index);
                    const isCorrect = is_correct;

                    let optionClass =
                      "bg-white border-2 rounded-md px-2 py-5";

                    if (isSelected && isCorrect)
                      optionClass =
                        "font-bold border-2 bg-green-200 rounded-md px-2 py-5";
                    else if (isSelected)
                      optionClass =
                        "font-bold border-2 bg-red-200 rounded-md px-2 py-5";
                    else if (isCorrect)
                      optionClass =
                        "font-bold border-2 bg-green-200 rounded-md px-2 py-5";

                    return (
                      <div key={index} className="flex w-full items-center gap-1">
                        <div>{alphatbetArray[index]}.</div>
                        <div className="flex-1">
                          <MathContent cls={optionClass} content={description} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Grid-In Type Question */}
            {modalData.question_type === "GRIDIN" && (
              <div>
                <div className="font-bold my-3">Your Answer:</div>
                <span className="border-2 border-r-4 rounded-lg px-2 py-1">
                  {selectedOptions}
                </span>
                <GridInOptions question={modalData} />
              </div>
            )}

            {/* Explanation */}
            {modalData.explanation && (
              <>
                <div className="font-bold mt-4 mb-2">Explanation:</div>
                <div className="bg-white border-2 p-2 rounded-md max-h-80 overflow-auto mb-3">
                  <MathContent cls="p-2" content={modalData.explanation} />
                </div>
              </>
            )}

          </>

        )}
      
</Modal>

{role === "student" &&
  modalData.doubt_created &&
  modalData.doubt_id && (
    <Comment
      open={commentOpen}
      setOpen={setCommentOpen}
      doubtId={modalData.doubt_id}
      data={
        typeof modalData.doubt === "object"
          ? modalData.doubt
          : {
              description:
                typeof modalData.doubt === "string"
                  ? modalData.doubt
                  : "Doubt discussion",
            }
      }
      role={role}
    />
  )}
</>

  );
}

export default ReportTable;

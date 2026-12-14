"use client";

import React, { useState, useEffect } from "react";
import {
  Card,
  Table,
  Tag,
  Button,
  DatePicker,
  TimePicker,
  Select,
  Typography,
  Space,
  Row,
  Col,
  Spin,
  Alert,
  Tooltip,
  Input,
  notification,
} from "antd";
import {
  SearchOutlined,
  CalendarOutlined,
  ClockCircleOutlined,
  UserOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  findAvailableFaculty,
  getBookableOptions,
} from "@/app/services/tutoringService";
import { getWorkingHours } from "@/app/services/availabilityService";
import SessionScheduleModal from "@/components/SessionScheduleModal";

const { Text, Title } = Typography;

export default function FindInstructors() {
  const [courses, setCourses] = useState([]);
  const [loadingCourses, setLoadingCourses] = useState(false);

  // Form State - dynamically initialized from faculty availability
  const [selectedDate, setSelectedDate] = useState(dayjs().add(1, "day"));
  const [startTime, setStartTime] = useState(dayjs().hour(9).minute(0));
  const [endTime, setEndTime] = useState(dayjs().hour(17).minute(0));
  const [userHasCustomTime, setUserHasCustomTime] = useState(false);
  const [duration, setDuration] = useState(15);
  const [selectedCourseId, setSelectedCourseId] = useState(null);
  const [selectedCourseSubjectId, setSelectedCourseSubjectId] = useState(null);

  // Search results
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState([]);
  const [resultsPage, setResultsPage] = useState(1);
  const [hasSearched, setHasSearched] = useState(false);

  // Modal State for instant scheduling
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [modalSessionType, setModalSessionType] = useState("ONE_TO_ONE");
  const [modalFacultyId, setModalFacultyId] = useState(null);
  const [modalFacultyName, setModalFacultyName] = useState("");
  const [modalDate, setModalDate] = useState(null);
  const [modalStartTime, setModalStartTime] = useState(null);
  const [modalCourseId, setModalCourseId] = useState(null);
  const [modalCourseSubjectId, setModalCourseSubjectId] = useState(null);

  // Fetch courses on mount
  useEffect(() => {
    const fetchTree = async () => {
      setLoadingCourses(true);
      try {
        const res = await getBookableOptions();
        setCourses(res.data || []);
      } catch (err) {
        console.error("Failed to load course options:", err);
      } finally {
        setLoadingCourses(false);
      }
    };
    fetchTree();
  }, []);

  // Fetch faculty availability hours for the selected date to reflect actual working schedule
  useEffect(() => {
    const syncWorkingHours = async () => {
      try {
        const dateStr = selectedDate ? selectedDate.format("YYYY-MM-DD") : null;
        const res = await getWorkingHours(null, dateStr);
        const data = res.data || {};
        if (data.default_start_time && !userHasCustomTime) {
          const [sH, sM] = data.default_start_time.split(":").map(Number);
          setStartTime(dayjs().hour(sH).minute(sM || 0));
        }
        if (data.default_end_time && !userHasCustomTime) {
          const [eH, eM] = data.default_end_time.split(":").map(Number);
          setEndTime(dayjs().hour(eH).minute(eM || 0));
        }
      } catch (err) {
        console.error("Failed to load working hours bounds:", err);
      }
    };
    syncWorkingHours();
  }, [selectedDate, userHasCustomTime]);

  const selectedCourse = courses.find((c) => c.course_id === selectedCourseId);
  const availableSubjects = selectedCourse?.subjects || [];

  const handleDurationChange = (newDur) => {
    setDuration(newDur);
    if (startTime && (!endTime || endTime.isBefore(startTime.add(newDur, "minute")))) {
      setEndTime(startTime.add(newDur, "minute"));
    }
  };

  const handleStartTimeChange = (val) => {
    setUserHasCustomTime(true);
    setStartTime(val);
    if (val && duration) {
      if (!endTime || endTime.isBefore(val.add(duration, "minute"))) {
        setEndTime(val.add(duration, "minute"));
      }
    }
  };

  const handleSearch = async () => {
    if (!selectedDate) {
      notification.error({ message: "Please select a date." });
      return;
    }
    if (!startTime || !endTime) {
      notification.error({ message: "Please specify start and end times." });
      return;
    }
    if (endTime.isBefore(startTime) || endTime.isSame(startTime)) {
      notification.error({ message: "End time must be after start time." });
      return;
    }
    if (!selectedCourseId) {
      notification.error({ message: "Please select a Course." });
      return;
    }
    if (!selectedCourseSubjectId) {
      notification.error({ message: "Please select a Subject." });
      return;
    }

    setSearching(true);
    setHasSearched(true);
    setResultsPage(1);
    try {
      const params = {
        date: selectedDate.format("YYYY-MM-DD"),
        start_time: startTime.format("HH:mm:ss"),
        end_time: endTime.format("HH:mm:ss"),
        duration: duration || 15,
        course_id: selectedCourseId,
        course_subject_id: selectedCourseSubjectId,
      };

      const res = await findAvailableFaculty(params);
      setResults(res.data || []);
    } catch (err) {
      console.error("Failed to search available faculty:", err);
      notification.error({
        message: "Search failed",
        description: err?.response?.data?.detail || "Could not execute faculty availability search.",
      });
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const openScheduleModal = (facultyId, facultyName, firstSlotTime) => {
    setModalSessionType("ONE_TO_ONE");
    setModalFacultyId(facultyId);
    setModalFacultyName(facultyName || "");
    setModalDate(selectedDate ? selectedDate.format("YYYY-MM-DD") : null);
    setModalStartTime(firstSlotTime || (startTime ? startTime.format("HH:mm") : null));
    setModalCourseId(selectedCourseId);
    setModalCourseSubjectId(selectedCourseSubjectId);
    setScheduleModalOpen(true);
  };

  const columns = [
    {
      title: "Faculty",
      key: "faculty",
      sorter: (a, b) => (a.faculty_name || "").localeCompare(b.faculty_name || ""),
      render: (_, r) => (
        <div>
          <div className="font-semibold text-[14px]">{r.faculty_name}</div>
          <div className="text-xs text-[#8c8c8c]">{r.faculty_email}</div>
        </div>
      ),
    },
    {
      title: "Match Status",
      dataIndex: "match_status",
      key: "match_status",
      width: 140,
      sorter: (a, b) => (a.match_status || "").localeCompare(b.match_status || ""),
      render: (status) => {
        switch (status) {
          case "AVAILABLE":
            return <Tag color="success">Available</Tag>;
          case "HOLIDAY":
            return <Tag color="error">Holiday</Tag>;
          case "ON_LEAVE":
            return <Tag color="warning">On Leave</Tag>;
          case "OUTSIDE_HOURS":
            return <Tag color="default">Outside Hours</Tag>;
          case "BUSY_1TO1":
            return <Tag color="processing">Busy (1 on 1)</Tag>;
          case "BUSY_GROUP":
            return <Tag color="orange">Busy (Group)</Tag>;
          default:
            return <Tag>{status}</Tag>;
        }
      },
    },
    {
      title: "Details",
      dataIndex: "status_detail",
      key: "status_detail",
      sorter: (a, b) => (a.status_detail || "").localeCompare(b.status_detail || ""),
      render: (detail) => (
        <span className="text-[13px] text-[#595959]">{detail}</span>
      ),
    },
    {
      title: "Action",
      key: "actions",
      width: 170,
      render: (_, r) => {
        const isFree = r.match_status === "AVAILABLE";
        const reason = !isFree
          ? `Cannot schedule: ${r.status_detail || "Faculty is unavailable"}`
          : "";

        const scheduleBtn = (
          <Button
            type="primary"
            size="small"
            disabled={!isFree}
            onClick={() => openScheduleModal(r.faculty_id, r.faculty_name, r.first_available_slot)}
            className={
              isFree
                ? "bg-[#f59403] border-[#f59403] text-white font-medium"
                : undefined
            }
          >
            Schedule Session
          </Button>
        );

        return !isFree ? (
          <Tooltip title={reason}>
            <span>{scheduleBtn}</span>
          </Tooltip>
        ) : (
          scheduleBtn
        );
      },
    },
  ];

  return (
    <div>
      {/* Search Filter Box */}
      <Card>
        <div>
          <Title level={4} className="!m-0 !font-semibold">
            Find Available Faculty
          </Title>
          <Text type="secondary" className="mb-2.5">
            Find faculty free for a specific date, time window, course, and subject.
          </Text>
        </div>

        <Row gutter={[16, 16]}>
          <Col xs={24} sm={12} md={6}>
            <label className="block text-xs font-semibold mb-1">
              Date <span className="text-[red]">*</span>
            </label>
            <DatePicker
              value={selectedDate}
              onChange={(d) => setSelectedDate(d)}
              className="w-full"
              disabledDate={(c) => c && c.isBefore(dayjs().startOf("day"))}
            />
          </Col>

          <Col xs={24} sm={12} md={4}>
            <label className="block text-xs font-semibold mb-1">
              Start Time <span className="text-[red]">*</span>
            </label>
            <TimePicker
              format="HH:mm"
              minuteStep={15}
              value={startTime}
              onChange={handleStartTimeChange}
              className="w-full"
            />
          </Col>

          <Col xs={24} sm={12} md={4}>
            <label className="block text-xs font-semibold mb-1">
              End Time <span className="text-[red]">*</span>
            </label>
            <TimePicker
              format="HH:mm"
              minuteStep={15}
              value={endTime}
              onChange={(val) => {
                setUserHasCustomTime(true);
                setEndTime(val);
              }}
              className="w-full"
            />
          </Col>

          <Col xs={24} sm={12} md={4}>
            <label className="block text-xs font-semibold mb-1">
              Duration
            </label>
            <Select
              value={duration}
              onChange={handleDurationChange}
              className="w-full"
              options={[
                { value: 15, label: "15 mins" },
                { value: 30, label: "30 mins" },
                { value: 60, label: "60 mins (1 hr)" },
                { value: 90, label: "90 mins (1.5 hr)" },
                { value: 120, label: "120 mins (2 hr)" },
              ]}
            />
          </Col>

          <Col xs={24} sm={12} md={6}>
            <label className="block text-xs font-semibold mb-1">
              Course <span className="text-[red]">*</span>
            </label>
            <Select
              placeholder="Select Course"
              value={selectedCourseId}
              onChange={(cId) => {
                setSelectedCourseId(cId);
                setSelectedCourseSubjectId(null);
              }}
              className="w-full"
              options={courses.map((c) => ({
                value: c.course_id,
                label: c.course_name,
              }))}
            />
          </Col>

          <Col xs={24} sm={12} md={6}>
            <label className="block text-xs font-semibold mb-1">
              Subject <span className="text-[red]">*</span>
            </label>
            <Select
              placeholder={selectedCourseId ? "Select Subject" : "Select Course first"}
              value={selectedCourseSubjectId}
              onChange={(csId) => setSelectedCourseSubjectId(csId)}
              disabled={!selectedCourseId}
              className="w-full"
              options={availableSubjects.map((s) => ({
                value: s.course_subject_id,
                label: s.subject_name,
              }))}
            />
          </Col>

          <Col xs={24} sm={24} md={18} className="flex items-end">
            <Button
              type="primary"
              icon={<SearchOutlined />}
              onClick={handleSearch}
              loading={searching}
              className="min-w-[160px] bg-[#f59403] border-[#f59403] text-white font-semibold"
            >
              Search Faculty
            </Button>
          </Col>
        </Row>
      </Card>

      {/* Results Table */}
      {hasSearched && (
        <Card
          className="rounded-lg shadow-[0_1px_3px_rgba(0,0,0,0.05)]"
          bodyStyle={{ padding: "16px 20px" }}
        >
          <div className="mb-4 flex justify-between">
            <Text strong className="text-[15px]">
              Faculty Search Results ({results.length})
            </Text>
            <Text type="secondary" className="text-xs">
              Window: {selectedDate?.format("YYYY-MM-DD")}{" "}
              {startTime?.format("HH:mm")} - {endTime?.format("HH:mm")}
            </Text>
          </div>

          <Table
            dataSource={results}
            columns={columns}
            rowKey="faculty_id"
            loading={searching}
            rowClassName={(record, index) => (index % 2 === 0 ? "bg-even-color" : "bg-odd-color")}
            pagination={{
              current: resultsPage,
              pageSize: 10,
              total: results.length,
              onChange: (p) => setResultsPage(p),
              showSizeChanger: false,
              position: ["bottomRight"],
              showTotal: (totalCount, range) => {
                let inputValue = "";
                const maxPages = Math.ceil(totalCount / 10) || 1;

                const handleGoToPage = () => {
                  const p = Number(inputValue);
                  if (p >= 1 && p <= maxPages) {
                    setResultsPage(p);
                  }
                };

                return (
                  <div className="flex items-center gap-2 text-xs">
                    <span>
                      Showing {range[0]}–{range[1]} of {totalCount}
                    </span>
                    <span>| Go to page:</span>
                    <Input
                      type="number"
                      min={1}
                      max={maxPages}
                      size="small"
                      className="w-[65px]"
                      onChange={(e) => (inputValue = e.target.value)}
                      onPressEnter={handleGoToPage}
                    />
                    <Button
                      type="primary"
                      size="small"
                      onClick={handleGoToPage}
                      className="bg-[#F59403] hover:bg-[#e08500] border-none text-white text-xs px-2"
                    >
                      Go
                    </Button>
                  </div>
                );
              },
            }}
            locale={{
              emptyText: "No faculty members found for the selected criteria.",
            }}
          />
        </Card>
      )}

      {/* Integrated Session Schedule Modal */}
      {scheduleModalOpen && (
        <SessionScheduleModal
          open={scheduleModalOpen}
          onCancel={() => setScheduleModalOpen(false)}
          onSuccess={() => {
            setScheduleModalOpen(false);
            handleSearch();
          }}
          role="admin"
          initialSessionType={modalSessionType}
          initialFacultyId={modalFacultyId}
          initialFacultyName={modalFacultyName}
          initialDate={modalDate}
          initialStartTime={modalStartTime}
          initialCourseId={modalCourseId}
          initialCourseSubjectId={modalCourseSubjectId}
        />
      )}
    </div>
  );
}

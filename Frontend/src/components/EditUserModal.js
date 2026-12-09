import { EditOutlined } from "@ant-design/icons";
import React, { useEffect, useState } from "react";
import { Form, Modal, Select, Input, Button, DatePicker, Row, Col } from "antd";
import { useForm } from "antd/es/form/Form";
import { editUser, getRoles, getUsersByRole } from "@/app/services/authService";
import { getCoursesInsideAuth, getSubjectsByCourse } from "@/app/services/courseService";
import { useGlobalContext } from "@/context/store";
import { useCountryCode } from "@/hooks/useCountryCode";

function EditUserModal({ recordData, updated, setUpdated, customTrigger }) {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [form] = useForm();

  const [facultyOptions, setFacultyOptions] = useState([]);
  const [mentorOptions, setMentorOptions] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const { roles } = useGlobalContext();
  const [isSubmitDisabled, setIsSubmitDisabled] = useState(true);

  const {
    countryCodes,
    selectedCountryCode,
    setSelectedCountryCode,
    parsePhoneNumber,
    formatPhoneNumber,
  } = useCountryCode("+91", recordData?.phone_number);

  const [courseOptions, setCourseOptions] = useState([]);
  const [facultyTeaches, setFacultyTeaches] = useState([]);
  const [teachingCourse, setTeachingCourse] = useState(null);
  const [teachingSubject, setTeachingSubject] = useState(null);
  const [teachingSubjectsList, setTeachingSubjectsList] = useState([]);
  const [loadingSubjects, setLoadingSubjects] = useState(false);

  const showModal = () => {
    setIsModalOpen(true);
  };
  const handleOk = () => {
    setIsModalOpen(false);
  };
  const handleCancel = () => {
    setIsModalOpen(false);
  };

  useEffect(() => {
    if (!isModalOpen) return;

    setIsSubmitDisabled(false);

    if (recordData.role_name === "faculty") {
      setFacultyTeaches(
        (recordData.teaches || []).map((t) => ({
          course_id: t.course_id,
          course_name: t.course_name,
          subject_id: t.subject_id,
          subject_name: t.subject_name,
          course_subject_id: t.course_subject_id,
        }))
      );

      getCoursesInsideAuth()
        .then((res) => {
          setCourseOptions(res?.data || []);
        })
        .catch(console.error);
    }

    if (recordData.role_name == "student") {
      getUsersByRole({
        role: roles.find(({ name }) => name == "faculty").id,
      }).then((res) => {
        setFacultyOptions(
          res.data.results.map((user) => {
            return {
              label: user.name,
              value: user.id,
            };
          })
        );
      });

      getUsersByRole({
        role: roles.find(({ name }) => name == "mentor").id,
      }).then((res) => {
        setMentorOptions(
          res.data.results.map((user) => {
            return {
              label: user.name,
              value: user.id,
            };
          })
        );
      });
    }
  }, [isModalOpen]);

  const handleTeachingCourseChange = (courseId) => {
    setTeachingCourse(courseId);
    setTeachingSubject(null);
    if (courseId) {
      setLoadingSubjects(true);
      getSubjectsByCourse(courseId)
        .then((res) => {
          setTeachingSubjectsList(res?.data || []);
        })
        .catch(console.error)
        .finally(() => setLoadingSubjects(false));
    } else {
      setTeachingSubjectsList([]);
    }
  };

  const handleAddTeaching = () => {
    if (!teachingCourse || !teachingSubject) return;
    const exists = facultyTeaches.some(
      (item) => item.course_id === teachingCourse && item.subject_id === teachingSubject
    );
    if (exists) return;

    const courseObj = courseOptions.find((c) => c.id === teachingCourse);
    const subjectObj = teachingSubjectsList.find((s) => s.id === teachingSubject);

    setFacultyTeaches([
      ...facultyTeaches,
      {
        course_id: teachingCourse,
        course_name: courseObj?.name || "",
        subject_id: teachingSubject,
        subject_name: subjectObj?.name || "",
        course_subject_id: subjectObj?.course_subject_id,
      },
    ]);
    setTeachingSubject(null);
    setIsSubmitDisabled(false);
  };

  const handleRemoveTeaching = (index) => {
    setFacultyTeaches(facultyTeaches.filter((_, i) => i !== index));
    setIsSubmitDisabled(false);
  };

  function handleSubmit(formData) {
    setLoading(true);

    // Format phone number with country code
    const payload = {
      ...formData,
      phone_number: `${selectedCountryCode}${formData.phone_number}`
    };

    if (recordData.role_name === "faculty") {
      payload.teaches = facultyTeaches.map((t) => ({
        course_id: t.course_id,
        subject_id: t.subject_id,
      }));
    }

    editUser(recordData.id, payload)
      .then((res) => {
        form.resetFields();

        setUpdated(!updated);
        handleCancel();
      })
      .catch((err) => console.log(err))
      .finally(() => setLoading(false));
  }

  const handlePhoneNumberChange = (e) => {
    const filteredValue = e.target.value.replace(/\D/g, "");
    form.setFieldsValue({ phone_number: filteredValue });
  };

  const onFieldsChange = (_, allFields) => {
    const isFormValid = allFields.every((field) => {
      if (!field.value || field.errors.length > 0) {
        return false;
      }
      return true;
    });
    setIsSubmitDisabled(!isFormValid);
  };

  return (
    <>
      <style jsx global>{`
        /* Country Code Select Styling */
        .country-code-select .ant-select-selector {
          border: none !important;
          border-right: 1px solid #E5E7EB !important;
          box-shadow: none !important;
          background: transparent !important;
          padding: 0 12px 0 12px !important;
          margin-right: 12px !important;
        }
        .country-code-select .ant-select-selection-search {
          left: 8px !important;
        }
        .country-code-select .ant-select-selection-item {
          padding: 0 !important;
          font-weight: 500;
          color: #374151;
        }
        .country-code-select .ant-select-arrow {
          color: #6B7280;
          right: 0 !important;
        }
        .country-code-select:hover .ant-select-selector {
          border-right: 1px solid #D1D5DB !important;
        }
        .country-code-select.ant-select-focused .ant-select-selector {
          border-right: 1px solid #0071BC !important;
        }
        /* Phone Input Unified Styling */
        .phone-input-wrapper .ant-input-wrapper {
          border: 1px solid #d9d9d9;
          border-radius: 8px;
          transition: all 0.2s;
        }
        .phone-input-wrapper .ant-input-wrapper:hover {
          border-color: #4096ff;
        }
        .phone-input-wrapper .ant-input-wrapper:focus-within {
          border-color: #0071BC;
          box-shadow: 0 0 0 2px rgba(0, 113, 188, 0.1);
        }
        .phone-input-wrapper .ant-input {
          border: none !important;
          box-shadow: none !important;
          padding-left: 12px !important;
        }
        .phone-input-wrapper .ant-input-group-addon {
          border: none !important;
          background: transparent !important;
          padding: 0 !important;
        }
      `}</style>
      {customTrigger ? (
        <span onClick={showModal} className="cursor-pointer">
          {customTrigger}
        </span>
      ) : (
        <EditOutlined onClick={showModal} className="mr-2 cursor-pointer text-gray-600 hover:text-blue-600 transition-colors duration-300" />
      )}
      <Modal
        width={560}
        title={<div className=" text-2xl font-semibold">Edit User</div>}
        open={isModalOpen}
        // onOk={handleOk}
        footer={false}
        onCancel={handleCancel}
        closable={false}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={handleSubmit}
          initialValues={{
            ...recordData,
            phone_number: parsePhoneNumber(recordData?.phone_number),
            course: recordData?.course_details?.course_name,
          }}
          onFieldsChange={onFieldsChange}
        >
          {/* <Row className="space-x-4"> */}
          <Row>
            <Col span={24}>
              <Form.Item
                label="Name"
                name="name"
                labelAlign="left"
                labelCol={{ span: 10 }}
                wrapperCol={{ span: 24 }}
                rules={[
                  {
                    required: true,
                    message: "Please input your name!",
                  },
                ]}
              >
                <Input className="w-full" />
              </Form.Item>

              <Form.Item
                colon={false}
                label={<div className="mr-7">Email:</div>}
                name="email"
                labelAlign="left"
                labelCol={{ span: 10 }}
                wrapperCol={{ span: 24 }}
                rules={[
                  {
                    required: true,
                    message: "Please input your email!",
                  },
                  {
                    type: "email",
                    message: "The input is not a valid email!",
                  },
                ]}
              >
                <Input />
              </Form.Item>

              <Form.Item
                label="Contact Number"
                name="phone_number"
                labelAlign="left"
                labelCol={{ span: 10 }}
                wrapperCol={{ span: 24 }}
                rules={[
                  {
                    required: true,
                    message: "Please enter your contact number!",
                  },
                  {
                    pattern: /^\d{10}$/,
                    message: "Contact number must be exactly 10 digits long",
                  },
                ]}
              >
                <Input
                  maxLength={10}
                  onChange={handlePhoneNumberChange}
                  className="rounded-lg phone-input-wrapper"
                  addonBefore={
                    <Select
                      showSearch
                      value={selectedCountryCode}
                      onChange={(value) => setSelectedCountryCode(value)}
                      style={{ width: 90 }}
                      bordered={false}
                      optionLabelProp="label"
                      dropdownMatchSelectWidth={false}
                      optionFilterProp="children"
                      filterOption={(input, option) =>
                        (option.countryName || '').toLowerCase().includes(input.toLowerCase()) ||
                        String(option.value).includes(input)
                      }
                      dropdownStyle={{ zIndex: 10000, width: 300 }}
                      className="country-code-select"
                    >
                      {countryCodes.map((country) => (
                        <Select.Option
                          key={country.cca2}
                          value={country.code}
                          label={country.code}
                          countryName={country.name}
                        >
                          <div className="flex items-center gap-2">
                            <span>{country.name}</span>
                            <span className="text-gray-400">({country.code})</span>
                          </div>
                        </Select.Option>
                      ))}
                    </Select>
                  }
                />
              </Form.Item>
            </Col>
          </Row>

          {recordData.role_name === "faculty" && (
            <div className="mb-5 p-3.5 bg-gray-50 border border-gray-200 rounded-xl">
              <div className="mb-2.5">
                <div className="text-sm font-semibold text-gray-800">
                  Courses &amp; Subjects they teach
                </div>
                <div className="text-xs text-gray-500">
                  Faculty without a mapping cannot be selected for sessions.
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                <div className="md:col-span-5">
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    Course
                  </label>
                  <Select
                    showSearch
                    value={teachingCourse}
                    onChange={handleTeachingCourseChange}
                    options={courseOptions.map((c) => ({
                      value: c.id,
                      label: c.name,
                    }))}
                    placeholder="Select Course"
                    className="w-full"
                    filterOption={(input, option) =>
                      (option?.label || "").toLowerCase().includes(input.toLowerCase())
                    }
                    allowClear
                  />
                </div>

                <div className="md:col-span-5">
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    Subject
                  </label>
                  <Select
                    showSearch
                    value={teachingSubject}
                    onChange={(val) => setTeachingSubject(val)}
                    options={teachingSubjectsList.map((s) => ({
                      value: s.id,
                      label: s.name,
                    }))}
                    placeholder={
                      !teachingCourse
                        ? "Select course first"
                        : loadingSubjects
                          ? "Loading..."
                          : "Select Subject"
                    }
                    disabled={!teachingCourse || loadingSubjects}
                    className="w-full"
                    filterOption={(input, option) =>
                      (option?.label || "").toLowerCase().includes(input.toLowerCase())
                    }
                    allowClear
                  />
                </div>

                <div className="md:col-span-2">
                  <Button
                    type="primary"
                    disabled={!teachingCourse || !teachingSubject}
                    onClick={handleAddTeaching}
                    className="w-full"
                  >
                    Add
                  </Button>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {facultyTeaches.length === 0 ? (
                  <div className="text-xs text-gray-400 italic py-1">
                    No courses or subjects mapped yet.
                  </div>
                ) : (
                  facultyTeaches.map((item, index) => (
                    <span
                      key={`${item.course_id}-${item.subject_id}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-50 text-[#0071BC] border border-blue-200"
                    >
                      <span>
                        <strong className="text-gray-900">{item.course_name}</strong> - {item.subject_name}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveTeaching(index)}
                        className="hover:text-red-500 font-bold ml-1 text-sm leading-none focus:outline-none cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>
          )}

          <Row className="" gutter={[8, 16]}>
            <Col span={12}>
              <Button className="w-full" onClick={() => handleCancel()}>
                Cancel
              </Button>
            </Col>
            <Col span={12}>
              <Button
                className="w-full"
                type="primary"
                htmlType="submit"
                loading={loading}
                disabled={isSubmitDisabled}
              >
                Update
              </Button>
            </Col>
          </Row>
        </Form>
      </Modal>
    </>
  );
}

export default EditUserModal;
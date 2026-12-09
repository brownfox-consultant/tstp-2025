import { getRoles, getUsersByRole } from "@/app/services/authService";
import { getCoursesInsideAuth } from "@/app/services/courseService";
import {
  DeleteTwoTone,
  FilterFilled,
  SearchOutlined,
  UploadOutlined,
  ExclamationCircleFilled,
  MoreOutlined,
} from "@ant-design/icons";
import {
  Table,
  Input,
  Space,
  Button,
  Tag,
  Popconfirm,
  Dropdown,
  Pagination,
  Tabs,
  Modal,
  notification,
  Upload, message, Select, Tooltip,
} from "antd";
import React, { useEffect, useState, useRef } from "react";
import EditStudentUserModal from "../EditStudentUserModal";
import EditUserModal from "../EditUserModal";
// import Image from "next/image";
// import downArrowIcon from "../../../public/icons/down-arrow.svg";
// import arrowUpCircle from "../../../public/icons/arrowupcircle.svg";
// import arrowDownCircle from "../../../public/icons/arrowdowncircle.svg";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { deleteUser } from "@/app/services/authService";
import axios from "axios";
import { BASE_URL } from "@/app/constants/apiConstants";
import TestList from "@/components/TestList";
import TestList_admin_user from "../TestList_admin_user";
import PracticeTestsList_admin_uer from "@/components/PracticeTestsList_admin_uer";
import { impersonateUser } from "@/app/services/authService";
import { useGlobalContext } from "@/context/store";
import AssignTestModal from "../AssignTestModal";


const { confirm } = Modal;

const formatPhoneNumberDisplay = (text) => {
  if (!text) return <span className="text-gray-400">N/A</span>;
  const match = String(text).match(/^(\+\d+)(\d{10})$/);
  if (match) {
    return (
      <>
        {match[1]} {match[2]}
      </>
    );
  }
  return <>{text}</>;
};

function AllUsersTable({ tabKey, api }) {
  const [loading, setLoading] = useState(false);
  const [dataList, setDataList] = useState([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [current, setCurrent] = useState(null);
  const [total, setTotal] = useState(null);
  const [totalPages, setTotalPages] = useState(null);
  const [filterItems, setFilterItems] = useState([]);
  const [filterKey, setFilterKey] = useState("");
  const [courseOptions, setCourseOptions] = useState([]);
  const [searchText, setSearchText] = useState("");
  const [searchedColumn, setSearchedColumn] = useState("");
  const [updated, setUpdated] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [isDropdownVisible, setIsDropdownVisible] = useState(false);
  const [menuKey, setMenuKey] = useState([""]);
  // showResultModal was replaced by page redirection
  const [student_id, set_student_id] = useState(null);
  const [statusLoadingMap, setStatusLoadingMap] = useState({});
  const [studentName, setStudentName] = useState("");
  const [ordering, setOrdering] = useState("");
  const [pageSize, setPageSize] = useState(15);
  const { setRole, setUserId, setUserName } = useGlobalContext();
  const adminEmail = typeof window !== "undefined" ? window.localStorage?.getItem("email") : "";
  const [showAssignTestModal, setShowAssignTestModal] = useState(false);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [selectedRole, setSelectedRole] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [courseFilter, setCourseFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [courseDetailRecord, setCourseDetailRecord] = useState(null);


  const searchInput = useRef(null);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  console.log(pathname);

  const submitBulkUpload = async () => {
    if (!selectedRole) {
      return message.error("Please select a role");
    }

    if (!selectedFile) {
      return message.error("Please select an Excel file");
    }

    try {
      setBulkLoading(true);

      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("role", selectedRole);

      const response = await axios.post(
        `${BASE_URL}/api/user/bulk-register/`,
        formData,
        {
          withCredentials: true,
          headers: {
            "Content-Type": "multipart/form-data",
            "X-CSRFToken": typeof window !== "undefined" ? window.localStorage?.getItem("csrfToken") : "",
          },
        }
      );

      notification.success({
        message: "Bulk Registration Completed",
        description: (
          <div>
            <div>Created: {response.data.created_count}</div>
            <div>Skipped: {response.data.skipped_count}</div>
            <div>Errors: {response.data.error_count}</div>
          </div>
        ),
      });

      setBulkModalOpen(false);
      setSelectedFile(null);
      setSelectedRole(null);
      setUpdated((prev) => !prev);
    } catch (error) {
      console.log(error);
      message.error(
        error?.response?.data?.error || "Bulk upload failed"
      );
    } finally {
      setBulkLoading(false);
    }
  };

  const downloadBulkRegistrationTemplate = () => {
    const headers = [
      "name",
      "email",
      "phone_number",
      "alternative_number",
      "address",
      "dob (YYYY-MM-DD)",
      "blood_group",
      "courses (comma-separated)",
    ];
    const csv = `${headers.join(",")}\r\n`;
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "user_bulk_upload_template.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  };



  useEffect(() => {
    getRoles().then((res) => {
      //   setOptions(res.data);
      setFilterItems([
        { key: "", label: "All" },
        ...res.data
          .filter(({ name }) => name !== "admin")
          .map(({ id, name, label }) => {
            return { key: id, label };
          }),
      ]);
    });

    getCoursesInsideAuth()
      .then((res) => {
        setCourseOptions(res.data);
      })
      .catch((err) => console.log(err));
  }, []);

  useEffect(() => {
    const handleKeyPress = (event) => {
      if (isDropdownVisible) {
        const char = String.fromCharCode(event.which).toLowerCase();
        const matchedItem = filterItems.find((item) =>
          item.label.toLowerCase().startsWith(char),
        );
        if (matchedItem) {
          setFilterKey(matchedItem.key);
          dropDownOnClick({ key: matchedItem.key });
          // setIsDropdownVisible(false); // Optional: close the dropdown after selection
        }
      }
    };

    if (isDropdownVisible) {
      document.addEventListener("keypress", handleKeyPress);
    } else {
      document.removeEventListener("keypress", handleKeyPress);
    }

    return () => {
      document.removeEventListener("keypress", handleKeyPress);
    };
  }, [isDropdownVisible, filterItems]);

  const handleLoginAsUser = (record) => {
    impersonateUser(record.id)
      .then((res) => {
        const {
          role,
          role_name,
          id,
          csrf_token,
          name,
          email,
          subscription_type,
        } = res.data;

        // Clear previous session data
        localStorage.clear();

        // Store impersonated user
        localStorage.setItem("name", name);
        localStorage.setItem("email", email);
        localStorage.setItem("id", id);
        localStorage.setItem("role_name", role_name);
        localStorage.setItem("csrfToken", csrf_token);
        localStorage.setItem("subscription_type", subscription_type);
        localStorage.setItem("impersonating", "true");
        if (res.data.is_one_to_one !== undefined) {
          const is1to1 = String(Boolean(res.data.is_one_to_one));
          localStorage.setItem("student_is_1to1", is1to1);
          document.cookie = `student_is_1to1=${is1to1}; path=/; max-age=31536000; SameSite=Lax`;
        }
        sessionStorage.setItem("just_logged_in", "true");

        const dashboardUrl = `/tstp/${role_name}/${id}/dashboard`;

        window.open(dashboardUrl, "_blank");

        // window.location.href = "/logout"; // OR admin logout route
      })
      .catch((err) => {
        console.error("Impersonation failed", err);
      });
  };

  const fetchUsers = async ({
  role,
  course = "",
  status = "",
  page = 1,
  search = "",
  ordering = "",
  page_size = 15,
}) => {
  setLoading(true);

  try {
    const params = {};

    if (role) params.role = role;
    if (course) params.course = course;
    if (status) params.status = status;
    if (search) params.search = search;
    if (page) params.page = page;
    if (ordering) params.ordering = ordering;
    if (page_size) params.page_size = page_size;

    const response = await axios.get(`${BASE_URL}/api/user/`, {
      params,
      withCredentials: true,
    });

    const { results, count, current_page, total_pages } = response.data;

    setDataList(results);
    setTotal(count);
    setCurrent(current_page);
    setTotalPages(total_pages);
  } catch (err) {
    console.error(err);
  } finally {
    setLoading(false);
  }
};

  const FIELD_MAP = {
    role_label: "role_label",
    name: "name",
    email: "email",
    phone_number: "phone_number",
    is_active: "is_active",
    user_type: "user_type",
  };

 const handleTableChange = (pagination, filters, sorter) => {
  let order = "";

  if (sorter && sorter.field) {
    const field = FIELD_MAP[sorter.field] || sorter.field;
    order = sorter.order === "ascend" ? field : `-${field}`;
  }

  // Role filter
  const selectedRoles = filters?.role_label || [];
  const roleParam = selectedRoles.join(",");

  // Course filter
  const selectedCourses = filters?.course || [];
  const courseParam = selectedCourses.join(",");

  // Status filter
  const selectedStatuses = filters?.is_active || [];

  let statusParam = "";

  if (selectedStatuses.length === 1) {
    statusParam = selectedStatuses[0] ? "active" : "inactive";
  }

  console.log("Role:", roleParam);
  console.log("Course:", courseParam);
  console.log("Status:", statusParam);

  setFilterKey(roleParam);
  setCourseFilter(courseParam);
  setStatusFilter(statusParam);
  setOrdering(order);
  setCurrent(pagination.current);

  fetchUsers({
    role: roleParam,
    course: courseParam,
    status: statusParam,
    page: pagination.current,
    search: searchText,
    ordering: order,
    page_size: pageSize,
  });
};

  useEffect(() => {
  fetchUsers({
    role: filterKey,
    course: courseFilter,
    status: statusFilter,
    page: current,
    search: searchText,
    ordering,
    page_size: pageSize,
  });
}, [
  filterKey,
  courseFilter,
  statusFilter,
  updated,
  current,
  searchText,
  ordering,
  pageSize,
]);

 const downloadStudentReports = async (
  studentId,
  studentName
) => {
  try {
    setLoading(true);

    message.loading({
      content: `Generating all reports for ${studentName}...`,
      key: "studentReports",
    });

    const response = await axios.get(
      `${BASE_URL}/api/test/download-all-student-reports/`,
      {
        params: {
          student_id: studentId,
        },
        responseType: "blob",
        withCredentials: true,
      }
    );

    const blob = new Blob(
      [response.data],
      {
        type: "application/pdf",
      }
    );

    const url =
      window.URL.createObjectURL(blob);

    const link =
      document.createElement("a");

    link.href = url;

    link.download =
      `${studentName}_all_test_reports.pdf`;

    document.body.appendChild(link);

    link.click();

    link.remove();

    window.URL.revokeObjectURL(url);

    message.success({
      content:
        "All test reports downloaded successfully.",
      key: "studentReports",
    });

  } catch (error) {

    console.error(
      "Download student reports failed:",
      error
    );

    let errorMessage =
      "Failed to download student reports.";

    try {

      if (
        error?.response?.data instanceof Blob
      ) {

        const text =
          await error.response.data.text();

        const data =
          JSON.parse(text);

        errorMessage =
          data?.detail || errorMessage;
      }

    } catch (parseError) {
      console.error(parseError);
    }

    message.error({
      content: errorMessage,
      key: "studentReports",
    });

  } finally {

    setLoading(false);
  }
};

const downloadStudentDetails = async (
  studentId,
  studentName
) => {
  try {
    setLoading(true);

    message.loading({
      content: `Downloading details for ${studentName}...`,
      key: "studentDetails",
    });

    const response = await axios.get(
      `${BASE_URL}/api/user/download-student-details/${studentId}/`,
      {
        responseType: "blob",
        withCredentials: true,
      }
    );

    const blob = new Blob(
      [response.data],
      {
        type: "text/csv;charset=utf-8;",
      }
    );

    const url = window.URL.createObjectURL(blob);

    const link = document.createElement("a");

    link.href = url;

    link.download =
      `${studentName}_student_details.csv`;

    document.body.appendChild(link);

    link.click();

    link.remove();

    window.URL.revokeObjectURL(url);

    message.success({
      content:
        "Student details downloaded successfully.",
      key: "studentDetails",
    });

  } catch (error) {

    console.error(
      "Download student details failed:",
      error
    );

    message.error({
      content:
        "Failed to download student details.",
      key: "studentDetails",
    });

  } finally {
    setLoading(false);
  }
};


const downloadMultipleStudentReports = async () => {
  if (!selectedStudentIds.length) {
    message.warning(
      "Please select at least one student."
    );
    return;
  }

  try {
    setLoading(true);

    const studentCount = selectedStudentIds.length;

    message.loading({
      content:
        studentCount === 1
          ? "Generating student report..."
          : `Generating reports for ${studentCount} student(s)...`,
      key: "multipleStudentReports",
    });

    const response = await axios.get(
      `${BASE_URL}/api/test/download-multiple-student-reports/`,
      {
        params: {
          student_ids: selectedStudentIds.join(","),
        },

        responseType: "blob",

        withCredentials: true,
      }
    );

    // =====================================================
    // GET CONTENT TYPE FROM BACKEND
    // =====================================================

    const contentType =
      response.headers["content-type"] ||
      response.data?.type ||
      "";

    // =====================================================
    // GET FILENAME FROM CONTENT-DISPOSITION
    // =====================================================

    let filename =
      studentCount === 1
        ? "student_all_test_reports.pdf"
        : "selected_students_test_reports.zip";

    const contentDisposition =
      response.headers["content-disposition"];

    if (contentDisposition) {

      // filename="example.pdf"
      const filenameMatch =
        contentDisposition.match(
          /filename="([^"]+)"/
        );

      if (filenameMatch?.[1]) {
        filename = filenameMatch[1];
      }
    }

    // =====================================================
    // CREATE BLOB USING BACKEND CONTENT TYPE
    // =====================================================

    const blob = new Blob(
      [response.data],
      {
        type: contentType,
      }
    );

    const url =
      window.URL.createObjectURL(blob);

    const link =
      document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);

    link.click();

    link.remove();

    window.URL.revokeObjectURL(url);

    // =====================================================
    // CLEAR SELECTION
    // =====================================================

    setSelectedStudentIds([]);

    // =====================================================
    // SUCCESS MESSAGE
    // =====================================================

    if (
      contentType.includes("application/pdf") ||
      filename.toLowerCase().endsWith(".pdf")
    ) {
      message.success({
        content:
          "Student report downloaded successfully.",
        key: "multipleStudentReports",
      });
    } else {
      message.success({
        content:
          "Student reports downloaded successfully.",
        key: "multipleStudentReports",
      });
    }

  } catch (error) {

    console.error(
      "Student reports download failed:",
      error
    );

    let errorMessage =
      "Failed to download student reports.";

    try {

      if (
        error?.response?.data instanceof Blob
      ) {

        const text =
          await error.response.data.text();

        const data =
          JSON.parse(text);

        errorMessage =
          data?.detail ||
          errorMessage;
      }

    } catch (parseError) {

      console.error(
        "Error parsing error response:",
        parseError
      );

    }

    message.error({
      content: errorMessage,
      key: "multipleStudentReports",
    });

  } finally {

    setLoading(false);

  }
};

const downloadMultipleStudentDetails = async () => {
  if (!selectedStudentIds.length) {
    message.warning(
      "Please select at least one student."
    );
    return;
  }

  try {
    setLoading(true);

    const studentCount = selectedStudentIds.length;

    message.loading({
      content:
        studentCount === 1
          ? "Downloading student details..."
          : `Downloading details for ${studentCount} student(s)...`,
      key: "multipleStudentDetails",
    });

    const response = await axios.get(
      `${BASE_URL}/api/user/download-multiple-student-details/`,
      {
        params: {
          student_ids: selectedStudentIds.join(","),
        },

        responseType: "blob",

        withCredentials: true,
      }
    );

    // ---------------------------------------------------------
    // GET CONTENT TYPE
    // ---------------------------------------------------------

    const contentType =
      response.headers["content-type"] ||
      response.data?.type ||
      "text/csv;charset=utf-8;";

    // ---------------------------------------------------------
    // GET FILENAME
    // ---------------------------------------------------------

    let filename =
      "selected_students_details.csv";

    const contentDisposition =
      response.headers["content-disposition"];

    if (contentDisposition) {
      const filenameMatch =
        contentDisposition.match(
          /filename="([^"]+)"/
        );

      if (filenameMatch?.[1]) {
        filename = filenameMatch[1];
      }
    }

    // ---------------------------------------------------------
    // CREATE BLOB
    // ---------------------------------------------------------

    const blob = new Blob(
      [response.data],
      {
        type: contentType,
      }
    );

    const url =
      window.URL.createObjectURL(blob);

    const link =
      document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);

    link.click();

    link.remove();

    window.URL.revokeObjectURL(url);

    // ---------------------------------------------------------
    // CLEAR SELECTION
    // ---------------------------------------------------------

    setSelectedStudentIds([]);

    // ---------------------------------------------------------
    // SUCCESS
    // ---------------------------------------------------------

    message.success({
      content:
        "Student details downloaded successfully.",
      key: "multipleStudentDetails",
    });

  } catch (error) {

    console.error(
      "Student details download failed:",
      error
    );

    let errorMessage =
      "Failed to download student details.";

    try {

      if (
        error?.response?.data instanceof Blob
      ) {

        const text =
          await error.response.data.text();

        const data =
          JSON.parse(text);

        errorMessage =
          data?.detail ||
          data?.error ||
          errorMessage;
      }

    } catch (parseError) {

      console.error(
        "Error parsing error response:",
        parseError
      );
    }

    message.error({
      content: errorMessage,
      key: "multipleStudentDetails",
    });

  } finally {

    setLoading(false);
  }
};



  const exportToCSV = async () => {
    try {
      const queryParams = new URLSearchParams();
      if (filterKey) queryParams.append("role", filterKey);
      if (searchText) queryParams.append("search", searchText);

      const exportUrl = `${BASE_URL}/api/user/export/?${queryParams.toString()}`;

      const response = await axios.get(exportUrl, {
        responseType: "blob",
        withCredentials: true,
      });

      const blob = new Blob([response.data], {
        type: "text/csv;charset=utf-8;",
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.setAttribute("download", "users_export.csv");
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (error) {
      console.error("Export failed:", error);
    }
  };

 const dropDownOnClick = ({ key }) => {
  setFilterKey(key);
  setCurrent(1);
  setMenuKey([key.toString()]);
};

  // const handleSearch = (selectedKeys, confirm, dataIndex) => {
  //   confirm();
  //   setSearchText(selectedKeys[0]);
  //   setSearchedColumn(dataIndex);
  // };

  const handleStatusChange = async (id, newStatus) => {
    setStatusLoadingMap((prev) => ({ ...prev, [id]: true }));
    try {
      await axios.patch(
        `${BASE_URL}/api/user/${id}/status/`,
        {
          is_active: newStatus,
        },
        {
          withCredentials: true,
          headers: {
            "X-CSRFToken": window.localStorage.getItem("csrfToken"),
          },
        },
      );
      setUpdated((prev) => !prev);
    } catch (err) {
      console.error("Status update failed:", err);
    } finally {
      setStatusLoadingMap((prev) => ({ ...prev, [id]: false }));
    }
  };

  function expandedRowRenderFunc(record, index, indent, expanded) {
    const nestedCols = [
      {
        title: "Role",
        dataIndex: "role",
        key: "role",
        render: (text) => <>{text}</>,
      },
      {
        title: "Name",
        dataIndex: "name",
        key: "name",
        render: (title) => <>{title}</>,
      },
      {
        title: "Email",
        dataIndex: "email",
        key: "x",
        render: (text) => <>{text}</>,
      },
      {
        title: "Contact Number",
        dataIndex: "phone_number",
        key: "phone_number",
        render: (text) => formatPhoneNumberDisplay(text),
      },
    ];
    const nestedData = [
      record.mentor_details,
      record.faculty_details,
      record.parent_details?.father,
      record.parent_details?.mother,
    ];
    return (
      <Table
        className="my-5 mr-10"
        columns={nestedCols}
        dataSource={nestedData.filter((element) => element != null)}
        pagination={false}
        bordered
      ></Table>
    );
  }

  /*  const getColumnSearchProps = (dataIndex) => ({
    filterDropdown: ({
      setSelectedKeys,
      selectedKeys,
      confirm,
      clearFilters,
      close,
    }) => (
      <div
        style={{
          padding: 8,
        }}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Input
          ref={searchInput}
          placeholder={`Search ${dataIndex}`}
          value={selectedKeys[0]}
          onChange={(e) =>
            setSelectedKeys(e.target.value ? [e.target.value] : [])
          }
          style={{
            marginBottom: 8,
            display: "block",
          }}
        />
        <Space className="flex justify-center">
          <Button
            type="primary"
            onClick={() => handleSearch(selectedKeys, confirm, dataIndex)}
            icon={<SearchOutlined />}
            size="small"
            style={{
              width: 90,
            }}
          >
            Search
          </Button>
        </Space>
      </div>
    ),
    filterIcon: (filtered) => (
      <SearchOutlined
        style={{
          color: filtered ? "#1677ff" : undefined,
        }}
      />
    ),
    onFilter: (value, record) =>
      record[dataIndex].toString().toLowerCase().includes(value.toLowerCase()),
    onFilterDropdownOpenChange: (visible) => {
      if (visible) {
        setTimeout(() => searchInput.current?.select(), 100);
      }
    },
    // render: (text) =>
    //   searchedColumn === dataIndex ? (
    //     <Highlighter
    //       highlightStyle={{
    //         backgroundColor: "#ffc069",
    //         padding: 0,
    //       }}
    //       searchWords={[searchText]}
    //       autoEscape
    //       textToHighlight={text ? text.toString() : ""}
    //     />
    //   ) : (
    //     text
    //   ),
  }); */

  const handleDelete = (id) => {
    return deleteUser(id)
      .then((res) => {
        setUpdated(!updated);
        Modal.success({
          content: "User deleted successfully",
        });
      })
      .catch((err) => {
        console.log("err", err);
        Modal.error({
          title: "Error",
          content: "Failed to delete user. Please try again.",
        });
      });
  };

  const showDeleteConfirm = (record) => {
    confirm({
      title: "Are you sure delete this user?",
      icon: <ExclamationCircleFilled />,
      content: (
        <div>
          <p>
            You are about to delete user: <strong>{record.name}</strong>
          </p>
          <p className="text-gray-500 text-xs mt-2">
            This action cannot be undone.
          </p>
        </div>
      ),
      okText: "Yes, Delete",
      okType: "danger",
      cancelText: "No",
      onOk() {
        return handleDelete(record.id);
      },
      onCancel() {
        console.log("Cancel");
      },
    });
  };

  const UsersColumnsMap = {
    all: [
      {
        title: (
          <div className="flex items-center">
            <span>Role</span>
            {/* <Image
              src={downArrowIcon}
              alt="Down Arrow"
              width={18}
              height={20}
              style={{ marginLeft: "8px" }}
            /> */}
          </div>
        ),
        dataIndex: "role_label",
        sorter: (a, b) => a.role_label.localeCompare(b.role_label),
        filters: filterItems
  .filter(item => item.label !== "All")
  .map(item => ({
    text: item.label,
    value: item.key,
  })),
        key: "role_label",
        render: (text) => {
          if (!text) return null;
          const lower = text.toLowerCase();
          let bgColor = "bg-gray-100";
          let textColor = "text-gray-800";
          let borderColor = "border-gray-200";

          if (lower.includes("parent")) {
            bgColor = "bg-blue-50";
            textColor = "text-blue-700";
            borderColor = "border-blue-200";
          } else if (lower.includes("student")) {
            bgColor = "bg-emerald-50";
            textColor = "text-emerald-700";
            borderColor = "border-emerald-200";
          } else if (lower.includes("admin")) {
            bgColor = "bg-purple-50";
            textColor = "text-purple-700";
            borderColor = "border-purple-200";
          } else if (lower.includes("faculty")) {
            bgColor = "bg-orange-50";
            textColor = "text-orange-700";
            borderColor = "border-orange-200";
          }

          return (
            <div className={`inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-semibold border ${bgColor} ${textColor} ${borderColor}`}>
              {text}
            </div>
          );
        },
        width: 120,
      },
      {
        title: (
          <div className="flex items-center">
            <span>Name</span>
          </div>
        ),
        dataIndex: "name",
        sorter: (a, b) => a.name.localeCompare(b.name),
        key: "name",
        render: (title, record) => {
          const nameContent = <span className="font-semibold text-gray-900 hover:text-blue-600 hover:underline transition-all">{title}</span>;
          return record.role_name === "student" ? (
            <EditStudentUserModal
              updated={updated}
              setUpdated={setUpdated}
              recordData={record}
              customTrigger={nameContent}
            />
          ) : (
            <EditUserModal
              updated={updated}
              setUpdated={setUpdated}
              recordData={record}
              customTrigger={nameContent}
            />
          );
        },
        width: 140,
      },

      {
        title: (
          <div className="flex items-center">
            <span>Email address</span>
            {/* <Image
              src={downArrowIcon}
              alt="Down Arrow"
              width={18}
              height={20}
              style={{ marginLeft: "8px" }}
            /> */}
          </div>
        ),
        dataIndex: "email",
        sorter: (a, b) => a.role_label.localeCompare(b.role_label),
        key: "x",
        //...getColumnSearchProps("email"),
        render: (text) => <span className="text-gray-700 font-medium">{text}</span>,
        width: 200,
      },
      {
        title: (
          <div className="flex items-center">
            <span>Contact No</span>
            {/* <Image
              src={downArrowIcon}
              alt="Down Arrow"
              width={18}
              height={20}
              style={{ marginLeft: "8px" }}
            /> */}
          </div>
        ),
        dataIndex: "phone_number",
        sorter: (a, b) => a.role_label.localeCompare(b.role_label),
        key: "phone_number",
        //...getColumnSearchProps("phone_number"),
        render: (text) => <span className="text-gray-700 font-medium">{formatPhoneNumberDisplay(text)}</span>,
        width: 150,
      },

      {
  title: (
    <div className="flex items-center">
      <span>Course</span>
    </div>
  ),
  dataIndex: "course",
  key: "course",

  filters: courseOptions.map((course) => ({
    text: course.name,
    value: String(course.id),
  })),

  sorter: (a, b) => {
    const aCourses =
      a.course_details?.map((c) => c.course.name).join(", ") || "";

    const bCourses =
      b.course_details?.map((c) => c.course.name).join(", ") || "";

    return aCourses.localeCompare(bCourses);
  },

  render: (_, record) => {
    const openCoursePopup = (e) => {
      e.stopPropagation();
      setCourseDetailRecord(record);
    };

    if (record.role_name === "student") {
      const list = record.course_details || [];
      if (list.length === 0) {
        return <span className="text-gray-500 font-normal">N/A</span>;
      }
      const first = list[0];
      const firstCourseName = first.course?.name || first.course;
      if (list.length === 1) {
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span
              className="text-gray-700 font-medium truncate max-w-[130px]"
              title={firstCourseName}
            >
              {firstCourseName}
            </span>
            {first.is_one_to_one && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200 shrink-0">
                1 on 1
              </span>
            )}
            {first.is_group && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                Group
              </span>
            )}
          </div>
        );
      }
      return (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="text-gray-700 font-medium truncate max-w-[125px]"
            title={list.map((c) => c.course?.name || c.course).join(", ")}
          >
            {firstCourseName}
          </span>
          <Tooltip title={`Click to view all ${list.length} courses`}>
            <button
              type="button"
              onClick={openCoursePopup}
              className="inline-flex items-center px-1.5 py-0.5 rounded-md text-xs font-semibold bg-orange-50 text-[#f59403] border border-orange-200 hover:bg-orange-100 transition cursor-pointer shrink-0"
            >
              +{list.length - 1} more
            </button>
          </Tooltip>
        </div>
      );
    }

    if (record.role_name === "faculty") {
      const teachesList = record.teaches || [];
      if (teachesList.length === 0) {
        return <span className="text-gray-400 font-normal">No subjects mapped</span>;
      }
      const first = teachesList[0];
      if (teachesList.length === 1) {
        return (
          <div
            className="text-gray-700 font-medium truncate max-w-[205px] whitespace-nowrap"
            title={`${first.course_name}: ${first.subject_name}`}
          >
            <span className="font-semibold text-orange-700">{first.course_name}</span>: {first.subject_name}
          </div>
        );
      }
      return (
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <div
            className="text-gray-700 font-medium truncate max-w-[125px]"
            title={teachesList.map((t) => `${t.course_name}: ${t.subject_name}`).join(", ")}
          >
            <span className="font-semibold text-orange-700">{first.course_name}</span>: {first.subject_name}
          </div>
          <Tooltip title={`Click to view all ${teachesList.length} mapped subjects`}>
            <button
              type="button"
              onClick={openCoursePopup}
              className="inline-flex items-center px-1.5 py-0.5 rounded-md text-xs font-semibold bg-orange-50 text-[#f59403] border border-orange-200 hover:bg-orange-100 transition cursor-pointer shrink-0"
            >
              +{teachesList.length - 1} more
            </button>
          </Tooltip>
        </div>
      );
    }

    const list = record.course_details || [];
    if (list.length === 0) {
      return (
        <span className="text-gray-500 font-normal">
          N/A
        </span>
      );
    }
    const firstCourseName = list[0]?.course?.name || list[0]?.course;
    if (list.length === 1) {
      return (
        <span className="text-gray-700 font-medium truncate max-w-[205px] block" title={firstCourseName}>
          {firstCourseName}
        </span>
      );
    }
    return (
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span
          className="text-gray-700 font-medium truncate max-w-[125px]"
          title={list.map((c) => c.course?.name || c.course).join(", ")}
        >
          {firstCourseName}
        </span>
        <Tooltip title={`Click to view all ${list.length} courses`}>
          <button
            type="button"
            onClick={openCoursePopup}
            className="inline-flex items-center px-1.5 py-0.5 rounded-md text-xs font-semibold bg-orange-50 text-[#f59403] border border-orange-200 hover:bg-orange-100 transition cursor-pointer shrink-0"
          >
            +{list.length - 1} more
          </button>
        </Tooltip>
      </div>
    );
  },

  width: 225,
},

      {
        title: (
          <div className="flex items-center">
            <span>User Type</span>
          </div>
        ),
        key: "user_type",
        dataIndex: "user_type",
        width: 120,
        sorter: true,
        render: (userType, record) => {
          if (record.role_name !== "student") {
            return <Tag color="default">N/A</Tag>;
          }

          if (!userType) {
            return <Tag color="default">N/A</Tag>;
          }

          return userType === "FREE" ? (
            <Tag color="blue">FREE</Tag>
          ) : (
            <Tag color="gold">PAID</Tag>
          );
        },
      },

      {
  title: (
    <div className="flex items-center justify-start pr-4">
      <span>Status</span>
    </div>
  ),

  dataIndex: "is_active",

  sorter: (a, b) =>
    Number(a.is_active) - Number(b.is_active),

  filters: [
    {
      text: "Active",
      value: true,
    },
    {
      text: "Inactive",
      value: false,
    },
  ],

  key: "is_active",
  align: "center",
  width: 120,

  render: (text, record) => {
    const isActive = record.is_active;

    const bgColor = isActive
      ? "bg-emerald-50"
      : "bg-red-50";

    const textColor = isActive
      ? "text-emerald-700"
      : "text-red-700";

    const borderColor = isActive
      ? "border-emerald-200"
      : "border-red-200";

    const label = isActive
      ? "Active"
      : "Inactive";

    return (
      <div className="flex justify-start pr-4">
        <div
          className={`inline-flex items-center justify-center px-3 py-1 rounded-full text-xs font-semibold border ${bgColor} ${textColor} ${borderColor}`}
        >
          {label}
        </div>
      </div>
    );
  },
},

      // {
      //   title: "Actions",
      //   key: "val",
      //   align: "start",
      //   width: 300,
      //   render: (_, record) => {
      //     return (
      //       <div className="flex items-center gap-2">
      //         {/* Edit modals */}
      //         {record.role_name == "student" ? (
      //           <EditStudentUserModal
      //             updated={updated}
      //             setUpdated={setUpdated}
      //             recordData={record}
      //           />
      //         ) : (
      //           <EditUserModal
      //             updated={updated}
      //             setUpdated={setUpdated}
      //             recordData={record}
      //           />
      //         )}

      //         {/* View Results for students */}
      //         {record.role_name === "student" && (
      //           <Button
      //             type="default"
      //             size="small"
      //             className="text-blue-600 border-blue-600 hover:text-blue-500 hover:border-blue-500"
      //             onClick={() => {
      //               set_student_id(record.id);
      //               setStudentName(record.name);
      //               setShowResultModal(true);
      //             }}
      //           >
      //             Results
      //           </Button>
      //         )}

      //         {/* Activate / Deactivate Button */}
      //         {record.is_active ? (
      //           <Button
      //             size="small"
      //             danger
      //             loading={statusLoadingMap[record.id]}
      //             onClick={() => handleStatusChange(record.id, false)}
      //           >
      //             Deactivate
      //           </Button>
      //         ) : (
      //           <Button
      //             size="small"
      //             type="primary"
      //             className="bg-green-600 hover:bg-green-500"
      //             loading={statusLoadingMap[record.id]}
      //             onClick={() => handleStatusChange(record.id, true)}
      //           >
      //             Activate
      //           </Button>
      //         )}

      //         {/* Delete only if active */}
      //         {record.is_active && (
      //           <Button
      //             size="small"
      //             type="text"
      //             danger
      //             icon={<DeleteTwoTone twoToneColor="#eb2f96" />}
      //             onClick={() => showDeleteConfirm(record)}
      //           />
      //         )}
      //       </div>
      //     );
      //   },
      // },
      {
        title: "Actions",
        key: "val",
        align: "center",
        width: 100,
        render: (_, record) => {
          const menuItems = [];

          if (record.role_name === "student") {

  menuItems.push({
    key: "results",

    label: "Results",

    onClick: () => {

      const urlParams =
        new URLSearchParams(searchParams);

      urlParams.set(
        "action",
        "viewStudentResults"
      );

      urlParams.set(
        "studentId",
        record.id
      );

      urlParams.set(
        "studentName",
        record.name
      );

      router.push(
        `${pathname}?${urlParams.toString()}`
      );
    },
  });


  // =====================================================
  // DOWNLOAD ALL TEST REPORTS
  // =====================================================

  menuItems.push({

    key: "download_all_reports",

    label: "Download All Reports",

    onClick: () => {

      downloadStudentReports(
        record.id,
        record.name
      );

    },

  });

  // =====================================================
// DOWNLOAD STUDENT DETAILS
// =====================================================

menuItems.push({

  key: "download_student_details",

  label: "Download Student Details",

  onClick: () => {

    downloadStudentDetails(
      record.id,
      record.name
    );

  },

});


  menuItems.push({

    key: "assign_test",

    label: "Assign Test",

    onClick: () => {

      set_student_id(record.id);

      setStudentName(record.name);

      setShowAssignTestModal(true);

    },

  });

}

          menuItems.push({
            key: "reset_password",
            label: "Reset Password Link",
            onClick: async () => {
              try {
                const response = await axios.post(
                  `${BASE_URL}/api/user/generate-reset-link/`,
                  { user_id: record.id },
                  {
                    withCredentials: true,
                    headers: {
                      "X-CSRFToken": typeof window !== "undefined" ? window.localStorage?.getItem("csrfToken") : "",
                    },
                  }
                );
                notification.success({
                  message: "Reset Link Sent",
                  description: `Password reset link has been sent to ${record.email}`,
                  placement: "topRight",
                });
                navigator.clipboard.writeText(response.data.reset_link);
              } catch (error) {
                console.log(error?.response);
                message.error(
                  error?.response?.data?.detail || "Failed to generate reset link"
                );
              }
            },
          });

          if (record.is_active) {
            menuItems.push({
              key: "deactivate",
              label: <span className="text-red-500">Deactivate</span>,
              onClick: () => handleStatusChange(record.id, false),
            });
            menuItems.push({
              key: "delete",
              label: <span className="text-red-500">Delete</span>,
              onClick: () => showDeleteConfirm(record),
            });
          } else {
            menuItems.push({
              key: "activate",
              label: <span className="text-green-600">Activate</span>,
              onClick: () => handleStatusChange(record.id, true),
            });
          }

          return (
            <div className="flex items-center justify-center gap-2">
              {record.role_name == "student" ? (
                <EditStudentUserModal
                  updated={updated}
                  setUpdated={setUpdated}
                  recordData={record}
                />
              ) : (
                <EditUserModal
                  updated={updated}
                  setUpdated={setUpdated}
                  recordData={record}
                />
              )}

              <Dropdown menu={{ items: menuItems }} trigger={["click"]} placement="bottomRight">
                <Button type="text" icon={<MoreOutlined className="text-lg text-gray-600 hover:text-gray-900" />} size="small" />
              </Dropdown>
            </div>
          );
        },
      },
    ],
    registered: [],
    upcoming: [],
  };

  const paginationConfig = {
    current: current || 1,
    total: total,
    pageSize: pageSize,
    showSizeChanger: false,
    position: ["bottomRight"],
    showTotal: (total, range) => {
      let inputValue = "";
      const maxPages = totalPages;

      const handleGoToPage = () => {
        const page = Number(inputValue);
        if (page >= 1 && page <= maxPages) {
          setCurrent(page);
          fetchUsers({
            role: filterKey,
            page: page,
            search: searchText,
            ordering,
            page_size: pageSize,
          });
        }
      };

      return (
        <div className="flex items-center gap-2">
          <span>
            Showing {range[0]}–{range[1]} of {total}
          </span>
          <span>| Go to page:</span>
          <Input
            type="number"
            min={1}
            max={maxPages}
            size="small"
            style={{ width: 70 }}
            onChange={(e) => (inputValue = e.target.value)}
            onPressEnter={handleGoToPage}
          />
          <Button type="primary" size="small" onClick={handleGoToPage}>
            Go
          </Button>
        </div>
      );
    },
  };

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        {/* Search Input */}
        <div className="w-full sm:w-auto sm:flex-1 sm:max-w-md">
          <Input
            prefix={<SearchOutlined className="text-gray-400" />}
            placeholder="Search by name, email, ..."
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setCurrent(1);
            }}
            allowClear
            className="h-10 rounded-lg border-gray-300 hover:border-gray-400 focus:border-gray-600"
          />
        </div>

        {/* Action Buttons */}
        {tabKey === "all" && (
  <div className="flex flex-wrap items-center gap-2">

    <Button
      size="large"
      onClick={() =>
        router.push(
          `${pathname}/all/create/`
        )
      }
      type="primary"
      className="h-10 px-4 bg-orange-500 hover:bg-orange-600 border-none rounded-lg font-medium"
    >
      Add new user
    </Button>


    <Button
      size="large"
      icon={<UploadOutlined />}
      onClick={exportToCSV}
      className="h-10 px-4 rounded-lg"
    >
      Export
    </Button>


    {selectedStudentIds.length > 0 && (
  <>
    {/* DOWNLOAD TEST REPORTS */}
    <Button
      size="large"
      type="primary"
      loading={loading}
      onClick={downloadMultipleStudentReports}
      className="h-10 px-4 bg-blue-600 hover:bg-blue-700 border-none rounded-lg font-medium"
    >
      Download Reports (
      {selectedStudentIds.length}
      )
    </Button>

    {/* DOWNLOAD STUDENT DETAILS */}
    <Button
      size="large"
      type="primary"
      loading={loading}
      onClick={downloadMultipleStudentDetails}
      className="h-10 px-4 bg-green-600 hover:bg-green-700 border-none rounded-lg font-medium"
    >
      Download Student Details (
      {selectedStudentIds.length}
      )
    </Button>
  </>
)}


    <Button
      size="large"
      type="primary"
      icon={<UploadOutlined />}
      className="h-10 px-4 bg-green-600 hover:bg-green-700 border-none rounded-lg"
      onClick={() =>
        setBulkModalOpen(true)
      }
    >
      Bulk Register
    </Button>
            {/* <Dropdown
              trigger={["click"]}
              open={isDropdownVisible}
              onOpenChange={(open) => {
                setIsDropdownVisible(open);
              }}
              menu={{
                items: filterItems,
                selectable: true,
                onClick: dropDownOnClick,
                selectedKeys: menuKey,
                defaultSelectedKeys: [""],
              }}
              placement="bottomLeft"
            >
              <Button
                icon={<FilterFilled />}
                className="h-10 px-4 rounded-lg border-gray-300 hover:border-gray-400 font-medium"
              >
                Filter
              </Button>
            </Dropdown> */}
          </div>
        )}
      </div>

      <Table
  rowSelection={
  tabKey === "all"
    ? {
        selectedRowKeys: selectedStudentIds,

        onSelect: (record, selected) => {
          setSelectedStudentIds((prev) => {
            if (selected) {
              // Add student without removing previous selections
              if (!prev.includes(record.id)) {
                return [...prev, record.id];
              }

              return prev;
            }

            // Remove only this student
            return prev.filter(
              (id) => id !== record.id
            );
          });
        },

        getCheckboxProps: (record) => ({
          disabled:
            record.role_name !== "student",
        }),
      }
    : undefined
}

  dataSource={dataList}
  columns={UsersColumnsMap[tabKey]}
  loading={loading}
  rowKey={(record) => record.id}

  expandable={{
    fixed: "left",
    rowExpandable: (record) =>
      record.role_name === "student",
    showExpandColumn: true,
    expandRowByClick: false,
    expandedRowRender: expandedRowRenderFunc,
  }}

  size="small"
  pagination={paginationConfig}
  onChange={handleTableChange}
  rowClassName="hover:bg-gray-100 transition-colors"
  className="tablestyles mt-4 [&_.ant-table-tbody>tr:not(.ant-table-measure-row)>td]:!py-1 [&_.ant-table-thead>tr>th]:!py-1.5"
/>

      {showAssignTestModal && (
        <AssignTestModal
          open={showAssignTestModal}
          onClose={() => setShowAssignTestModal(false)}
          studentId={student_id}
        />
      )}

      <Modal
        title="Bulk User Registration"
        open={bulkModalOpen}
        onCancel={() => {
          setBulkModalOpen(false);
          setSelectedFile(null);
          setSelectedRole(null);
        }}
        onOk={submitBulkUpload}
        okText="Upload"
        confirmLoading={bulkLoading}
      >
        <div className="space-y-4">
          <div>
            <label className="font-medium block mb-2">
              Select Role
            </label>

            <Select
              style={{ width: "100%" }}
              placeholder="Choose Role"
              value={selectedRole}
              onChange={setSelectedRole}
              options={filterItems
                .filter((r) => r.key !== "")
                .map((r) => ({
                  value: r.key,
                  label: r.label,
                }))}
            />
          </div>

          <div className="mt-4">
            <label className="font-medium block mb-2">
              Upload Excel File
            </label>

            <Space wrap>
              <Upload
                accept=".xlsx,.xls"
                maxCount={1}
                beforeUpload={(file) => {
                  setSelectedFile(file);
                  return false;
                }}
              >
                <Button icon={<UploadOutlined />}>
                  Select Excel File
                </Button>
              </Upload>
              <Button onClick={downloadBulkRegistrationTemplate}>
                Download Sample Format
              </Button>
            </Space>
            <div className="mt-2 text-gray-500 text-sm">
              Open the downloaded CSV in Excel, fill in the rows, then save it as .xlsx before uploading.
              Email and phone number are required. Enter courses
 as SAT or SAT,GRE. Enter date of birth as YYYY-MM-DD.
            </div>
          </div>

          <div className="mt-4 p-3 bg-gray-50 rounded">
            <strong>Default Password:</strong> tstp1
            <br />
            <strong>Username:</strong> Email Address
          </div>
        </div>
      </Modal>

      {/* Course / Teaching Subjects Details Popup */}
      <Modal
        open={Boolean(courseDetailRecord)}
        onCancel={() => setCourseDetailRecord(null)}
        footer={null}
        width={480}
        centered
        destroyOnClose
        title={
          courseDetailRecord && (
            <div className="flex items-center gap-2 pr-6">
              <span className="font-semibold text-gray-800">
                {courseDetailRecord.name || courseDetailRecord.email || "User"}
              </span>
              <Tag color={courseDetailRecord.role_name === "faculty" ? "orange" : "green"} className="m-0 capitalize">
                {courseDetailRecord.role_name}
              </Tag>
              <span className="text-xs font-normal text-gray-500">
                {courseDetailRecord.role_name === "faculty"
                  ? `Teaching Subjects (${courseDetailRecord.teaches?.length || 0})`
                  : `Enrolled Courses (${courseDetailRecord.course_details?.length || 0})`}
              </span>
            </div>
          )
        }
      >
        {courseDetailRecord && (
          <div className="max-h-[360px] overflow-y-auto space-y-2 pt-2">
            {courseDetailRecord.role_name === "faculty"
              ? (courseDetailRecord.teaches || []).map((t, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between px-3 py-2 rounded-lg border border-gray-100 bg-gray-50/70 text-sm"
                  >
                    <div>
                      <span className="font-semibold text-orange-700">{t.course_name}</span>
                      <span className="mx-1.5 text-gray-400">—</span>
                      <span className="text-gray-800 font-medium">{t.subject_name}</span>
                    </div>
                  </div>
                ))
              : (courseDetailRecord.course_details || []).map((c, idx) => {
                  const courseName = c.course?.name || c.course;
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-gray-100 bg-gray-50/70"
                    >
                      <span className="text-sm font-semibold text-gray-800">{courseName}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {c.is_one_to_one && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                            1 on 1
                          </span>
                        )}
                        {c.is_group && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Group
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
          </div>
        )}
      </Modal>

    </div>
  );
}

export default AllUsersTable;

import axios from "axios";
import { GET_COURSES_INSIDE_AUTH, COURSE_BASE_URL } from "../constants/apiConstants";
import { handleAPIError } from "@/utils/utils";

export const getCoursesInsideAuth = () => {
  return axios
    .get(GET_COURSES_INSIDE_AUTH, {
      withCredentials: true,
      headers: {
        "ngrok-skip-browser-warning": "69420",
      },
    })
    .catch(handleAPIError);
};

export const getSubjectsByCourse = (courseId) => {
  return axios
    .get(`${COURSE_BASE_URL}${courseId}/subjects/`, {
      withCredentials: true,
      headers: {
        "ngrok-skip-browser-warning": "69420",
      },
    })
    .catch(handleAPIError);
};

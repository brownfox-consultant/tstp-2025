"use client";
import { getRoles, getUserDetails, validateSession } from "@/app/services/authService";
// import "@/lib/pdfWorkerConfig";
import {
  createContext,
  useContext,
  Dispatch,
  SetStateAction,
  useState,
  useEffect,
} from "react";

const GlobalContext = createContext({
  userId: "",
  role: "",
  setUserId: () => "",
  setRole: () => "",
  subscriptionType: "",
  setSubscriptionType: () => "",
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Context defaults for backdoor-only session sidebar gate
  canAccessSessionModules: false,
  setCanAccessSessionModules: () => false,
  sessionAccessResolved: false,
  setSessionAccessResolved: () => false,
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END
});

export const GlobalContextProvider = ({ children }) => {
  const [userId, setUserId] = useState();
  const [role, setRole] = useState();
  const [userName, setUserName] = useState();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("sidebar_collapsed");
      if (saved !== null) {
        setCollapsed(saved === "true");
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      window.localStorage.setItem("sidebar_collapsed", String(collapsed));
    }
  }, [collapsed]);
  const [collapsedWidth, setCollapsedWidth] = useState(0);
  const [testRunning, setTestRunning] = useState(false);
  const [roles, setRoles] = useState([]);
  const [courseDetails, setCourseDetails] = useState({});
  const [subscriptionType, setSubscriptionType] = useState("");
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Session modules access state
  const [canAccessSessionModules, setCanAccessSessionModules] = useState(false);
  const [sessionAccessResolved, setSessionAccessResolved] = useState(false);
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END

  useEffect(() => {
    getRoles()
      .then((res) => {
        setRoles(res?.data || []);
      })
      .catch((err) => {
        console.error("Failed to fetch roles:", err?.message || err);
      });
  }, []);

  useEffect(() => {
    // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Instant cached prefill & server sync via validateSession
    if (typeof window !== "undefined") {
      const cachedAccess = window.localStorage.getItem("can_access_session_modules");
      if (cachedAccess !== null) {
        setCanAccessSessionModules(cachedAccess === "true");
      }
    }
    const fetchSession = async () => {
      try {
        const res = await validateSession();
        if (res?.data) {
          setSubscriptionType(res.data.subscription_type);
          setUserId(res.data.id);
          setRole(res.data.role);
          setUserName(res.data.name);
          const allowed = Boolean(res.data.can_access_session_modules);
          setCanAccessSessionModules(allowed);
          if (typeof window !== "undefined") {
            window.localStorage.setItem("can_access_session_modules", String(allowed));
          }
          if (res.data.is_one_to_one !== undefined && typeof window !== "undefined") {
            const is1to1 = String(Boolean(res.data.is_one_to_one));
            window.localStorage.setItem("student_is_1to1", is1to1);
            document.cookie = `student_is_1to1=${is1to1}; path=/; max-age=31536000; SameSite=Lax`;
          }
        }
      } catch (error) {
        setCanAccessSessionModules(false);
        if (typeof window !== "undefined") {
          window.localStorage.removeItem("can_access_session_modules");
        }
        console.error("Session validation failed:", error);
      } finally {
        setSessionAccessResolved(true);
      }
    };
    // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END
    fetchSession();
  }, []);

  return (
    <GlobalContext.Provider
      value={{
        userId,
        setUserId,
        role,
        setRole,
        roles,
        setRoles,
        userName,
        setUserName,
        collapsed,
        setCollapsed,
        collapsedWidth,
        setCollapsedWidth,
        testRunning,
        setTestRunning,
        courseDetails,
        setCourseDetails,
        subscriptionType,
        setSubscriptionType,
        // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Export session modules access flags
        canAccessSessionModules,
        setCanAccessSessionModules,
        sessionAccessResolved,
        setSessionAccessResolved,
        // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END
      }}
    >
      {children}
    </GlobalContext.Provider>
  );
};

export const useGlobalContext = () => useContext(GlobalContext);

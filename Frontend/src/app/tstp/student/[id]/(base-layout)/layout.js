"use client";

import { Layout, theme as ThemeAntd, Tooltip } from "antd";
import React, { Suspense } from "react";
import { useState, useEffect, useCallback } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import { logoutService } from "@/app/services/authService";
import { useGlobalContext } from "@/context/store";
import logo from "../../../../../../public/logo_with_tagline.png";
import justlogo from "../../../../../../public/tstp-just-logo.png";
import Loading from "../../../admin/[id]/loading";
import { useMediaQuery } from "react-responsive";
import Image from "next/image";
import LogoutIcon from "@/components/icons/logout-icon";
import UserProfileIcon from "@/components/icons/user-profile-icon";
import FullLengthTestIcon from "@/components/icons/full-length-test-icon";
import FileTextOutlined from "@/components/icons/full-length-test-icon";
import SessionReminderNotifications from "@/components/notifications/SessionReminderNotifications";
import { LinkOutlined } from "@ant-design/icons";

import {
  DashboardOutlined,
  BarChartOutlined,
  EditOutlined,
  QuestionCircleOutlined,
  WarningOutlined,
  CommentOutlined,
  MenuUnfoldOutlined,
  CloseOutlined,
  CheckSquareOutlined,
  CalendarOutlined,
  ScheduleOutlined,
  ClockCircleOutlined,
  WalletOutlined,
  PlayCircleOutlined,
  TrophyOutlined,
} from "@ant-design/icons";

const { Content } = Layout;

// TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Backdoor-only student sidebar keys
const STUDENT_SESSION_MENU_KEYS = new Set([
  "calendar",
  "sessions",
  "credits",
  "recordings",
  "availability",
]);

function DashboardLayout({ children }) {
  const pathname = usePathname();
  const pathParts = pathname.split("/").filter(Boolean);
  const tab = pathParts.slice(3).join("/");
  const {
    collapsed,
    setCollapsed,
    subscriptionType,
    userId,
    // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Session modules access context
    canAccessSessionModules,
    setCanAccessSessionModules,
    sessionAccessResolved,
    setSessionAccessResolved,
  } = useGlobalContext();
  const isFreeUser = subscriptionType === "FREE";

  const StudentMenuItems = [
    {
      key: "dashboard",
      icon: <DashboardOutlined />,
      label: "Dashboard",
      disabled: false,
    },
    {
      key: "calendar",
      icon: <CalendarOutlined />,
      label: "Calendar",
      disabled: false,
    },
    {
      key: "sessions",
      icon: <ScheduleOutlined />,
      label: "Sessions",
      disabled: false,
    },
    {
      key: "credits",
      icon: <WalletOutlined />,
      label: "Credits",
      disabled: false,
    },
    {
      key: "recordings",
      icon: <PlayCircleOutlined />,
      label: "Session Recordings",
      disabled: false,
    },
    {
      key: "availability",
      icon: <ClockCircleOutlined />,
      label: "Availability",
      disabled: false,
    },
    // {
    //   key: "leaderboard",
    //   icon: <TrophyOutlined />,
    //   label: "Leaderboard Gamification",
    //   disabled: false,
    // },
    {
      key: "report",
      icon: <BarChartOutlined />,
      label: "Report",
      disabled: false,
    },
    {
      key: "test/practice",
      icon: <EditOutlined />,
      label: "Self-Customised Practice",
      disabled: isFreeUser,
    },
    {
      key: "test/full",
      icon: <FullLengthTestIcon />,
      label: "Full-Length Test",
      disabled: false,
    },
     {
        key: "mentoring",
        icon: <LinkOutlined />,
        label: "Mentoring",
        external: true,
        url: "https://cadence-scheduler.vercel.app/",
      },
     {
      key: "attempted-questions",
      icon: <CheckSquareOutlined />,
      label: "Attempted Questions",
      disabled: isFreeUser,
    },
    {
      key: "trouble-spot",
      icon: <WarningOutlined />,
      label: "Trouble Spot",
      disabled: isFreeUser,
    },
    {
      key: "doubts",
      icon: <QuestionCircleOutlined />,
      label: "Doubts",
      disabled: isFreeUser,
    },
    {
      key: "issues",
      icon: <WarningOutlined />,
      label: "Issues",
      disabled: isFreeUser,
    },
    {
      key: "feedbacks",
      icon: <CommentOutlined />,
      label: "Feedbacks",
      disabled: isFreeUser,
    },
  ];

  const isMobile = useMediaQuery({
    query: "(max-width: 992px)",
  });

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [logoutLoading, setLogoutLoading] = useState(false);
  const router = useRouter();
  const [csrfToken, setCsrfToken] = useState(undefined);
  
  const isLoggingOut = React.useRef(false);

  const { id } = useParams();
  const [studentBgColor, setStudentBgColor] = useState("#FAFAFA");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const storedBg =
        (id ? window.localStorage.getItem(`student_bg_color_${id}`) : null) ||
        window.localStorage.getItem("student_bg_color") ||
        "#FAFAFA";
      setStudentBgColor(storedBg);

      const handleBgChange = (e) => {
        if (e.detail) {
          setStudentBgColor(e.detail);
        }
      };

      window.addEventListener("student-bg-color-change", handleBgChange);
      return () => {
        window.removeEventListener("student-bg-color-change", handleBgChange);
      };
    }
  }, [id]);

  const {
    token: { colorBgContainer, borderRadius },
  } = ThemeAntd.useToken();

  const handleLogout = useCallback(async () => {
    if (isLoggingOut.current) return;
    isLoggingOut.current = true;
    
    setLogoutLoading(true);
    try {
      await logoutService(csrfToken);
    } catch (err) {
      console.error("Logout error:", err);
    } finally {
      // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Reset session access context on logout
      setCanAccessSessionModules(false);
      setSessionAccessResolved(false);
      window.localStorage.clear();
      if (typeof window !== "undefined") {
        window.sessionStorage.clear();
      }
      router.replace("/tstp");
    }
  }, [csrfToken, router, setCanAccessSessionModules, setSessionAccessResolved]);

  const handleProfileClick = useCallback(() => {
    const newPath = pathname.split("/");
    router.push(`${newPath.slice(0, 4).join("/")}`);
  }, [pathname, router]);

  const handleToggle = useCallback(() => {
    if (isMobile) {
      setMobileMenuOpen(!mobileMenuOpen);
    } else {
      setCollapsed(!collapsed);
    }
  }, [isMobile, mobileMenuOpen, collapsed, setCollapsed]);

  const handleMenuClick = useCallback(
  (item) => {
    if (item.disabled) return;

    // Open external link
    if (item.external) {
      window.open(item.url, "_blank", "noopener,noreferrer");

      if (isMobile) {
        setMobileMenuOpen(false);
      }

      return;
    }

    // Internal pages
    router.push(`/tstp/student/${id}/${item.key}`);

    if (isMobile) {
      setMobileMenuOpen(false);
    }
  },
  [router, id, isMobile]
);

  useEffect(() => {
    if (typeof window !== "undefined") {
      if (isLoggingOut.current) return;
      
      const storedName = window.localStorage.getItem("name");
      if (storedName == null) {
        handleLogout();
        return;
      }

      if (window.localStorage.getItem("csrfToken")) {
        setCsrfToken(window.localStorage.getItem("csrfToken"));
        setEmail(window.localStorage.getItem("email"));
        setName(window.localStorage.getItem("name"));
      } else {
        router.replace("/tstp");
        return;
      }

      if (userId && String(userId) !== String(id)) {
        router.replace(`/tstp/student/${userId}/dashboard`);
        return;
      }

      const isRestrictedRoute = StudentMenuItems.some(item => 
        item.disabled && (tab === item.key || tab.startsWith(`${item.key}/`))
      );

      if (isFreeUser && isRestrictedRoute) {
         router.replace(`/tstp/student/${id}/dashboard`);
         return;
      }

      // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Redirect restricted direct URLs & filter sidebar items
      const isRestrictedSessionRoute =
        sessionAccessResolved &&
        !canAccessSessionModules &&
        tab &&
        Array.from(STUDENT_SESSION_MENU_KEYS).some(
          (k) => tab === k || tab.startsWith(`${k}/`)
        );
      if (isRestrictedSessionRoute) {
        router.replace(`/tstp/student/${id}/dashboard`);
      }
    }
  }, [handleLogout, router, tab, isFreeUser, id, userId, canAccessSessionModules, sessionAccessResolved]);

  const visibleStudentMenuItems = canAccessSessionModules
    ? StudentMenuItems
    : StudentMenuItems.filter((item) => !STUDENT_SESSION_MENU_KEYS.has(item.key));
  // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END

  // Sidebar widths
  const sidebarWidth = collapsed ? 67 : 240;

  return (
    <Layout className="min-h-screen">
      {isMobile && mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 transition-opacity duration-300"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          fixed top-0 left-0 h-screen bg-white border-r border-gray-200 z-50
          flex flex-col transition-all duration-300 ease-in-out
          ${isMobile ? (mobileMenuOpen ? 'translate-x-0' : '-translate-x-full') : ''}
        `}
        style={{ width: isMobile ? 240 : sidebarWidth }}
      >
        {!isMobile && (
          <button
            onClick={handleToggle}
            className={`
              absolute top-5 z-50
              w-8 h-8 rounded-full bg-white border border-gray-200
              flex items-center justify-center cursor-pointer
              shadow-md hover:shadow-lg hover:bg-gray-50
              transition-all duration-300 ease-in-out
              focus:outline-none focus:ring-2 focus:ring-primary-color focus:ring-opacity-50
            `}
            style={{ 
              right: -16,
            }}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <MenuUnfoldOutlined /> : <MenuUnfoldOutlined style={{ transform: 'rotate(180deg)' }} />}
          </button>
        )}

        {/* Close Button for Mobile */}
        {isMobile && mobileMenuOpen && (
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="
              absolute top-4 right-4 z-50
              w-8 h-8 rounded-full bg-gray-100
              flex items-center justify-center cursor-pointer
              hover:bg-gray-200 transition-colors duration-200
              focus:outline-none focus:ring-2 focus:ring-primary-color focus:ring-opacity-50
            "
            aria-label="Close menu"
          >
            <CloseOutlined className="text-gray-600 text-sm" />
          </button>
        )}

        {/* Logo Section */}
        <div className={`
          flex items-center h-16 px-4
          transition-all duration-300 ease-in-out
        `}>
          {collapsed && !isMobile ? (
            <Image
              alt="TSTP Logo"
              src={justlogo}
              className="transition-opacity duration-200"
              priority
              style={{ width: 40, height: 'auto' }}
            />
          ) : (
            <Image
              alt="TSTP Logo"
              src={logo}
              className="transition-opacity duration-200"
              priority
              style={{ width: 200, height: 'auto' }}
            />
          )}
        </div>

        {/* Menu Section */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2 ">
          {/* TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Use visibleStudentMenuItems */}
          {visibleStudentMenuItems.map((item) => {
            const isActive = tab === item.key;
            const menuItemContent = (
              <div
                key={item.key}
                onClick={() => handleMenuClick(item)}
                className={`
                  flex items-center h-11 mb-1 rounded-lg cursor-pointer
                  transition-all duration-200 ease-in-out
                  ${isActive 
                    ? 'bg-primary-light-color text-primary-color' 
                    : 'text-gray-700 hover:bg-gray-100'
                  }
                  ${item.disabled ? 'opacity-50 cursor-not-allowed' : ''}
                  
                `}
                role="menuitem"
                tabIndex={item.disabled ? -1 : 0}
                aria-current={isActive ? 'page' : undefined}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleMenuClick(item);
                  }
                }}
              >
                <span className={`
                  flex items-center justify-center flex-shrink-0
                  w-12 h-12 text-lg
                `}>
                  {item.icon}
                </span>
       
                <span className={`
                  flex-1 text-sm font-medium whitespace-nowrap overflow-hidden
                  transition-all duration-300 ease-in-out
                  ${collapsed && !isMobile 
                    ? 'w-0 opacity-0 ml-0' 
                    : 'opacity-100'
                  }
                `}>
                  {item.label}
                </span>
              </div>
            );

            if (collapsed && !isMobile) {
              return (
                <Tooltip
                  key={item.key}
                  title={item.label}
                  placement="right"
                  mouseEnterDelay={0.1}
                >
                  {menuItemContent}
                </Tooltip>
              );
            }

            return menuItemContent;
          })}
        </nav>

        <div className="mt-auto border-t border-gray-200 p-2">
          {/* When collapsed: Show Profile and Logout icons stacked */}
          {collapsed && !isMobile ? (
            <div className="flex flex-col items-center gap-2">
              {/* Profile Icon */}
              <Tooltip title="View Profile" placement="right" mouseEnterDelay={0.1}>
                <div
                  onClick={handleProfileClick}
                  className="
                    flex items-center justify-center rounded-lg cursor-pointer
                    hover:bg-gray-100 transition-colors duration-200
                  "
                  role="button"
                  tabIndex={0}
                  aria-label="View Profile"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleProfileClick();
                    }
                  }}
                >
                  <UserProfileIcon />
                </div>
              </Tooltip>

              {/* Logout Icon */}
              <Tooltip title="Logout" placement="right" mouseEnterDelay={0.1}>
                <div
                  onClick={handleLogout}
                  className="
                    flex items-center justify-center rounded-lg cursor-pointer
                    hover:bg-red-50 transition-colors duration-200
                  "
                  role="button"
                  tabIndex={0}
                  aria-label="Logout"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleLogout();
                    }
                  }}
                >
                  <LogoutIcon />
                </div>
              </Tooltip>
            </div>
          ) : (
            /* When expanded: Show full profile with logout */
            <div
              onClick={handleProfileClick}
              className="
                flex items-center rounded-lg cursor-pointer p-2
                hover:bg-gray-100 transition-colors duration-200 gap-3
              "
              role="button"
              tabIndex={0}
              aria-label="View profile"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  handleProfileClick();
                }
              }}
            >
              {/* Avatar */}
              <div className="flex-shrink-0">
                <UserProfileIcon />
              </div>
              
              <div className="flex-1 min-w-0 overflow-hidden">
                <div className="text-sm font-medium text-gray-900 truncate">
                  {name}
                </div>
                <div className="text-xs text-gray-500 truncate">
                  {email}
                </div>
              </div>
              
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  handleLogout();
                }}
                className="
                  flex items-center justify-center flex-shrink-0
                  w-8 h-8 rounded-md cursor-pointer
                  hover:bg-gray-200 transition-all duration-200
                "
                role="button"
                tabIndex={0}
                aria-label="Logout"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleLogout();
                  }
                }}
              >
                <LogoutIcon />
              </div>
            </div>
          )}
        </div>
      </aside>

      {isMobile && !mobileMenuOpen && (
        <button
          onClick={handleToggle}
          className="fixed top-4 left-0 z-50 w-6 h-10 rounded-full bg-white border border-gray-200 shadow-md flex items-center justify-center"
          aria-label="Open menu"
        >
          <MenuUnfoldOutlined className="text-primary-color" />
        </button>
      )}

      <Layout
        className="transition-all duration-300 ease-in-out"
        style={{
          marginLeft: isMobile ? 0 : sidebarWidth,
          minHeight: '100vh',
        }}
      >
        <Content
          style={{
            padding: 24,
            minHeight: "calc(100vh - 48px)",
            background: studentBgColor || "#FAFAFA",
            borderRadius: borderRadius,
            overflowY: "auto",
            transition: "background 0.3s ease",
          }}
        >
          {/* TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Show reminder notifications only when allowed */}
          {canAccessSessionModules && <SessionReminderNotifications studentId={id} />}
          <Suspense fallback={<Loading />}>{children}</Suspense>
        </Content>
      </Layout>
    </Layout>
  );
}

export default DashboardLayout;

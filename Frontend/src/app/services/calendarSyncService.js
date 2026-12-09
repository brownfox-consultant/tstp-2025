import axios from "axios";
import {
  CALENDARSYNC_STATUS,
  CALENDARSYNC_CONNECT,
  CALENDARSYNC_DISCONNECT,
  CALENDARSYNC_SETTINGS,
  CALENDARSYNC_SYNC_NOW,
} from "../constants/apiConstants";

const getCsrfHeaders = () => {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("csrfToken") : null;
  return token ? { "X-CSRFToken": token } : {};
};

/**
 * Get the Google Calendar connection and sync status for the current user.
 */
export const getCalendarSyncStatus = async () => {
  return axios.get(CALENDARSYNC_STATUS, {
    withCredentials: true,
  });
};

/**
 * Request an authorization URL to connect Google Calendar.
 * @param {string} redirectUri - optional callback redirect URI
 */
export const getCalendarConnectUrl = async (redirectUri = null) => {
  const params = {};
  if (redirectUri) params.redirect_uri = redirectUri;
  return axios.get(CALENDARSYNC_CONNECT, {
    params,
    withCredentials: true,
  });
};

/**
 * Disconnect Google Calendar integration and revoke tokens.
 */
export const disconnectCalendar = async () => {
  return axios.post(
    CALENDARSYNC_DISCONNECT,
    {},
    {
      withCredentials: true,
      headers: getCsrfHeaders(),
    }
  );
};

/**
 * Update calendar sync settings (e.g. toggle sync_enabled).
 * @param {Object} settings - { sync_enabled: boolean }
 */
export const updateCalendarSettings = async (settings) => {
  return axios.patch(CALENDARSYNC_SETTINGS, settings, {
    withCredentials: true,
    headers: getCsrfHeaders(),
  });
};

/**
 * Manually trigger an immediate sync of upcoming sessions.
 */
export const triggerCalendarSyncNow = async () => {
  return axios.post(
    CALENDARSYNC_SYNC_NOW,
    {},
    {
      withCredentials: true,
      headers: getCsrfHeaders(),
    }
  );
};

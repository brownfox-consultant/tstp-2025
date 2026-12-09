/**
 * Feature Flags Configuration
 * Used to conditionally enable or hide modules and features without deleting code.
 * Flip these boolean constants to toggle functionality on or off.
 */

// Controls visibility of the entire Request module (Student 1:1 request button, My Requests tab, Admin Requests menu)
export const ENABLE_REQUEST_MODULE = false;

// When true, excludes time slots that conflict with existing Group sessions when scheduling a 1:1 session
export const EXCLUDE_GROUP_CONFLICTS_FOR_1TO1 = true;

export const RECURRING_ALLOW_STUDENT = process.env.NEXT_PUBLIC_RECURRING_ALLOW_STUDENT === "true";

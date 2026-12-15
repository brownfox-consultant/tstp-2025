/**
 * Shared theme button class presets and helpers for Session View & LiveClassPanel
 * so Admin, Faculty, and Student views use identical #F59403 colors, border-radius, and sizing.
 */
export const SESSION_BTN_PRIMARY =
  "!bg-[#F59403] hover:!bg-[#e08500] !text-white !border-none !shadow-xs !rounded-lg !font-semibold !text-xs inline-flex items-center justify-center";

export const SESSION_BTN_SECONDARY =
  "!bg-white !border !border-gray-300 !text-gray-700 hover:!text-[#F59403] hover:!border-[#F59403] !shadow-none !rounded-lg !font-medium !text-xs inline-flex items-center justify-center";

export const SESSION_BTN_DANGER_SOFT =
  "!rounded-lg !text-xs !font-semibold !border !border-rose-300 !text-rose-700 !bg-rose-50 hover:!bg-rose-100 hover:!border-rose-400 inline-flex items-center justify-center";

export const SESSION_BTN_DANGER_OUTLINE =
  "!rounded-lg !text-xs !font-semibold inline-flex items-center justify-center";

export const SESSION_BTN_DISABLED =
  "!rounded-lg !font-medium !text-xs !bg-gray-100 !text-gray-400 !border !border-gray-200 cursor-not-allowed inline-flex items-center justify-center";

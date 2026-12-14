export const EXPLORE_PATH = "/keşfet";

// All other application routes are personal; auth/legal routes live outside the gate.
export function isPublicPage(pathname) {
  let path;
  try { path = decodeURI(pathname); } catch { return false; }
  return /^\/(keşfet|kesfet|story\/[^/]+(?:\/character-guide)?|profile\/(?!me(?:\/|$))[^/]+(?:\/yarisma-metni\/[a-f\d]{24})?|yazi-atolyesi\/[a-f\d]{24}\/resmi-sonuclar(?:\/[a-f\d]{64})?|landing)\/?$/.test(path);
}

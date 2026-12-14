import { describe, it, expect } from "vitest";
import { isPublicPage, EXPLORE_PATH } from "../../frontend/src/lib/routes.js";

describe("Guest route boundary", () => {
  const event = '000000000000000000000001';
  it.each([EXPLORE_PATH, "/ke%C5%9Ffet", "/kesfet", "/story/book", "/story/book/character-guide", "/profile/author", "/landing",
    `/profile/author/yarisma-metni/${event}`, `/yazi-atolyesi/${event}/resmi-sonuclar`,
    `/yazi-atolyesi/${event}/resmi-sonuclar/${'a'.repeat(64)}`])("allows preview route %s", path => {
    expect(isPublicPage(path)).toBe(true);
  });
  it.each(["/library", "/studio", "/profile/me", "/profile/me/", "/profile/%6de", "/notes", "/ayarlar", "/bildirimler", "/work/id", "/read/id", "/admin", "/moderator", "/basvurular", "/broken%",
    `/yazi-atolyesi/${event}/arsiv`, `/yazi-atolyesi/${event}/sonuc`, `/profile/me/yarisma-metni/${event}`])("requires membership before mounting %s", path => {
    expect(isPublicPage(path)).toBe(false);
  });
});

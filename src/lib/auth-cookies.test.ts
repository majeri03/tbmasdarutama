import { describe, expect, it, vi } from "vitest";
import {
  clearAuthCookies,
  clearAuthSessionCookies,
  collectAuthCookieNames,
  collectAuthSessionCookieNames,
  getAuthCookieDeletionOptions,
  isAuthCookieName,
  isAuthSessionCookieName,
  type AuthCookieDeletionOptions,
} from "./auth-cookies";

describe("pengenalan cookie sesi Auth.js", () => {
  it.each([
    "__Secure-authjs.session-token",
    "authjs.session-token",
    "__Secure-authjs.session-token.0",
    "__Secure-authjs.session-token.12",
    "authjs.session-token.1",
  ])("mengenali %s", (name) => {
    expect(isAuthSessionCookieName(name)).toBe(true);
  });

  it.each([
    "authjs.session-token.",
    "authjs.session-token.x",
    "authjs.session-token.0.extra",
    "xauthjs.session-token",
    "authjs.csrf-token",
    "session-token",
  ])("tidak salah mengenali %s", (name) => {
    expect(isAuthSessionCookieName(name)).toBe(false);
  });

  it("mengumpulkan hanya cookie sesi yang ada, tanpa duplikat", () => {
    expect(
      collectAuthSessionCookieNames([
        { name: "tema" },
        { name: "__Secure-authjs.session-token.1" },
        { name: "__Secure-authjs.session-token.0" },
        { name: "__Secure-authjs.session-token.1" },
        { name: "__Host-authjs.csrf-token" },
      ])
    ).toEqual([
      "__Secure-authjs.session-token.1",
      "__Secure-authjs.session-token.0",
    ]);
  });
});

describe("pengenalan seluruh cookie Auth.js", () => {
  it.each([
    "__Host-authjs.csrf-token",
    "__Host-authjs.csrf-token.0",
    "authjs.csrf-token.2",
    "__Secure-authjs.callback-url",
    "authjs.callback-url.0",
  ])("mengenali %s", (name) => {
    expect(isAuthCookieName(name)).toBe(true);
  });

  it("logout menyertakan nama dasar dan pecahan yang ada di request", () => {
    expect(
      collectAuthCookieNames([
        "__Secure-authjs.session-token.0",
        "__Secure-authjs.session-token.1",
        "__Host-authjs.csrf-token.0",
        "cookie-lain",
      ])
    ).toEqual([
      "__Secure-authjs.session-token",
      "authjs.session-token",
      "__Host-authjs.csrf-token",
      "authjs.csrf-token",
      "__Secure-authjs.callback-url",
      "authjs.callback-url",
      "__Secure-authjs.session-token.0",
      "__Secure-authjs.session-token.1",
      "__Host-authjs.csrf-token.0",
    ]);
  });
});

describe("atribut penghapusan cookie", () => {
  it("cookie __Secure- selalu dihapus dengan Secure", () => {
    expect(
      getAuthCookieDeletionOptions("__Secure-authjs.session-token.0")
    ).toEqual({
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      expires: new Date(0),
      maxAge: 0,
    });
  });

  it("cookie __Host- selalu dihapus dengan Secure dan Path=/", () => {
    const options = getAuthCookieDeletionOptions(
      "__Host-authjs.csrf-token"
    );
    expect(options.secure).toBe(true);
    expect(options.path).toBe("/");
  });

  it("cookie biasa mengikuti konteks HTTPS request", () => {
    expect(
      getAuthCookieDeletionOptions("authjs.session-token", false).secure
    ).toBe(false);
    expect(
      getAuthCookieDeletionOptions("authjs.session-token", true).secure
    ).toBe(true);
  });
});

describe("penulisan Set-Cookie penghapusan", () => {
  it("menghapus nama dasar dan semua pecahan sesi yang terdeteksi", () => {
    const set =
      vi.fn<
        (
          name: string,
          value: string,
          options: AuthCookieDeletionOptions
        ) => void
      >();

    const cleared = clearAuthSessionCookies(
      { cookies: { set } },
      [
        { name: "__Secure-authjs.session-token.0" },
        { name: "__Secure-authjs.session-token.1" },
        { name: "cookie-lain" },
      ],
      { secureContext: true }
    );

    expect(cleared).toEqual([
      "__Secure-authjs.session-token",
      "authjs.session-token",
      "__Secure-authjs.session-token.0",
      "__Secure-authjs.session-token.1",
    ]);
    expect(set).toHaveBeenCalledTimes(4);
    for (const call of set.mock.calls) {
      expect(call[1]).toBe("");
      expect(call[2]).toMatchObject({
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: true,
        maxAge: 0,
      });
      expect(call[2].expires.getTime()).toBe(0);
    }
  });

  it("tidak menulis penghapusan sesi bila request tidak membawa cookie sesi", () => {
    const set = vi.fn();

    expect(
      clearAuthSessionCookies({ cookies: { set } }, [
        { name: "__Host-authjs.csrf-token" },
      ])
    ).toEqual([]);
    expect(set).not.toHaveBeenCalled();
  });

  it("logout menghapus cookie Auth.js dasar dan pecahannya", () => {
    const set = vi.fn();

    const cleared = clearAuthCookies(
      { cookies: { set } },
      ["authjs.session-token.0", "authjs.csrf-token.0"],
      { secureContext: false }
    );

    expect(cleared).toContain("authjs.session-token.0");
    expect(cleared).toContain("authjs.csrf-token.0");
    expect(set).toHaveBeenCalledTimes(cleared.length);

    const secureCall = set.mock.calls.find(
      ([name]) => name === "__Secure-authjs.session-token"
    );
    expect(secureCall?.[2].secure).toBe(true);

    const hostCall = set.mock.calls.find(
      ([name]) => name === "__Host-authjs.csrf-token"
    );
    expect(hostCall?.[2].secure).toBe(true);
  });
});

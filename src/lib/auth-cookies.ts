/**
 * Nama cookie Auth.js dan cara menghapusnya dengan benar.
 *
 * File ini sengaja tidak mengimpor Next.js/Prisma supaya aman dipakai
 * middleware (Edge Runtime), halaman login (Node), dan route logout.
 *
 * Kenapa penghapusan tidak cukup memakai `response.cookies.delete(name)`:
 * cookie produksi bernama `__Secure-...` / `__Host-...`. Browser hanya
 * menerima Set-Cookie untuk nama berawalan itu bila atribut Secure ikut
 * dikirim. Penghapusan tanpa Secure dapat ditolak diam-diam, sehingga
 * cookie sesi basi tetap dikirim browser pada request berikutnya dan
 * halaman login terlihat memuat/berputar terus.
 *
 * Auth.js juga dapat memecah token besar menjadi cookie terindeks,
 * misalnya `authjs.session-token.0` dan `authjs.session-token.1`.
 * Nama-nama itu harus dikenali dan dihapus satu per satu; menghapus
 * nama dasarnya saja tidak menghapus pecahannya.
 */

export const AUTH_SESSION_COOKIE_NAMES = [
  "__Secure-authjs.session-token",
  "authjs.session-token",
] as const;

export const AUTH_COOKIE_NAMES = [
  ...AUTH_SESSION_COOKIE_NAMES,
  "__Host-authjs.csrf-token",
  "authjs.csrf-token",
  "__Secure-authjs.callback-url",
  "authjs.callback-url",
] as const;

export type CookieNameSource = Iterable<string | { name: string }>;

export interface AuthCookieDeletionOptions {
  path: "/";
  httpOnly: true;
  sameSite: "lax";
  secure: boolean;
  expires: Date;
  maxAge: 0;
}

export interface CookieDeletionResponse {
  cookies: {
    set: (
      name: string,
      value: string,
      options: AuthCookieDeletionOptions
    ) => unknown;
  };
}

export interface ClearAuthCookiesOptions {
  /**
   * True bila request saat ini HTTPS. Cookie berawalan __Secure- /
   * __Host- selalu dihapus dengan Secure, termasuk bila helper dipanggil
   * dari konteks yang tidak mengetahui protokol request.
   */
  secureContext?: boolean;
  /**
   * Ikut kirim penghapusan untuk nama dasar walau nama itu tidak ada di
   * request. Dipakai logout supaya tidak ada sisa cookie Auth.js lama.
   */
  includeBaseNames?: boolean;
}

const matchesCookieNameOrChunk = (
  name: string,
  baseNames: readonly string[]
): boolean =>
  baseNames.some((baseName) => {
    if (name === baseName) return true;
    const chunkPrefix = `${baseName}.`;
    return (
      name.startsWith(chunkPrefix) &&
      /^\d+$/.test(name.slice(chunkPrefix.length))
    );
  });

export const isAuthSessionCookieName = (name: string): boolean =>
  matchesCookieNameOrChunk(name, AUTH_SESSION_COOKIE_NAMES);

export const isAuthCookieName = (name: string): boolean =>
  matchesCookieNameOrChunk(name, AUTH_COOKIE_NAMES);

const collectCookieNames = (
  source: CookieNameSource | undefined,
  predicate: (name: string) => boolean,
  baseNames: readonly string[],
  includeBaseNames: boolean
): string[] => {
  const names = new Set<string>();

  if (includeBaseNames) {
    for (const baseName of baseNames) names.add(baseName);
  }

  if (source) {
    for (const item of source) {
      const name = typeof item === "string" ? item : item.name;
      if (predicate(name)) names.add(name);
    }
  }

  return [...names];
};

/** Nama cookie sesi (termasuk pecahannya) yang benar-benar ada di request. */
export const collectAuthSessionCookieNames = (
  source?: CookieNameSource
): string[] =>
  collectCookieNames(
    source,
    isAuthSessionCookieName,
    AUTH_SESSION_COOKIE_NAMES,
    false
  );

/** Nama cookie Auth.js yang akan dibersihkan saat logout. */
export const collectAuthCookieNames = (
  source?: CookieNameSource,
  includeBaseNames = true
): string[] =>
  collectCookieNames(
    source,
    isAuthCookieName,
    AUTH_COOKIE_NAMES,
    includeBaseNames
  );

export const getAuthCookieDeletionOptions = (
  name: string,
  secureContext = false
): AuthCookieDeletionOptions => ({
  path: "/",
  httpOnly: true,
  sameSite: "lax",
  // Syarat prefix __Secure- dan __Host-: Set-Cookie wajib Secure.
  // Pada request HTTPS, cookie tanpa prefix pun dihapus sebagai Secure
  // supaya cocok dengan cookie produksi yang memang diterbitkan aman.
  secure:
    secureContext ||
    name.startsWith("__Secure-") ||
    name.startsWith("__Host-"),
  expires: new Date(0),
  maxAge: 0,
});

const clearCookieNames = (
  response: CookieDeletionResponse,
  names: readonly string[],
  secureContext: boolean
): void => {
  for (const name of names) {
    response.cookies.set(
      name,
      "",
      getAuthCookieDeletionOptions(name, secureContext)
    );
  }
};

/**
 * Hapus cookie sesi yang ada di request. Middleware hanya memanggil ini
 * sesudah sesi terbukti tidak valid di edge; sesi valid tidak disentuh.
 */
export const clearAuthSessionCookies = (
  response: CookieDeletionResponse,
  source?: CookieNameSource,
  options: ClearAuthCookiesOptions = {}
): string[] => {
  const presentNames = collectAuthSessionCookieNames(source);
  if (presentNames.length === 0) return [];

  const names = collectCookieNames(
    source,
    isAuthSessionCookieName,
    AUTH_SESSION_COOKIE_NAMES,
    options.includeBaseNames ?? true
  );
  clearCookieNames(response, names, options.secureContext ?? false);
  return names;
};

/** Hapus seluruh cookie Auth.js, termasuk pecahan token/csrf/callback. */
export const clearAuthCookies = (
  response: CookieDeletionResponse,
  source?: CookieNameSource,
  options: ClearAuthCookiesOptions = {}
): string[] => {
  const names = collectAuthCookieNames(
    source,
    options.includeBaseNames ?? true
  );
  clearCookieNames(response, names, options.secureContext ?? false);
  return names;
};

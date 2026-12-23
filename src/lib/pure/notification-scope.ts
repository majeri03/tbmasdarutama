/**
 * Scope + keamanan isi notifikasi (murni, tanpa I/O).
 *
 * - Notifikasi role ADMIN hanya untuk SUPER_ADMIN + ADMIN. Dulu KASIR
 *   ikut menerima push ADMIN yang berisi nama pelanggan + nominal
 *   (LOG-414).
 * - Push yang tetap sampai ke KASIR (broadcast umum / role KASIR /
 *   personal) tidak boleh membawa nominal dan nama sensitif: body
 *   diganti teks umum per tipe, params nama/nominal dibuang. Detailnya
 *   tetap bisa dilihat kasir di aplikasi sesuai hak bacanya.
 */
export type StaffRole = "SUPER_ADMIN" | "ADMIN" | "KASIR";

export function notificationTargetRoles(role: StaffRole | null | undefined): StaffRole[] {
  if (!role) return ["SUPER_ADMIN", "ADMIN", "KASIR"];
  if (role === "ADMIN") return ["SUPER_ADMIN", "ADMIN"];
  if (role === "SUPER_ADMIN") return ["SUPER_ADMIN"];
  return ["KASIR", "SUPER_ADMIN"];
}

const KASIR_SAFE_BODIES: Record<string, string> = {
  NEW_ORDER: "Ada pesanan baru masuk. Ketuk untuk melihat detail penjualan.",
  PAYMENT_RECEIVED: "Ada pembayaran masuk. Ketuk untuk melihat detail.",
  DEBT_DUE: "Ada piutang/utang jatuh tempo. Ketuk untuk melihat detail.",
};

export function kasirSafeNotificationBody(type: string, body: string): string {
  const safe = Object.entries(KASIR_SAFE_BODIES).find(([key]) => key === type);
  return safe ? safe[1] : body;
}

const SENSITIVE_PARAM_KEYS = [
  "customerName",
  "supplierName",
  "amount",
  "total",
  "grandTotal",
  "remainingDebt",
];

export function kasirSafeNotificationParams(
  params: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!params) return {};
  return Object.fromEntries(
    Object.entries(params).filter(([key]) => !SENSITIVE_PARAM_KEYS.includes(key))
  );
}

/**
 * Baris notifikasi bersama (userId null) yang boleh terlihat oleh user:
 * role-nya sendiri, broadcast umum (role null), dan khusus SUPER_ADMIN
 * juga baris role ADMIN. Baris personal (userId terisi) hanya untuk
 * pemiliknya — jangan pernah dicocokkan lewat role null.
 */
export function sharedNotificationRolesFor(role: StaffRole): Array<StaffRole | null> {
  const roles: Array<StaffRole | null> = [role, null];
  if (role === "SUPER_ADMIN") roles.push("ADMIN");
  return roles;
}

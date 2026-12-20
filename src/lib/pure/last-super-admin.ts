/**
 * Pengaman Super Admin terakhir: sistem tidak boleh kehilangan
 * satu-satunya Super Admin aktif, karena sesudah itu tidak ada yang
 * bisa mengelola akun dan pengaturan lagi.
 */
export function shouldBlockSuperAdminRemoval(args: {
  currentRole: string;
  currentIsActive: boolean;
  /** Role sesudah perubahan; null berarti akun dihapus. */
  nextRole: string | null;
  nextIsActive: boolean;
  /** Jumlah Super Admin aktif lain di luar akun ini. */
  otherActiveSuperAdmins: number;
}): boolean {
  const wasActiveSuperAdmin =
    args.currentRole === "SUPER_ADMIN" && args.currentIsActive;
  if (!wasActiveSuperAdmin) return false;
  const staysActiveSuperAdmin =
    args.nextRole === "SUPER_ADMIN" && args.nextIsActive;
  if (staysActiveSuperAdmin) return false;
  return args.otherActiveSuperAdmins <= 0;
}

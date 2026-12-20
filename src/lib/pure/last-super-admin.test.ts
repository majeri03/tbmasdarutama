import { describe, it, expect } from "vitest";
import { shouldBlockSuperAdminRemoval } from "./last-super-admin";

const base = {
  currentRole: "SUPER_ADMIN",
  currentIsActive: true,
  nextRole: "ADMIN",
  nextIsActive: true,
  otherActiveSuperAdmins: 0,
};

describe("shouldBlockSuperAdminRemoval", () => {
  it("demote Super Admin terakhir ditolak", () => {
    expect(shouldBlockSuperAdminRemoval(base)).toBe(true);
  });

  it("nonaktifkan Super Admin terakhir ditolak", () => {
    expect(
      shouldBlockSuperAdminRemoval({
        ...base,
        nextRole: "SUPER_ADMIN",
        nextIsActive: false,
      })
    ).toBe(true);
  });

  it("hapus Super Admin terakhir ditolak", () => {
    expect(
      shouldBlockSuperAdminRemoval({ ...base, nextRole: null, nextIsActive: false })
    ).toBe(true);
  });

  it("boleh bila masih ada Super Admin aktif lain", () => {
    expect(
      shouldBlockSuperAdminRemoval({ ...base, otherActiveSuperAdmins: 1 })
    ).toBe(false);
  });

  it("edit tanpa mengubah role/aktif boleh", () => {
    expect(
      shouldBlockSuperAdminRemoval({ ...base, nextRole: "SUPER_ADMIN" })
    ).toBe(false);
  });

  it("akun non-Super Admin tidak terpengaruh", () => {
    expect(
      shouldBlockSuperAdminRemoval({ ...base, currentRole: "ADMIN" })
    ).toBe(false);
  });
});

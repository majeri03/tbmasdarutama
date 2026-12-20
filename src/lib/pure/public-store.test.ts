import { describe, it, expect } from "vitest";
import { pickPublicStore, PUBLIC_STORE_SELECT } from "./public-store";

describe("pickPublicStore", () => {
  it("hanya mengambil field publik, membuang data internal toko", () => {
    const result = pickPublicStore({
      name: "TB Masdar Utama",
      tagline: null,
      logoUrl: "https://example.com/logo.png",
      phone: "0800",
      email: null,
      address: "Jl. Poros",
      city: "Maros",
      province: null,
      postalCode: null,
      website: null,
      instagram: null,
      facebook: null,
      whatsapp: null,
      taxNumber: "00.000.000.0-000.000",
      bankName: "Bank Contoh",
      bankAccount: "1234567890",
      bankHolder: "Contoh",
      salesmanFeePercent: 2,
      pointsRupiahPerPoint: 10000,
      debtReminderDays: "3,7,30",
    });

    expect(result).not.toBeNull();
    expect(Object.keys(result!).sort()).toEqual(
      Object.keys(PUBLIC_STORE_SELECT).sort()
    );
    expect(result).not.toHaveProperty("taxNumber");
    expect(result).not.toHaveProperty("bankAccount");
    expect(result).not.toHaveProperty("salesmanFeePercent");
  });

  it("null tetap null", () => {
    expect(pickPublicStore(null)).toBeNull();
    expect(pickPublicStore(undefined)).toBeNull();
  });
});

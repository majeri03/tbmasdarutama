import { describe, it, expect, vi, beforeEach } from "vitest";

// Gerbang hapus untuk KASIR: hapus piutang customer, hapus utang
// supplier, dan hapus/ganti foto bukti DO khusus ADMIN+. KASIR tetap
// boleh membaca, mencatat pembayaran, menambah foto bukti, dan
// mengubah status DO ke IN_TRANSIT selama bukti lama tidak dihapus.
// Semua dependensi modul di-mock; yang diuji hanya gerbang izin di
// awal action (sebelum query/tulis apa pun untuk yang ditolak).
const mocks = vi.hoisted(() => ({
  session: null as { user: { id: string; role: string } } | null,
  prisma: {
    customerDebt: {
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    supplierDebt: {
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    debtPayment: {
      count: vi.fn(),
    },
    deliveryPhoto: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      delete: vi.fn(),
    },
    deliveryOrder: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    r2File: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
  deleteR2FileByUrl: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ default: mocks.prisma }));
vi.mock("@/lib/utils/api", () => ({
  resolveActionSession: vi.fn(async () => mocks.session),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => mocks.session) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next-auth", () => ({}));
vi.mock("@prisma/client", () => ({
  DebtStatus: { UNPAID: "UNPAID", PARTIAL: "PARTIAL", PAID: "PAID", OVERDUE: "OVERDUE" },
  DeliveryStatus: {
    PENDING: "PENDING",
    IN_TRANSIT: "IN_TRANSIT",
    DELIVERED: "DELIVERED",
    CANCELLED: "CANCELLED",
  },
  PaymentMethod: { CASH: "CASH", TRANSFER: "TRANSFER", CREDIT: "CREDIT" },
  Prisma: {},
}));
vi.mock("@/lib/utils/stock-units", () => ({
  withUniqueRetry: vi.fn(async (fn: () => unknown) => fn()),
  recordDebtPaymentCash: vi.fn(),
  awardSettledCreditPoints: vi.fn(),
  loadUnitNames: vi.fn(async () => new Map()),
  primaryQuantityOrThrow: vi.fn(),
  decrementStockOrThrow: vi.fn(),
  generateDebtNumber: vi.fn(),
  validateDeliveryItemsAgainstSale: vi.fn(),
  subtractSaleQuantities: vi.fn(),
}));
vi.mock("../utils/r2-tracking", () => ({
  confirmR2File: vi.fn(async () => undefined),
  deleteR2FileByUrl: mocks.deleteR2FileByUrl,
  deleteR2FilesByKeys: vi.fn(async () => undefined),
  extractTagKeys: vi.fn(() => []),
}));

vi.mock("@/lib/services/notification.service", () => ({
  NotificationService: { onDeliveryUpdate: vi.fn(async () => undefined) },
}));

import { deleteCustomerDebt } from "./customer-debt.actions";
import { deleteSupplierDebt } from "./supplier-debt.actions";
import {
  addDeliveryPhoto,
  deleteDeliveryPhoto,
  updateDeliveryStatus,
} from "./delivery-order.actions";

function asRole(role: string) {
  mocks.session = { user: { id: "u1", role } };
}

const PROOF_URL = "https://files.example.com/proofs_delivery/bukti.jpg";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = null;
  mocks.deleteR2FileByUrl.mockResolvedValue(true);
  mocks.prisma.debtPayment.count.mockResolvedValue(0);
});

describe("deleteCustomerDebt", () => {
  it("KASIR ditolak sebelum query apa pun", async () => {
    asRole("KASIR");
    const result = await deleteCustomerDebt("debt-1");
    expect(result.success).toBe(false);
    expect(mocks.prisma.customerDebt.findUnique).not.toHaveBeenCalled();
    expect(mocks.prisma.customerDebt.delete).not.toHaveBeenCalled();
  });

  it("role huruf kecil tetap ditolak (tidak bergantung cek string persis)", async () => {
    asRole("kasir");
    const result = await deleteCustomerDebt("debt-1");
    expect(result.success).toBe(false);
    expect(mocks.prisma.customerDebt.delete).not.toHaveBeenCalled();
  });

  it("ADMIN boleh menghapus piutang tanpa riwayat pembayaran", async () => {
    asRole("ADMIN");
    mocks.prisma.customerDebt.findUnique.mockResolvedValue({
      id: "debt-1",
      debtNumber: "DBT-001",
      status: "UNPAID",
    });
    const result = await deleteCustomerDebt("debt-1");
    expect(result.success).toBe(true);
    expect(mocks.prisma.customerDebt.delete).toHaveBeenCalledWith({
      where: { id: "debt-1" },
    });
  });
});

describe("deleteSupplierDebt", () => {
  it("KASIR ditolak sebelum query apa pun", async () => {
    asRole("KASIR");
    const result = await deleteSupplierDebt("debt-1");
    expect(result.success).toBe(false);
    expect(mocks.prisma.supplierDebt.findUnique).not.toHaveBeenCalled();
    expect(mocks.prisma.supplierDebt.delete).not.toHaveBeenCalled();
  });

  it("SUPER_ADMIN boleh menghapus utang supplier tanpa riwayat pembayaran", async () => {
    asRole("SUPER_ADMIN");
    mocks.prisma.supplierDebt.findUnique.mockResolvedValue({
      id: "debt-1",
      debtNumber: "SDBT-001",
      status: "UNPAID",
    });
    const result = await deleteSupplierDebt("debt-1");
    expect(result.success).toBe(true);
    expect(mocks.prisma.supplierDebt.delete).toHaveBeenCalledWith({
      where: { id: "debt-1" },
    });
  });
});

describe("deleteDeliveryPhoto", () => {
  it("KASIR ditolak, file R2 dan baris DB tidak disentuh", async () => {
    asRole("KASIR");
    const result = await deleteDeliveryPhoto("photo-1", "do-1");
    expect(result.success).toBe(false);
    expect(mocks.prisma.deliveryPhoto.findUnique).not.toHaveBeenCalled();
    expect(mocks.deleteR2FileByUrl).not.toHaveBeenCalled();
    expect(mocks.prisma.deliveryPhoto.delete).not.toHaveBeenCalled();
  });

  it("ADMIN boleh menghapus foto bukti", async () => {
    asRole("ADMIN");
    mocks.prisma.deliveryPhoto.findUnique.mockResolvedValue({
      id: "photo-1",
      deliveryOrderId: "do-1",
      url: PROOF_URL,
      filename: "proofs_delivery/bukti.jpg",
    });
    mocks.prisma.deliveryPhoto.findMany.mockResolvedValue([]);
    const result = await deleteDeliveryPhoto("photo-1", "do-1");
    expect(result.success).toBe(true);
    expect(mocks.deleteR2FileByUrl).toHaveBeenCalled();
    expect(mocks.prisma.deliveryPhoto.delete).toHaveBeenCalledWith({
      where: { id: "photo-1" },
    });
  });

  it("KASIR tetap boleh MENAMBAH foto bukti DO yang belum terkirim", async () => {
    asRole("KASIR");
    mocks.prisma.deliveryOrder.findUnique.mockResolvedValue({
      id: "do-1",
      status: "IN_TRANSIT",
    });
    mocks.prisma.r2File.findFirst.mockResolvedValue(null);
    mocks.prisma.deliveryPhoto.count.mockResolvedValue(0);
    mocks.prisma.deliveryPhoto.create.mockResolvedValue({ id: "photo-2" });
    const result = await addDeliveryPhoto({
      deliveryOrderId: "do-1",
      url: PROOF_URL,
      filename: "bukti.jpg",
    });
    expect(result.success).toBe(true);
    expect(mocks.prisma.deliveryPhoto.create).toHaveBeenCalled();
  });
});

describe("updateDeliveryStatus — bukti lama tidak boleh dihapus KASIR", () => {
  function mockPendingOrderWithProof() {
    mocks.prisma.deliveryOrder.findUnique.mockResolvedValue({
      id: "do-1",
      status: "PENDING",
      proofImage: PROOF_URL,
      notes: null,
      saleId: null,
      sale: null,
      customer: { name: "Customer" },
      deliveryItems: [],
    });
  }

  it("KASIR ke IN_TRANSIT sambil mengosongkan proofImage ditolak", async () => {
    asRole("KASIR");
    mockPendingOrderWithProof();
    const result = await updateDeliveryStatus({
      id: "do-1",
      status: "IN_TRANSIT" as never,
      proofImage: null,
    });
    expect(result.success).toBe(false);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.deleteR2FileByUrl).not.toHaveBeenCalled();
  });

  it("KASIR ke IN_TRANSIT sambil mengganti bukti lama dengan URL lain ditolak", async () => {
    asRole("KASIR");
    mockPendingOrderWithProof();
    const result = await updateDeliveryStatus({
      id: "do-1",
      status: "IN_TRANSIT" as never,
      proofImage: "https://files.example.com/proofs_delivery/lain.jpg",
    });
    expect(result.success).toBe(false);
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
    expect(mocks.deleteR2FileByUrl).not.toHaveBeenCalled();
  });

  it("KASIR ke IN_TRANSIT dengan catatan polos tetap jalan dan bukti dipertahankan", async () => {
    asRole("KASIR");
    mockPendingOrderWithProof();
    const txUpdate = vi.fn(async (args: { data: Record<string, unknown> }) => ({
      id: "do-1",
      status: "IN_TRANSIT",
      proofImage: args.data.proofImage,
      notes: args.data.notes,
      customer: { name: "Customer" },
      deliveryItems: [],
    }));
    mocks.prisma.$transaction.mockImplementation(
      async (fn: (tx: unknown) => unknown) =>
        fn({
          deliveryOrder: {
            updateMany: vi.fn(async () => ({ count: 1 })),
            update: txUpdate,
          },
        })
    );
    const result = await updateDeliveryStatus({
      id: "do-1",
      status: "IN_TRANSIT" as never,
      notes: "Berangkat pagi ini",
    });
    expect(result.success).toBe(true);
    expect(txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ proofImage: PROOF_URL }),
      })
    );
    expect(mocks.deleteR2FileByUrl).not.toHaveBeenCalled();
  });
});

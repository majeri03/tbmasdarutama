"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { cleanPointsReason } from "@/lib/pure/anomali-live";
import {
  createCustomerSchema,
  updateCustomerSchema,
  type CreateCustomerInput,
  type UpdateCustomerInput,
} from "@/lib/validations/customer.schema";
import { Prisma } from "@prisma/client";
import { requireMinimumRole, requirePermission, type AuthSession } from "../utils/role";
import {
  buildCustomerUpdateData,
  type CustomerUpdateFields,
} from "@/lib/pure/customer-update";

//GENERATE CUSTOMER CODE
// WS-F item 83 (diterapkan juga di sini — pola yang sama persis dengan
// generator supplier lama): dulu orderBy code desc + parseInt tanpa guard,
// satu kode non-numerik / tanpa "-" menghasilkan NaN. Sekarang pindai
// semua kode CUST-, ambil angka akhirnya, abaikan yang tidak bisa diparse.
// Format dipertahankan CUST-00001 (5 digit, format generator yang sudah
// berjalan) — hanya ketahanannya yang diperbaiki.
async function generateCustomerCode(): Promise<string> {
  const customers = await prisma.customer.findMany({
    where: { code: { startsWith: "CUST-" } },
    select: { code: true },
  });

  let maxNumber = 0;
  for (const customer of customers) {
    const match = customer.code.match(/(\d+)$/);
    if (match) {
      const num = parseInt(match[1], 10);
      if (!Number.isNaN(num) && num > maxNumber) {
        maxNumber = num;
      }
    }
  }

  return `CUST-${String(maxNumber + 1).padStart(5, "0")}`;
}

//   CREATE CUSTOMER  
export async function createCustomer(data: CreateCustomerInput, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);

    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requireMinimumRole(session, "KASIR");
    // Validate input
    const validatedData = createCustomerSchema.parse(data);

    // hanya SATU customer UMUM
    // yang boleh ada di toko (dipakai POS untuk penjualan cepat).
    if (validatedData.type === "UMUM") {
      const existingUmum = await prisma.customer.findFirst({
        where: { type: "UMUM" },
        select: { id: true, name: true, code: true },
      });
      if (existingUmum) {
        return {
          success: false,
          error: `Customer UMUM sudah ada ("${existingUmum.name}" ${existingUmum.code}). Hanya satu customer Umum yang boleh ada.`,
        };
      }
    }

    // Check duplicate name
    const existingCustomer = await prisma.customer.findFirst({
      where: { name: { equals: validatedData.name, mode: "insensitive" } },
    });

    if (existingCustomer) {
      return {
        success: false,
        error: `Customer dengan nama "${validatedData.name}" sudah ada.`,
      };
    }

    // Generate customer code
    const code = await generateCustomerCode();

    // Create customer
    const customer = await prisma.customer.create({
      data: {
        code,
        name: validatedData.name,
        phone: validatedData.phone || null,
        email: validatedData.email || null,
        address: validatedData.address || null,
        city: validatedData.city || null,
        province: validatedData.province || null,
        type: validatedData.type,
      },
    });

    revalidatePath("/dashboard/customers");

    return {
      success: true,
      data: customer,
      message: `Customer "${customer.name}" (${customer.code}) berhasil ditambahkan!`,
    };
  } catch (error) {
    console.error("[CREATE_CUSTOMER_ERROR]", error);

    // FIX PENTEST (22 Nov 2026, L24): jangan teruskan error.message mentah
    // (bisa berisi pesan Prisma/Zod) ke klien — pakai pesan generik.
    return {
      success: false,
      error: "Gagal menambahkan customer. Silakan coba lagi.",
    };
  }
}

//   UPDATE CUSTOMER  
export async function updateCustomer(id: string, data: UpdateCustomerInput, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);

    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    // FIX PENTEST (22 Nov 2026, M24): EDIT_CUSTOMER (KASIR+) — konsisten
    // dengan route dan PERMISSIONS. Sebelumnya ADMIN saja di action
    // sementara route bilang KASIR boleh.
    requirePermission(session, "EDIT_CUSTOMER");
    // Validate input
    const validatedData = updateCustomerSchema.parse(data);

    // Check if customer exists
    const customer = await prisma.customer.findUnique({
      where: { id },
    });

    if (!customer) {
      return { success: false, error: "Customer tidak ditemukan." };
    }

    // hanya SATU customer UMUM.
    // Mengubah customer lain menjadi UMUM ditolak kalau UMUM sudah ada;
    // mengubah si UMUM itu sendiri tetap boleh.
    if (validatedData.type === "UMUM" && customer.type !== "UMUM") {
      const existingUmum = await prisma.customer.findFirst({
        where: { type: "UMUM", id: { not: id } },
        select: { id: true, name: true, code: true },
      });
      if (existingUmum) {
        return {
          success: false,
          error: `Customer UMUM sudah ada ("${existingUmum.name}" ${existingUmum.code}). Hanya satu customer Umum yang boleh ada.`,
        };
      }
    }

    // Check duplicate name (exclude current customer)
    if (validatedData.name) {
      const existingCustomer = await prisma.customer.findFirst({
        where: {
          name: { equals: validatedData.name, mode: "insensitive" },
          id: { not: id },
        },
      });

      if (existingCustomer) {
        return {
          success: false,
          error: `Customer dengan nama "${validatedData.name}" sudah ada.`,
        };
      }
    }

    // Update customer: field yang tidak dikirim tidak boleh menimpa
    // data lama jadi kosong (update parsial via API dulu menghapus
    // telepon/email/alamat). Field dikirim "" = memang dikosongkan.
    const updatedCustomer = await prisma.customer.update({
      where: { id },
      data: buildCustomerUpdateData(
        validatedData as CustomerUpdateFields
      ) as Prisma.CustomerUpdateInput,
    });

    revalidatePath("/dashboard/customers");

    return {
      success: true,
      message: `Customer "${updatedCustomer.name}" berhasil diperbarui!`,
    };
  } catch (error) {
    console.error("[UPDATE_CUSTOMER_ERROR]", error);

    // FIX PENTEST (22 Nov 2026, L24): jangan teruskan error.message mentah
    // (bisa berisi pesan Prisma/Zod) ke klien — pakai pesan generik.
    return {
      success: false,
      error: "Gagal memperbarui customer. Silakan coba lagi.",
    };
  }
}

//   DELETE CUSTOMER  
export async function deleteCustomer(id: string, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);

    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    // FIX PENTEST (22 Nov 2026, M24): DELETE_CUSTOMER (ADMIN+) — konsisten
    // dengan route dan PERMISSIONS.
    requirePermission(session, "DELETE_CUSTOMER");
    const customer = await prisma.customer.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            sales: true,
            customerDebts: true,
            deliveryOrders: true,
          },
        },
      },
    });

    if (!customer) {
      return { success: false, error: "Customer tidak ditemukan." };
    }

    if (customer._count.sales > 0) {
      return {
        success: false,
        error: `Customer "${customer.name}" tidak dapat dihapus karena memiliki ${customer._count.sales} transaksi penjualan. Gunakan fitur "Nonaktifkan" jika ingin menyembunyikan customer ini.`,
      };
    }

    if (customer._count.customerDebts > 0) {
      return {
        success: false,
        error: `Customer "${customer.name}" tidak dapat dihapus karena memiliki data utang. Selesaikan utang terlebih dahulu.`,
      };
    }

    // FIX PENTEST (22 Nov 2026, L24): sebelumnya hanya sale + utang yang
    // dicek — customer yang masih punya Surat Jalan juga tidak boleh dihapus
    // (menghindari DO yatim tanpa customer).
    if (customer._count.deliveryOrders > 0) {
      return {
        success: false,
        error: `Customer "${customer.name}" tidak dapat dihapus karena memiliki ${customer._count.deliveryOrders} Surat Jalan. Hapus Surat Jalan terkait terlebih dahulu.`,
      };
    }

    // Delete customer
    await prisma.customer.delete({
      where: { id },
    });

    revalidatePath("/dashboard/customers");

    return {
      success: true,
      message: `Customer "${customer.name}" (${customer.code}) berhasil dihapus!`,
    };
  } catch (error) {
    console.error("[DELETE_CUSTOMER_ERROR]", error);

    // FIX PENTEST (22 Nov 2026, L24): jangan teruskan error.message mentah
    // (bisa berisi pesan Prisma/Zod) ke klien — pakai pesan generik.
    return {
      success: false,
      error: "Gagal menghapus customer. Silakan coba lagi.",
    };
  }
}

//   TOGGLE ACTIVE STATUS  
export async function toggleCustomerStatus(id: string, externalSession?: AuthSession | null) {
  try {
    // Sesi dibaca ulang dari header via resolveActionSession —
    // externalSession tidak dipercaya (12 Des 2026, lihat utils/api.ts).
    const session = await resolveActionSession(externalSession);

    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requireMinimumRole(session, "ADMIN");
    const customer = await prisma.customer.findUnique({
      where: { id },
    });

    if (!customer) {
      return { success: false, error: "Customer tidak ditemukan." };
    }

    const updatedCustomer = await prisma.customer.update({
      where: { id },
      data: { isActive: !customer.isActive },
    });

    revalidatePath("/dashboard/customers");

    return {
      success: true,
      message: `Customer "${updatedCustomer.name}" berhasil ${
        updatedCustomer.isActive ? "diaktifkan" : "dinonaktifkan"
      }!`,
    };
  } catch (error) {
    console.error("[TOGGLE_CUSTOMER_STATUS_ERROR]", error);
    return {
      success: false,
      error: "Gagal mengubah status customer.",
    };
  }
}
//   GET ALL CUSTOMERS  
export async function getCustomers(filters?: { status?: "ACTIVE" | "INACTIVE" }, externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    // FIX PENTEST (22 Nov 2026, L27): requireMinimumRole dipindah ke DALAM
    // try supaya kegagalan auth tidak lolos sebagai 500 generik.
    requireMinimumRole(session, "KASIR"); // All roles can view
    const where: Prisma.CustomerWhereInput = {};

    if (filters?.status === "ACTIVE") {
      where.isActive = true;
    } else if (filters?.status === "INACTIVE") {
      where.isActive = false;
    }

    const customers = await prisma.customer.findMany({
      where,
      take: 200,
      select: {
        id: true,
        code: true,
        name: true,
        phone: true,
        email: true,
        address: true,
        city: true,
        province: true,
        type: true,
        // poin loyalitas customer.
        points: true,
        isActive: true,
      },
      orderBy: {
        name: "asc",
      },
    });

    // Total belanja lunas per customer — agregat TAMPILAN saja, satu
    // query groupBy. Definisi: jumlah grandTotal penjualan customer
    // berstatus COMPLETED. Penjualan kredit yang piutangnya sudah
    // lunas berstatus COMPLETED dan sekarang juga memberi poin, jadi
    // ikut dihitung; kredit yang belum lunas berstatus PENDING dan
    // tidak masuk. CANCELLED / RETURN juga tidak masuk.
    const ids = customers.map((c) => c.id);
    const belanjaTotals = ids.length
      ? await prisma.sale.groupBy({
          by: ["customerId"],
          where: {
            customerId: { in: ids },
            status: "COMPLETED",
          },
          _sum: { grandTotal: true },
        })
      : [];
    const belanjaById = new Map(
      belanjaTotals.map((t) => [t.customerId as string, Number(t._sum.grandTotal ?? 0)])
    );

    return {
      success: true,
      data: customers.map((c) => ({ ...c, totalBelanja: belanjaById.get(c.id) ?? 0 })),
    };
  } catch (error) {
    console.error("[GET_CUSTOMERS_ERROR]", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return {
      success: false,
      error: "Gagal mengambil data customer.",
    };
  }
}

//   ENSURE UMUM CUSTOMER (, perbaikan 7 item #7)
//   Ambil SATU-SATUNYA customer UMUM; kalau belum ada, buat baru
//   (nama "Umum", kode berikutnya dari generateCustomerCode).
//   Dipanggil dari jalur createSale (sale.actions.ts) dan dari
//   getPOSCustomers (pos.actions.ts — lihat NOTES paket ini) supaya POS
//   selalu punya satu customer Umum untuk penjualan cepat.
//   Umum TIDAK bisa utang (CREDIT diblokir validatePaymentAndChange) dan
//   TIDAK dapat poin.
export async function ensureUmumCustomer(externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    requireMinimumRole(session, "KASIR");
    const umum = await prisma.$transaction(async (tx) => {
      const existing = await tx.customer.findFirst({
        where: { type: "UMUM" },
      });
      if (existing) return existing;
      const code = await generateCustomerCode();
      return tx.customer.create({
        data: {
          code,
          name: "Umum",
          type: "UMUM",
          isActive: true,
        },
      });
    });
    return { success: true, data: umum };
  } catch (error) {
    console.error("[ENSURE_UMUM_CUSTOMER_ERROR]", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return {
      success: false,
      error: "Gagal menyiapkan customer Umum.",
    };
  }
}

//   ADJUST CUSTOMER POINTS (, perbaikan 7 item #6)
//   Dukungan server-side untuk penyesuaian poin manual oleh SUPER_ADMIN
//   (UI-nya paket lain). delta boleh positif (tambah) atau negatif
//   (kurang); hasil akhir tidak pernah di bawah 0. Customer UMUM tidak
//   punya poin — penyesuaiannya ditolak.
export async function adjustCustomerPoints(
  customerId: string,
  delta: number,
  externalSession?: AuthSession | null,
  options?: { reason?: string }
) {
  try {
    const session = await resolveActionSession(externalSession);
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requireMinimumRole(session, "SUPER_ADMIN");

    if (!Number.isInteger(delta) || delta === 0) {
      return { success: false, error: "Jumlah penyesuaian poin harus bilangan bulat bukan nol." };
    }

    // Alasan wajib: perubahan poin manual tanpa alasan tidak bisa
    // diaudit. Berlaku untuk web dan API (APK mengirim field reason).
    const reason = cleanPointsReason(options?.reason);
    if (!reason) {
      return {
        success: false,
        error: "Alasan perubahan poin wajib diisi (minimal 3 karakter).",
      };
    }

    const updated = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({
        where: { id: customerId },
        select: { id: true, name: true, type: true, points: true },
      });
      if (!customer) {
        throw new Error("Customer tidak ditemukan.");
      }
      if (customer.type === "UMUM") {
        throw new Error("Customer Umum tidak memiliki poin.");
      }
      // FIX AUDIT (9 Des 2026, LOG-305/602): penyesuaian poin ATOMIK —
      // dulu baca poin lalu tulis hasil hitung (read-then-write), jadi
      // dua penyesuaian bersamaan saling menimpa (satu hilang). Pola
      // yang sama seperti adjustCustomerPoints di stock-units.ts:
      // increment langsung untuk tambah; decrement bersyarat
      // (points >= take) untuk kurang; bila saldo tidak cukup, nolkan.
      const select = { id: true, name: true, type: true, points: true };
      let result;
      if (delta > 0) {
        result = await tx.customer.update({
          where: { id: customerId },
          data: { points: { increment: delta } },
          select,
        });
      } else {
        const take = -delta;
        const deducted = await tx.customer.updateMany({
          where: { id: customerId, points: { gte: take } },
          data: { points: { decrement: take } },
        });
        result =
          deducted.count === 0
            ? await tx.customer.update({
                where: { id: customerId },
                data: { points: 0 },
                select,
              })
            : await tx.customer.findUniqueOrThrow({
                where: { id: customerId },
                select,
              });
      }
      // Riwayat perubahan poin manual + alasannya, dicatat di transaksi
      // yang sama ke log audit yang sudah ada (tanpa tabel/migrasi
      // baru). Ditampilkan di halaman Poin lewat
      // getPointsAdjustmentHistory.
      await tx.botAuditLog.create({
        data: {
          level: 1,
          sender: session.user.email || session.user.name || "web",
          method: "ADJUST_POINTS",
          endpoint: "web:/dashboard/points",
          entityType: "CustomerPoints",
          entityId: customerId,
          before: { points: customer.points },
          after: {
            points: result.points,
            delta: result.points - customer.points,
            requestedDelta: delta,
            reason,
            customerName: result.name,
          },
          success: true,
        },
      });
      return result;
    });

    revalidatePath("/dashboard/customers");
    revalidatePath("/dashboard/points");

    return {
      success: true,
      data: updated,
      message: `Poin customer "${updated.name}" sekarang ${updated.points}.`,
    };
  } catch (error) {
    console.error("[ADJUST_CUSTOMER_POINTS_ERROR]", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    // FIX AUDIT (9 Des 2026, LOG-510): jangan teruskan error.message
    // mentah (bisa berisi pesan Prisma) — pola L24 seperti fungsi lain
    // di file ini. Pesan bisnis ("Customer tidak ditemukan." /
    // "Customer Umum tidak memiliki poin.") sudah dikembalikan sebagai
    // error throw yang ditangkap di sini — bedakan: pesan itu aman
    // tampil karena ditulis manual di action, bukan dari Prisma.
    if (
      error instanceof Error &&
      (error.message === "Customer tidak ditemukan." ||
        error.message === "Customer Umum tidak memiliki poin.")
    ) {
      return { success: false, error: error.message };
    }
    return {
      success: false,
      error: "Gagal menyesuaikan poin customer.",
    };
  }
}

/**
 * Riwayat perubahan poin manual (terbaru dulu) untuk halaman Poin.
 * Sumbernya log audit yang ditulis adjustCustomerPoints di transaksi
 * yang sama — tanpa tabel baru. SUPER_ADMIN saja, sama seperti yang
 * boleh mengubah poin.
 */
export async function getPointsAdjustmentHistory(limit = 20) {
  try {
    const session = await resolveActionSession(null);
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requireMinimumRole(session, "SUPER_ADMIN");
    const take = Math.min(100, Math.max(1, Math.floor(limit) || 20));
    const rows = await prisma.botAuditLog.findMany({
      // Baris web (CustomerPoints/ADJUST_POINTS) + baris bot lama
      // (Customer, endpoint .../points) yang alasannya sudah dicatat.
      where: {
        OR: [
          { entityType: "CustomerPoints", method: "ADJUST_POINTS" },
          { entityType: "Customer", endpoint: { contains: "/points" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        createdAt: true,
        sender: true,
        entityId: true,
        before: true,
        after: true,
      },
    });
    const customers = await prisma.customer.findMany({
      where: { id: { in: [...new Set(rows.map((r: { entityId: string }) => r.entityId))] } },
      select: { id: true, name: true },
    });
    const nameById = new Map(
      customers.map((c: { id: string; name: string }) => [c.id, c.name])
    );
    return {
      success: true,
      data: rows.map((row: (typeof rows)[number]) => {
        const before = (row.before ?? {}) as { points?: number };
        const after = (row.after ?? {}) as {
          points?: number;
          delta?: number;
          reason?: string;
          customerName?: string;
        };
        return {
          id: row.id,
          createdAt: row.createdAt,
          changedBy: row.sender,
          customerId: row.entityId,
          customerName: after.customerName || nameById.get(row.entityId) || "-",
          pointsBefore: before.points ?? null,
          pointsAfter: after.points ?? null,
          delta: after.delta ?? null,
          reason: after.reason || "-",
        };
      }),
    };
  } catch (error) {
    console.error("[GET_POINTS_HISTORY_ERROR]", error);
    if (error instanceof Error && error.message.startsWith("Unauthorized")) {
      return { success: false, error: error.message };
    }
    return { success: false, error: "Gagal mengambil riwayat perubahan poin." };
  }
}

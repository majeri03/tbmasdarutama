"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireMinimumRole, requirePermission, type AuthSession } from "@/lib/utils/role";
// Item 70 (batch 2): nama satuan tidak boleh lagi "Zak" — ejaan yang
// benar "Sak" (sesuai seed prisma/seed.sql: unit002 'Sak'). Invoice
// mencetak item.unit.name apa adanya (tanpa snapshot nama satuan),
// jadi satu baris units bernama "Zak" di database langsung tercetak
// "1 Zak" di invoice. Normalisasi di sini menutup pintu masuknya:
// semua jalur tulis satuan (UI Satuan, quick-add di import massal)
// lewat createUnit/updateUnit. Baris "Zak" yang SUDAH ADA di database
// TIDAK diperbaiki oleh kode ini (perlu UPDATE data).
const UNIT_NAME_ALIASES: Record<string, string> = {
  ZAK: "SAK",
};

function normalizeUnitName(name: string): string {
  const upper = name.trim().toUpperCase();
  return UNIT_NAME_ALIASES[upper] ?? upper;
}

// Schema untuk validasi di server
const unitServerSchema = z.object({
  name: z
    .string({ required_error: "Nama satuan wajib diisi" })
    .trim()
    .min(1, "Nama satuan wajib diisi")
    .max(50, "Nama satuan maksimal 50 karakter")
    .toUpperCase(),
  description: z
    .string()
    .trim()
    .max(200, "Deskripsi maksimal 200 karakter")
    .nullable()
    .default(null),
});

export type UnitFormData = z.infer<typeof unitServerSchema>;

export async function createUnit(data: UnitFormData) {
  const session = await resolveActionSession();
  requireMinimumRole(session, "ADMIN"); // SUPER_ADMIN & ADMIN
  try {
    // Validate input
    const parsed = unitServerSchema.parse(data);
    const validatedData = { ...parsed, name: normalizeUnitName(parsed.name) };

    // Check duplicate name
    const existingUnit = await prisma.unit.findUnique({
      where: { name: validatedData.name },
    });

    if (existingUnit) {
      return {
        success: false,
        error: `Satuan "${validatedData.name}" sudah ada!`,
      };
    }

    // Create unit
    const unit = await prisma.unit.create({
      data: validatedData,
    });

    revalidatePath("/dashboard/units");

    return {
      success: true,
      message: `Satuan "${unit.name}" berhasil ditambahkan!`,
      data: unit,
    };
  } catch (error) {
    console.error("[CREATE_UNIT_ERROR]", error);

    if (error instanceof z.ZodError) {
      return {
        success: false,
        error: error.errors[0].message,
      };
    }

    return {
      success: false,
      error: "Gagal menambahkan satuan. Silakan coba lagi.",
    };
  }
}

export async function getUnits(
  params?: {
    search?: string;
    page?: number;
    limit?: number;
  },
  externalSession?: AuthSession | null
) {
  const session = await resolveActionSession(externalSession);
  try {
    requirePermission(session, "VIEW_UNITS");
    const { search = "", page = 1, limit = 10 } = params || {};
    const skip = (page - 1) * limit;

    // Build where clause
    const where: Prisma.UnitWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
          ],
        }
      : {};

    // Get units with pagination
    const [units, total] = await Promise.all([
      prisma.unit.findMany({
        where,
        orderBy: { name: "asc" },
        skip,
        take: limit,
        include: {
          _count: {
            select: {
              productUnits: true,
            },
          },
        },
      }),
      prisma.unit.count({ where }),
    ]);

    return {
      success: true,
      data: units,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("[GET_UNITS_ERROR]", error);
    return {
      success: false,
      error: "Gagal mengambil data satuan.",
      data: [],
      pagination: { total: 0, page: 1, limit: 10, totalPages: 0 },
    };
  }
}

export async function getUnitById(id: string) {
  const session = await resolveActionSession();
  try {
    // Samakan dengan izin baca daftar satuan (VIEW_UNITS, termasuk
    // KASIR) dan gerbang route GET /api/units/[id]: dulu action
    // menuntut ADMIN, jadi detail satuan dari APK akun kasir selalu
    // gagal padahal daftarnya boleh dibaca. Ini izin BACA saja;
    // tulis satuan tetap ADMIN+.
    requirePermission(session, "VIEW_UNITS");
    const unit = await prisma.unit.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            productUnits: true,
          },
        },
      },
    });

    if (!unit) {
      return {
        success: false,
        error: "Satuan tidak ditemukan.",
      };
    }

    return {
      success: true,
      data: unit,
    };
  } catch (error) {
    console.error("[GET_UNIT_BY_ID_ERROR]", error);
    return {
      success: false,
      error: "Gagal mengambil data satuan.",
    };
  }
}

export async function updateUnit(id: string, data: UnitFormData) {
  const session = await resolveActionSession();
  try {
    requireMinimumRole(session, "ADMIN");
    // Validate input
    const parsed = unitServerSchema.parse(data);
    const validatedData = { ...parsed, name: normalizeUnitName(parsed.name) };

    // Check if unit exists
    const existingUnit = await prisma.unit.findUnique({
      where: { id },
    });

    if (!existingUnit) {
      return {
        success: false,
        error: "Satuan tidak ditemukan.",
      };
    }

    // Check duplicate name (exclude current unit)
    if (validatedData.name !== existingUnit.name) {
      const duplicateUnit = await prisma.unit.findUnique({
        where: { name: validatedData.name },
      });

      if (duplicateUnit) {
        return {
          success: false,
          error: `Satuan "${validatedData.name}" sudah ada!`,
        };
      }
    }

    // Update unit
    const unit = await prisma.unit.update({
      where: { id },
      data: validatedData,
    });

    revalidatePath("/dashboard/units");

    return {
      success: true,
      message: `Satuan "${unit.name}" berhasil diperbarui!`,
      data: unit,
    };
  } catch (error) {
    console.error("[UPDATE_UNIT_ERROR]", error);

    if (error instanceof z.ZodError) {
      return {
        success: false,
        error: error.errors[0].message,
      };
    }

    return {
      success: false,
      error: "Gagal memperbarui satuan. Silakan coba lagi.",
    };
  }
}

export async function deleteUnit(id: string) {
  const session = await resolveActionSession();
  try {
    requireMinimumRole(session, "ADMIN");
    // Check if unit exists and has relations
    const unit = await prisma.unit.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            productUnits: true,
            saleItemsUnit: true,
            purchaseItemsUnit: true,
          },
        },
      },
    });

    if (!unit) {
      return {
        success: false,
        error: "Satuan tidak ditemukan.",
      };
    }

    // Check if unit is being used
    const totalUsage =
      unit._count.productUnits +
      unit._count.saleItemsUnit +
      unit._count.purchaseItemsUnit;

    if (totalUsage > 0) {
      return {
        success: false,
        error: `Satuan "${unit.name}" tidak dapat dihapus karena sedang digunakan pada ${totalUsage} produk/transaksi.`,
      };
    }

    // Delete unit
    await prisma.unit.delete({
      where: { id },
    });

    revalidatePath("/dashboard/units");

    return {
      success: true,
      message: `Satuan "${unit.name}" berhasil dihapus!`,
    };
  } catch (error) {
    console.error("[DELETE_UNIT_ERROR]", error);
    return {
      success: false,
      error: "Gagal menghapus satuan. Silakan coba lagi.",
    };
  }
}

export async function getUnitsForSelect(externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    requirePermission(session, "VIEW_UNITS");
    const units = await prisma.unit.findMany({
      select: {
        id: true,
        name: true,
      },
      orderBy: { name: "asc" },
    });

    return {
      success: true,
      data: units,
    };
  } catch (error) {
    console.error("[GET_UNITS_FOR_SELECT_ERROR]", error);
    return {
      success: false,
      data: [],
    };
  }
}

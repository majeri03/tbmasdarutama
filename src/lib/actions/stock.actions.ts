"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { checkPageAccessDenied } from "@/lib/page-access-server";
import prisma from "@/lib/prisma";
import { isProtectedStockMovement } from "@/lib/pure/anomali-live";
import { witaDayStartUtc, witaDayEndUtc } from "@/lib/pure/wita-days";
import { revalidatePath } from "next/cache";
import {
  stockAdjustmentSchema,
  type StockAdjustmentInput,
} from "@/lib/validations/stock.schema";
import { MovementType, Prisma } from "@prisma/client";
import {
  applyConditionalStockUpdate,
  runWithStockConflictRetry,
} from "@/lib/utils/stock-units";
import {
  computeStockAdjustment,
  computeDeleteReversal,
} from "@/lib/pure/stock-adjustment";
import { requireMinimumRole, requirePermission, type AuthSession } from "../utils/role";
import {
  buyPriceForRole,
  stockStatisticsForRole,
} from "@/lib/pure/buy-price-visibility";

export async function getStockMovements(
  filters?: {
    search?: string;
    productId?: string;
    movementType?: MovementType;
    dateFrom?: Date;
    dateTo?: Date;
    page?: number;
    limit?: number;
  },
  externalSession?: AuthSession | null
) {
  const session = await resolveActionSession(externalSession);
  requireMinimumRole(session, "KASIR"); // All roles can view
  // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
  const pageDenied = await checkPageAccessDenied("stock_opname");
  if (pageDenied) return pageDenied;
  try {
    const page = filters?.page || 1;
    const limit = filters?.limit || 10;
    const skip = (page - 1) * limit;

    // Build where clause
    const where: Prisma.StockMovementWhereInput = {};

    // Product filter (by name or code)
    if (filters?.search) {
      where.product = {
        OR: [
          { name: { contains: filters.search, mode: "insensitive" } },
          { code: { contains: filters.search, mode: "insensitive" } },
          { barcode: { contains: filters.search, mode: "insensitive" } },
        ],
      };
    }

    // Product ID filter
    if (filters?.productId) {
      where.productId = filters.productId;
    }

    // Movement type filter
    if (filters?.movementType) {
      where.type = filters.movementType;
    }

    // Date range filter
    if (filters?.dateFrom || filters?.dateTo) {
      where.createdAt = {};
      // FIX AUDIT (9 Des 2026, LOG-502): batas hari kalender WITA.
      if (filters.dateFrom) {
        where.createdAt.gte = witaDayStartUtc(filters.dateFrom);
      }
      if (filters.dateTo) {
        where.createdAt.lte = witaDayEndUtc(filters.dateTo);
      }
    }

    // Fetch movements with product details
    const [movements, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        include: {
          product: {
            select: {
              id: true,
              code: true,
              name: true,
              barcode: true,
              currentStock: true,
              productUnits: {
                select: {
                  id: true,
                  isPrimary: true,
                  unit: {
                    select: {
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      prisma.stockMovement.count({ where }),
    ]);

    return {
      success: true,
      data: movements,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("Error fetching stock movements:", error);
    return {
      success: false,
      error: "Gagal mengambil data pergerakan stock",
    };
  }
}

export async function getLowStockProducts() {
  const session = await resolveActionSession();
  try {
    requireMinimumRole(session, "KASIR");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("stock_opname");
    if (pageDenied) return pageDenied;
    // Item 96 (WS-G, 25 Nov 2026): SATU definisi stok rendah di halaman
    // stocks — currentStock <= minStock. Cabang OR `currentStock = 0` yang
    // lama sudah tercakup di sini (minStock >= 0, jadi 0 <= minStock
    // selalu) dan dihapus supaya daftar ini tidak bisa menyimpang lagi
    // dari hitungan lowStockCount di getStockStatistics.
    const lowStockProducts = await prisma.product.findMany({
      where: {
        AND: [
          { isActive: true },
          { deletedAt: null },
          { currentStock: { lte: prisma.product.fields.minStock } },
        ],
      },
      select: {
        id: true,
        code: true,
        name: true,
        barcode: true,
        currentStock: true,
        minStock: true,
        category: {
          select: {
            id: true,
            name: true,
          },
        },
        supplier: {
          select: {
            id: true,
            name: true,
            phone: true,
          },
        },
      },
      orderBy: { currentStock: "asc" },
    });

    return {
      success: true,
      data: lowStockProducts,
    };
  } catch (error) {
    console.error("Error fetching low stock products:", error);
    return {
      success: false,
      error: "Gagal mengambil data produk stock rendah",
    };
  }
}

export async function createStockAdjustment(input: StockAdjustmentInput) {
  try {
    // Validate session
    const session = await resolveActionSession();
    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }
    requirePermission(session, "ADJUST_STOCK");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("stock_opname");
    if (pageDenied) return pageDenied;

    // Validate input
    const validated = stockAdjustmentSchema.parse(input);

    // M-5 FIX (Nov 2026): baca stok + hitung + catat SEMUA di dalam satu
    // transaksi. Selain itu, untuk tipe ADJUSTMENT quantity yang dicatat
    // sekarang adalah SELISIH (stok baru - stok sekarang), bukan level
    // absolut: naik dicatat sebagai IN, turun sebagai OUT, sebesar
    // |selisih|. Dengan begitu riwayat stok konsisten (jumlah IN - OUT =
    // perubahan stok) dan penghapusan movement bisa membalikkan efeknya
    // dengan benar (lihat deleteStockMovement). referenceType tetap
    // "Manual Adjustment" supaya asal movement tetap ketahuan.
    //
    // Round 2 (WEB-LOG-04): transaksi saja TIDAK menyelesaikan lost
    // update di Read Committed (koreksi atas klaim M-5 lama) — tulis
    // stok kini memakai updateMany bersyarat
    // (applyConditionalStockUpdate) dan seluruh transaksi diulang
    // maksimal 3x bila stok berubah di tengah jalan.
    const result = await runWithStockConflictRetry<{
      movement: { id: string };
      productName: string;
      newStock: number;
    }>(() =>
      prisma.$transaction(async (tx) => {
        const product = await tx.product.findUnique({
          where: { id: validated.productId },
          select: { currentStock: true, name: true },
        });
        if (!product) {
          throw new Error("Produk tidak ditemukan");
        }

        // Label asal ditentukan sebelum hitung: opname selisih nol
        // (hasil hitungan = stok sistem) tetap disimpan sebagai
        // riwayat, adjustment manual delta 0 tetap ditolak.
        const isOpname = validated.referenceType === "Stock Opname";

        // Perhitungan murni diuji di pure/stock-adjustment.test.ts.
        // Number()/as: validated.* terinfer unknown bila tipe Prisma
        // belum ter-generate; di runtime ini sudah number/string
        // (zod sudah memvalidasi).
        const { newStock, movementType, movementQty } =
          computeStockAdjustment({
            currentStock: product.currentStock,
            type: validated.type as "IN" | "OUT" | "ADJUSTMENT" | "RETURN",
            quantity: Number(validated.quantity),
            allowZeroDelta: isOpname,
          });

        // PENTEST FIX (22 Nov 2026, L21): referenceType dari klien tidak
        // boleh dipercaya — dulu movement manual bisa dilabeli "Purchase" /
        // "Sale" sehingga lolos dari proteksi hapus di deleteStockMovement
        // (jejak audit palsu). Hanya dua label sah yang diizinkan: dari
        // form adjustment ("Manual Adjustment") dan dari halaman Stock
        // Opname ("Stock Opname"); sisanya dipaksa "Manual Adjustment".
        const safeReferenceType = isOpname
          ? "Stock Opname"
          : "Manual Adjustment";

        // Tulis bersyarat dulu: gagal (STOCK_CONFLICT) bila stok berubah
        // sejak dibaca — transaksi diulang dari awal oleh retry di luar.
        await applyConditionalStockUpdate(
          tx,
          validated.productId as string,
          product.currentStock,
          newStock
        );

        // Create stock movement
        const movement = await tx.stockMovement.create({
          data: {
            productId: validated.productId,
            type: movementType,
            quantity: movementQty,
            referenceType: safeReferenceType,
            // referenceId dari klien TIDAK pernah disimpan: dulu bebas
            // diisi saleId orang lain sehingga deteksi potong-stok DO
            // mengira penjualan sudah memotong stok. Adjustment manual
            // tidak punya dokumen sumber, jadi selalu null.
            referenceId: null,
            notes: validated.notes,
            createdById: session.user.id,
          },
        });

        return { movement, productName: product.name, newStock };
      })
    );

    revalidatePath("/dashboard/stocks");
    revalidatePath("/dashboard/products");

    return {
      success: true,
      message: `Stock ${result.productName} berhasil disesuaikan (stok sekarang: ${result.newStock})`,
      data: result.movement,
    };
  } catch (error) {
    console.error("Error creating stock adjustment:", error);
    if (error instanceof Error) {
      return {
        success: false,
        error: error.message,
      };
    }
    return {
      success: false,
      error: "Gagal menyesuaikan stock",
    };
  }
}

export async function getStockStatistics() {
  const session = await resolveActionSession();
  try {
    requireMinimumRole(session, "KASIR");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("stock_opname");
    if (pageDenied) return pageDenied;
    // Total products
    const totalProducts = await prisma.product.count({
      where: {
        isActive: true,
        deletedAt: null,
      },
    });

    // Total stock value (calculate from all product units)
    const productsWithUnits = await prisma.product.findMany({
      where: {
        isActive: true,
        deletedAt: null,
      },
      select: {
        currentStock: true,
        productUnits: {
          where: { isPrimary: true },
          select: {
            buyPrice: true,
            sellPrice: true,
          },
          take: 1,
        },
      },
    });

    let totalBuyValue = 0;
    let totalSellValue = 0;

    productsWithUnits.forEach((product) => {
      if (product.productUnits.length > 0) {
        const unit = product.productUnits[0];
        totalBuyValue += product.currentStock * Number(unit.buyPrice);
        totalSellValue += product.currentStock * Number(unit.sellPrice);
      }
    });

    // Low stock count — definisi SAMA dengan getLowStockProducts (item 96,
    // WS-G): currentStock <= minStock, tanpa cabang tambahan.
    const lowStockCount = await prisma.product.count({
      where: {
        AND: [
          { isActive: true },
          { deletedAt: null },
          { currentStock: { lte: prisma.product.fields.minStock } },
        ],
      },
    });

    // Stock movements today
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const movementsToday = await prisma.stockMovement.count({
      where: {
        createdAt: { gte: today },
      },
    });

    // Total stock IN this month
    const firstDayOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);

    const stockInMonth = await prisma.stockMovement.aggregate({
      where: {
        type: MovementType.IN,
        createdAt: { gte: firstDayOfMonth },
      },
      _sum: {
        quantity: true,
      },
    });

    // Total stock OUT this month
    const stockOutMonth = await prisma.stockMovement.aggregate({
      where: {
        type: MovementType.OUT,
        createdAt: { gte: firstDayOfMonth },
      },
      _sum: {
        quantity: true,
      },
    });

    return {
      success: true,
      // totalBuyValue = nilai modal seluruh stok; di-nol-kan untuk
      // kasir oleh stockStatisticsForRole.
      data: stockStatisticsForRole({
        totalProducts,
        totalBuyValue: Math.round(totalBuyValue),
        totalSellValue: Math.round(totalSellValue),
        lowStockCount,
        movementsToday,
        stockInMonth: stockInMonth._sum.quantity || 0,
        stockOutMonth: stockOutMonth._sum.quantity || 0,
      }, session?.user?.role),
    };
  } catch (error) {
    console.error("Error fetching stock statistics:", error);
    return {
      success: false,
      error: "Gagal mengambil statistik stock",
    };
  }
}

export async function getStockByProduct(productId: string) {
  const session = await resolveActionSession();
  try {
    requireMinimumRole(session, "KASIR");
    // Matriks Akses Halaman ditegakkan di server, bukan hanya tampilan.
    const pageDenied = await checkPageAccessDenied("stock_opname");
    if (pageDenied) return pageDenied;
    const product = await prisma.product.findUnique({
      where: { id: productId },
      include: {
        category: true,
        subCategory: true,
        supplier: true,
        productUnits: {
          include: {
            unit: true,
          },
        },
        stockMovements: {
          orderBy: { createdAt: "desc" },
          take: 10, // Last 10 movements
        },
      },
    });

    if (!product) {
      return {
        success: false,
        error: "Produk tidak ditemukan",
      };
    }

    return {
      success: true,
      data: {
        ...product,
        // Satuan produk membawa buyPrice; saring per role dan
        // ubah Decimal harga jual menjadi number untuk klien.
        productUnits: product.productUnits.map((pu: (typeof product.productUnits)[number]) => ({
          ...pu,
          buyPrice: buyPriceForRole(session?.user?.role, pu.buyPrice),
          sellPrice: Number(pu.sellPrice),
        })),
      },
    };
  } catch (error) {
    console.error("Error fetching product stock:", error);
    return {
      success: false,
      error: "Gagal mengambil data stock produk",
    };
  }
}

export async function deleteStockMovement(id: string) {
  try {
    // Validate session
    const session = await resolveActionSession();
    if (!session?.user) {
      return {
        success: false,
        error: "Unauthorized",
      };
    }

    // Only admin can delete
    if (session.user.role === "KASIR") {
      return {
        success: false,
        error: "Hanya admin yang dapat menghapus pergerakan stock",
      };
    }
    requirePermission(session, "DELETE_STOCK_MOVEMENT");
    
    // Get movement details
    const movement = await prisma.stockMovement.findUnique({
      where: { id },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            currentStock: true,
          },
        },
      },
    });

    if (!movement) {
      return {
        success: false,
        error: "Pergerakan stock tidak ditemukan",
      };
    }

    // M-6 FIX (Nov 2026): movement dari transaksi penjualan/pembelian tidak
    // boleh dihapus dari riwayat stok — menghapusnya memutus jejak audit dan
    // (kalau dibalik) merusak stok yang sudah dipakai transaksi lain.
    // Yang boleh dihapus hanya movement manual (adjustment/opname/return).
    if (isProtectedStockMovement(movement.referenceType)) {
      return {
        success: false,
        error: "Pergerakan dari penjualan/pembelian/pengiriman tidak boleh dihapus. Batalkan transaksinya lewat menu terkait.",
      };
    }

    // Reverse stock adjustment — baca stok terbaru DI DALAM transaksi supaya
    // tidak memakai bacaan basi.
    // IN/RETURN menambah stok saat dicatat -> hapus = kurangi.
    // OUT mengurangi stok saat dicatat -> hapus = tambah.
    // ADJUSTMENT lama (sebelum fix M-5) mencatat quantity sebagai level stok
    // akhir, bukan selisih — arah perubahannya tidak tercatat, jadi tidak
    // bisa dibalik dengan aman -> tolak, suruh sesuaikan lewat Stock Opname.
    if (movement.type === MovementType.ADJUSTMENT) {
      return {
        success: false,
        error: "Pergerakan ADJUSTMENT lama tidak bisa dihapus karena arah perubahannya tidak tercatat. Sesuaikan stok lewat Stock Opname.",
      };
    }

    // Round 2 (WEB-LOG-04): hapus + balik stok dengan updateMany
    // bersyarat + retry (maksimal 3x), pola yang sama dengan
    // createStockAdjustment — transaksi saja tidak cukup di Read Committed.
    await runWithStockConflictRetry(() =>
      prisma.$transaction(async (tx) => {
        const fresh = await tx.product.findUnique({
          where: { id: movement.product.id },
          select: { currentStock: true },
        });
        if (!fresh) throw new Error("Produk tidak ditemukan");
        // Perhitungan murni diuji di pure/stock-adjustment.test.ts.
        const newStock = computeDeleteReversal({
          currentStock: fresh.currentStock,
          movementType: movement.type,
          movementQty: movement.quantity,
        });
        await tx.stockMovement.delete({ where: { id } });
        await applyConditionalStockUpdate(
          tx,
          movement.product.id,
          fresh.currentStock,
          newStock
        );
      })
    );

    revalidatePath("/dashboard/stocks");
    revalidatePath("/dashboard/products");

    return {
      success: true,
      message: `Pergerakan stock ${movement.product.name} berhasil dihapus`,
    };
  } catch (error) {
    console.error("Error deleting stock movement:", error);
    return {
      success: false,
      error: "Gagal menghapus pergerakan stock",
    };
  }
}

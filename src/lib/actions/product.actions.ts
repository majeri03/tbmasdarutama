"use server";

import { resolveActionSession } from "@/lib/utils/api";
import { revalidatePath } from "next/cache";
import { runIdempotentAction } from "@/lib/action-idempotency";
import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import {
  createProductSchema,
  updateProductSchema,
  type CreateProductInput,
  type UpdateProductInput,
} from "@/lib/validations/product.schema";
import { auth } from "../auth";
import { requireMinimumRole, requirePermission, type AuthSession } from "@/lib/utils/role";
import { buyPriceForRole } from "@/lib/pure/buy-price-visibility";
import {
  confirmR2Files,
  deleteR2FileByUrl,
} from "@/lib/utils/r2-tracking";
import { productUnitChangeBlocker } from "@/lib/pure/edit-guards";

//    GENERATE PRODUCT CODE   
async function generateProductCode(tx: Prisma.TransactionClient = prisma): Promise<string> {
  const prdProducts = await tx.product.findMany({
    where: {
      code: {
        startsWith: "PRD-",
      },
    },
    select: { code: true },
  });

  let maxNumber = 0;
  for (const p of prdProducts) {
    const parts = p.code.split("-");
    if (parts.length === 2) {
      const num = parseInt(parts[1], 10);
      if (!isNaN(num) && num > maxNumber) {
        maxNumber = num;
      }
    }
  }

  const nextNumber = maxNumber + 1;
  return `PRD-${nextNumber.toString().padStart(5, "0")}`;
}

// Membuat baris produk + satuan + gambar + movement awal di dalam satu
// transaksi. Dipakai createProduct (transaksi sendiri) dan bulk import
// (transaksi luar, supaya bulk atomik — satu gagal, semua batal).
async function createProductRecords(
  tx: Prisma.TransactionClient,
  validatedData: CreateProductInput,
  userId: string
) {
  // 0. Generate unique product code inside transaction
  const code = await generateProductCode(tx);

  // 1. Create product
  const newProduct = await tx.product.create({
    data: {
      code,
      barcode: validatedData.barcode,
      name: validatedData.name,
      description: validatedData.description,
      categoryId: validatedData.categoryId,
      subCategoryId: validatedData.subCategoryId,
      supplierId: validatedData.supplierId,
      minStock: validatedData.minStock,
      currentStock: 0,
      isActive: validatedData.isActive,
    },
  });

  // 2. Create product units
  await tx.productUnit.createMany({
    data: validatedData.units.map((unit) => ({
      productId: newProduct.id,
      unitId: unit.unitId,
      conversionValue: unit.conversionValue,
      buyPrice: unit.buyPrice,
      sellPrice: unit.sellPrice,
      isPrimary: unit.isPrimary,
    })),
  });

  // 3. Create product images (if any)
  if (validatedData.images && validatedData.images.length > 0) {
    await tx.productImage.createMany({
      data: validatedData.images.map((image) => ({
        productId: newProduct.id,
        imageUrl: image.imageUrl,
        isPrimary: image.isPrimary,
      })),
    });
  }

  // 4. Create initial stock movement (IN with quantity 0)
  await tx.stockMovement.create({
    data: {
      productId: newProduct.id,
      type: "ADJUSTMENT",
      quantity: 0,
      referenceType: "Initial Stock",
      notes: "Stok awal produk",
      createdById: userId,
    },
  });

  return newProduct;
}

//    CREATE PRODUCT
// opts.tx: jalankan di dalam transaksi luar (bulk import atomik).
// opts.skipSideEffects: tunda konfirmasi R2 + revalidate sampai transaksi
// luar commit (dipakai bulk import).
export async function createProduct(
  data: CreateProductInput,
  opts?: {
    tx?: Prisma.TransactionClient;
    skipSideEffects?: boolean;
    idempotencyKey?: string | null;
  }
): Promise<Awaited<ReturnType<typeof createProductOnce>>> {
  // Pengaman klik dobel buat produk: kunci idempotency per niat dari
  // klien; kiriman kedua kunci + isi sama di-replay dari snapshot
  // hasil pertama. Panggilan di dalam transaksi bulk (opts.tx) tidak
  // ikut — batch bulk didedupe sekali di route-nya. Snapshot
  // dinolkan buyPrice satuan: harga beli tidak ikut tersimpan.
  if (!opts?.tx && opts?.idempotencyKey) {
    const session = await auth();
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    try {
      requirePermission(session, "CREATE_PRODUCT");
    } catch {
      return {
        success: false,
        error: "Gagal menambahkan produk. Silakan coba lagi.",
      };
    }
    return runIdempotentAction({
      key: opts.idempotencyKey,
      action: "action:product:create",
      userId: session.user.id,
      payload: data,
      run: () => createProductOnce(data, opts),
      sanitizeSnapshot: (result) => {
        const snapshotData = (
          result as {
            data?: { productUnits?: Array<Record<string, unknown>> };
          }
        ).data;
        if (!snapshotData?.productUnits) return result;
        return {
          ...result,
          data: {
            ...snapshotData,
            productUnits: snapshotData.productUnits.map((pu) => ({
              ...pu,
              buyPrice: 0,
            })),
          },
        };
      },
    });
  }
  return createProductOnce(data, opts);
}

async function createProductOnce(
  data: CreateProductInput,
  opts?: { tx?: Prisma.TransactionClient; skipSideEffects?: boolean }
) {
  try {
    const session = await resolveActionSession();
    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requirePermission(session, "CREATE_PRODUCT");
    const validatedData = createProductSchema.parse(data);
    const db = opts?.tx ?? prisma;

    // Check duplicate barcode if provided
    if (validatedData.barcode) {
      const existingBarcode = await db.product.findUnique({
        where: { barcode: validatedData.barcode },
      });

      if (existingBarcode) {
        return {
          success: false,
          error: `Produk dengan barcode "${validatedData.barcode}" sudah ada!`,
        };
      }
    }

    // Check if category exists
    const category = await db.category.findUnique({
      where: { id: validatedData.categoryId },
    });

    if (!category) {
      return {
        success: false,
        error: "Kategori tidak ditemukan!",
      };
    }

    // Check if subCategory exists (if provided)
    if (validatedData.subCategoryId) {
      const subCategory = await db.subCategory.findUnique({
        where: { id: validatedData.subCategoryId },
      });

      if (!subCategory) {
        return {
          success: false,
          error: "Sub-kategori tidak ditemukan!",
        };
      }

      // PENTEST FIX (22 Nov 2026, L22): sub-kategori harus milik kategori
      // yang dipilih (sebelumnya sub-kategori dari kategori lain bisa
      // ditempel ke produk).
      if (subCategory.categoryId !== validatedData.categoryId) {
        return {
          success: false,
          error: "Sub-kategori tidak termasuk dalam kategori yang dipilih!",
        };
      }
    }

    // Check if supplier exists (if provided)
    if (validatedData.supplierId) {
      const supplier = await db.supplier.findUnique({
        where: { id: validatedData.supplierId },
      });

      if (!supplier) {
        return {
          success: false,
          error: "Supplier tidak ditemukan!",
        };
      }
    }

    // Validate units exist
    for (const unit of validatedData.units) {
      const unitExists = await db.unit.findUnique({
        where: { id: unit.unitId },
      });

      if (!unitExists) {
        return {
          success: false,
          error: `Satuan tidak ditemukan!`,
        };
      }
    }

    // Create product with units and images in transaction
    const product = opts?.tx
      ? await createProductRecords(opts.tx, validatedData, session.user.id)
      : await prisma.$transaction((tx) =>
          createProductRecords(tx, validatedData, session.user.id)
        );

    // FIX (22 Nov 2026, R2): gambar produk baru dikonfirmasi ACTIVE.
    // Ditunda kalau dipanggil dari bulk (skipSideEffects) supaya tidak
    // tercatat sebelum transaksi luar commit.
    if (!opts?.skipSideEffects) {
      if (validatedData.images && validatedData.images.length > 0) {
        await confirmR2Files(
          validatedData.images.map((i) => i.imageUrl),
          "PRODUCT",
          product.id
        );
      }

      revalidatePath("/dashboard/products");
    }

    return {
      success: true,
      message: `Produk "${product.name}" (${product.code}) berhasil ditambahkan!`,
      data: product,
    };
  } catch (error) {
    console.error("[CREATE_PRODUCT_ERROR]", error);

    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const targets = (error.meta?.target as string[]) || [];
      if (targets.includes("barcode")) {
        return {
          success: false,
          error: "Barcode sudah digunakan produk lain!",
        };
      }
      if (targets.includes("code")) {
        return {
          success: false,
          error: "Kode produk sudah digunakan!",
        };
      }
    }

    if (error instanceof Error && error.message.includes("Unique constraint")) {
      return {
        success: false,
        error: "Data unik (seperti kode atau barcode) sudah digunakan produk lain!",
      };
    }

    return {
      success: false,
      error: "Gagal menambahkan produk. Silakan coba lagi.",
    };
  }
}

//    GET ALL PRODUCTS   
export async function getProducts(
  params?: {
    search?: string;
    page?: number;
    limit?: number;
    categoryId?: string;
    supplierId?: string;
    isActive?: boolean | null;
    lowStock?: boolean;
  },
  externalSession?: AuthSession | null
) {
  const session = await resolveActionSession(externalSession);
  try {
    requirePermission(session, "VIEW_PRODUCTS");
    const {
      search = "",
      page = 1,
      limit = 10,
      categoryId,
      supplierId,
      isActive = null,
      lowStock = false,
    } = params || {};

    const skip = (page - 1) * limit;

    const where: Prisma.ProductWhereInput = {
      AND: [
        // m-3 FIX (Nov 2026): produk yang di-soft-delete (deletedAt terisi)
        // sebelumnya bocor ke daftar produk. Selalu sembunyikan — restore
        // pakai fungsi restoreProduct sendiri, bukan daftar ini.
        { deletedAt: null },
        search
          ? {
              OR: [
                { code: { contains: search, mode: "insensitive" } },
                { barcode: { contains: search, mode: "insensitive" } },
                { name: { contains: search, mode: "insensitive" } },
                { description: { contains: search, mode: "insensitive" } },
              ],
            }
          : {},
        categoryId ? { categoryId } : {},
        supplierId ? { supplierId } : {},
        isActive !== null ? { isActive } : {},
        // Item 58 (batch 2): definisi tunggal stok menipis =
        // currentStock <= minStock. Tanpa syarat currentStock > 0:
        // produk yang stoknya 0 (mis. baru selesai import massal)
        // tetap stok menipis selama 0 <= minStock, supaya angka kartu
        // "Stok Menipis" sama dengan jumlah hasil filter yang sama
        // (dan sama dengan definisi di halaman stocks).
        lowStock
          ? { currentStock: { lte: prisma.product.fields.minStock } }
          : {},
      ],
    };

    const [products, total] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        include: {
          category: {
            select: {
              id: true,
              name: true,
            },
          },
          subCategory: {
            select: {
              id: true,
              name: true,
            },
          },
          supplier: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
          productUnits: {
            include: {
              unit: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
            orderBy: {
              isPrimary: "desc",
            },
          },
          productImages: {
            orderBy: {
              isPrimary: "desc",
            },
            take: 1,
          },
          _count: {
            select: {
              productImages: true,
              saleItems: true,
              purchaseItems: true,
            },
          },
        },
      }),
      prisma.product.count({ where }),
    ]);
    const serialized = products.map((product) => ({
      ...product,
      productUnits: product.productUnits.map((pu) => ({
        ...pu,
        conversionValue: Number(pu.conversionValue),
        buyPrice: buyPriceForRole(session?.user?.role, pu.buyPrice),
        sellPrice: Number(pu.sellPrice),
        unit: {
          id: pu.unit.id,
          name: pu.unit.name,
          symbol: "",
        },
      })),
      productImages: product.productImages,
    }));
    return {
      success: true,
      data: serialized,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  } catch (error) {
    console.error("[GET_PRODUCTS_ERROR]", error);
    return {
      success: false,
      error: "Gagal mengambil data produk.",
      data: [],
      pagination: { total: 0, page: 1, limit: 10, totalPages: 0 },
    };
  }
}

//    GET PRODUCT BY ID   
export async function getProductById(id: string, externalSession?: AuthSession | null) {
  const session = await resolveActionSession(externalSession);
  try {
    requirePermission(session, "VIEW_PRODUCTS");
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        subCategory: true,
        supplier: true,
        productUnits: {
          include: {
            unit: true,
          },
          orderBy: {
            isPrimary: "desc",
          },
        },
        productImages: {
          orderBy: {
            isPrimary: "desc",
          },
        },
        _count: {
          select: {
            saleItems: true,
            purchaseItems: true,
            stockMovements: true,
          },
        },
      },
    });

    // m-3 FIX (Nov 2026): jangan kembalikan produk yang sudah di-soft-delete
    // (deletedAt terisi) — sebelumnya bisa dibuka lewat detail / dipakai
    // transaksi. Restore tetap lewat restoreProduct.
    if (!product || product.deletedAt) {
      return {
        success: false,
        error: "Produk tidak ditemukan.",
      };
    }

    // Harga beli hanya untuk ADMIN+; kasir menerima 0.
    const sanitizedProduct = {
      ...product,
      productUnits: product.productUnits.map((pu) => ({
        ...pu,
        buyPrice: buyPriceForRole(session?.user?.role, pu.buyPrice),
        conversionValue: Number(pu.conversionValue),
        sellPrice: Number(pu.sellPrice),
      })),
    };
    return {
      success: true,
      data: sanitizedProduct,
    };
  } catch (error) {
    console.error("[GET_PRODUCT_BY_ID_ERROR]", error);
    return {
      success: false,
      error: "Gagal mengambil data produk.",
    };
  }
}

//    UPDATE PRODUCT   
export async function updateProduct(id: string, data: UpdateProductInput) {
  const session = await resolveActionSession();
  try {
    requirePermission(session, "EDIT_PRODUCT");
    const validatedData = updateProductSchema.parse(data);

    const existingProduct = await prisma.product.findUnique({
      where: { id },
      include: {
        productUnits: true,
        productImages: true,
      },
    });

    if (!existingProduct) {
      return {
        success: false,
        error: "Produk tidak ditemukan.",
      };
    }

    // PENTEST FIX (22 Nov 2026, L22): tolak update produk yang sudah
    // di-soft-delete — sebelumnya bisa diubah diam-diam lalu di-restore
    // dengan data baru.
    if (existingProduct.deletedAt) {
      return {
        success: false,
        error: "Produk sudah dihapus dan tidak bisa diubah. Pulihkan dulu lewat menu produk.",
      };
    }

    // PENTEST FIX (L22): validasi FK yang diubah + sub-kategori harus
    // milik kategori (baru atau yang sudah ada).
    if (validatedData.categoryId !== undefined) {
      const category = await prisma.category.findUnique({
        where: { id: validatedData.categoryId },
      });
      if (!category) {
        return { success: false, error: "Kategori tidak ditemukan!" };
      }
    }
    if (validatedData.subCategoryId) {
      const subCategory = await prisma.subCategory.findUnique({
        where: { id: validatedData.subCategoryId },
      });
      if (!subCategory) {
        return { success: false, error: "Sub-kategori tidak ditemukan!" };
      }
      const effectiveCategoryId =
        validatedData.categoryId ?? existingProduct.categoryId;
      if (subCategory.categoryId !== effectiveCategoryId) {
        return {
          success: false,
          error: "Sub-kategori tidak termasuk dalam kategori yang dipilih!",
        };
      }
    }
    if (validatedData.supplierId) {
      const supplier = await prisma.supplier.findUnique({
        where: { id: validatedData.supplierId },
      });
      if (!supplier) {
        return { success: false, error: "Supplier tidak ditemukan!" };
      }
    }
    if (validatedData.units) {
      for (const unit of validatedData.units) {
        const unitExists = await prisma.unit.findUnique({
          where: { id: unit.unitId },
        });
        if (!unitExists) {
          return { success: false, error: "Satuan tidak ditemukan!" };
        }
      }
    }

    // Check duplicate barcode (exclude current product)
    if (
      validatedData.barcode &&
      validatedData.barcode !== existingProduct.barcode
    ) {
      const duplicateBarcode = await prisma.product.findFirst({
        where: {
          barcode: validatedData.barcode,
          id: { not: id },
        },
      });

      if (duplicateBarcode) {
        return {
          success: false,
          error: `Produk dengan barcode "${validatedData.barcode}" sudah ada!`,
        };
      }
    }

    // Penjaga satuan: stok dihitung dalam satuan utama dan PO/DO
    // tertunda membaca satuan master saat terima/kirim. Mengganti
    // satuan utama saat stok ada menafsir ulang angka stok; menghapus/
    // mengubah konversi satuan dokumen tertunda membuat terima/kirim
    // mentok. Tolak dengan pesan jelas, jangan diam-diam merusak.
    if (validatedData.units) {
      const [pendingPurchaseItems, pendingDeliveryItems] = await Promise.all([
        prisma.purchaseItem.findMany({
          where: {
            productId: id,
            purchase: { status: { in: ["PENDING", "PARTIAL"] } },
          },
          select: { unitId: true },
        }),
        prisma.deliveryItem.findMany({
          where: {
            productId: id,
            deliveryOrder: { status: { in: ["PENDING", "IN_TRANSIT"] } },
          },
          select: { unitId: true },
        }),
      ]);
      const blocker = productUnitChangeBlocker({
        oldUnits: existingProduct.productUnits.map(
          (u: { unitId: string; conversionValue: unknown; isPrimary: boolean }) => ({
          unitId: u.unitId,
          conversionValue: Number(u.conversionValue),
            isPrimary: u.isPrimary,
          })
        ),
        newUnits: validatedData.units.map(
          (u: { unitId: string; conversionValue: unknown; isPrimary: boolean }) => ({
          unitId: u.unitId,
          conversionValue: Number(u.conversionValue),
            isPrimary: u.isPrimary,
          })
        ),
        currentStock: existingProduct.currentStock,
        pendingPurchaseUnitIds: pendingPurchaseItems.map((i: { unitId: string }) => i.unitId),
        pendingDeliveryUnitIds: pendingDeliveryItems.map((i: { unitId: string }) => i.unitId),
      });
      if (blocker) return { success: false, error: blocker };
    }

    // FIX (22 Nov 2026, R2): catat gambar lama SEBELUM diganti — update
    // produk dulu deleteMany baris ProductImage lalu createMany baru tanpa
    // pernah menyentuh R2, jadi file lama yatim selamanya.
    const oldImageUrls = existingProduct.productImages.map((i) => i.imageUrl);

    const product = await prisma.$transaction(async (tx) => {
      // 1. Update main product data
      const updatedProduct = await tx.product.update({
        where: { id },
        data: {
          barcode: validatedData.barcode,
          name: validatedData.name,
          description: validatedData.description,
          categoryId: validatedData.categoryId,
          subCategoryId: validatedData.subCategoryId,
          supplierId: validatedData.supplierId,
          minStock: validatedData.minStock,
          isActive: validatedData.isActive,
        },
      });

      // 2. Update product units if provided
      if (validatedData.units) {
        await tx.productUnit.deleteMany({
          where: { productId: id },
        });

        // Create new units
        await tx.productUnit.createMany({
          data: validatedData.units.map((unit) => ({
            productId: id,
            unitId: unit.unitId,
            conversionValue: unit.conversionValue,
            buyPrice: unit.buyPrice,
            sellPrice: unit.sellPrice,
            isPrimary: unit.isPrimary,
          })),
        });
      }

      //3. Update product images if provided
      if (validatedData.images) {
        await tx.productImage.deleteMany({
          where: { productId: id },
        });

        // Create new images
        if (validatedData.images.length > 0) {
          await tx.productImage.createMany({
            data: validatedData.images.map((image) => ({
              productId: id,
              imageUrl: image.imageUrl,
              isPrimary: image.isPrimary,
            })),
          });
        }
      }

      return updatedProduct;
    });

    // FIX (22 Nov 2026, R2): gambar yang tidak lagi dipakai dihapus dari
    // R2; gambar baru dikonfirmasi ACTIVE milik produk ini.
    if (validatedData.images) {
      const newUrls = validatedData.images.map((i) => i.imageUrl);
      for (const oldUrl of oldImageUrls) {
        if (!newUrls.includes(oldUrl)) await deleteR2FileByUrl(oldUrl);
      }
      await confirmR2Files(newUrls, "PRODUCT", id);
    }

    revalidatePath("/dashboard/products");

    return {
      success: true,
      message: `Produk "${product.name}" berhasil diperbarui!`,
      data: product,
    };
  } catch (error) {
    console.error("[UPDATE_PRODUCT_ERROR]", error);

    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const targets = (error.meta?.target as string[]) || [];
      if (targets.includes("barcode")) {
        return {
          success: false,
          error: "Barcode sudah digunakan produk lain!",
        };
      }
      if (targets.includes("code")) {
        return {
          success: false,
          error: "Kode produk sudah digunakan!",
        };
      }
    }

    return {
      success: false,
      error: "Gagal memperbarui produk. Silakan coba lagi.",
    };
  }
}

//    DELETE PRODUCT   
export async function deleteProduct(id: string) {
  const session = await resolveActionSession();
  try {
    requirePermission(session, "DELETE_PRODUCT");
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            saleItems: true,
            purchaseItems: true,
          },
        },
      },
    });

    if (!product) {
      return {
        success: false,
        error: "Produk tidak ditemukan.",
      };
    }

    //Check if has transactions (PENTING!)
    if (product._count.saleItems > 0 || product._count.purchaseItems > 0) {
      return {
        success: false,
        error: `Produk "${product.name}" tidak dapat dihapus karena memiliki ${product._count.saleItems} transaksi penjualan dan ${product._count.purchaseItems} transaksi pembelian.`,
      };
    }

    //Soft delete: Set deletedAt timestamp
    // CATATAN R2 (22 Nov 2026): gambar produk SENGAJA tidak dihapus dari R2
    // di sini — produk bisa di-restore (restoreProduct) dan butuh gambarnya
    // kembali. File milik produk nonaktif tetap tercatat di tabel R2File dan
    // bisa dihapus manual dari halaman Penyimpanan (/dashboard/storage).
    await prisma.product.update({
      where: { id },
      data: {
        isActive: false,
        deletedAt: new Date(),
      },
    });

    revalidatePath("/dashboard/products");

    return {
      success: true,
      message: `Produk "${product.name}" (${product.code}) berhasil dihapus!`,
    };
  } catch (error) {
    console.error("[DELETE_PRODUCT_ERROR]", error);
    return {
      success: false,
      error: "Gagal menghapus produk. Silakan coba lagi.",
    };
  }
}
// Restore deleted product
// Item 66 (batch 2): fungsi ini SUDAH ADA, tapi tidak pernah dipanggil
// dari UI mana pun (tidak ada tombol restore), dan tidak memeriksa
// apakah produknya ada / memang sedang dihapus — update atas id yang
// tidak ada hanya melempar P2025 lalu dijawab "Gagal restore produk".
export async function restoreProduct(id: string) {
  try {
    const session = await resolveActionSession();

    if (!session?.user) {
      return { success: false, error: "Unauthorized" };
    }
    requirePermission(session, "EDIT_PRODUCT");

    const product = await prisma.product.findUnique({
      where: { id },
      select: { id: true, name: true, code: true, deletedAt: true },
    });

    if (!product) {
      return { success: false, error: "Produk tidak ditemukan." };
    }

    if (!product.deletedAt) {
      return {
        success: false,
        error: `Produk "${product.name}" tidak sedang dihapus.`,
      };
    }

    await prisma.product.update({
      where: { id },
      data: {
        deletedAt: null,
        isActive: true,
      },
    });

    revalidatePath("/dashboard/products");

    return {
      success: true,
      message: `Produk "${product.name}" (${product.code}) berhasil direstore!`,
    };
  } catch (error) {
    console.error("[RESTORE_PRODUCT_ERROR]", error);
    return {
      success: false,
      error: "Gagal restore produk",
    };
  }
}

// Item 66 (batch 2): daftar produk yang di-soft-delete (deletedAt
// terisi), untuk tampilan "Produk Dihapus" di halaman produk. Tanpa
// ini produk yang dihapus tidak bisa ditemukan lagi dari UI mana pun,
// padahal dialog hapus menjanjikan "bisa direstore jika diperlukan".
export async function getDeletedProducts() {
  const session = await resolveActionSession();
  try {
    requirePermission(session, "EDIT_PRODUCT");
    // Harga beli hanya untuk ADMIN+ (gerbang EDIT_PRODUCT di atas
    // sudah ADMIN+, penyaringan ini pengaman kedua).

    const products = await prisma.product.findMany({
      where: { deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      include: {
        category: { select: { id: true, name: true } },
        subCategory: { select: { id: true, name: true } },
        supplier: { select: { id: true, code: true, name: true, phone: true } },
        productUnits: {
          include: { unit: { select: { id: true, name: true } } },
          orderBy: { isPrimary: "desc" },
        },
        productImages: { orderBy: { isPrimary: "desc" }, take: 1 },
        _count: {
          select: { productImages: true, saleItems: true, purchaseItems: true },
        },
      },
    });

    const serialized = products.map((product) => ({
      ...product,
      productUnits: product.productUnits.map((pu) => ({
        ...pu,
        conversionValue: Number(pu.conversionValue),
        buyPrice: buyPriceForRole(session?.user?.role, pu.buyPrice),
        sellPrice: Number(pu.sellPrice),
        unit: { id: pu.unit.id, name: pu.unit.name, symbol: "" },
      })),
      productImages: product.productImages,
    }));

    return { success: true, data: serialized };
  } catch (error) {
    console.error("[GET_DELETED_PRODUCTS_ERROR]", error);
    return { success: false, error: "Gagal mengambil produk yang dihapus.", data: [] };
  }
}
//    TOGGLE PRODUCT STATUS   
export async function toggleProductStatus(id: string) {
  const session = await resolveActionSession();
  try {
    requirePermission(session, "EDIT_PRODUCT");
    const product = await prisma.product.findUnique({
      where: { id },
    });

    if (!product) {
      return {
        success: false,
        error: "Produk tidak ditemukan.",
      };
    }

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: {
        isActive: !product.isActive,
      },
    });

    revalidatePath("/dashboard/products");

    return {
      success: true,
      message: `Produk "${updatedProduct.name}" ${
        updatedProduct.isActive ? "diaktifkan" : "dinonaktifkan"
      }!`,
      data: updatedProduct,
    };
  } catch (error) {
    console.error("[TOGGLE_PRODUCT_STATUS_ERROR]", error);
    return {
      success: false,
      error: "Gagal mengubah status produk.",
    };
  }
}

//    GET PRODUCTS FOR SELECT   
export async function getProductsForSelect() {
  const session = await resolveActionSession();
  requireMinimumRole(session, "KASIR"); // All roles can view for POS
  try {
    const products = await prisma.product.findMany({
      where: { isActive: true },
      select: {
        id: true,
        code: true,
        name: true,
        currentStock: true,
        productUnits: {
          where: { isPrimary: true },
          include: {
            unit: {
              select: {
                name: true,
              },
            },
          },
          take: 1,
        },
      },
      orderBy: { name: "asc" },
    });

    return {
      success: true,
      data: products.map((product: (typeof products)[number]) => ({
        ...product,
        productUnits: product.productUnits.map((pu) => ({
          ...pu,
          // Harga beli hanya untuk ADMIN+; kasir menerima 0.
          buyPrice: buyPriceForRole(session?.user?.role, pu.buyPrice),
          sellPrice: Number(pu.sellPrice),
        })),
      })),
    };
  } catch (error) {
    console.error("[GET_PRODUCTS_FOR_SELECT_ERROR]", error);
    return {
      success: false,
      data: [],
    };
  }
}

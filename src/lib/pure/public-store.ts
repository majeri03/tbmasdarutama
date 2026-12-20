/**
 * Field StoreSetting yang boleh dikirim ke pengunjung publik (landing
 * page dan halaman login). Sisanya — NPWP, rekening bank, fee
 * salesman, pengaturan poin dan pengingat utang — hanya untuk
 * dashboard terautentikasi dan tidak boleh ikut terkirim.
 */
export const PUBLIC_STORE_SELECT = {
  name: true,
  tagline: true,
  logoUrl: true,
  phone: true,
  email: true,
  address: true,
  city: true,
  province: true,
  postalCode: true,
  website: true,
  instagram: true,
  facebook: true,
  whatsapp: true,
} as const;

export type PublicStore = {
  [K in keyof typeof PUBLIC_STORE_SELECT]: string | null;
} & { name: string };

/** Ambil hanya field publik dari baris StoreSetting apa pun. */
export function pickPublicStore(
  store: Record<string, unknown> | null | undefined
): PublicStore | null {
  if (!store) return null;
  return {
    name: (store.name as string) ?? "",
    tagline: (store.tagline as string | null) ?? null,
    logoUrl: (store.logoUrl as string | null) ?? null,
    phone: (store.phone as string | null) ?? null,
    email: (store.email as string | null) ?? null,
    address: (store.address as string | null) ?? null,
    city: (store.city as string | null) ?? null,
    province: (store.province as string | null) ?? null,
    postalCode: (store.postalCode as string | null) ?? null,
    website: (store.website as string | null) ?? null,
    instagram: (store.instagram as string | null) ?? null,
    facebook: (store.facebook as string | null) ?? null,
    whatsapp: (store.whatsapp as string | null) ?? null,
  };
}

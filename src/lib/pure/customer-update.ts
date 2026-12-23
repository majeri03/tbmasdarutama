/**
 * Susun data update pelanggan dari input parsial (murni, tanpa I/O).
 *
 * Aturan: field yang TIDAK dikirim (undefined) tidak ikut diupdate —
 * dulu `phone: validated.phone || null` menghapus telepon/email/alamat
 * setiap kali API mengupdate sebagian field saja. Field yang dikirim
 * kosong ("") berarti memang mau dikosongkan (form web) -> null.
 */
export type CustomerUpdateFields = {
  name?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  province?: string;
  type?: string;
};

export function buildCustomerUpdateData(
  input: CustomerUpdateFields
): Record<string, string | null> {
  const data: Record<string, string | null> = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.type !== undefined) data.type = input.type;
  if (input.phone !== undefined) data.phone = input.phone === "" ? null : input.phone;
  if (input.email !== undefined) data.email = input.email === "" ? null : input.email;
  if (input.address !== undefined)
    data.address = input.address === "" ? null : input.address;
  if (input.city !== undefined) data.city = input.city === "" ? null : input.city;
  if (input.province !== undefined)
    data.province = input.province === "" ? null : input.province;
  return data;
}

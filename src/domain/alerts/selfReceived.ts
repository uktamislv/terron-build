// Farq qoidasi 2 — "O'zi tekshirmagan" (`ozi_qabul_qilgan`, belgi — ogohlantirish emas).
// Xaridni qilgan odam shu xaridga bog'langan kirim(lar)ning birini o'zi qabul qilgan bo'lsa — belgi.
// Bazada har (xarid, kirim) juftligi uchun bitta belgi (`alerts_self_receipt_key`); bu funksiya xarid
// darajasidagi savolga javob beradi: biror qabul qiluvchi xaridorning o'zimi.

/**
 * `buyerId` — xarid qilgan profil; `receiverIds` — bog'langan (o'chirilmagan) kirimlarni kiritganlar
 * (`created_by`; noma'lum/tizim — null). Bo'sh `buyerId` hech kimga mos kelmaydi.
 */
export function isSelfReceived(buyerId: string, receiverIds: readonly (string | null)[]): boolean {
  if (buyerId === '') return false
  return receiverIds.some((id) => id === buyerId)
}

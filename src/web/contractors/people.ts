// Veb ustalar dialoglari: "Kim berdi" / "Qabul qilgan" tanlovi (sof). Server qoidasi bilan bir xil:
// prorab — faqat yozuv obyektiga biriktirilgan bo'lsa; admin / buxgalter — obyektdan qat'i nazar.
import type { ObjectMember, PersonRef } from '@/data/types'
import type { Role } from '@/domain/roles'

/**
 * `objectRoles` dagi rollar (prorab) — faqat `objectId` ga biriktirilganlar; qolgan rollar — hammasi.
 * Obyekt tanlanmagan bo'lsa — obyektga bog'liq rollar ro'yxatga kirmaydi.
 */
export function peopleForObject(
  people: readonly PersonRef[],
  members: readonly Pick<ObjectMember, 'object_id' | 'profile_id'>[],
  objectId: string | null,
  objectRoles: readonly Role[],
): PersonRef[] {
  const onObject = new Set(objectId ? members.filter((m) => m.object_id === objectId).map((m) => m.profile_id) : [])
  return people.filter((p) => !objectRoles.includes(p.role) || onObject.has(p.id))
}

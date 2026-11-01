// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { handleAdminUsers, type AdminUsersDeps, type CallerProfile, type TargetProfile } from './logic.ts'
import type {
  AuthEvent,
  AuthUserInfo,
  CreateAuthUserInput,
  CreateAuthUserResult,
  LoginKind,
  UpdateAuthUserInput,
  UpdateAuthUserResult,
} from '../_shared/authUsers.ts'

const PASSWORD = 'Sir-Parol-12345'
const TARGET_ID = '11111111-2222-4333-8444-555555555555'
const AUTH = 'Bearer caller.jwt.token'
const PHONE_EMAIL = 'p998901234567@phone.terron-build.invalid'

const admin: CallerProfile = { id: 'admin-a', company_id: 'company-a', role: 'admin', login_kind: 'web' }
const superAdmin: CallerProfile = { id: 'sa', company_id: 'company-x', role: 'super_admin', login_kind: 'web' }
/** Shu firmaning web yetim auth user'i (o'chirish mumkin). */
const WEB_META = { kind: 'web', company_id: 'company-a' }

function target(over: Partial<TargetProfile> = {}): TargetProfile {
  return {
    id: TARGET_ID,
    company_id: 'company-a',
    role: 'prorab',
    phone: '+998901234567',
    auth_user_id: null,
    ...over,
  }
}

function fake(
  opts: {
    caller?: CallerProfile | null
    callerAuthId?: string | null
    target?: TargetProfile | null
    createResults?: CreateAuthUserResult[]
    /** Navbatdagi updateAuthUser natijalari; Error — tashlanadi. */
    updateResults?: (UpdateAuthUserResult | Error)[]
    /** getAuthUserById — yangilashdan oldingi app_metadata (null — user yo'q). */
    authMeta?: Record<string, unknown> | null
    existingByEmail?: AuthUserInfo | null
    linkedProfileOf?: Record<string, string>
    linkResult?: boolean
    lastCompanyOf?: Record<string, string>
    alertThrows?: boolean
    /** Boshqa (maqsad bo'lmagan) profillar — id → profil. */
    otherProfiles?: Record<string, TargetProfile>
    phoneInOther?: boolean
    authEmail?: string | null
    sessionThrows?: boolean
  } = {},
) {
  const calls = {
    jwt: [] as string[],
    create: [] as CreateAuthUserInput[],
    update: [] as { id: string; input: UpdateAuthUserInput }[],
    link: [] as { profileId: string; authUserId: string; kind: LoginKind }[],
    loginKind: [] as { profileId: string; kind: LoginKind }[],
    deleted: [] as string[],
    loginAlerts: [] as { target: string; actor: string; first: boolean }[],
    audit: [] as AuthEvent[],
    logs: [] as unknown[],
    phoneChecks: [] as { companyId: string; phone: string }[],
    sessions: [] as string[],
  }
  const creates = [...(opts.createResults ?? [])]
  const updates = [...(opts.updateResults ?? [])]
  const deps: AdminUsersDeps = {
    getAuthUserIdFromJwt: async (jwt) => {
      calls.jwt.push(jwt)
      return opts.callerAuthId === undefined ? 'caller-auth' : opts.callerAuthId
    },
    getActiveProfileByAuthUserId: async () => (opts.caller === undefined ? admin : opts.caller),
    getProfileById: async (id) =>
      id === TARGET_ID ? (opts.target === undefined ? target() : opts.target) : (opts.otherProfiles?.[id] ?? null),
    phoneInOtherCompany: async (companyId, phone) => {
      calls.phoneChecks.push({ companyId, phone })
      return opts.phoneInOther ?? false
    },
    createAuthUser: async (input) => {
      calls.create.push(input)
      return creates.shift() ?? { ok: true, id: `auth-new-${calls.create.length}` }
    },
    updateAuthUser: async (id, input) => {
      calls.update.push({ id, input })
      const next = updates.shift() ?? { ok: true }
      if (next instanceof Error) throw next
      return next
    },
    getAuthUserById: async (id) =>
      opts.authMeta === null
        ? null
        : { id, email: 'me@example.com', app_metadata: opts.authMeta ?? { kind: 'web', company_id: 'company-a' } },
    findAuthUserByEmail: async () => opts.existingByEmail ?? null,
    findProfileIdByAuthUserId: async (id) => opts.linkedProfileOf?.[id] ?? null,
    lastProfileCompanyByAuthUserId: async (id) => opts.lastCompanyOf?.[id] ?? null,
    alertLoginSet: async (target, actor, first) => {
      calls.loginAlerts.push({ target, actor, first })
      if (opts.alertThrows) throw new Error('rpc down')
    },
    deleteAuthUser: async (id) => {
      calls.deleted.push(id)
    },
    linkAuthUser: async (profileId, authUserId, kind) => {
      calls.link.push({ profileId, authUserId, kind })
      return opts.linkResult ?? true
    },
    setLoginKind: async (profileId, kind) => {
      calls.loginKind.push({ profileId, kind })
    },
    getAuthUserEmail: async () => (opts.authEmail === undefined ? 'me@example.com' : opts.authEmail),
    createSession: async (email) => {
      calls.sessions.push(email)
      if (opts.sessionThrows) throw new Error('generateLink down')
      return { access_token: 'new-access', refresh_token: 'new-refresh', expires_at: 1900000000 }
    },
    logAuthEvent: async (e) => {
      calls.audit.push(e)
    },
    log: (...args) => calls.logs.push(args),
  }
  return { deps, calls }
}

const body = (over: Record<string, unknown> = {}) => ({
  action: 'set_login',
  profile_id: TARGET_ID,
  password: PASSWORD,
  ...over,
})

const exists = { ok: false as const, reason: 'email_exists' as const }

describe('admin-users: kirish validatsiyasi (xato kodlari)', () => {
  it.each([
    ['body yo\'q', null, 'invalid_request'],
    ['massiv', [], 'invalid_request'],
    ['noma\'lum action', body({ action: 'delete_user' }), 'invalid_request'],
    ['profile_id uuid emas', body({ profile_id: 'abc' }), 'invalid_request'],
    ['parol yo\'q', body({ password: undefined }), 'invalid_request'],
    ['parol son', body({ password: 12345678 }), 'invalid_request'],
    ['email turi noto\'g\'ri', body({ email: 5 }), 'invalid_request'],
    ['qisqa parol (7)', body({ password: '1234567' }), 'weak_password'],
    ['juda uzun parol (73 bayt)', body({ password: 'x'.repeat(73) }), 'password_too_long'],
    ['uzun parol (multibayt, 37 belgi = 74 bayt)', body({ password: 'ş'.repeat(37) }), 'password_too_long'],
    ['email formati noto\'g\'ri', body({ email: 'not-an-email' }), 'email_invalid'],
    ['sintetik tg email', body({ email: 'tg123@tg.terron-build.invalid' }), 'email_reserved'],
    ['sintetik telefon email', body({ email: PHONE_EMAIL }), 'email_reserved'],
  ])('%s → 400 %s', async (_name, b, codeExpected) => {
    const f = fake()
    const r = await handleAdminUsers(AUTH, b, f.deps)
    expect(r).toEqual({ status: 400, body: { error: codeExpected } })
    expect(f.calls.create).toHaveLength(0)
    expect(f.calls.update).toHaveLength(0)
  })

  it('parol aynan 8 belgi — qabul qilinadi', async () => {
    expect((await handleAdminUsers(AUTH, body({ password: '12345678' }), fake().deps)).status).toBe(200)
  })
})

describe('admin-users: chaqiruvchi va huquq', () => {
  it('Authorization yo\'q → 401 unauthorized', async () => {
    expect(await handleAdminUsers(null, body(), fake().deps)).toEqual({ status: 401, body: { error: 'unauthorized' } })
  })

  it('JWT yaroqsiz → 401', async () => {
    expect((await handleAdminUsers(AUTH, body(), fake({ callerAuthId: null }).deps)).status).toBe(401)
  })

  it('JWT Bearer\'dan ajratiladi', async () => {
    const f = fake()
    await handleAdminUsers(AUTH, body(), f.deps)
    expect(f.calls.jwt).toEqual(['caller.jwt.token'])
  })

  it('profil yo\'q / nofaol → 403', async () => {
    expect(await handleAdminUsers(AUTH, body(), fake({ caller: null }).deps)).toEqual({
      status: 403,
      body: { error: 'forbidden' },
    })
  })

  it.each(['direktor', 'buxgalter', 'prorab', 'haydovchi'])('%s → 403', async (role) => {
    const f = fake({ caller: { ...admin, role } })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(403)
    expect(f.calls.create).toHaveLength(0)
  })

  it('admin boshqa firma profiliga → 403', async () => {
    const f = fake({ target: target({ company_id: 'company-b' }) })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 403, body: { error: 'forbidden' } })
    expect(f.calls.create).toHaveLength(0)
    expect(f.calls.update).toHaveLength(0)
  })

  it('admin super_admin profiliga (o\'z firmasida ham) → 403', async () => {
    const f = fake({ target: target({ role: 'super_admin', auth_user_id: 'auth-sa' }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(403)
    expect(f.calls.update).toHaveLength(0)
  })

  it('admin boshqa admin profiliga → 403', async () => {
    const f = fake({ target: target({ role: 'admin', auth_user_id: 'auth-a2' }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(403)
    expect(f.calls.update).toHaveLength(0)
  })

  it('admin o\'z loginini o\'zgartira oladi', async () => {
    const f = fake({ target: target({ id: TARGET_ID, role: 'admin', auth_user_id: 'auth-me' }), caller: { ...admin, id: TARGET_ID } })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
  })

  it('super_admin boshqa firmadagi adminga → 200', async () => {
    const f = fake({ caller: superAdmin, target: target({ company_id: 'company-b', role: 'admin' }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
  })

  it('mavjud bo\'lmagan profil → 404 not_found', async () => {
    expect(await handleAdminUsers(AUTH, body(), fake({ target: null }).deps)).toEqual({
      status: 404,
      body: { error: 'not_found' },
    })
  })
})

describe('admin-users: set_login', () => {
  it('auth user yo\'q, email yo\'q → telefondan sintetik email, must_change_password, login_kind web, audit', async () => {
    const f = fake()
    const r = await handleAdminUsers(AUTH, body(), f.deps)
    expect(r).toEqual({ status: 200, body: { ok: true, login: '+998901234567', login_kind: 'web', existing_login_replaced: false } })
    expect(f.calls.create).toEqual([
      {
        email: PHONE_EMAIL,
        password: PASSWORD,
        appMetadata: { kind: 'web', company_id: 'company-a', must_change_password: true },
      },
    ])
    expect(f.calls.link).toEqual([{ profileId: TARGET_ID, authUserId: 'auth-new-1', kind: 'web' }])
    expect(f.calls.audit).toEqual([
      {
        company_id: 'company-a',
        actor_profile_id: 'admin-a',
        target_profile_id: TARGET_ID,
        action: 'SET_LOGIN',
        details: { login: '+998901234567', login_type: 'phone', created: true, existing_login_replaced: false },
      },
    ])
  })

  it('email berilsa → shu email (kichik harf), login = email', async () => {
    const f = fake()
    const r = await handleAdminUsers(AUTH, body({ email: '  Ali@Example.COM ' }), f.deps)
    expect(r).toEqual({ status: 200, body: { ok: true, login: 'ali@example.com', login_kind: 'web', existing_login_replaced: false } })
    expect(f.calls.create[0]?.email).toBe('ali@example.com')
  })

  it('bo\'sh email → telefondan', async () => {
    const f = fake()
    await handleAdminUsers(AUTH, body({ email: '' }), f.deps)
    expect(f.calls.create[0]?.email).toBe(PHONE_EMAIL)
  })

  it('mavjud auth user → email, parol, must_change_password yangilanadi; login_kind web; yaratilmaydi', async () => {
    const f = fake({ target: target({ auth_user_id: 'auth-old' }) })
    const r = await handleAdminUsers(AUTH, body({ email: 'new@example.com' }), f.deps)
    expect(r.status).toBe(200)
    const meta = { kind: 'web', company_id: 'company-a', tg_user_id: null, must_change_password: true }
    expect(f.calls.update).toEqual([
      // 4-tur: avval faqat metadata (kind='web'), keyin parol — trigger parol UPDATE'ida kind='tg' ko'rmasin
      { id: 'auth-old', input: { appMetadata: meta } },
      { id: 'auth-old', input: { email: 'new@example.com', password: PASSWORD, appMetadata: meta } },
    ])
    expect(f.calls.loginKind).toEqual([{ profileId: TARGET_ID, kind: 'web' }])
    expect(f.calls.create).toHaveLength(0)
    expect(f.calls.link).toHaveLength(0)
    expect(f.calls.audit[0]?.details).toMatchObject({ created: false, login_type: 'email' })
  })

  it('email band, egasi yetim (hech kimga bog\'lanmagan) → o\'chiriladi va qayta yaratiladi', async () => {
    const f = fake({
      createResults: [exists],
      existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: WEB_META },
    })
    const r = await handleAdminUsers(AUTH, body(), f.deps)
    expect(r.status).toBe(200)
    expect(f.calls.deleted).toEqual(['auth-orphan'])
    expect(f.calls.create).toHaveLength(2)
    expect(f.calls.link[0]?.authUserId).toBe('auth-new-2')
  })

  it('email band, boshqa profilga bog\'langan → 409 login_taken, hech narsa o\'chirilmaydi', async () => {
    const f = fake({
      createResults: [exists],
      existingByEmail: { id: 'auth-busy', email: PHONE_EMAIL, app_metadata: {} },
      linkedProfileOf: { 'auth-busy': 'p-other' },
      otherProfiles: { 'p-other': target({ id: 'p-other' }) },
    })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 409, body: { error: 'login_taken' } })
    expect(f.calls.deleted).toHaveLength(0)
    expect(f.calls.link).toHaveLength(0)
  })

  it('yangilashda email band, egasi yetim → o\'chirib qayta yangilanadi', async () => {
    const f = fake({
      target: target({ auth_user_id: 'auth-me' }),
      updateResults: [{ ok: true }, exists],
      existingByEmail: { id: 'auth-orphan', email: 'x@example.com', app_metadata: WEB_META },
    })
    const r = await handleAdminUsers(AUTH, body({ email: 'x@example.com' }), f.deps)
    expect(r.status).toBe(200)
    expect(f.calls.deleted).toEqual(['auth-orphan'])
    expect(f.calls.update).toHaveLength(3)
  })

  it('yangilashda email boshqa profilniki → 409 login_taken', async () => {
    const f = fake({
      target: target({ auth_user_id: 'auth-me' }),
      updateResults: [{ ok: true }, exists],
      existingByEmail: { id: 'auth-busy', email: 'x@example.com', app_metadata: {} },
      linkedProfileOf: { 'auth-busy': 'p-other' },
      otherProfiles: { 'p-other': target({ id: 'p-other' }) },
    })
    expect((await handleAdminUsers(AUTH, body({ email: 'x@example.com' }), f.deps)).body).toEqual({
      error: 'login_taken',
    })
    expect(f.calls.loginKind).toHaveLength(0)
  })

  it('qayta yaratish ham band (poyga) → 409 conflict', async () => {
    const f = fake({
      createResults: [exists, exists],
      existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: WEB_META },
    })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 409, body: { error: 'conflict' } })
  })

  it('bog\'lash poygasi → yaratilgan user o\'chiriladi, 409 conflict', async () => {
    const f = fake({ linkResult: false })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 409, body: { error: 'conflict' } })
    expect(f.calls.deleted).toEqual(['auth-new-1'])
    expect(f.calls.audit).toHaveLength(0)
  })

  it('GoTrue parol siyosati rad etsa → 400 weak_password', async () => {
    const f = fake({ createResults: [{ ok: false, reason: 'weak_password' }] })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 400, body: { error: 'weak_password' } })
  })

  it('ichki xato → 500', async () => {
    const f = fake()
    f.deps.createAuthUser = async () => {
      throw new Error('auth down')
    }
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 500, body: { error: 'internal' } })
  })

  it('parol hech qachon javobda, logda va auditda yo\'q (barcha natijalarda)', async () => {
    const scenarios = [
      fake(),
      fake({ target: target({ auth_user_id: 'a' }) }),
      fake({ createResults: [exists], existingByEmail: { id: 'o', email: PHONE_EMAIL, app_metadata: WEB_META } }),
      fake({ createResults: [exists], existingByEmail: { id: 'b', email: PHONE_EMAIL, app_metadata: {} }, linkedProfileOf: { b: 'x' } }),
      fake({ linkResult: false }),
      fake({ target: target({ company_id: 'other' }) }),
    ]
    for (const f of scenarios) {
      const r = await handleAdminUsers(AUTH, body(), f.deps)
      expect(JSON.stringify(r)).not.toContain(PASSWORD)
      expect(JSON.stringify(f.calls.logs)).not.toContain(PASSWORD)
      expect(JSON.stringify(f.calls.audit)).not.toContain(PASSWORD)
    }
    const short = await handleAdminUsers(AUTH, body({ password: 'abc1234' }), fake().deps)
    expect(JSON.stringify(short)).not.toContain('abc1234')
  })
})

describe('admin-users: audit — direktor, mavjud login, yetim auth user', () => {
  it("login bor direktor: admin → 403 forbidden_target, hech narsa o'zgarmaydi", async () => {
    const f = fake({ target: target({ role: 'direktor', auth_user_id: 'auth-dir' }) })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 403, body: { error: 'forbidden_target' } })
    expect(f.calls.update).toHaveLength(0)
    expect(f.calls.create).toHaveLength(0)
  })
  it('login yo’q direktor: admin — ruxsat (birinchi login)', async () => {
    const f = fake({ target: target({ role: 'direktor', auth_user_id: null }) })
    const r = await handleAdminUsers(AUTH, body(), f.deps)
    expect(r.status).toBe(200)
    expect((r.body as { existing_login_replaced: boolean }).existing_login_replaced).toBe(false)
  })
  it('login bor direktor: super_admin — ruxsat, existing_login_replaced = true', async () => {
    const f = fake({ caller: superAdmin, target: target({ role: 'direktor', auth_user_id: 'auth-dir' }) })
    const r = await handleAdminUsers(AUTH, body(), f.deps)
    expect(r.status).toBe(200)
    expect((r.body as { existing_login_replaced: boolean }).existing_login_replaced).toBe(true)
  })
  it('login bor prorab: admin — ruxsat, existing_login_replaced = true (UI ogohlantiradi), auditda ham', async () => {
    const f = fake({ target: target({ auth_user_id: 'auth-me' }) })
    const r = await handleAdminUsers(AUTH, body(), f.deps)
    expect(r).toEqual({ status: 200, body: { ok: true, login: '+998901234567', login_kind: 'web', existing_login_replaced: true } })
    expect(f.calls.audit[0]?.details).toMatchObject({ existing_login_replaced: true })
  })
  it.each([
    ['kind yo’q', {}],
    ['tg sintetik', { kind: 'tg', tg_user_id: 1 }],
    ['boshqa firma (metadata)', { kind: 'web', company_id: 'company-b' }],
    ['firma noma’lum (metadata ham, oxirgi profil ham yo’q)', { kind: 'web' }],
  ])("yetim auth user o'chirilmaydi → 409 conflict (super_admin — login_taken): %s", async (_n, meta) => {
    const f = fake({ createResults: [exists], existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: meta } })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 409, body: { error: 'conflict' } })
    expect(f.calls.deleted).toEqual([])
    const sa = fake({ caller: superAdmin, createResults: [exists], existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: meta } })
    expect(await handleAdminUsers(AUTH, body(), sa.deps)).toEqual({ status: 409, body: { error: 'login_taken' } })
    expect(sa.calls.deleted).toEqual([])
  })
  it("metadata'da firma yo'q, lekin oxirgi profil shu firmaniki → o'chiriladi", async () => {
    const f = fake({
      createResults: [exists],
      existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: { kind: 'web' } },
      lastCompanyOf: { 'auth-orphan': 'company-a' },
    })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
    expect(f.calls.deleted).toEqual(['auth-orphan'])
  })
  it("oxirgi profil boshqa firmaniki → o'chirilmaydi", async () => {
    const f = fake({
      createResults: [exists],
      existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: { kind: 'web' } },
      lastCompanyOf: { 'auth-orphan': 'company-b' },
    })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(409)
    expect(f.calls.deleted).toEqual([])
  })
})

describe('admin-users: login_ozgardi alerti (svc_alert_login_set)', () => {
  it('mavjud login almashtirilsa — chaqiriladi (maqsad, aktyor)', async () => {
    const f = fake({ target: target({ auth_user_id: 'auth-me' }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
    expect(f.calls.loginAlerts).toEqual([{ target: TARGET_ID, actor: 'admin-a', first: false }])
  })
  it('birinchi login — chaqirilmaydi', async () => {
    const f = fake()
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
    expect(f.calls.loginAlerts).toEqual([])
  })
  it('xato bo‘lsa ham 200 (parol o‘rnatilgan), log', async () => {
    const f = fake({ target: target({ auth_user_id: 'auth-me' }), alertThrows: true })
    const r = await handleAdminUsers(AUTH, body(), f.deps)
    expect(r.status).toBe(200)
    expect(JSON.stringify(f.calls.logs)).toContain('login_ozgardi')
  })
  it('xato javoblarda (403, 409) — chaqirilmaydi', async () => {
    const f = fake({ target: target({ role: 'direktor', auth_user_id: 'auth-dir' }) })
    await handleAdminUsers(AUTH, body(), f.deps)
    expect(f.calls.loginAlerts).toEqual([])
  })
})

describe('admin-users: 2-tur — himoyalangan rolga birinchi login', () => {
  it('admin direktorga birinchi login bersa → svc_alert_login_set(first_login = true)', async () => {
    const f = fake({ target: target({ role: 'direktor', auth_user_id: null }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
    expect(f.calls.loginAlerts).toEqual([{ target: TARGET_ID, actor: 'admin-a', first: true }])
  })
  it("super_admin bersa — alert yo'q; oddiy rol (prorab) birinchi login — alert yo'q", async () => {
    const sa = fake({ caller: superAdmin, target: target({ role: 'direktor', auth_user_id: null }) })
    await handleAdminUsers(AUTH, body(), sa.deps)
    expect(sa.calls.loginAlerts).toEqual([])
    const pr = fake()
    await handleAdminUsers(AUTH, body(), pr.deps)
    expect(pr.calls.loginAlerts).toEqual([])
  })
  it("admin boshqa adminga — avvalgidek 403 (alert yo'q)", async () => {
    const f = fake({ target: target({ role: 'admin', auth_user_id: null }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(403)
    expect(f.calls.loginAlerts).toEqual([])
  })
})

describe('admin-users: audit 3 — firmalararo to‘qnashuv (E2)', () => {
  it('email boshqa firma profiliga bog‘langan → umumiy 409 conflict (login_taken emas), o‘chirilmaydi', async () => {
    const f = fake({
      createResults: [exists],
      existingByEmail: { id: 'auth-busy', email: 'x@example.com', app_metadata: { kind: 'web', company_id: 'company-b' } },
      linkedProfileOf: { 'auth-busy': 'p-b' },
      otherProfiles: { 'p-b': target({ id: 'p-b', company_id: 'company-b' }) },
    })
    expect(await handleAdminUsers(AUTH, body({ email: 'x@example.com' }), f.deps)).toEqual({ status: 409, body: { error: 'conflict' } })
    expect(f.calls.deleted).toEqual([])
    expect(f.calls.link).toEqual([])
  })

  it('telefon login: raqam boshqa firmada ham bor → 409 conflict, auth user yaratilmaydi', async () => {
    const f = fake({ phoneInOther: true })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 409, body: { error: 'conflict' } })
    expect(f.calls.phoneChecks).toEqual([{ companyId: 'company-a', phone: '+998901234567' }])
    expect(f.calls.create).toEqual([])
    expect(f.calls.update).toEqual([])
  })

  it('email login — telefon tekshirilmaydi; super_admin — tekshiruvsiz', async () => {
    const e = fake({ phoneInOther: true })
    expect((await handleAdminUsers(AUTH, body({ email: 'a@example.com' }), e.deps)).status).toBe(200)
    expect(e.calls.phoneChecks).toEqual([])
    const sa = fake({ caller: superAdmin, phoneInOther: true })
    expect((await handleAdminUsers(AUTH, body(), sa.deps)).status).toBe(200)
    expect(sa.calls.phoneChecks).toEqual([])
  })

  it('telefon tekshiruvi xatosi → 500, login berilmaydi', async () => {
    const f = fake()
    f.deps.phoneInOtherCompany = async () => {
      throw new Error('rpc yo‘q')
    }
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 500, body: { error: 'internal' } })
    expect(f.calls.create).toEqual([])
  })
})

describe('admin-users: audit 3 — change_password (E3)', () => {
  const cp = (over: Record<string, unknown> = {}) => ({ action: 'change_password', password: 'Yangi-Parol-1', ...over })

  it('o‘z JWT bilan → parol o‘rnatiladi va must_change_password (app + user metadata) false', async () => {
    const f = fake()
    expect(await handleAdminUsers(AUTH, cp(), f.deps)).toEqual({
      status: 200,
      body: { ok: true, session: { access_token: 'new-access', refresh_token: 'new-refresh', expires_at: 1900000000 } },
    })
    expect(f.calls.jwt).toEqual(['caller.jwt.token'])
    const webMeta = { kind: 'web', company_id: 'company-a', tg_user_id: null }
    expect(f.calls.update).toEqual([
      { id: 'caller-auth', input: { appMetadata: webMeta } },
      {
        id: 'caller-auth',
        input: {
          password: 'Yangi-Parol-1',
          appMetadata: { ...webMeta, must_change_password: false },
          userMetadata: { must_change_password: false },
        },
      },
    ])
    expect(JSON.stringify(f.calls.logs)).not.toContain('Yangi-Parol-1')
  })

  it('profile_id / boshqa foydalanuvchi qabul qilinmaydi — faqat JWT egasi', async () => {
    const f = fake()
    await handleAdminUsers(AUTH, cp({ profile_id: TARGET_ID }), f.deps)
    expect(f.calls.update.map((u) => u.id)).toEqual(['caller-auth', 'caller-auth'])
  })

  it('JWT yo‘q / yaroqsiz → 401; faol profil yo‘q → 403; hech narsa yangilanmaydi', async () => {
    const a = fake()
    expect((await handleAdminUsers(null, cp(), a.deps)).status).toBe(401)
    const b = fake({ callerAuthId: null })
    expect((await handleAdminUsers(AUTH, cp(), b.deps)).status).toBe(401)
    const c = fake({ caller: null })
    expect((await handleAdminUsers(AUTH, cp(), c.deps)).status).toBe(403)
    expect([...a.calls.update, ...b.calls.update, ...c.calls.update]).toEqual([])
  })

  it('parol qisqa / uzun / turi noto‘g‘ri → 400; GoTrue weak_password → 400', async () => {
    const f = fake()
    expect((await handleAdminUsers(AUTH, cp({ password: '1234567' }), f.deps)).body).toEqual({ error: 'weak_password' })
    expect((await handleAdminUsers(AUTH, cp({ password: 'a'.repeat(73) }), f.deps)).body).toEqual({ error: 'password_too_long' })
    expect((await handleAdminUsers(AUTH, cp({ password: 5 }), f.deps)).body).toEqual({ error: 'invalid_request' })
    expect(f.calls.update).toEqual([])
    const g = fake({ updateResults: [{ ok: true }, { ok: false, reason: 'weak_password' }] })
    expect((await handleAdminUsers(AUTH, cp(), g.deps)).body).toEqual({ error: 'weak_password' })
  })

  it('Telegram sintetik akkaunt (login_kind tg) yoki none → 403, parol o‘rnatilmaydi', async () => {
    for (const kind of ['tg', 'none'] as const) {
      const f = fake({ caller: { ...admin, role: 'prorab', login_kind: kind } })
      expect(await handleAdminUsers(AUTH, cp(), f.deps)).toEqual({ status: 403, body: { error: 'forbidden' } })
      expect(f.calls.update).toEqual([])
    }
  })
})

describe('admin-users: 4-tur — Telegram auth user veb loginga aylanadi, yangi sessiya', () => {
  it('set_login: mavjud tg auth user → kind web, tg_user_id null (merge o‘chiradi), parol metadatadan keyin', async () => {
    const f = fake({ target: target({ auth_user_id: 'auth-tg' }) })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
    expect(f.calls.update).toHaveLength(2)
    const [first, second] = f.calls.update
    expect(first?.input.password).toBeUndefined()
    expect(first?.input.appMetadata).toMatchObject({ kind: 'web', tg_user_id: null, company_id: 'company-a' })
    expect(second?.input.password).toBe(PASSWORD)
    expect(second?.input.appMetadata).toMatchObject({ kind: 'web', tg_user_id: null, must_change_password: true })
  })

  it('set_login: metadata yangilanmasa (not_found) → 500, parol yozilmaydi', async () => {
    const f = fake({ target: target({ auth_user_id: 'auth-gone' }), updateResults: [{ ok: false, reason: 'not_found' }] })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 500, body: { error: 'internal' } })
    expect(f.calls.update).toHaveLength(1)
  })

  it('set_login: yangilashda email band, yetim → bo‘shatib qayta urinish ham kind web bilan', async () => {
    const f = fake({
      target: target({ auth_user_id: 'auth-old' }),
      updateResults: [{ ok: true }, exists, { ok: true }],
      existingByEmail: { id: 'auth-orphan', email: PHONE_EMAIL, app_metadata: WEB_META },
    })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(200)
    expect(f.calls.deleted).toEqual(['auth-orphan'])
    expect(f.calls.update.map((u) => u.input.appMetadata?.kind)).toEqual(['web', 'web', 'web'])
  })

  it('change_password: metadata yangilanmasa → 500, parol yozilmaydi', async () => {
    const f = fake({ updateResults: [{ ok: false, reason: 'not_found' }] })
    const r = await handleAdminUsers(AUTH, { action: 'change_password', password: 'Yangi-Parol-1' }, f.deps)
    expect(r).toEqual({ status: 500, body: { error: 'internal' } })
    expect(f.calls.update).toHaveLength(1)
    expect(f.calls.sessions).toEqual([])
  })

  it('change_password: yangi sessiya JWT egasining emaili uchun beriladi', async () => {
    const f = fake()
    await handleAdminUsers(AUTH, { action: 'change_password', password: 'Yangi-Parol-1' }, f.deps)
    expect(f.calls.sessions).toEqual(['me@example.com'])
  })

  it('change_password: sessiya berib bo‘lmasa (yoki email yo‘q) → 200, session null, log error', async () => {
    for (const opts of [{ sessionThrows: true }, { authEmail: null }]) {
      const f = fake(opts)
      const r = await handleAdminUsers(AUTH, { action: 'change_password', password: 'Yangi-Parol-1' }, f.deps)
      expect(r).toEqual({ status: 200, body: { ok: true, session: null } })
      expect(f.calls.update).toHaveLength(2)
      expect(f.calls.logs.some((l) => Array.isArray(l) && l[0] === 'error')).toBe(true)
      expect(JSON.stringify(f.calls.logs)).not.toContain('Yangi-Parol-1')
    }
  })

  const TG_META = { kind: 'tg', tg_user_id: 777, company_id: 'company-a', must_change_password: false }
  const errorLogs = (logs: unknown[]) => logs.filter((l) => Array.isArray(l) && l[0] === 'error')

  it.each([
    ['weak_password', { ok: false as const, reason: 'weak_password' as const }, 400],
    ['email band (boshqa profil)', exists, 409],
    ['xato tashlansa', new Error('gotrue down'), 500],
  ])('set_login: ikkinchi bosqich muvaffaqiyatsiz (%s) → avvalgi app_metadata qaytariladi', async (_n, second, status) => {
    const f = fake({
      target: target({ auth_user_id: 'auth-tg' }),
      authMeta: TG_META,
      updateResults: [{ ok: true }, second],
      existingByEmail: { id: 'auth-other', email: PHONE_EMAIL, app_metadata: WEB_META },
      linkedProfileOf: { 'auth-other': 'p-other' },
      otherProfiles: { 'p-other': target({ id: 'p-other' }) },
    })
    expect((await handleAdminUsers(AUTH, body(), f.deps)).status).toBe(status)
    expect(f.calls.update).toHaveLength(3)
    const rollback = f.calls.update[2]
    expect(rollback?.id).toBe('auth-tg')
    expect(rollback?.input).toEqual({ appMetadata: TG_META })
    expect(f.calls.loginKind).toEqual([])
  })

  it('set_login: avval bo‘lmagan kalitlar qaytarishda null (merge o‘chiradi)', async () => {
    const f = fake({
      target: target({ auth_user_id: 'auth-tg' }),
      authMeta: { kind: 'tg', tg_user_id: 777 },
      updateResults: [{ ok: true }, { ok: false, reason: 'weak_password' }],
    })
    await handleAdminUsers(AUTH, body(), f.deps)
    expect(f.calls.update[2]?.input.appMetadata).toEqual({ kind: 'tg', tg_user_id: 777, company_id: null, must_change_password: null })
  })

  it('set_login: qaytarish ham muvaffaqiyatsiz → error log, asl javob (400)', async () => {
    const f = fake({
      target: target({ auth_user_id: 'auth-tg' }),
      authMeta: TG_META,
      updateResults: [{ ok: true }, { ok: false, reason: 'weak_password' }, new Error('rollback down')],
    })
    expect(await handleAdminUsers(AUTH, body(), f.deps)).toEqual({ status: 400, body: { error: 'weak_password' } })
    expect(JSON.stringify(errorLogs(f.calls.logs))).toContain('rollback down')
    expect(JSON.stringify(f.calls.logs)).not.toContain(PASSWORD)
  })

  it('set_login: muvaffaqiyatda qaytarilmaydi; auth user o‘qilmasa → 500, hech narsa yozilmaydi', async () => {
    const ok = fake({ target: target({ auth_user_id: 'auth-tg' }), authMeta: TG_META })
    expect((await handleAdminUsers(AUTH, body(), ok.deps)).status).toBe(200)
    expect(ok.calls.update).toHaveLength(2)
    const gone = fake({ target: target({ auth_user_id: 'auth-gone' }), authMeta: null })
    expect((await handleAdminUsers(AUTH, body(), gone.deps)).status).toBe(500)
    expect(gone.calls.update).toEqual([])
  })

  it('change_password: parol bosqichi xato tashlasa → avvalgi metadata qaytariladi, 500', async () => {
    const f = fake({ authMeta: TG_META, updateResults: [{ ok: true }, new Error('gotrue down')] })
    const r = await handleAdminUsers(AUTH, { action: 'change_password', password: 'Yangi-Parol-1' }, f.deps)
    expect(r).toEqual({ status: 500, body: { error: 'internal' } })
    expect(f.calls.update[2]?.input).toEqual({ appMetadata: TG_META })
    expect(f.calls.sessions).toEqual([])
  })

  it('change_password: qaytarish muvaffaqiyatsiz (not_found) → error log, asl javob', async () => {
    const f = fake({
      authMeta: TG_META,
      updateResults: [{ ok: true }, { ok: false, reason: 'weak_password' }, { ok: false, reason: 'not_found' }],
    })
    const r = await handleAdminUsers(AUTH, { action: 'change_password', password: 'Yangi-Parol-1' }, f.deps)
    expect(r).toEqual({ status: 400, body: { error: 'weak_password' } })
    expect(f.calls.update).toHaveLength(3)
    expect(JSON.stringify(errorLogs(f.calls.logs))).toContain('qaytarilmadi')
  })

  it('change_password: GoTrue weak_password (parol bosqichida) → 400, sessiya berilmaydi', async () => {
    const f = fake({ updateResults: [{ ok: true }, { ok: false, reason: 'weak_password' }] })
    const r = await handleAdminUsers(AUTH, { action: 'change_password', password: 'Yangi-Parol-1' }, f.deps)
    expect(r).toEqual({ status: 400, body: { error: 'weak_password' } })
    expect(f.calls.sessions).toEqual([])
  })
})

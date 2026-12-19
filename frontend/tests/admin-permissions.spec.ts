import { it, expect } from 'vitest'
import { users, demoAccounts } from '@/api/mock/data/users'
import { valid } from '@/api/validate'
import type { SessionUser } from '@/types/user'
import { problemPermissions, contestPermissions } from '@/types/permission'
import {
  getIdentity,
  getAccountStatus,
  hasRole,
  hasCapability,
  hasContestPerm,
  hasProblemPerm,
  routeDecision,
} from '@/utils/permissions'

const member = demoAccounts[0]!,
  ta = demoAccounts[1]!,
  coach = demoAccounts[2]!,
  admin = demoAccounts[3]!
it('公开用户不携带权限，登录会话严格校验身份、状态、分组', () => {
  expect(users).toHaveLength(12)
  for (const u of users) {
    expect(valid.user(u)).toBe(true)
    expect(u).not.toHaveProperty('role')
    expect(u).not.toHaveProperty('status')
    expect(u).not.toHaveProperty('groupIds')
    expect(valid.session({ user: u, accessToken: 'ok' })).toBe(false)
  }
  expect(valid.me(admin)).toBe(true)
  expect(valid.me({ ...admin, role: 'root' })).toBe(false)
  expect(valid.me({ ...admin, status: '' })).toBe(false)
  expect(valid.me({ ...admin, groupIds: [23] })).toBe(false)
  expect(getIdentity(null)).toBe('guest')
  expect(getAccountStatus(null)).toBeNull()
  expect(getIdentity(ta)).toBe('ta')
  expect(hasRole(coach, ['coach', 'admin'])).toBe(true)
  expect(hasCapability(null, 'admin:access')).toBe(false)
  expect(hasCapability({ ...member, groupIds: ['staff'] }, 'admin:access')).toBe(false)
})
it.each(['pending', 'suspended', 'disabled'] as const)('%s 优先于超管身份', (status) => {
  const blocked = { ...admin, status }
  expect(hasCapability(blocked, 'system:manage')).toBe(false)
  expect(routeDecision(blocked, { matched: [{ meta: { roles: ['admin'] } }] })).toBe('status')
  expect(routeDecision(blocked, { matched: [{ meta: {} }] })).toBe('allow')
})
it('父子约束逐条生效，能力取交集，角色取并集', () => {
  const check = (user: SessionUser) =>
    routeDecision(user, {
      matched: [
        { meta: { capabilities: ['user:manage'] } },
        { meta: { capabilities: ['problem:create'], roles: ['ta', 'coach'] } },
      ],
    })
  expect(check(ta)).toBe('forbidden')
  expect(check(coach)).toBe('allow')
  expect(check(admin)).toBe('forbidden')
  expect(
    routeDecision(coach, { matched: [{ meta: { capabilities: ['user:manage', 'audit:read'] } }] }),
  ).toBe('forbidden')
  expect(
    routeDecision(
      { ...ta, status: 'pending' },
      { matched: [{ meta: { allowedStatuses: ['pending'] } }] },
    ),
  ).toBe('allow')
})
it('题目协作授权不能跨账号、跨题复用', () => {
  const access = {
    problemId: 'p1',
    userId: ta.id,
    ownerId: coach.id,
    permissions: ['verify'] as const,
  }
  expect(hasProblemPerm(ta, 'p1', access, 'verify')).toBe(true)
  expect(hasProblemPerm(ta, 'p1', access, 'publish')).toBe(false)
  expect(hasProblemPerm(ta, 'p2', access, 'verify')).toBe(false)
  expect(hasProblemPerm(coach, 'p1', access, 'publish')).toBe(false)
  expect(hasProblemPerm(admin, 'p1', null, 'publish')).toBe(false)
  for (const p of problemPermissions)
    expect(hasProblemPerm(ta, 'p1', { ...access, ownerId: ta.id }, p)).toBe(true)
})
it('比赛身份和题目权限独立，报名协作者无权查看封榜或管理评测', () => {
  const access = {
    contestId: 'c1',
    userId: ta.id,
    ownerId: admin.id,
    permissions: ['manage_registration'] as const,
  }
  expect(hasContestPerm(ta, 'c1', access, 'manage_registration')).toBe(true)
  expect(hasContestPerm(ta, 'c1', access, 'manage_board')).toBe(false)
  expect(hasContestPerm(ta, 'c2', access, 'manage_registration')).toBe(false)
  expect(hasContestPerm(ta, 'c1', access, 'manage_runs')).toBe(false)
  for (const p of contestPermissions)
    expect(hasContestPerm(coach, 'c1', { ...access, userId: coach.id }, p)).toBe(true)
  expect(
    hasContestPerm(member, 'c1', { ...access, userId: member.id, ownerId: member.id }, 'edit'),
  ).toBe(false)
})

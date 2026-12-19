import { it, expect } from 'vitest'
import {
  evaluateParticipationEligibility as eligible,
  evaluateTeamEligibility,
  type EligibilityContext,
} from '@/utils/contestEligibility'
import { sessionUser, users } from '@/api/mock/data/users'
const a = sessionUser(users[1]!),
  b = sessionUser(users[7]!),
  c = sessionUser(users[8]!)
const policy = {
  allowedGroupIds: ['team'],
  registrationStart: new Date(100).toISOString(),
  registrationEnd: new Date(200).toISOString(),
  endsAtMs: 300,
  minTeamSize: 1,
  maxTeamSize: 3,
  allowUnofficial: true,
  allowUpsolve: true,
  requireApproval: false,
  rated: true,
}
const contexts: EligibilityContext[] = [a, b, c].map((owner, i) => ({
  ownerId: owner.id,
  collaborators:
    i === 0 ? [] : [{ userId: i === 1 ? a.id : b.id, permissions: ['manage_registration'] }],
  problems: [
    { problemId: 'p' + i, private: true, ownerId: owner.id, collaborators: i === 0 ? [b.id] : [] },
  ],
  staffHistory: [],
  policy,
}))
const seen = [{ userId: a.id, problemId: 'p2' }]
it.each([
  [a, [false, true, false]],
  [b, [false, false, true]],
  [c, [true, true, false]],
] as const)('个人资格矩阵 $0.handle', (user, expected) => {
  expect(contexts.map((ctx) => eligible(user, ctx, seen, 100).canParticipateOfficially)).toEqual(
    expected,
  )
  for (const ctx of contexts) {
    expect(eligible(user, ctx, seen, 99).canRegister).toBe(false)
    expect(eligible(user, ctx, seen, 100).canRegister).toBe(true)
    expect(eligible(user, ctx, seen, 200).canRegister).toBe(false)
    expect(eligible(user, ctx, seen, 299).canUpsolve).toBe(false)
    expect(eligible(user, ctx, seen, 300).canUpsolve).toBe(true)
  }
})
it('同题历史接触不因公开或改版消失，换成无关题目后恢复正式资格', () => {
  const ctx = contexts[2]!
  const publicProblem = { ...ctx.problems[0]!, private: false }
  expect(eligible(a, { ...ctx, problems: [publicProblem] }, seen, 110).reasons).toEqual([
    'PROBLEM_EXPOSED',
  ])
  expect(
    eligible(a, { ...ctx, problems: [{ ...publicProblem, problemId: 'other' }] }, seen, 110)
      .reasons,
  ).toEqual([])
})
it('队伍逐成员判定，重复成员和非激活账号不允许打星绕过', () => {
  const ctx = contexts[1]!
  const me = eligible(a, ctx, seen, 110),
    owner = eligible(b, ctx, seen, 110)
  expect(evaluateTeamEligibility([a.id, b.id], policy, [me, owner], 110)).toMatchObject({
    canParticipateOfficially: false,
    canParticipateUnofficially: true,
  })
  expect(evaluateTeamEligibility([a.id, a.id], policy, [me, me], 110).canRegister).toBe(false)
  expect(
    evaluateTeamEligibility(
      [a.id, c.id],
      policy,
      [me, eligible({ ...c, status: 'pending' }, ctx, seen, 110)],
      110,
    ).canParticipateUnofficially,
  ).toBe(false)
})

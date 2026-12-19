import { phrase, type Danger, type Confirmation } from '@/types/control'
export const approve = (
  action: Danger,
  target: string,
  version: number,
  reason = '比赛数据复核',
): Confirmation => ({
  action,
  target,
  targetVersion: version,
  confirmationText: phrase(action, target),
  requestId: crypto.randomUUID(),
  reason,
})

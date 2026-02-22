export type PlanTier = 'free' | 'pro'

export interface StoredUserState {
  userId: string
  plan: PlanTier
  email: string
}

const STORAGE_KEY = 'jobshield-user-state'

function buildUserId(): string {
  return `usr_${Math.random().toString(36).slice(2, 10)}`
}

function defaultState(): StoredUserState {
  return {
    userId: buildUserId(),
    plan: 'free',
    email: '',
  }
}

export function loadOrCreateUserState(): StoredUserState {
  if (typeof window === 'undefined') {
    return {
      userId: 'guest-demo',
      plan: 'free',
      email: '',
    }
  }

  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    const state = defaultState()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    return state
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredUserState>
    const userId = typeof parsed.userId === 'string' && parsed.userId.trim() ? parsed.userId : buildUserId()
    const plan: PlanTier = parsed.plan === 'pro' ? 'pro' : 'free'
    const email = typeof parsed.email === 'string' ? parsed.email : ''
    const state = { userId, plan, email }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    return state
  } catch {
    const state = defaultState()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    return state
  }
}

export function saveUserState(nextState: StoredUserState): void {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState))
}

'use client'

import axios from 'axios'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CheckCircle2, CreditCard, Shield } from 'lucide-react'

import type { PlanTier } from '@/lib/subscription'
import { loadOrCreateUserState, saveUserState } from '@/lib/subscription'

interface BillingPlan {
  id: PlanTier
  name: string
  price_monthly_usd: number
  models: string[]
  features: string[]
  cta: string
}

interface BillingStatusResponse {
  user_id: string
  plan: PlanTier
  can_use_deep_model: boolean
  available_models: string[]
  invoices: Array<{
    transaction_id: string
    amount_usd: number
    created_at: string
  }>
}

interface CheckoutResponse {
  status: 'paid'
  user_id: string
  plan: PlanTier
  transaction_id: string
  amount_usd: number
  message: string
}

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000',
  timeout: 20000,
})

export default function UpgradePage() {
  const searchParams = useSearchParams()
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [plans, setPlans] = useState<BillingPlan[]>([])
  const [currentPlan, setCurrentPlan] = useState<PlanTier>('free')
  const [selectedPlan, setSelectedPlan] = useState<PlanTier>('pro')
  const [userId, setUserId] = useState('')
  const [email, setEmail] = useState('')
  const [cardholderName, setCardholderName] = useState('')
  const [cardNumber, setCardNumber] = useState('')
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<CheckoutResponse | null>(null)

  const proPlan = useMemo(() => plans.find((plan) => plan.id === 'pro') ?? null, [plans])
  const selectedPlanCard = useMemo(
    () => plans.find((plan) => plan.id === selectedPlan) ?? proPlan,
    [plans, selectedPlan, proPlan],
  )

  useEffect(() => {
    const stored = loadOrCreateUserState()
    const userFromUrl = searchParams.get('user')?.trim()
    const emailFromUrl = searchParams.get('email')?.trim()
    const nextUserId = userFromUrl || stored.userId
    const nextEmail = emailFromUrl || stored.email

    setUserId(nextUserId)
    setEmail(nextEmail)
    saveUserState({
      userId: nextUserId,
      plan: stored.plan,
      email: nextEmail,
    })

    const loadPageData = async () => {
      try {
        const [plansResponse, statusResponse] = await Promise.all([
          api.get<BillingPlan[]>('/billing/plans'),
          api.get<BillingStatusResponse>('/billing/status', {
            params: { user_id: nextUserId },
          }),
        ])

        const fetchedPlans = plansResponse.data
        setPlans(fetchedPlans)
        setCurrentPlan(statusResponse.data.plan)

        const paidPlans = fetchedPlans.filter((plan) => plan.price_monthly_usd > 0)
        if (statusResponse.data.plan === 'pro') {
          setSelectedPlan('pro')
        } else {
          setSelectedPlan(paidPlans[0]?.id ?? 'pro')
        }
      } catch {
        setError('Failed to load billing information. Make sure backend is running.')
      } finally {
        setIsLoading(false)
      }
    }

    void loadPageData()
  }, [searchParams])

  const handleCardInput = (value: string) => {
    const digitsOnly = value.replace(/\D/g, '').slice(0, 16)
    const grouped = digitsOnly.replace(/(.{4})/g, '$1 ').trim()
    setCardNumber(grouped)
  }

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!userId.trim()) {
      setError('Missing user id. Reload the page and try again.')
      return
    }
    if (!email.trim()) {
      setError('Email is required for billing.')
      return
    }
    if (!cardholderName.trim()) {
      setError('Cardholder name is required.')
      return
    }

    if (selectedPlan !== 'pro') {
      setError('Only Pro plan requires payment. Select Pro to continue.')
      return
    }

    const digits = cardNumber.replace(/\s+/g, '')
    if (digits.length < 12) {
      setError('Card number must contain at least 12 digits.')
      return
    }

    setError('')
    setIsSubmitting(true)

    try {
      const { data } = await api.post<CheckoutResponse>('/billing/checkout', {
        user_id: userId,
        email: email.trim(),
        plan: selectedPlan,
        cardholder_name: cardholderName.trim(),
        card_last4: digits.slice(-4),
      })

      setReceipt(data)
      setCurrentPlan('pro')
      saveUserState({
        userId,
        plan: 'pro',
        email: email.trim(),
      })
    } catch (checkoutError) {
      const detail =
        axios.isAxiosError<{ detail?: string }>(checkoutError) &&
        typeof checkoutError.response?.data?.detail === 'string'
          ? checkoutError.response.data.detail
          : 'Payment failed. Please try again.'
      setError(detail)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#f3f2ef] px-4 py-6 text-[#1d2226]">
      <div className="mx-auto w-full max-w-5xl">
        <div className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1 rounded-lg border border-[#ccd7e4] bg-white px-3 py-2 text-sm font-medium text-[#334155] transition hover:border-[#0a66c2] hover:text-[#0a66c2]"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to chat
            </Link>
            <Link
              href="/jobs"
              className="rounded-lg border border-[#ccd7e4] bg-white px-3 py-2 text-sm font-medium text-[#334155] transition hover:border-[#0a66c2] hover:text-[#0a66c2]"
            >
              Jobs page
            </Link>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section className="rounded-2xl border border-[#dce6f1] bg-white p-5 shadow-sm">
            <div className="mb-5 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-[#0a66c2]">Billing</p>
                <h1 className="text-2xl font-semibold">Upgrade to Recruiter Shield Pro</h1>
                <p className="mt-1 text-sm text-[#5f6b7a]">
                  Unlock deep model analysis and premium fraud-evidence workflows.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 rounded-full bg-[#f2f8ff] px-3 py-1 text-xs font-semibold text-[#0a66c2]">
                <Shield className="h-3.5 w-3.5" />
                LinkedIn theme
              </div>
            </div>

            {isLoading ? (
              <div className="rounded-xl border border-[#dce6f1] bg-[#f8fafc] px-4 py-3 text-sm text-[#5f6b7a]">
                Loading billing details...
              </div>
            ) : (
              <>
                <div className="mb-4 rounded-xl border border-[#dce6f1] bg-[#f8fbff] p-4">
                  <p className="text-sm font-semibold text-[#1d2226]">Compare Plans Before Payment</p>
                  <p className="mt-1 text-xs text-[#5f6b7a]">
                    Check each plan privileges to understand the differences before paying.
                  </p>

                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {plans.map((plan) => {
                      const isCurrent = currentPlan === plan.id
                      const isSelected = selectedPlan === plan.id

                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setSelectedPlan(plan.id)}
                          className={`rounded-xl border p-3 text-left transition ${
                            isSelected
                              ? 'border-[#0a66c2] bg-white shadow-sm'
                              : 'border-[#dce6f1] bg-white hover:border-[#9fc4ea]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-sm font-semibold text-[#1d2226]">{plan.name}</p>
                              <p className="text-xs text-[#5f6b7a]">
                                {plan.price_monthly_usd === 0 ? 'Free' : `$${plan.price_monthly_usd}/month`}
                              </p>
                            </div>
                            <div className="flex items-center gap-1">
                              {isCurrent && (
                                <span className="rounded-full bg-[#eef6ff] px-2 py-0.5 text-[10px] font-semibold text-[#0a66c2]">
                                  Current
                                </span>
                              )}
                              {isSelected && (
                                <span className="rounded-full bg-[#f3fcf6] px-2 py-0.5 text-[10px] font-semibold text-[#0b6a3f]">
                                  Selected
                                </span>
                              )}
                            </div>
                          </div>

                          <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-[#64748b]">
                            Privileges
                          </p>
                          <ul className="mt-1 space-y-1">
                            {plan.features.map((feature) => (
                              <li key={`${plan.id}-${feature}`} className="flex items-start gap-1.5 text-xs text-[#334155]">
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-[#0b6a3f]" />
                                <span>{feature}</span>
                              </li>
                            ))}
                          </ul>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {receipt ? (
                  <div className="rounded-xl border border-[#b9e4c9] bg-[#f3fcf6] p-4">
                    <div className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 text-[#0b6a3f]" />
                      <div>
                        <p className="text-sm font-semibold text-[#0b6a3f]">Payment successful</p>
                        <p className="mt-1 text-sm text-[#1f2937]">{receipt.message}</p>
                        <p className="mt-2 text-xs text-[#4b5563]">Transaction: {receipt.transaction_id}</p>
                        <p className="text-xs text-[#4b5563]">Amount: ${receipt.amount_usd}/month</p>
                      </div>
                    </div>
                    <Link
                      href="/"
                      className="mt-4 inline-flex items-center gap-1 rounded-lg bg-[#0a66c2] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#004182]"
                    >
                      Return to chat
                    </Link>
                  </div>
                ) : selectedPlan !== 'pro' ? (
                  <div className="rounded-xl border border-[#dce6f1] bg-white p-4">
                    <p className="text-sm font-semibold text-[#1d2226]">No payment required</p>
                    <p className="mt-1 text-xs text-[#5f6b7a]">
                      You selected the free Starter plan. Select the Pro card above to continue with upgrade payment.
                    </p>
                  </div>
                ) : (
                  <form onSubmit={handleCheckout} className="space-y-4">
                    <div className="rounded-xl border border-[#e3e8ef] bg-[#fbfdff] p-4">
                      <p className="text-sm font-semibold text-[#1d2226]">Account</p>
                      <p className="mt-1 text-xs text-[#5f6b7a]">User ID: {userId || 'loading...'}</p>
                      <p className="text-xs text-[#5f6b7a]">
                        Current plan:{' '}
                        <span className={currentPlan === 'pro' ? 'font-semibold text-[#0b6a3f]' : 'font-semibold text-[#0a66c2]'}>
                          {currentPlan === 'pro' ? 'Pro' : 'Starter'}
                        </span>
                      </p>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[#475569]">
                        Work email
                      </label>
                      <input
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        type="email"
                        required
                        className="w-full rounded-lg border border-[#cad5e2] bg-white px-3 py-2 text-sm outline-none ring-[#0a66c2] focus:ring-2"
                        placeholder="name@company.com"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[#475569]">
                        Cardholder name
                      </label>
                      <input
                        value={cardholderName}
                        onChange={(e) => setCardholderName(e.target.value)}
                        required
                        className="w-full rounded-lg border border-[#cad5e2] bg-white px-3 py-2 text-sm outline-none ring-[#0a66c2] focus:ring-2"
                        placeholder="Full name"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-[#475569]">
                        Card number
                      </label>
                      <div className="relative">
                        <CreditCard className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#94a3b8]" />
                        <input
                          value={cardNumber}
                          onChange={(e) => handleCardInput(e.target.value)}
                          required
                          className="w-full rounded-lg border border-[#cad5e2] bg-white py-2 pl-9 pr-3 text-sm outline-none ring-[#0a66c2] focus:ring-2"
                          placeholder="4242 4242 4242 4242"
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748b]">Demo checkout only. No real charge is processed.</p>
                    </div>

                    {error && (
                      <div className="rounded-lg border border-[#ffd4db] bg-[#fff2f5] px-3 py-2 text-xs text-[#a1172a]">
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting || !proPlan}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#0a66c2] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#004182] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isSubmitting
                        ? 'Processing...'
                        : `Pay $${selectedPlanCard?.price_monthly_usd ?? proPlan?.price_monthly_usd ?? 29}/month`}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>

          <aside className="space-y-4">
            <div className="rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold">What You Unlock</h2>
              <ul className="mt-3 space-y-2 text-sm text-[#334155]">
                {(selectedPlanCard?.features ?? [
                  'Deep neural fraud detector',
                  'Detailed model-grounded evidence',
                  'Priority fraud analysis queue',
                  'Export-ready risk summary',
                ]).map((feature) => (
                  <li key={feature} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 text-[#0b6a3f]" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold">Marketing Angle</h2>
              <p className="mt-2 text-xs leading-relaxed text-[#5f6b7a]">
                Position Pro as a brand-protection layer for recruiters. Message it as "faster quality hiring with
                fewer scam incidents" instead of "just another AI model".
              </p>
            </div>

            <div className="rounded-2xl border border-[#dce6f1] bg-[#f8fbff] p-4 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#0a66c2]">Selected pricing</p>
              <p className="mt-1 text-lg font-semibold">
                {selectedPlanCard?.price_monthly_usd === 0
                  ? 'Free'
                  : `$${selectedPlanCard?.price_monthly_usd ?? proPlan?.price_monthly_usd ?? 29}/month`}
              </p>
              <p className="mt-1 text-xs text-[#5f6b7a]">Starter remains free and Pro enables deep-model analysis.</p>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}

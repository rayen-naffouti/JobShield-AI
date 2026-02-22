'use client'

import axios from 'axios'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowRight,
  BriefcaseBusiness,
  Building2,
  Clock3,
  Crown,
  Loader2,
  Lock,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react'

import type { PlanTier } from '@/lib/subscription'
import { loadOrCreateUserState, saveUserState } from '@/lib/subscription'

type RiskLevel = 'low' | 'medium' | 'high'

interface AnalyzeResponse {
  risk_level: RiskLevel
  fraud_probability: number
  confidence: number
  threshold: number
  model_used: string
  summary: string
  weak_points: string[]
  good_signals: string[]
  recommended_checks: string[]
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

type OfferCheckStatus = 'idle' | 'loading' | 'done' | 'blocked' | 'error'

interface OfferCheckState {
  status: OfferCheckStatus
  analysis?: AnalyzeResponse
  message?: string
}

interface JobOffer {
  id: string
  title: string
  company: string
  location: string
  employmentType: string
  salary: string
  posted: string
  overview: string
  highlights: string[]
  fullText: string
}

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000',
  timeout: 20000,
})

const JOB_OFFERS: JobOffer[] = [
  {
    id: 'offer-01',
    title: 'Data Analyst - Fraud Prevention',
    company: 'NorthBridge Payments',
    location: 'Austin, TX (Hybrid)',
    employmentType: 'Full-time',
    salary: '$95k - $120k',
    posted: 'Posted 2 days ago',
    overview:
      'Join our fraud prevention squad to monitor transaction anomalies and improve trust signals in job and payment platforms.',
    highlights: [
      '3+ years with SQL and Python',
      'Work with risk ops and compliance teams',
      'Health insurance, 401(k), and annual bonus',
    ],
    fullText:
      'NorthBridge Payments is hiring a Data Analyst for Fraud Prevention in Austin, TX. This is a full-time hybrid role with a salary range between $95,000 and $120,000 plus benefits and bonus. Responsibilities include analyzing fraud patterns, building dashboards, partnering with compliance, and supporting investigations. Requirements include 3+ years experience in analytics, strong SQL and Python skills, and clear communication. Apply through our official careers page and complete two interview rounds with hiring managers before onboarding.',
  },
  {
    id: 'offer-02',
    title: 'Remote Customer Support Specialist',
    company: 'QuickStart Careers Hub',
    location: 'Remote',
    employmentType: 'Contract',
    salary: 'Up to $8,000/month guaranteed',
    posted: 'Posted today',
    overview:
      'Fast hiring process with immediate onboarding and high earnings claims for entry-level applicants.',
    highlights: [
      'No experience needed',
      'Immediate start and instant hire',
      'Contact recruiter on Telegram for setup',
    ],
    fullText:
      'QuickStart Careers Hub is urgently hiring remote support specialists. No experience needed and guaranteed income up to $8,000 per month. Instant hire today only. To secure your spot, contact our recruiter on Telegram and send a registration fee for training materials. You can start immediately after payment and verification. Limited time opportunity, act fast.',
  },
  {
    id: 'offer-03',
    title: 'Product Operations Associate',
    company: 'Verity Talent Systems',
    location: 'Chicago, IL (On-site)',
    employmentType: 'Full-time',
    salary: '$72k - $88k',
    posted: 'Posted 5 days ago',
    overview:
      'Support recruiting workflow quality, reporting, and process documentation across product and HR teams.',
    highlights: [
      'Own weekly operations dashboards',
      'Cross-functional collaboration with HR and product',
      'Structured hiring process with panel interview',
    ],
    fullText:
      'Verity Talent Systems is seeking a Product Operations Associate in Chicago, IL. Full-time position, salary range $72,000 to $88,000. Responsibilities include workflow QA, KPI reporting, recruiting operations support, and process documentation. Requirements: 2+ years in operations, spreadsheet expertise, and attention to detail. Benefits include health insurance, PTO, and professional development. Applications accepted only through the company website with scheduled interview stages.',
  },
  {
    id: 'offer-04',
    title: 'Administrative Assistant - Remote',
    company: 'Skyline Global Recruiters',
    location: 'Remote',
    employmentType: 'Part-time',
    salary: '$2,500/week',
    posted: 'Posted 1 day ago',
    overview:
      'Flexible assistant role with unusually high weekly pay and simplified screening requirements.',
    highlights: [
      'Very high weekly pay for entry-level role',
      'Asks for ID and bank details before interview',
      'Priority processing via personal email',
    ],
    fullText:
      'Skyline Global Recruiters is offering a part-time remote administrative assistant role with earnings of $2,500 per week. No formal interview is required. To receive equipment and payroll setup, send your passport details, bank account, and routing number immediately. Use skylineglobalrecruiters@gmail.com to complete onboarding and payment processing.',
  },
  {
    id: 'offer-05',
    title: 'Fraud Intelligence Engineer',
    company: 'Blue Harbor Security',
    location: 'Seattle, WA (Hybrid)',
    employmentType: 'Full-time',
    salary: '$128k - $155k',
    posted: 'Posted 3 days ago',
    overview:
      'Build fraud scoring services and improve model observability for trust and safety workflows.',
    highlights: [
      'Design model APIs and monitoring',
      'Collaborate with data science and backend teams',
      'Clear compensation and interview process',
    ],
    fullText:
      'Blue Harbor Security is hiring a Fraud Intelligence Engineer for a hybrid role in Seattle, WA. Compensation is $128,000 to $155,000 plus equity and full benefits. You will develop fraud scoring services, improve model monitoring, and collaborate with data science teams. Requirements: 4+ years in backend/data systems, Python, and cloud services. Hiring includes recruiter screen, technical interview, and final panel. Apply via official website careers section.',
  },
]

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function riskTone(risk: RiskLevel): { label: string; chipClass: string; buttonClass: string } {
  if (risk === 'high') {
    return {
      label: 'High fraud risk',
      chipClass: 'bg-[#ffe9ec] text-[#a1172a] ring-1 ring-[#ffd0d6]',
      buttonClass: 'bg-[#b42337] text-white hover:bg-[#971c2e]',
    }
  }
  if (risk === 'medium') {
    return {
      label: 'Needs review',
      chipClass: 'bg-[#fff4df] text-[#8a5a00] ring-1 ring-[#ffe2b3]',
      buttonClass: 'bg-[#e7a33e] text-[#3f2a00] hover:bg-[#d7922f]',
    }
  }
  return {
    label: 'Likely legitimate',
    chipClass: 'bg-[#e8f8ef] text-[#0b6a3f] ring-1 ring-[#c8edd8]',
    buttonClass: 'bg-[#0b6a3f] text-white hover:bg-[#095634]',
  }
}

export default function JobsPage() {
  const [userId, setUserId] = useState('guest-demo')
  const [email, setEmail] = useState('')
  const [planTier, setPlanTier] = useState<PlanTier>('free')
  const [isStatusLoading, setIsStatusLoading] = useState(true)
  const [statusError, setStatusError] = useState('')
  const [offerStates, setOfferStates] = useState<Record<string, OfferCheckState>>({})

  const canUseDeepModel = planTier === 'pro'
  const upgradeHref = useMemo(
    () => `/upgrade?user=${encodeURIComponent(userId)}&email=${encodeURIComponent(email)}`,
    [userId, email],
  )

  useEffect(() => {
    const stored = loadOrCreateUserState()
    setUserId(stored.userId)
    setEmail(stored.email)
    setPlanTier(stored.plan)

    const syncStatus = async () => {
      try {
        const { data } = await api.get<BillingStatusResponse>('/billing/status', {
          params: { user_id: stored.userId },
        })
        const nextPlan: PlanTier = data.plan === 'pro' ? 'pro' : 'free'
        setPlanTier(nextPlan)
        saveUserState({
          userId: stored.userId,
          plan: nextPlan,
          email: stored.email,
        })
        setStatusError('')
      } catch {
        setStatusError('Unable to sync billing status. Showing local plan data.')
      } finally {
        setIsStatusLoading(false)
      }
    }

    void syncStatus()
  }, [])

  const checkOffer = async (offer: JobOffer) => {
    if (!canUseDeepModel) {
      setOfferStates((prev) => ({
        ...prev,
        [offer.id]: {
          status: 'blocked',
          message: 'Deep model check is available only for Pro users.',
        },
      }))
      return
    }

    setOfferStates((prev) => ({
      ...prev,
      [offer.id]: { status: 'loading' },
    }))

    try {
      const { data } = await api.post<AnalyzeResponse>('/analyze', {
        text: offer.fullText,
        user_id: userId,
        model_choice: 'deep',
      })

      setOfferStates((prev) => ({
        ...prev,
        [offer.id]: {
          status: 'done',
          analysis: data,
        },
      }))
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined
      const detail =
        axios.isAxiosError<{ detail?: string }>(error) && typeof error.response?.data?.detail === 'string'
          ? error.response.data.detail
          : 'Check failed. Try again.'

      setOfferStates((prev) => ({
        ...prev,
        [offer.id]: {
          status: status === 402 ? 'blocked' : 'error',
          message:
            status === 402
              ? 'Your plan does not include deep model checks. Please upgrade.'
              : detail,
        },
      }))
    }
  }

  return (
    <div className="min-h-screen bg-[#f3f2ef] text-[#1d2226]">
      <header className="sticky top-0 z-30 border-b border-[#dce6f1] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0a66c2] text-white shadow-sm">
              <BriefcaseBusiness className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold md:text-lg">JobShield Jobs</h1>
              <p className="text-xs text-[#5f6b7a]">LinkedIn-style offers + deep model legitimacy check</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="rounded-lg border border-[#ccd7e4] bg-white px-3 py-2 text-xs font-semibold text-[#324255] transition hover:border-[#0a66c2] hover:text-[#0a66c2]"
            >
              Chat
            </Link>
            <Link
              href={upgradeHref}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0a66c2] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#004182]"
            >
              Upgrade
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-5">
        <div className="mb-4 rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Available Job Offers</p>
              <p className="mt-1 text-xs text-[#5f6b7a]">
                {isStatusLoading
                  ? 'Checking plan...'
                  : 'You will only see detailed fraud explanation after clicking Check on an offer.'}
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${
                planTier === 'pro'
                  ? 'bg-[#d8f3dc] text-[#057642] ring-1 ring-[#b7eac2]'
                  : 'bg-[#e8f3ff] text-[#0a66c2] ring-1 ring-[#c6e3ff]'
              }`}
            >
              {planTier === 'pro' ? <Crown className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {planTier === 'pro' ? 'Pro' : 'Starter'}
            </span>
          </div>

          {!canUseDeepModel && (
            <p className="mt-2 text-xs text-[#5f6b7a]">
              Starter users can browse offers only. Deep-model verification is locked.
              <Link href={upgradeHref} className="ml-1 font-semibold text-[#0a66c2] hover:text-[#004182]">
                Upgrade to Pro
              </Link>
              {' '}to enable checks.
            </p>
          )}

          {statusError && (
            <div className="mt-3 rounded-xl border border-[#ffe2b3] bg-[#fff8ec] p-3 text-xs text-[#805600]">
              {statusError}
            </div>
          )}
        </div>

        <div className="space-y-3">
          {JOB_OFFERS.map((offer) => {
            const state = offerStates[offer.id]
            const tone = state?.analysis ? riskTone(state.analysis.risk_level) : null
            const cardCheckDisabled = !canUseDeepModel || state?.status === 'loading'
            const cardCheckClass = !canUseDeepModel
              ? 'border border-[#ccd7e4] bg-[#f8fafc] text-[#6b7785]'
              : state?.status === 'done' && state.analysis
                ? riskTone(state.analysis.risk_level).buttonClass
                : 'bg-[#0a66c2] text-white hover:bg-[#004182]'
            const cardCheckLabel =
              state?.status === 'loading'
                ? 'Checking with DL model...'
                : state?.status === 'done' && state.analysis
                  ? riskTone(state.analysis.risk_level).label
                  : !canUseDeepModel
                    ? 'Pro only'
                    : state?.status === 'error'
                      ? 'Retry DL check'
                      : 'Check with DL model'

            return (
              <article key={offer.id} className="rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-[#1d2226]">{offer.title}</h2>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-[#4b5968]">
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="h-4 w-4" />
                        {offer.company}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-4 w-4" />
                        {offer.location}
                      </span>
                      <span>{offer.employmentType}</span>
                      <span className="font-semibold text-[#0a66c2]">{offer.salary}</span>
                    </div>
                    <p className="mt-2 text-xs text-[#5f6b7a]">{offer.posted}</p>
                    <p className="mt-2 text-sm text-[#334155]">{offer.overview}</p>
                  </div>

                  <div className="w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => void checkOffer(offer)}
                      disabled={cardCheckDisabled}
                      className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-75 sm:w-auto ${cardCheckClass}`}
                    >
                      {state?.status === 'loading' && <Loader2 className="h-4 w-4 animate-spin" />}
                      {state?.status === 'done' && state.analysis?.risk_level === 'low' && <ShieldCheck className="h-4 w-4" />}
                      {state?.status === 'done' && state.analysis?.risk_level === 'high' && <ShieldAlert className="h-4 w-4" />}
                      {state?.status === 'done' && state.analysis?.risk_level === 'medium' && <ShieldQuestion className="h-4 w-4" />}
                      {state?.status === 'blocked' && <Lock className="h-4 w-4" />}
                      {cardCheckLabel}
                    </button>
                  </div>
                </div>

                {state?.status === 'blocked' && (
                  <p className="mt-3 text-sm text-[#805600]">{state.message}</p>
                )}

                {state?.status === 'error' && (
                  <p className="mt-3 text-sm text-[#a1172a]">{state.message}</p>
                )}

                {state?.status === 'done' && state.analysis && (
                  <div className="mt-4 rounded-xl border border-[#e8edf3] bg-[#fbfdff] p-4">
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone?.chipClass ?? ''}`}>
                        {tone?.label}
                      </span>
                      <span className="text-xs text-[#5f6b7a]">Model: {state.analysis.model_used}</span>
                    </div>

                    <div className="grid gap-2 text-xs text-[#465364] md:grid-cols-4">
                      <div>
                        <p className="text-[#738195]">Fraud probability</p>
                        <p className="font-semibold text-[#1d2226]">{formatPercent(state.analysis.fraud_probability)}</p>
                      </div>
                      <div>
                        <p className="text-[#738195]">Confidence</p>
                        <p className="font-semibold text-[#1d2226]">{formatPercent(state.analysis.confidence)}</p>
                      </div>
                      <div>
                        <p className="text-[#738195]">Threshold</p>
                        <p className="font-semibold text-[#1d2226]">{formatPercent(state.analysis.threshold)}</p>
                      </div>
                      <div>
                        <p className="text-[#738195]">Decision</p>
                        <p className="font-semibold text-[#1d2226]">{tone?.label ?? 'Reviewed'}</p>
                      </div>
                    </div>

                    <p className="mt-3 text-sm text-[#334155]">{state.analysis.summary}</p>

                    {state.analysis.weak_points.length > 0 && (
                      <div className="mt-3">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#a1172a]">Red flags</p>
                        <ul className="space-y-1 text-sm text-[#334155]">
                          {state.analysis.weak_points.map((point) => (
                            <li key={point}>• {point}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {state.analysis.good_signals.length > 0 && (
                      <div className="mt-3">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#0b6a3f]">Legitimacy cues</p>
                        <ul className="space-y-1 text-sm text-[#334155]">
                          {state.analysis.good_signals.map((point) => (
                            <li key={point}>• {point}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {state.analysis.recommended_checks.length > 0 && (
                      <div className="mt-3">
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#0a66c2]">What to verify</p>
                        <ul className="space-y-1 text-sm text-[#334155]">
                          {state.analysis.recommended_checks.map((check) => (
                            <li key={check}>• {check}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="mt-4 border-t border-[#e3e8ef] pt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[#64748b]">Job details</p>
                      <p className="mt-2 text-sm text-[#334155]">{offer.overview}</p>
                      <ul className="mt-2 space-y-1 text-sm text-[#334155]">
                        {offer.highlights.map((highlight) => (
                          <li key={`${offer.id}-${highlight}`}>• {highlight}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </article>
            )
          })}
        </div>
      </main>
    </div>
  )
}

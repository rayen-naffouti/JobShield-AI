'use client'

import axios from 'axios'
import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, ArrowRight, Crown, Lock, Send, Shield, Sparkles } from 'lucide-react'

import type { PlanTier } from '@/lib/subscription'
import { loadOrCreateUserState, saveUserState } from '@/lib/subscription'

type RiskLevel = 'low' | 'medium' | 'high'
type ModelChoice = 'xgboost' | 'deep'

interface ApiSignal {
  title: string
  detail: string
  severity: string
}

interface ApiModelEvidence {
  token: string
  impact: number
  direction: 'risk' | 'legit'
  detail: string
}

interface ApiLimeEvidence {
  token: string
  weight: number
  direction: 'risk' | 'legit'
}

interface AnalyzeResponse {
  prediction: number
  label: string
  risk_level: RiskLevel
  fraud_probability: number
  threshold: number
  confidence: number
  model_used: string
  sentiment_score: number
  summary: string
  assistant_message: string
  weak_points: string[]
  good_signals: string[]
  red_flags: ApiSignal[]
  positive_signals: ApiSignal[]
  model_risk_evidence: ApiModelEvidence[]
  model_legit_evidence: ApiModelEvidence[]
  lime_evidence: ApiLimeEvidence[]
  recommended_checks: string[]
  plan_tier: PlanTier
  available_models: string[]
  upgrade_required: boolean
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

interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  riskLevel?: RiskLevel
  timestamp: number
  analysis?: AnalyzeResponse
  upgradeCta?: boolean
}

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000',
  timeout: 20000,
})

type MessageIntent = 'greeting' | 'verify' | 'chat'

const GREETING_WORDS = new Set([
  'hi',
  'hello',
  'hey',
  'yo',
  'hola',
  'bonjour',
  'salut',
  'good morning',
  'good afternoon',
  'good evening',
])

const VERIFY_HINTS = [
  'verify',
  'check this',
  'analyze',
  'analyse',
  'is this fraud',
  'is this fake',
  'is this legit',
  'real or fake',
  'job offer',
  'scam',
  'fraud',
]

const JOB_TEXT_HINTS = [
  'salary',
  'responsibilities',
  'requirements',
  'benefits',
  'interview',
  'apply',
  'recruiter',
  'company',
  'position',
  'remote',
  'full-time',
  'part-time',
  'experience',
]

const MARKETING_IDEAS = [
  {
    title: 'LinkedIn Trust Badge',
    detail: 'Offer a "Scam-Checked" badge recruiters can embed in job posts and landing pages.',
  },
  {
    title: 'Referral Credits',
    detail: 'Give each paid user one free month for every company they refer that activates Pro.',
  },
  {
    title: 'Team Seats',
    detail: 'Sell HR team bundles with shared history, analyst notes, and monthly risk reports.',
  },
  {
    title: 'ATS Integrations',
    detail: 'Integrate with Greenhouse/Lever so fraud screening happens before publishing listings.',
  },
]

function detectIntent(input: string): MessageIntent {
  const text = input.trim().toLowerCase()
  if (!text) return 'chat'

  if (GREETING_WORDS.has(text)) return 'greeting'

  if (text.startsWith('/verify')) return 'verify'
  if (VERIFY_HINTS.some((hint) => text.includes(hint))) return 'verify'

  const wordCount = text.split(/\s+/).filter(Boolean).length
  const hintCount = JOB_TEXT_HINTS.filter((hint) => text.includes(hint)).length
  const looksLikeJobDescription = wordCount >= 30 && hintCount >= 2
  if (looksLikeJobDescription) return 'verify'

  return 'chat'
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function riskLabel(risk: RiskLevel): string {
  if (risk === 'high') return 'Fraudulent'
  if (risk === 'medium') return 'Needs review'
  return 'Likely legitimate'
}

function normalizeModels(input: string[]): ModelChoice[] {
  const models = input.filter((model): model is ModelChoice => model === 'xgboost' || model === 'deep')
  return models.length > 0 ? models : ['xgboost']
}

export default function FraudDetector() {
  const [messages, setMessages] = useState<Message[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      content:
        "Paste a job offer and I will score fraud risk. Starter plan uses XGBoost, while Pro unlocks the deep model for richer evidence.",
      timestamp: Date.now(),
    },
  ])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [isStatusLoading, setIsStatusLoading] = useState(true)
  const [userId, setUserId] = useState('guest-demo')
  const [email, setEmail] = useState('')
  const [planTier, setPlanTier] = useState<PlanTier>('free')
  const [availableModels, setAvailableModels] = useState<ModelChoice[]>(['xgboost'])
  const [selectedModel, setSelectedModel] = useState<ModelChoice>('xgboost')

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const canUseDeepModel = planTier === 'pro' && availableModels.includes('deep')
  const upgradeHref = useMemo(
    () => `/upgrade?user=${encodeURIComponent(userId)}&email=${encodeURIComponent(email)}`,
    [userId, email],
  )

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  useEffect(() => {
    const stored = loadOrCreateUserState()
    setUserId(stored.userId)
    setPlanTier(stored.plan)
    setEmail(stored.email)

    const syncStatus = async () => {
      try {
        const { data } = await api.get<BillingStatusResponse>('/billing/status', {
          params: { user_id: stored.userId },
        })
        const models = normalizeModels(data.available_models)
        const nextPlan: PlanTier = data.plan === 'pro' ? 'pro' : 'free'
        setPlanTier(nextPlan)
        setAvailableModels(models)
        setSelectedModel((prev) => (nextPlan === 'pro' && prev === 'deep' ? 'deep' : models[0]))
        saveUserState({
          userId: stored.userId,
          plan: nextPlan,
          email: stored.email,
        })
      } catch {
        setAvailableModels(stored.plan === 'pro' ? ['xgboost', 'deep'] : ['xgboost'])
        setSelectedModel(stored.plan === 'pro' ? 'deep' : 'xgboost')
      } finally {
        setIsStatusLoading(false)
      }
    }

    void syncStatus()
  }, [])

  useEffect(() => {
    const handleFocus = () => {
      if (!userId) return
      void (async () => {
        try {
          const { data } = await api.get<BillingStatusResponse>('/billing/status', {
            params: { user_id: userId },
          })
          const nextPlan: PlanTier = data.plan === 'pro' ? 'pro' : 'free'
          const models = normalizeModels(data.available_models)
          setPlanTier(nextPlan)
          setAvailableModels(models)
          setSelectedModel((prev) => {
            if (prev === 'deep' && !models.includes('deep')) return 'xgboost'
            return prev
          })
          saveUserState({ userId, plan: nextPlan, email })
        } catch {
          // Keep local state if API status check fails.
        }
      })()
    }

    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [userId, email])

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = input.trim()
    if (!text) return

    const userMessage: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    }

    setMessages((prev) => [...prev, userMessage])
    setInput('')

    const intent = detectIntent(text)
    if (intent !== 'verify') {
      const content =
        intent === 'greeting'
          ? "Hello. To run fraud analysis, say: 'verify this offer' and paste the full job description."
          : "I can chat, but I run fraud detection only when you ask to verify a job offer. Try: 'verify this offer: ...'"

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-assistant-chat`,
          role: 'assistant',
          content,
          timestamp: Date.now(),
        },
      ])
      inputRef.current?.focus()
      return
    }

    if (selectedModel === 'deep' && !canUseDeepModel) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-upgrade-required`,
          role: 'assistant',
          content:
            'Deep model access is part of Recruiter Shield Pro. Upgrade to unlock it, or switch back to XGBoost in the model selector.',
          timestamp: Date.now(),
          upgradeCta: true,
        },
      ])
      inputRef.current?.focus()
      return
    }

    setIsLoading(true)

    try {
      const { data } = await api.post<AnalyzeResponse>('/analyze', {
        text,
        user_id: userId,
        model_choice: selectedModel,
      })

      const nextPlan: PlanTier = data.plan_tier === 'pro' ? 'pro' : 'free'
      const models = normalizeModels(data.available_models)
      setPlanTier(nextPlan)
      setAvailableModels(models)
      setSelectedModel((prev) => {
        if (prev === 'deep' && !models.includes('deep')) return 'xgboost'
        return prev
      })
      saveUserState({ userId, plan: nextPlan, email })

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-assistant`,
          role: 'assistant',
          content: data.assistant_message,
          riskLevel: data.risk_level,
          analysis: data,
          timestamp: Date.now(),
        },
      ])
    } catch (error) {
      const status = axios.isAxiosError(error) ? error.response?.status : undefined
      const detail =
        axios.isAxiosError<{ detail?: string }>(error) && typeof error.response?.data?.detail === 'string'
          ? error.response.data.detail
          : ''

      if (status === 402) {
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-upgrade-block`,
            role: 'assistant',
            content:
              detail ||
              'Deep model access is restricted to Pro users. Upgrade your account to enable premium analysis.',
            timestamp: Date.now(),
            riskLevel: 'medium',
            upgradeCta: true,
          },
        ])
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}-error`,
            role: 'assistant',
            content:
              "Analysis failed. I couldn't reach the backend analyzer. Make sure FastAPI is running and try again.",
            riskLevel: 'medium',
            timestamp: Date.now(),
          },
        ])
      }
    } finally {
      setIsLoading(false)
      inputRef.current?.focus()
    }
  }

  const getRiskColor = (risk?: RiskLevel) => {
    if (risk === 'high') return 'border-l-4 border-l-[#d11124]'
    if (risk === 'medium') return 'border-l-4 border-l-[#e7a33e]'
    if (risk === 'low') return 'border-l-4 border-l-[#057642]'
    return ''
  }

  const getRiskIcon = (risk?: RiskLevel) => {
    if (risk === 'high') return <AlertTriangle className="h-4 w-4 text-[#d11124]" />
    if (risk === 'medium') return <AlertCircle className="h-4 w-4 text-[#b26f00]" />
    if (risk === 'low') return <Shield className="h-4 w-4 text-[#057642]" />
    return null
  }

  return (
    <div className="min-h-screen bg-[#f3f2ef] text-[#1d2226]">
      <header className="sticky top-0 z-30 border-b border-[#dce6f1] bg-white/95 backdrop-blur">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0a66c2] text-white shadow-sm">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold md:text-lg">JobShield AI</h1>
              <p className="text-xs text-[#5f6b7a]">LinkedIn-ready job fraud detection assistant</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/jobs"
              className="rounded-lg border border-[#ccd7e4] bg-white px-3 py-2 text-xs font-semibold text-[#324255] transition hover:border-[#0a66c2] hover:text-[#0a66c2]"
            >
              Jobs
            </Link>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                planTier === 'pro'
                  ? 'bg-[#d8f3dc] text-[#057642] ring-1 ring-[#b7eac2]'
                  : 'bg-[#e8f3ff] text-[#0a66c2] ring-1 ring-[#c6e3ff]'
              }`}
            >
              {planTier === 'pro' ? <Crown className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {planTier === 'pro' ? 'Pro' : 'Starter'}
            </span>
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

      <main className="mx-auto grid w-full max-w-6xl gap-4 px-4 py-5 lg:h-[calc(100vh-84px)] lg:min-h-0 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)] lg:overflow-hidden">
        <section className="rounded-2xl border border-[#dce6f1] bg-white shadow-sm lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#e8edf3] px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-[#1d2226]">Fraud Analysis Chat</p>
              <p className="text-xs text-[#5f6b7a]">
                {isStatusLoading
                  ? 'Checking subscription status...'
                  : `Account: ${userId} | Active model: ${selectedModel === 'deep' ? 'Deep' : 'XGBoost'}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="model" className="text-xs font-medium text-[#5f6b7a]">
                Model
              </label>
              <select
                id="model"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value as ModelChoice)}
                className="rounded-lg border border-[#cad5e2] bg-white px-2.5 py-2 text-sm text-[#1d2226] outline-none ring-[#0a66c2] focus:ring-2"
              >
                <option value="xgboost">XGBoost (Starter)</option>
                <option value="deep" disabled={!canUseDeepModel}>
                  Deep Model (Pro)
                </option>
              </select>
            </div>
          </div>

          <div className="space-y-4 bg-[#f8fafc] px-4 py-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex animate-in fade-in slide-in-from-bottom-2 duration-300 ${
                  message.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                <div
                  className={`max-w-[92%] rounded-2xl px-4 py-3 md:max-w-[88%] ${
                    message.role === 'user'
                      ? 'bg-[#0a66c2] text-white'
                      : `border border-[#e3e8ef] bg-white text-[#1d2226] shadow-sm ${getRiskColor(message.riskLevel)}`
                  }`}
                >
                  {message.role === 'assistant' && message.riskLevel && (
                    <div className="mb-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold ${
                          message.riskLevel === 'high'
                            ? 'bg-[#ffe9ec] text-[#a1172a]'
                            : message.riskLevel === 'medium'
                              ? 'bg-[#fff4df] text-[#8a5a00]'
                              : 'bg-[#e8f8ef] text-[#0b6a3f]'
                        }`}
                      >
                        {getRiskIcon(message.riskLevel)}
                        {riskLabel(message.riskLevel)}
                      </span>
                    </div>
                  )}

                  <p className="whitespace-pre-wrap text-sm leading-relaxed md:text-[15px]">{message.content}</p>

                  {message.upgradeCta && (
                    <Link
                      href={upgradeHref}
                      className="mt-3 inline-flex items-center gap-1 rounded-lg bg-[#0a66c2] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#004182]"
                    >
                      Unlock Pro
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  )}

                {message.analysis && (
                  <div className="mt-4 space-y-3 rounded-xl border border-[#e3e8ef] bg-[#fbfdff] p-3">
                      <div className="grid gap-2 text-xs text-[#465364] md:grid-cols-4">
                        <div>
                          <p className="text-[#738195]">Fraud probability</p>
                          <p className="font-semibold text-[#1d2226]">
                            {formatPercent(message.analysis.fraud_probability)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[#738195]">Confidence</p>
                          <p className="font-semibold text-[#1d2226]">{formatPercent(message.analysis.confidence)}</p>
                        </div>
                        <div>
                          <p className="text-[#738195]">Threshold</p>
                          <p className="font-semibold text-[#1d2226]">{formatPercent(message.analysis.threshold)}</p>
                        </div>
                        <div>
                          <p className="text-[#738195]">Model</p>
                          <p className="font-semibold text-[#1d2226]">{message.analysis.model_used}</p>
                        </div>
                      </div>

                    {message.analysis.weak_points.length > 0 && (
                      <div>
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#a1172a]">Weak points</p>
                        {planTier !== 'pro' && message.analysis.model_used.toLowerCase().includes('xgboost') ? (
                          <div className="relative overflow-hidden rounded-lg border border-[#dce6f1] bg-white p-2">
                            <ul className="space-y-1 text-sm text-[#273446] blur-[2.5px] select-none">
                              {message.analysis.weak_points.map((point) => (
                                <li key={point}>• {point}</li>
                              ))}
                            </ul>
                            <div className="absolute inset-0 flex items-center justify-center bg-white/70">
                              <div className="rounded-lg border border-[#dce6f1] bg-white px-3 py-2 text-center shadow-sm">
                                <p className="text-[11px] font-semibold text-[#1d2226]">
                                  Upgrade to Pro to view weak points
                                </p>
                                <Link
                                  href={upgradeHref}
                                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0a66c2] hover:text-[#004182]"
                                >
                                  Unlock details
                                  <ArrowRight className="h-3 w-3" />
                                </Link>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <ul className="space-y-1 text-sm text-[#273446]">
                            {message.analysis.weak_points.map((point) => (
                              <li key={point}>• {point}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                      {message.analysis.good_signals.length > 0 && (
                        <div>
                          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#0b6a3f]">
                            Good signals
                          </p>
                          <ul className="space-y-1 text-sm text-[#273446]">
                            {message.analysis.good_signals.map((point) => (
                              <li key={point}>• {point}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                    {message.analysis.recommended_checks.length > 0 && (
                      <div>
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#0a66c2]">
                          Verification checklist
                        </p>
                        {planTier !== 'pro' && message.analysis.model_used.toLowerCase().includes('xgboost') ? (
                          <div className="relative overflow-hidden rounded-lg border border-[#dce6f1] bg-white p-2">
                            <ul className="space-y-1 text-sm text-[#273446] blur-[2.5px] select-none">
                              {message.analysis.recommended_checks.map((check) => (
                                <li key={check}>• {check}</li>
                              ))}
                            </ul>
                            <div className="absolute inset-0 flex items-center justify-center bg-white/70">
                              <div className="rounded-lg border border-[#dce6f1] bg-white px-3 py-2 text-center shadow-sm">
                                <p className="text-[11px] font-semibold text-[#1d2226]">
                                  Upgrade to Pro to view what to verify next
                                </p>
                                <Link
                                  href={upgradeHref}
                                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#0a66c2] hover:text-[#004182]"
                                >
                                  Unlock details
                                  <ArrowRight className="h-3 w-3" />
                                </Link>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <ul className="space-y-1 text-sm text-[#273446]">
                            {message.analysis.recommended_checks.map((check) => (
                              <li key={check}>• {check}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {isLoading && (
              <div className="flex justify-start">
                <div className="rounded-xl border border-[#d7e0eb] bg-white px-4 py-2 text-xs text-[#465364] shadow-sm">
                  Analyzing with {selectedModel === 'deep' ? 'deep model' : 'XGBoost'}...
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <div className="border-t border-[#e8edf3] bg-white px-4 py-4 lg:shrink-0">
            <form onSubmit={handleSendMessage} className="flex items-end gap-2">
              <div className="flex-1 rounded-xl border border-[#cad5e2] bg-white px-3 py-2 focus-within:ring-2 focus-within:ring-[#0a66c2]/30">
                <textarea
                  ref={inputRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.ctrlKey) {
                      handleSendMessage(e as unknown as React.FormEvent)
                    }
                  }}
                  placeholder="Paste full job offer text, recruiter contacts, salary claims, and hiring steps..."
                  className="h-16 w-full resize-none bg-transparent text-sm text-[#1d2226] placeholder-[#7b8794] outline-none md:h-20"
                  disabled={isLoading}
                />
              </div>
              <button
                type="submit"
                disabled={!input.trim() || isLoading}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-[#0a66c2] px-4 text-sm font-semibold text-white transition hover:bg-[#004182] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                Analyze
              </button>
            </form>
            <p className="mt-2 text-xs text-[#738195]">
              Tip: include payment requests, personal data requests, and off-platform messaging details for better detection.
            </p>
          </div>
        </section>

        <aside className="space-y-4 lg:min-h-0 lg:overflow-y-auto">
          <div className="rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#0a66c2]" />
              <h2 className="text-sm font-semibold">Plan Positioning</h2>
            </div>
            <div className="space-y-3 text-sm text-[#273446]">
              <div className="rounded-lg border border-[#dbe8f6] bg-[#f5faff] p-3">
                <p className="font-semibold text-[#0a66c2]">Starter (Free)</p>
                <p className="mt-1 text-xs">XGBoost screening for fast baseline fraud checks.</p>
              </div>
              <div className="rounded-lg border border-[#daf1e2] bg-[#f3fcf6] p-3">
                <p className="font-semibold text-[#0b6a3f]">Recruiter Shield Pro ($29/mo)</p>
                <p className="mt-1 text-xs">Deep model, richer evidence, and premium analysis workflows.</p>
              </div>
              <Link
                href={upgradeHref}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#0a66c2] hover:text-[#004182]"
              >
                Go to payment page
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          <div className="rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
            <h2 className="mb-3 text-sm font-semibold">Marketing Growth Ideas</h2>
            <ul className="space-y-3">
              {MARKETING_IDEAS.map((idea) => (
                <li key={idea.title} className="rounded-lg border border-[#e8edf3] bg-[#fbfdff] p-3">
                  <p className="text-sm font-semibold text-[#1d2226]">{idea.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-[#5f6b7a]">{idea.detail}</p>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-[#dce6f1] bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-sm font-semibold">Conversion Copy</h2>
            <p className="text-xs leading-relaxed text-[#5f6b7a]">
              "Catch fake jobs before your brand gets hit. Upgrade to Pro for deep model detection and shareable trust
              proof in every posting."
            </p>
          </div>
        </aside>
      </main>
    </div>
  )
}

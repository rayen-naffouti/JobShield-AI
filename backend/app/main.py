from __future__ import annotations

import os
import sys
import types
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.analyzer import FraudAnalyzer, ModelPreference
from app.preprocess import build_text_sent_frame, preprocess_series, preprocess_text

MODEL_ENV = "MODEL_PATH"
DEFAULT_MODEL_PATH = os.path.join(
    os.path.dirname(os.path.dirname(__file__)), "..", "fraud_job_xgb_pipeline.pkl"
)
DEFAULT_USER_ID = "guest-demo"

PlanTier = Literal["free", "pro"]
ModelChoice = Literal["auto", "xgboost", "deep"]

app = FastAPI(title="Job Fraud Detection API", version="2.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@dataclass
class InvoiceRecord:
    transaction_id: str
    amount_usd: int
    created_at: str


@dataclass
class SubscriptionState:
    plan: PlanTier = "free"
    email: str | None = None
    invoices: list[InvoiceRecord] = field(default_factory=list)


PLAN_CATALOG: dict[PlanTier, dict[str, Any]] = {
    "free": {
        "name": "Starter",
        "price_monthly_usd": 0,
        "models": ["xgboost"],
        "features": [
            "XGBoost fraud detector",
            "Core red-flag explanations",
            "Basic chat usage",
        ],
        "cta": "Keep free plan",
    },
    "pro": {
        "name": "Recruiter Shield Pro",
        "price_monthly_usd": 29,
        "models": ["xgboost", "deep"],
        "features": [
            "Deep neural fraud detector",
            "Detailed model-grounded evidence",
            "Priority fraud analysis queue",
            "Export-ready risk summary",
        ],
        "cta": "Upgrade to Pro",
    },
}

SUBSCRIPTIONS: dict[str, SubscriptionState] = {}


class PredictRequest(BaseModel):
    text: str = Field(..., min_length=1, description="Input text to classify")
    user_id: str = Field(default=DEFAULT_USER_ID, min_length=1, description="Frontend user id")
    model_choice: ModelChoice = Field(default="auto")


class PredictResponse(BaseModel):
    prediction: int
    label: str
    fraud_probability: float
    threshold: float
    model_used: str
    plan_tier: PlanTier


class SignalItem(BaseModel):
    title: str
    detail: str
    severity: str


class ModelEvidenceItem(BaseModel):
    token: str
    impact: float
    direction: Literal["risk", "legit"]
    detail: str


class LimeEvidenceItem(BaseModel):
    token: str
    weight: float
    direction: Literal["risk", "legit"]


class AnalyzeResponse(BaseModel):
    prediction: int
    label: str
    risk_level: Literal["low", "medium", "high"]
    fraud_probability: float
    threshold: float
    confidence: float
    model_used: str
    sentiment_score: float
    summary: str
    assistant_message: str
    weak_points: list[str]
    good_signals: list[str]
    red_flags: list[SignalItem]
    positive_signals: list[SignalItem]
    model_risk_evidence: list[ModelEvidenceItem]
    model_legit_evidence: list[ModelEvidenceItem]
    lime_evidence: list[LimeEvidenceItem]
    recommended_checks: list[str]
    plan_tier: PlanTier
    available_models: list[str]
    upgrade_required: bool = False


class BillingPlan(BaseModel):
    id: PlanTier
    name: str
    price_monthly_usd: int
    models: list[str]
    features: list[str]
    cta: str


class InvoiceItem(BaseModel):
    transaction_id: str
    amount_usd: int
    created_at: str


class BillingStatusResponse(BaseModel):
    user_id: str
    plan: PlanTier
    can_use_deep_model: bool
    available_models: list[str]
    invoices: list[InvoiceItem]


class CheckoutRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    email: str = Field(..., min_length=5)
    plan: Literal["pro"] = "pro"
    cardholder_name: str = Field(..., min_length=2)
    card_last4: str = Field(..., min_length=4, max_length=4)


class CheckoutResponse(BaseModel):
    status: Literal["paid"]
    user_id: str
    plan: PlanTier
    transaction_id: str
    amount_usd: int
    message: str


class DowngradeRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


analyzer: FraudAnalyzer | None = None


def get_model_path() -> str:
    return os.getenv(MODEL_ENV, DEFAULT_MODEL_PATH)


def _normalize_user_id(user_id: str | None) -> str:
    candidate = (user_id or "").strip()
    return candidate or DEFAULT_USER_ID


def _get_subscription(user_id: str) -> SubscriptionState:
    subscription = SUBSCRIPTIONS.get(user_id)
    if subscription is None:
        subscription = SubscriptionState()
        SUBSCRIPTIONS[user_id] = subscription
    return subscription


def _available_models(plan: PlanTier) -> list[str]:
    models = PLAN_CATALOG[plan]["models"]
    return [str(model) for model in models]


def _resolve_model_preference(plan: PlanTier, model_choice: ModelChoice) -> ModelPreference:
    if model_choice == "deep" and plan != "pro":
        raise HTTPException(
            status_code=402,
            detail="Deep model is only available on Pro. Upgrade your plan to continue.",
        )
    if model_choice == "auto":
        return "deep" if plan == "pro" else "xgboost"
    return model_choice


def _patch_legacy_pickle_symbols() -> None:
    # Support models saved from notebooks where functions lived in __mp_main__ or __main__.
    for mod_name in ("__mp_main__", "__main__"):
        module = sys.modules.get(mod_name)
        if module is None:
            module = types.ModuleType(mod_name)
            sys.modules[mod_name] = module
        setattr(module, "preprocess_series", preprocess_series)
        setattr(module, "preprocess_text", preprocess_text)
        setattr(module, "build_text_sent_frame", build_text_sent_frame)


# Patch at import time so uvicorn reload/subprocess can deserialize safely.
_patch_legacy_pickle_symbols()


@app.on_event("startup")
def load_services() -> None:
    global analyzer
    _patch_legacy_pickle_symbols()
    try:
        analyzer = FraudAnalyzer()
        analyzer.load()
    except Exception as exc:  # pragma: no cover - startup failure is fatal
        raise RuntimeError(f"Failed to initialize analyzer: {exc}") from exc


@app.get("/health")
def health() -> dict[str, Any]:
    model_path = get_model_path()
    deep_ready = bool(analyzer and analyzer.state.deep_model is not None)
    fallback_ready = bool(analyzer and analyzer.state.fallback_model is not None)
    return {
        "status": "ok",
        "fallback_model_path": model_path,
        "deep_model_ready": deep_ready,
        "fallback_model_ready": fallback_ready,
        "plan_catalog": PLAN_CATALOG,
    }


@app.options("/{path:path}")
def preflight_handler(path: str) -> Response:
    return Response(status_code=204)


@app.get("/billing/plans", response_model=list[BillingPlan])
def billing_plans() -> list[BillingPlan]:
    plans: list[BillingPlan] = []
    for plan_id, payload in PLAN_CATALOG.items():
        plans.append(
            BillingPlan(
                id=plan_id,
                name=payload["name"],
                price_monthly_usd=int(payload["price_monthly_usd"]),
                models=[str(item) for item in payload["models"]],
                features=[str(item) for item in payload["features"]],
                cta=str(payload["cta"]),
            )
        )
    return plans


@app.get("/billing/status", response_model=BillingStatusResponse)
def billing_status(user_id: str = DEFAULT_USER_ID) -> BillingStatusResponse:
    normalized_user_id = _normalize_user_id(user_id)
    subscription = _get_subscription(normalized_user_id)
    return BillingStatusResponse(
        user_id=normalized_user_id,
        plan=subscription.plan,
        can_use_deep_model=subscription.plan == "pro",
        available_models=_available_models(subscription.plan),
        invoices=[
            InvoiceItem(
                transaction_id=item.transaction_id,
                amount_usd=item.amount_usd,
                created_at=item.created_at,
            )
            for item in subscription.invoices
        ],
    )


@app.post("/billing/checkout", response_model=CheckoutResponse)
def billing_checkout(payload: CheckoutRequest) -> CheckoutResponse:
    if payload.plan != "pro":
        raise HTTPException(status_code=400, detail="Only the Pro plan is available for checkout.")

    normalized_user_id = _normalize_user_id(payload.user_id)
    subscription = _get_subscription(normalized_user_id)
    amount = int(PLAN_CATALOG["pro"]["price_monthly_usd"])
    transaction_id = f"pay_{uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    subscription.plan = "pro"
    subscription.email = payload.email.strip()
    subscription.invoices.insert(
        0,
        InvoiceRecord(
            transaction_id=transaction_id,
            amount_usd=amount,
            created_at=created_at,
        ),
    )

    return CheckoutResponse(
        status="paid",
        user_id=normalized_user_id,
        plan="pro",
        transaction_id=transaction_id,
        amount_usd=amount,
        message="Payment accepted. Pro access is now active for deep model inference.",
    )


@app.post("/billing/downgrade", response_model=BillingStatusResponse)
def billing_downgrade(payload: DowngradeRequest) -> BillingStatusResponse:
    normalized_user_id = _normalize_user_id(payload.user_id)
    subscription = _get_subscription(normalized_user_id)
    subscription.plan = "free"
    return billing_status(normalized_user_id)


@app.post("/predict", response_model=PredictResponse)
def predict(payload: PredictRequest) -> PredictResponse:
    if analyzer is None:
        raise HTTPException(status_code=500, detail="Analyzer not initialized")

    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text cannot be empty")

    user_id = _normalize_user_id(payload.user_id)
    subscription = _get_subscription(user_id)
    model_preference = _resolve_model_preference(subscription.plan, payload.model_choice)

    try:
        result = analyzer.analyze(text, model_preference=model_preference)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Prediction failed: {exc}") from exc

    return PredictResponse(
        prediction=result["prediction"],
        label=result["label"],
        fraud_probability=result["fraud_probability"],
        threshold=result["threshold"],
        model_used=result["model_used"],
        plan_tier=subscription.plan,
    )


@app.post("/analyze", response_model=AnalyzeResponse)
def analyze(payload: PredictRequest) -> AnalyzeResponse:
    if analyzer is None:
        raise HTTPException(status_code=500, detail="Analyzer not initialized")

    text = payload.text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text cannot be empty")

    user_id = _normalize_user_id(payload.user_id)
    subscription = _get_subscription(user_id)
    model_preference = _resolve_model_preference(subscription.plan, payload.model_choice)

    try:
        result = analyzer.analyze(text, model_preference=model_preference)
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Analysis failed: {exc}") from exc

    result["plan_tier"] = subscription.plan
    result["available_models"] = _available_models(subscription.plan)
    result["upgrade_required"] = False
    return AnalyzeResponse(**result)


@app.post("/chat", response_model=AnalyzeResponse)
def chat(payload: PredictRequest) -> AnalyzeResponse:
    # Alias for frontend chatbot flow.
    return analyze(payload)


# Run with:
# uvicorn app.main:app --reload

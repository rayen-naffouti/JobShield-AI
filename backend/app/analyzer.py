from __future__ import annotations

import os
import re
import sys
import types
from dataclasses import dataclass
from typing import Any, Literal

import joblib
import numpy as np

from app.preprocess import (
    build_text_sent_frame,
    compute_sentiment_score,
    preprocess_series,
    preprocess_text,
)

ModelPreference = Literal["auto", "deep", "xgboost"]

DEEP_MODEL_ENV = "DEEP_MODEL_PATH"
TOKENIZER_ENV = "TOKENIZER_PATH"
DL_METADATA_ENV = "DL_METADATA_PATH"
SENTIMENT_SCALER_ENV = "SENTIMENT_SCALER_PATH"
FALLBACK_MODEL_ENV = "MODEL_PATH"
XGB_METADATA_ENV = "XGB_METADATA_PATH"

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

DEFAULT_DEEP_MODEL_PATH = os.path.join(ROOT_DIR, "best_chatbot_fraud_model.keras")
DEFAULT_TOKENIZER_PATH = os.path.join(ROOT_DIR, "chatbot_tokenizer.pkl")
DEFAULT_DL_METADATA_PATH = os.path.join(ROOT_DIR, "chatbot_dl_metadata.pkl")
DEFAULT_SENTIMENT_SCALER_PATH = os.path.join(ROOT_DIR, "sentiment_scaler.pkl")
DEFAULT_FALLBACK_MODEL_PATH = os.path.join(ROOT_DIR, "fraud_job_xgb_pipeline.pkl")
DEFAULT_XGB_METADATA_PATH = os.path.join(ROOT_DIR, "xgb_metadata.pkl")
MAX_EVIDENCE_TOKENS = int(os.getenv("MAX_EVIDENCE_TOKENS", "12"))
MIN_TOKEN_IMPACT = float(os.getenv("MIN_TOKEN_IMPACT", "0.01"))
LIME_ENABLED = os.getenv("LIME_ENABLED", "1") == "1"
LIME_NUM_SAMPLES = int(os.getenv("LIME_NUM_SAMPLES", "300"))
LIME_MAX_FEATURES = int(os.getenv("LIME_MAX_FEATURES", "6"))
HIGH_RISK_CAP = float(os.getenv("HIGH_RISK_CAP", "0.90"))


def _clamp(v: float, low: float, high: float) -> float:
    return max(low, min(high, v))


def _contains_any(text: str, phrases: list[str]) -> bool:
    return any(phrase in text for phrase in phrases)


def _patch_legacy_pickle_symbols() -> None:
    for mod_name in ("__mp_main__", "__main__"):
        module = sys.modules.get(mod_name)
        if module is None:
            module = types.ModuleType(mod_name)
            sys.modules[mod_name] = module
        setattr(module, "preprocess_series", preprocess_series)
        setattr(module, "preprocess_text", preprocess_text)
        setattr(module, "build_text_sent_frame", build_text_sent_frame)


@dataclass
class AnalyzerState:
    deep_model: Any | None = None
    tokenizer: Any | None = None
    pad_sequences: Any | None = None
    sentiment_scaler: Any | None = None
    deep_model_name: str = "deep_learning"
    deep_threshold: float = 0.5
    max_len: int = 120
    fallback_model: Any | None = None
    fallback_threshold: float = 0.5
    deep_load_error: str | None = None
    lime_explainer: Any | None = None


class FraudAnalyzer:
    def __init__(self) -> None:
        self.state = AnalyzerState()

    def load(self) -> None:
        self._load_deep_artifacts()
        self._load_fallback_model()
        self._load_lime_explainer()
        if self.state.deep_model is None and self.state.fallback_model is None:
            deep_reason = self.state.deep_load_error or "unknown deep model loading error"
            raise RuntimeError(
                "No usable model was loaded. "
                f"Deep model failed: {deep_reason}. "
                f"Fallback model expected at: {self._fallback_model_path()}."
            )

    def analyze(self, raw_text: str, *, model_preference: ModelPreference = "auto") -> dict[str, Any]:
        text = raw_text.strip()
        if not text:
            raise ValueError("Text cannot be empty.")

        clean_text = preprocess_text(text)
        sentiment_score = compute_sentiment_score(clean_text)

        fraud_probability, threshold, model_used = self._predict_probability(
            clean_text,
            text,
            sentiment_score,
            model_preference=model_preference,
        )
        prediction = int(fraud_probability >= threshold)
        label = "fraudulent" if prediction == 1 else "real"

        confidence = self._confidence(fraud_probability, threshold, prediction)
        risk_level = self._risk_level(fraud_probability, threshold)

        model_risk_evidence, model_legit_evidence = self._token_occlusion_evidence(
            raw_text=text,
            clean_text=clean_text,
            base_probability=fraud_probability,
            model_preference=model_preference,
        )
        lime_evidence = self._lime_explanation(text, model_preference=model_preference)

        red_flags, positive_signals = self._extract_signals(text, clean_text)
        weak_points, good_signals = self._summarize_signals(
            red_flags=red_flags,
            positive_signals=positive_signals,
            model_risk_evidence=model_risk_evidence,
            model_legit_evidence=model_legit_evidence,
        )
        checks = self._recommended_checks(prediction)
        summary = self._summary(prediction, fraud_probability, weak_points, good_signals)
        assistant_message = self._assistant_message(
            prediction=prediction,
            fraud_probability=fraud_probability,
            threshold=threshold,
            model_used=model_used,
            summary=summary,
            weak_points=weak_points,
            good_signals=good_signals,
            checks=checks,
            model_risk_evidence=model_risk_evidence,
            model_legit_evidence=model_legit_evidence,
        )

        return {
            "prediction": prediction,
            "label": label,
            "risk_level": risk_level,
            "fraud_probability": round(fraud_probability, 4),
            "threshold": round(threshold, 4),
            "confidence": round(confidence, 4),
            "model_used": model_used,
            "sentiment_score": round(sentiment_score, 4),
            "summary": summary,
            "assistant_message": assistant_message,
            "weak_points": weak_points,
            "good_signals": good_signals,
            "red_flags": red_flags,
            "positive_signals": positive_signals,
            "model_risk_evidence": model_risk_evidence,
            "model_legit_evidence": model_legit_evidence,
            "lime_evidence": lime_evidence,
            "recommended_checks": checks,
        }

    def _fallback_model_path(self) -> str:
        return os.getenv(FALLBACK_MODEL_ENV, DEFAULT_FALLBACK_MODEL_PATH)

    def _load_fallback_model(self) -> None:
        fallback_path = self._fallback_model_path()
        if os.path.exists(fallback_path):
            try:
                _patch_legacy_pickle_symbols()
                self.state.fallback_model = joblib.load(fallback_path)
            except Exception:
                self.state.fallback_model = None
        else:
            self.state.fallback_model = None

        xgb_meta_path = os.getenv(XGB_METADATA_ENV, DEFAULT_XGB_METADATA_PATH)
        if os.path.exists(xgb_meta_path):
            metadata = joblib.load(xgb_meta_path)
            if isinstance(metadata, dict):
                threshold = metadata.get("threshold")
                if threshold is not None:
                    self.state.fallback_threshold = float(threshold)

    def _load_deep_artifacts(self) -> None:
        deep_model_path = os.getenv(DEEP_MODEL_ENV, DEFAULT_DEEP_MODEL_PATH)
        tokenizer_path = os.getenv(TOKENIZER_ENV, DEFAULT_TOKENIZER_PATH)
        metadata_path = os.getenv(DL_METADATA_ENV, DEFAULT_DL_METADATA_PATH)
        scaler_path = os.getenv(SENTIMENT_SCALER_ENV, DEFAULT_SENTIMENT_SCALER_PATH)

        deep_stack_files = [deep_model_path, tokenizer_path, metadata_path]
        if any(not os.path.exists(p) for p in deep_stack_files):
            missing = [p for p in deep_stack_files if not os.path.exists(p)]
            self.state.deep_load_error = f"Missing deep artifacts: {missing}"
            return

        try:
            import tensorflow as tf
            from tensorflow.keras.preprocessing.sequence import pad_sequences
        except Exception as exc:
            self.state.deep_load_error = f"TensorFlow import failed: {exc}"
            return

        try:
            deep_model = tf.keras.models.load_model(deep_model_path, compile=False)
            tokenizer = joblib.load(tokenizer_path)
            metadata = joblib.load(metadata_path)
            scaler = joblib.load(scaler_path) if os.path.exists(scaler_path) else None

            self.state.deep_model = deep_model
            self.state.tokenizer = tokenizer
            self.state.pad_sequences = pad_sequences
            self.state.sentiment_scaler = scaler
            if isinstance(metadata, dict):
                self.state.deep_model_name = str(metadata.get("best_model", "deep_learning"))
                self.state.deep_threshold = float(metadata.get("best_threshold", 0.5))
                self.state.max_len = int(metadata.get("max_len", 120))
        except Exception as exc:
            self.state.deep_load_error = f"Deep model loading failed: {exc}"
            self.state.deep_model = None

    def _load_lime_explainer(self) -> None:
        if not LIME_ENABLED:
            self.state.lime_explainer = None
            return
        try:
            from lime.lime_text import LimeTextExplainer
        except Exception:
            self.state.lime_explainer = None
            return
        self.state.lime_explainer = LimeTextExplainer(class_names=["legit", "fraud"])

    def _predict_probability(
        self,
        clean_text: str,
        raw_text: str,
        sentiment_score: float,
        *,
        model_preference: ModelPreference = "auto",
    ) -> tuple[float, float, str]:
        prefer = model_preference.lower()

        if prefer not in {"auto", "deep", "xgboost"}:
            raise ValueError(f"Unsupported model preference: {model_preference}")

        should_use_deep = prefer in {"auto", "deep"} and self.state.deep_model is not None
        if should_use_deep:
            tokenizer = self.state.tokenizer
            pad_sequences = self.state.pad_sequences
            assert tokenizer is not None and pad_sequences is not None

            seq = tokenizer.texts_to_sequences([clean_text])
            x_text = pad_sequences(
                seq,
                maxlen=self.state.max_len,
                padding="post",
                truncating="post",
            )
            x_sent = np.array([[sentiment_score]], dtype=np.float32)
            if self.state.sentiment_scaler is not None:
                x_sent = self.state.sentiment_scaler.transform(x_sent).astype(np.float32)

            probability = float(self.state.deep_model.predict([x_text, x_sent], verbose=0).ravel()[0])
            return _clamp(probability, 0.0, 1.0), float(self.state.deep_threshold), self.state.deep_model_name

        if prefer == "deep":
            raise RuntimeError("Deep model is unavailable.")

        if self.state.fallback_model is None:
            raise RuntimeError("No model available for inference.")

        model = self.state.fallback_model
        if hasattr(model, "predict_proba"):
            probability = float(model.predict_proba([raw_text])[0][1])
        else:
            pred = int(model.predict([raw_text])[0])
            probability = float(pred)

        return _clamp(probability, 0.0, 1.0), float(self.state.fallback_threshold), "xgboost_fallback"

    def _predict_proba_texts(self, texts: list[str], *, model_preference: ModelPreference) -> np.ndarray:
        probs = []
        for text in texts:
            clean = preprocess_text(text)
            sent = compute_sentiment_score(clean)
            p, _, _ = self._predict_probability(clean, text, sent, model_preference=model_preference)
            probs.append([1.0 - p, p])
        return np.array(probs)

    def _confidence(self, probability: float, threshold: float, prediction: int) -> float:
        if prediction == 1:
            denom = max(1e-6, 1.0 - threshold)
            confidence = (probability - threshold) / denom
        else:
            denom = max(1e-6, threshold)
            confidence = (threshold - probability) / denom
        return _clamp(confidence, 0.0, 1.0)

    def _risk_level(self, probability: float, threshold: float) -> str:
        high_cut = min(HIGH_RISK_CAP, threshold + 0.20)
        low_cut = max(0.05, threshold - 0.20)
        if probability >= high_cut:
            return "high"
        if probability <= low_cut:
            return "low"
        return "medium"

    def _candidate_tokens(self, clean_text: str) -> list[str]:
        tokens = [t for t in clean_text.split() if len(t) >= 3 and t.isalpha()]
        seen: set[str] = set()
        unique_tokens: list[str] = []
        for token in tokens:
            if token not in seen:
                unique_tokens.append(token)
                seen.add(token)
            if len(unique_tokens) >= MAX_EVIDENCE_TOKENS:
                break
        return unique_tokens

    def _token_occlusion_evidence(
        self,
        *,
        raw_text: str,
        clean_text: str,
        base_probability: float,
        model_preference: ModelPreference,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        risk_evidence: list[dict[str, Any]] = []
        legit_evidence: list[dict[str, Any]] = []

        candidates = self._candidate_tokens(clean_text)
        for token in candidates:
            token_pattern = rf"\b{re.escape(token)}\b"
            perturbed_clean = re.sub(token_pattern, " ", clean_text, flags=re.IGNORECASE)
            perturbed_clean = re.sub(r"\s+", " ", perturbed_clean).strip()
            if not perturbed_clean:
                continue

            perturbed_raw = re.sub(token_pattern, " ", raw_text, flags=re.IGNORECASE)
            perturbed_raw = re.sub(r"\s+", " ", perturbed_raw).strip()
            raw_for_model = perturbed_raw if perturbed_raw != raw_text else perturbed_clean

            try:
                perturbed_sentiment = compute_sentiment_score(perturbed_clean)
                perturbed_probability, _, _ = self._predict_probability(
                    clean_text=perturbed_clean,
                    raw_text=raw_for_model,
                    sentiment_score=perturbed_sentiment,
                    model_preference=model_preference,
                )
            except Exception:
                continue

            delta = base_probability - perturbed_probability
            impact = abs(delta)
            if impact < MIN_TOKEN_IMPACT:
                continue

            item = {
                "token": token,
                "impact": round(impact, 4),
                "direction": "risk" if delta > 0 else "legit",
                "detail": (
                    f"Removing '{token}' lowered fraud score by {impact:.3f}."
                    if delta > 0
                    else f"Removing '{token}' increased fraud score by {impact:.3f}."
                ),
            }
            if delta > 0:
                risk_evidence.append(item)
            else:
                legit_evidence.append(item)

        risk_evidence.sort(key=lambda x: float(x["impact"]), reverse=True)
        legit_evidence.sort(key=lambda x: float(x["impact"]), reverse=True)
        return risk_evidence[:5], legit_evidence[:5]

    def _lime_explanation(self, raw_text: str, *, model_preference: ModelPreference) -> list[dict[str, Any]]:
        explainer = self.state.lime_explainer
        if explainer is None:
            return []

        try:
            predictor = lambda texts: self._predict_proba_texts(texts, model_preference=model_preference)
            explanation = explainer.explain_instance(
                raw_text,
                predictor,
                num_features=LIME_MAX_FEATURES,
                num_samples=LIME_NUM_SAMPLES,
            )
        except Exception:
            return []

        items = []
        for token, weight in explanation.as_list():
            items.append(
                {
                    "token": token,
                    "weight": round(float(weight), 4),
                    "direction": "risk" if weight > 0 else "legit",
                }
            )
        items.sort(key=lambda x: abs(x["weight"]), reverse=True)
        return items[:LIME_MAX_FEATURES]

    def _extract_signals(
        self,
        raw_text: str,
        clean_text: str,
    ) -> tuple[list[dict[str, str]], list[dict[str, str]]]:
        raw = raw_text.lower()
        clean = clean_text.lower()

        red_flags: list[dict[str, str]] = []
        positive_signals: list[dict[str, str]] = []

        red_flag_rules: list[tuple[str, str, str, list[str]]] = [
            (
                "Upfront payment request",
                "high",
                "The text suggests paying money before onboarding or receiving equipment.",
                [
                    "training fee",
                    "registration fee",
                    "security deposit",
                    "wire transfer",
                    "crypto",
                    "bitcoin",
                    "gift card",
                    "pay first",
                    "purchase equipment",
                    "upfront payment",
                ],
            ),
            (
                "Pressure and urgency tactics",
                "medium",
                "The message uses pressure language designed to rush decisions.",
                [
                    "urgent",
                    "immediately",
                    "asap",
                    "limited time",
                    "today only",
                    "act fast",
                ],
            ),
            (
                "Unrealistic earning claims",
                "high",
                "Compensation claims look unrealistic compared to role details.",
                [
                    "easy money",
                    "guaranteed income",
                    "no experience needed",
                    "work few hours",
                    "instant hire",
                    "guaranteed payment",
                ],
            ),
            (
                "Off-platform contact channel",
                "medium",
                "The offer prefers messaging apps or personal channels instead of official recruiting flow.",
                [
                    "telegram",
                    "whatsapp",
                    "signal app",
                    "text me",
                    "dm me",
                ],
            ),
            (
                "Sensitive information request",
                "high",
                "The text may be asking for sensitive personal or financial data too early.",
                [
                    "ssn",
                    "social security",
                    "bank account",
                    "routing number",
                    "passport",
                    "credit card",
                ],
            ),
        ]

        positive_rules: list[tuple[str, str, list[str]]] = [
            (
                "Clear role structure",
                "The posting includes concrete role expectations and qualifications.",
                ["responsibilities", "requirements", "qualifications", "experience in", "job description"],
            ),
            (
                "Professional hiring process",
                "The text references standard hiring steps like interviews and formal applications.",
                ["interview", "application", "hiring manager", "recruiter", "careers page"],
            ),
            (
                "Transparent compensation details",
                "Compensation appears structured rather than vague promises.",
                ["salary range", "benefits", "pto", "health insurance", "annual salary"],
            ),
            (
                "Company legitimacy cues",
                "The posting contains signs of an established company profile.",
                ["headquarters", "founded", "official website", "linkedin", "company profile"],
            ),
        ]

        for title, severity, detail, phrases in red_flag_rules:
            if _contains_any(raw, phrases) or _contains_any(clean, phrases):
                red_flags.append({"title": title, "detail": detail, "severity": severity})

        for title, detail, phrases in positive_rules:
            if _contains_any(raw, phrases) or _contains_any(clean, phrases):
                positive_signals.append({"title": title, "detail": detail, "severity": "info"})

        if raw.count("!") >= 3:
            red_flags.append(
                {
                    "title": "Aggressive punctuation",
                    "detail": "Heavy punctuation can signal pressure-based scam language.",
                    "severity": "medium",
                }
            )

        alpha_chars = [c for c in raw_text if c.isalpha()]
        if alpha_chars:
            upper_ratio = sum(c.isupper() for c in alpha_chars) / len(alpha_chars)
            if upper_ratio > 0.35:
                red_flags.append(
                    {
                        "title": "Excessive uppercase text",
                        "detail": "All-caps sections can be a pressure tactic in scam-style messages.",
                        "severity": "medium",
                    }
                )

        if len(clean.split()) < 30:
            red_flags.append(
                {
                    "title": "Low-detail posting",
                    "detail": "Very short or vague job text can hide missing company/job context.",
                    "severity": "medium",
                }
            )
        elif len(clean.split()) > 120:
            positive_signals.append(
                {
                    "title": "Detailed posting content",
                    "detail": "The message provides a high level of detail, which often indicates a legitimate post.",
                    "severity": "info",
                }
            )

        personal_domains = ("gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "proton.me")
        emails = re.findall(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+", raw_text)
        if any(email.lower().endswith(personal_domains) for email in emails):
            red_flags.append(
                {
                    "title": "Personal email contact",
                    "detail": "Personal email domains in recruiting flow may indicate impersonation risk.",
                    "severity": "medium",
                }
            )

        # Remove duplicates while preserving order.
        red_flags = self._dedupe_signal_list(red_flags)
        positive_signals = self._dedupe_signal_list(positive_signals)
        return red_flags, positive_signals

    @staticmethod
    def _dedupe_signal_list(items: list[dict[str, str]]) -> list[dict[str, str]]:
        seen: set[tuple[str, str]] = set()
        deduped: list[dict[str, str]] = []
        for item in items:
            key = (item["title"], item["detail"])
            if key not in seen:
                deduped.append(item)
                seen.add(key)
        return deduped

    def _summarize_signals(
        self,
        red_flags: list[dict[str, str]],
        positive_signals: list[dict[str, str]],
        model_risk_evidence: list[dict[str, Any]],
        model_legit_evidence: list[dict[str, Any]],
    ) -> tuple[list[str], list[str]]:
        weak_points = [f["title"] for f in red_flags[:4]]
        weak_points.extend([f"Model evidence: '{e['token']}' increases fraud score" for e in model_risk_evidence[:2]])

        good_signals = [s["title"] for s in positive_signals[:4]]
        good_signals.extend(
            [f"Model evidence: '{e['token']}' supports legitimacy" for e in model_legit_evidence[:2]]
        )

        weak_points = list(dict.fromkeys(weak_points))[:6]
        good_signals = list(dict.fromkeys(good_signals))[:6]
        return weak_points, good_signals

    @staticmethod
    def _recommended_checks(prediction: int) -> list[str]:
        if prediction == 1:
            return [
                "Do not send money, gift cards, or crypto under any condition.",
                "Verify the recruiter and company through official website/LinkedIn pages.",
                "Request a formal interview process and written contract from an official domain.",
                "Never share SSN, bank, passport, or ID details before verified onboarding.",
            ]
        return [
            "Verify the posting on the official company careers page.",
            "Confirm recruiter identity using company channels (not only chat apps).",
            "Review the contract terms, salary structure, and reporting line before accepting.",
            "Stay cautious with any sudden request for payment or sensitive data.",
        ]

    @staticmethod
    def _summary(prediction: int, probability: float, weak_points: list[str], good_signals: list[str]) -> str:
        pct = probability * 100
        if prediction == 1:
            reason = ", ".join(weak_points[:2]) if weak_points else "multiple fraud-like patterns"
            return f"Fraud risk is elevated ({pct:.1f}%). Main concern areas: {reason}."

        reason = ", ".join(good_signals[:2]) if good_signals else "several legitimacy signals"
        return f"Fraud risk looks low ({pct:.1f}%). Credibility signals include: {reason}."

    @staticmethod
    def _assistant_message(
        *,
        prediction: int,
        fraud_probability: float,
        threshold: float,
        model_used: str,
        summary: str,
        weak_points: list[str],
        good_signals: list[str],
        checks: list[str],
        model_risk_evidence: list[dict[str, Any]],
        model_legit_evidence: list[dict[str, Any]],
    ) -> str:
        header = "High fraud risk detected" if prediction == 1 else "Likely legitimate opportunity"
        lines = [
            header,
            f"Fraud probability: {fraud_probability:.1%} (decision threshold: {threshold:.1%})",
            f"Model: {model_used}",
            "",
            summary,
        ]

        if weak_points:
            lines.append("")
            lines.append("Weak points / red flags:")
            lines.extend([f"- {point}" for point in weak_points[:5]])

        if good_signals:
            lines.append("")
            lines.append("Good opportunity signals:")
            lines.extend([f"- {point}" for point in good_signals[:5]])

        if model_risk_evidence:
            lines.append("")
            lines.append("Model-grounded fraud evidence:")
            lines.extend([f"- '{item['token']}' (impact {item['impact']:.3f})" for item in model_risk_evidence[:3]])

        if model_legit_evidence:
            lines.append("")
            lines.append("Model-grounded legitimacy evidence:")
            lines.extend([f"- '{item['token']}' (impact {item['impact']:.3f})" for item in model_legit_evidence[:3]])

        lines.append("")
        lines.append("What to verify next:")
        lines.extend([f"- {check}" for check in checks[:4]])
        return "\n".join(lines)

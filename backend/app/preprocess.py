from __future__ import annotations

import os
import re
import string
from typing import Iterable, List

import nltk
import pandas as pd
from nltk.corpus import stopwords, wordnet
from nltk.stem import WordNetLemmatizer
from nltk import pos_tag
from nltk.sentiment.vader import SentimentIntensityAnalyzer
from nltk.tokenize import word_tokenize


_NLTK_RESOURCES = {
    "tokenizers/punkt": "punkt",
    "corpora/stopwords": "stopwords",
    "corpora/wordnet": "wordnet",
    "taggers/averaged_perceptron_tagger": "averaged_perceptron_tagger",
    "corpora/omw-1.4": "omw-1.4",
    "sentiment/vader_lexicon.zip": "vader_lexicon",
}


def _ensure_nltk_data() -> None:
    allow_download = os.getenv("NLTK_AUTO_DOWNLOAD", "0") == "1"
    for resource_path, pkg in _NLTK_RESOURCES.items():
        try:
            nltk.data.find(resource_path)
        except LookupError:
            if allow_download:
                try:
                    nltk.download(pkg, quiet=True)
                except Exception:
                    # In locked-down environments without internet access,
                    # keep running with fallback tokenization logic below.
                    pass


def _resource_exists(resource_path: str) -> bool:
    try:
        nltk.data.find(resource_path)
        return True
    except LookupError:
        return False


_ensure_nltk_data()
_HAS_PUNKT = _resource_exists("tokenizers/punkt")
_HAS_STOPWORDS = _resource_exists("corpora/stopwords")
_HAS_TAGGER = _resource_exists("taggers/averaged_perceptron_tagger")
_HAS_WORDNET = _resource_exists("corpora/wordnet")
_HAS_VADER = _resource_exists("sentiment/vader_lexicon.zip")

_STOP_WORDS = set(stopwords.words("english")) if _HAS_STOPWORDS else set()
_IMPORTANT_WORDS = {
    "no",
    "not",
    "any",
    "all",
    "now",
    "urgent",
    "immediately",
    "guaranteed",
    "free",
    "easy",
    "quick",
}
_CUSTOM_STOPWORDS = _STOP_WORDS - _IMPORTANT_WORDS
_LEMMATIZER = WordNetLemmatizer()
_SIA = SentimentIntensityAnalyzer() if _HAS_VADER else None


def normalize_text(text: str) -> str:
    text = text.lower()
    text = re.sub(r"http\S+|www\S+", "", text)
    text = re.sub(r"\S+@\S+", "", text)
    text = re.sub(r"\d+", "", text)
    text = text.translate(str.maketrans("", "", string.punctuation))
    return text.strip()


def _get_wordnet_pos(tag: str):
    if tag.startswith("J"):
        return wordnet.ADJ
    if tag.startswith("V"):
        return wordnet.VERB
    if tag.startswith("N"):
        return wordnet.NOUN
    if tag.startswith("R"):
        return wordnet.ADV
    return wordnet.NOUN


def preprocess_text(text: str) -> str:
    text = normalize_text(text)
    if _HAS_PUNKT:
        tokens = word_tokenize(text)
    else:
        tokens = text.split()
    tokens = [t for t in tokens if t not in _CUSTOM_STOPWORDS]
    if _HAS_TAGGER and _HAS_WORDNET:
        pos_tags = pos_tag(tokens)
        lemmatized = [_LEMMATIZER.lemmatize(w, _get_wordnet_pos(p)) for w, p in pos_tags]
    else:
        lemmatized = tokens
    return " ".join(lemmatized)


def preprocess_series(texts: Iterable[str]) -> List[str]:
    return [preprocess_text(t) for t in texts]


def compute_sentiment_score(clean_text: str) -> float:
    if _SIA is None:
        return 0.0
    return float(_SIA.polarity_scores(clean_text)["compound"])


def build_text_sent_frame(texts: Iterable[str]) -> pd.DataFrame:
    cleaned = preprocess_series(texts)
    sentiments = [compute_sentiment_score(text) for text in cleaned]
    return pd.DataFrame({"final_text": cleaned, "sentiment_score": sentiments})

"""
LendLocal category classifier (Logistic Regression on TF-IDF).

Run:  python classifier_service.py
It listens on http://127.0.0.1:5001
  POST /predict  {"name": "...", "description": "..."}  -> category + confidence
  POST /train    {"samples": [{"name","description","category"}, ...]}  -> retrains
"""
import csv
import os
import threading
from collections import Counter

import joblib
from flask import Flask, jsonify, request
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import cross_val_score
from sklearn.pipeline import FeatureUnion, Pipeline

BASE = os.path.dirname(os.path.abspath(__file__))
SEED_FILE = os.path.join(BASE, "seed_data.csv")
MODEL_FILE = os.path.join(BASE, "model.joblib")

app = Flask(__name__)
lock = threading.Lock()
model = None


def make_text(name, description):
    # The item name counts double, like in the keyword version
    name = (name or "").strip().lower()
    description = (description or "").strip().lower()
    return f"{name} {name} {description}"


def build_pipeline():
    return Pipeline([
        # Words catch exact terms; character n-grams cope with plurals,
        # typos and partial words
        ("tfidf", FeatureUnion([
            ("word", TfidfVectorizer(analyzer="word", sublinear_tf=True)),
            ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(2, 4), sublinear_tf=True)),
        ])),
        # Logistic Regression gives real probabilities (used as confidence)
        ("model", LogisticRegression(max_iter=3000, C=10)),
    ])


def load_seed():
    samples = []
    with open(SEED_FILE, newline="", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            samples.append(row)
    return samples


def train(samples):
    global model

    clean = [s for s in samples
             if s.get("name") and s.get("category") and s["category"] != "other"]

    texts = [make_text(s["name"], s.get("description")) for s in clean]
    labels = [s["category"] for s in clean]
    counts = Counter(labels)

    pipe = build_pipeline()
    pipe.fit(texts, labels)

    accuracy = None
    if len(counts) >= 2 and min(counts.values()) >= 3:
        accuracy = float(cross_val_score(build_pipeline(), texts, labels, cv=3).mean())

    with lock:
        model = pipe
    joblib.dump(pipe, MODEL_FILE)

    return {"samples": len(clean), "categories": len(counts),
            "cv_accuracy": accuracy}


@app.route("/predict", methods=["POST"])
def predict():
    data = request.get_json(silent=True) or {}
    text = make_text(data.get("name"), data.get("description"))

    if not data.get("name") or model is None:
        return jsonify({"category": None, "confidence": 0, "top": []})

    with lock:
        pipe = model
    probs = pipe.predict_proba([text])[0]
    ranked = sorted(zip(pipe.classes_, probs), key=lambda p: p[1], reverse=True)[:3]

    return jsonify({
        "category": ranked[0][0],
        "confidence": round(float(ranked[0][1]), 3),
        "top": [{"category": c, "confidence": round(float(p), 3)} for c, p in ranked],
    })


@app.route("/train", methods=["POST"])
def retrain():
    expected_token = os.environ.get("ML_SERVICE_TOKEN")
    if expected_token and request.headers.get("Authorization") != f"Bearer {expected_token}":
        return jsonify({"message": "Unauthorized"}), 401
    data = request.get_json(silent=True) or {}
    extra = data.get("samples", [])
    # Seed data keeps the base categories; real listings add new ones
    result = train(load_seed() + extra)
    return jsonify(result)


@app.route("/health")
def health():
    return jsonify({"ok": True, "trained": model is not None})


def initialize_model():
    global model

    if os.path.exists(MODEL_FILE):
        try:
            model = joblib.load(MODEL_FILE)
            print("Loaded saved model")
            return
        except Exception:
            app.logger.exception(
                "Could not load saved model; training from seed data"
            )

    print("Training from seed data:", train(load_seed()))


# Runs both under Gunicorn and when started directly
initialize_model()

if __name__ == "__main__":
    app.run(
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "5001"))
    )
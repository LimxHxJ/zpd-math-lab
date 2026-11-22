"""FastAPI backend for the trained PPO v6_3_1 recommendation model.

Run: python -m uvicorn main:app --reload
The model is loaded only once on the first prediction; no training happens here.
"""
from __future__ import annotations

import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from stable_baselines3 import PPO

# Must be importable for custom PPO policy reconstruction from the saved ZIP.
from ppo_zpd_v6_3_1 import MultiStudentMathEnv, TierSharedActorPolicy

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / "static"
DEFAULT_MODEL_PATH = ROOT / "ppo_zpd_results_v6_3_1" / "ppo_zpd_v6_3_1.zip"


def get_model_path() -> Path:
    """Optional deployment override via PPO_MODEL_PATH (absolute or relative to project)."""
    env_path = os.environ.get("PPO_MODEL_PATH", "").strip()
    if not env_path:
        return DEFAULT_MODEL_PATH
    path = Path(env_path).expanduser()
    return path.resolve() if path.is_absolute() else (ROOT / path).resolve()


@lru_cache(maxsize=1)
def get_model() -> PPO:
    path = get_model_path()
    if not path.is_file():
        raise FileNotFoundError(
            f"학습된 모델 파일을 찾지 못했습니다: {path}. "
            "ppo_zpd_results_v6_3_1 폴더에 본인이 학습한 ZIP을 넣어 주세요."
        )
    # Only load a trusted ZIP you trained yourself. Model deserialization is not a safe
    # format for untrusted third-party uploads.
    model = PPO.load(
        str(path),
        device="cpu",
        custom_objects={"policy_class": TierSharedActorPolicy},
    )
    if tuple(model.observation_space.shape) != (6,) or model.action_space.n != 9:
        raise ValueError("선택한 ZIP은 6차원 State / 9개 Action 모델이 아닙니다.")
    return model


class StudentState(BaseModel):
    # Pydantic also rejects NaN/inf here. All six values are validated server-side.
    estimate: float = Field(ge=0.05, le=1.0, allow_inf_nan=False)
    accuracy: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    relative_time: float = Field(ge=0.0, le=1.0, allow_inf_nan=False)
    errors: int = Field(ge=0, le=5, strict=True)
    previous_tier: int = Field(ge=1, le=9, strict=True)
    last_hint: Literal[0, 1]


def build_observation(state: StudentState) -> np.ndarray:
    """Matches the original environment's 6D observation() order EXACTLY."""
    return np.array(
        [
            state.estimate,
            state.accuracy,
            state.relative_time,
            min(state.errors, 5) / 5.0,
            MultiStudentMathEnv.TIER_WEIGHTS[state.previous_tier - 1],
            float(state.last_hint),
        ],
        dtype=np.float32,
    )


app = FastAPI(
    title="ZPD 적응형 수학 문제 추천 API",
    description="기존에 학습한 PPO v6_3_1로 6차원 학생 상태를 입력받아 Tier를 추천합니다.",
    version="1.0.0",
)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/", include_in_schema=False)
def index():
    return FileResponse(STATIC / "index.html")


@app.get("/api/health")
def health():
    path = get_model_path()
    return {
        "server": "ok",
        "model_file_found": path.is_file(),
        "model_filename": path.name,
        "message": "모델 파일 확인됨" if path.is_file() else "학습된 모델 ZIP을 지정해 주세요",
    }


@app.post("/api/recommend")
def recommend(state: StudentState):
    try:
        model = get_model()
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        # Don't expose internal exception details on public sites.
        raise HTTPException(
            status_code=503,
            detail="모델 ZIP을 불러오지 못했습니다. ZIP 파일과 설치된 라이브러리 버전을 확인해 주세요.",
        ) from exc

    observation = build_observation(state)
    try:
        action, _ = model.predict(observation, deterministic=True)
        tier = int(np.asarray(action).item()) + 1
        if not 1 <= tier <= 9:
            raise ValueError("invalid action")
    except Exception as exc:
        raise HTTPException(status_code=500, detail="PPO 추천 계산에 실패했습니다.") from exc

    # UI-only metric: under a hypothetical uniform student mastery distribution,
    # a student is counted as correct when mastery >= tier difficulty weight.
    # NOT the model's logistic success probability nor observed test accuracy.
    difficulty_weight = float(MultiStudentMathEnv.TIER_WEIGHTS[tier - 1])
    hypothetical_correct_rate_pct = round((1.0 - difficulty_weight) * 100, 1)

    status = MultiStudentMathEnv.zpd_status(state.estimate, tier)
    labels = {
        "appropriate": "ZPD 적합",
        "too_easy": "상대적으로 쉬움",
        "too_hard": "상대적으로 어려움",
    }
    return {
        "recommended_tier": tier,
        "grade": 10 - tier,
        "difficulty_weight": difficulty_weight,
        "hypothetical_correct_rate_pct": hypothetical_correct_rate_pct,
        "zpd_status": status,
        "zpd_status_label": labels[status],
        "model_name": "PPO v6_3_1",
    }


@app.get("/api/ready", include_in_schema=False)
def ready():
    try:
        get_model()
    except Exception:
        logger.exception("PPO model loading failed")
        raise HTTPException(
            status_code=503,
            detail="학습 모델을 로드할 수 없습니다."
        )
    return {"ready": True}

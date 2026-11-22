# ZPD Math Lab | PPO 기반 맞춤형 수학 문제 난이도 추천

학생의 **6차원 학습 상태**를 입력받아 PPO 정책이 **9개 Tier 중 하나**를 추천하는 학부 강화학습 프로젝트입니다. HTML/CSS/JavaScript 프런트엔드와 FastAPI 백엔드로 구성되어 있으며, 학습된 PPO 모델을 재학습 없이 로드합니다.

> **프로젝트 성격:** 가상 학생 환경에서 학습·검증된 연구용 데모입니다. 실제 문항 생성, 실제 학생의 정답률 측정, 수능 등급 예측 기능은 제공하지 않습니다.

![ZPD Math Lab 웹사이트 화면 미리보기](<img width="1191" height="1007" alt="image" src="https://github.com/user-attachments/assets/0c9000fa-8259-4ab0-a606-211621b056b7" />)
<img width="1191" height="1007" alt="image" src="https://github.com/user-attachments/assets/7e7875fe-530f-44ae-935c-b26ec29494be" />

*웹 UI 미리보기: 추천 결과는 화면 연결 검사용 모의 응답이며 실제 PPO 체크포인트 추론 화면은 아닙니다.*

## 주요 기능

- 기초·중간·상위 학습자 프리셋 및 **Random** 6차원 State 입력
- 입력 범위 검증: 숙련도 `0.05~1.00`, 정답률·풀이시간 `0~1`, 오답 `0~5`, 직전 Tier `1~9`, 힌트 `0/1`
- PPO v6_3_1 공유 Actor로 추천 Tier / 가상 등급 표시
- 추천 Tier의 **난이도 가중치**와 **가상 100명 기준 설명용 정답률** 표시
- ZPD 적합 여부 및 9단계 시각화

## 모델 요약

- State (6D): 베이지안 추정 숙련도, 최근 정답률, 상대 풀이 시간, 연속 오답(5회 상한), 직전 Tier 난이도 가중치, 직전 힌트 사용 여부
- Action: Tier 1~9 (`grade = 10 - tier`, 가상 등급)
- Actor: 9개 후보의 난이도·상대 난이도 특징을 **동일한 64×64 공유 점수망**에 입력
- Critic: 64×64 MLP
- 학습: Stable-Baselines3 PPO, `gamma=0`, 100문제 에피소드 및 진단 10문제

### 5개 학습 시드 재현성 결과

사용자가 기존 실험에서 동일 조건으로 측정한 결과입니다. **이 저장소에서 새로운 재학습을 수행한 수치가 아닙니다.**

| 지표 | 결과 |
| --- | --- |
| 학습 시드 | 42, 123, 2024, 2025, 2026 |
| PPO ZPD 적합률 | 87.73% ± 0.52%p (시드 간 표준편차) |
| 평균 숙련도 증가 | 0.01192 ± 0.00005 (100문제 평가) |
| 9개 대표 상태에서 행동 일치 | 5개 시드 모두 9/9 |
| 핵심 T1·T2·T7·T8 상태 | 5개 시드 모두 4/4 |
| 비교 정책 ZPD Rule ZPD 적합률 | 98.02% |

한계: **가상 학생 시뮬레이션**에서의 결과이며, ZPD Rule보다 ZPD 적합률이 낮고 실제 교육적 효과는 검증되지 않았습니다.

## 파일 구성

```text
.
├── main.py                      # FastAPI 추론 API
├── ppo_zpd_v6_3_1.py           # PPO 학습 환경 및 사용자 정의 공유 Actor
├── static/
│   ├── index.html              # 웹 UI
│   ├── styles.css
│   └── app.js
├── ppo_zpd_results_v6_3_1/
│   └── ppo_zpd_v6_3_1.zip      # 직접 복사: 학습 완료 모델 (미포함)
├── render.yaml                 # Render Blueprint
├── build.sh                    # CPU Torch 설치 포함 빌드
├── .python-version             # Python 3.11
├── requirements.txt
└── run_web.py
```

**모델 ZIP은 배포 패키지에 포함되지 않습니다.** 직접 학습한 신뢰 가능한 `ppo_zpd_v6_3_1.zip`을 위 위치에 복사한 후 배포하세요. ZIP 파일을 GitHub에 공개하기 전에 공개 범위를 검토하고, GitHub 단일 파일 업로드 제한(100MB 미만)을 확인하세요.

## 로컬 실행

Python 3.11을 권장합니다. 모델 파일을 위 경로에 준비한 뒤:

```powershell
python -m pip install -r requirements.txt
python run_web.py
```

웹 주소: `http://localhost:8000`

API: `GET /api/health` (파일 존재 확인), `GET /api/ready` (실제 모델 로드 확인), `POST /api/recommend`.

### API 입력 예시

```json
{
  "estimate": 0.8,
  "accuracy": 0.8,
  "relative_time": 0.3,
  "errors": 0,
  "previous_tier": 6,
  "last_hint": 0
}
```

응답에는 `recommended_tier`, `grade`, `zpd_status_label`, `difficulty_weight`, `hypothetical_correct_rate_pct`가 포함됩니다.

## 정답률 표시의 정확한 의미

본 웹의 **가상 정답률**은 실측 학생 데이터를 바탕으로 한 정답률이 아닙니다. **숙련도 `a`가 [0,1]에서 균등 분포하는 가상 학생 100명**, `a >= d`일 때 해당 문제를 맞힌다는 가정의 단순 비율입니다.

`가상 정답률(%) = (1 - 난이도 가중치 d) × 100`

| Tier | 난이도 가중치 | 가상 정답률 |
| --- | ---: | ---: |
| 1 | 0.020 | 98% |
| 2 | 0.075 | 92.5% |
| 3 | 0.170 | 83% |
| 4 | 0.315 | 68.5% |
| 5 | 0.500 | 50% |
| 6 | 0.685 | 31.5% |
| 7 | 0.830 | 17% |
| 8 | 0.925 | 7.5% |
| 9 | 0.980 | 2% |

**실제 학생별 정답 확률(시그모이드 모델)이나 실측 전체 정답률이 아닙니다.** 이 지표는 웹 UI의 설명에만 사용되며 PPO 정책·보상에는 영향을 주지 않습니다.

## GitHub 공개 및 Render 배포

1. 이 폴더를 GitHub의 새 저장소로 업로드합니다. `ppo_zpd_v6_3_1.zip`을 포함해야 공개 웹에서 실제 추천이 동작합니다.
2. GitHub 저장소의 **프로젝트 루트**에 `render.yaml`이 있는지 확인합니다.
3. [Render 대시보드](https://dashboard.render.com/) → **New → Blueprint** → GitHub 저장소를 선택합니다.
4. Render가 `render.yaml`을 읽으면 Web Service를 생성할 수 있습니다. 서비스 이름이 이미 사용 중이면 변경합니다.
5. 빌드/배포가 성공하면 공개 URL의 `/api/ready`가 `{"ready":true}`인지 확인하고 웹에서 추천 기능을 테스트합니다.

### 수동 Web Service 생성 (Blueprint 대안)

- Runtime: Python 3
- Build Command: `bash build.sh`
- Start Command: `uvicorn main:app --host 0.0.0.0 --port $PORT --workers 1`
- Health check: `/api/ready`
- Python: `.python-version` 파일을 통해 3.11 지정

### 무료 Render 인스턴스 주의

PyTorch·Stable-Baselines3의 메모리 요구량 때문에 Render 무료 인스턴스(512MB)에서 **OOM으로 실행되지 않을 수 있습니다**. 배포 전 모델 ZIP이 필수이며, 무료 플랜의 휴면/콜드 스타트 제한도 있습니다. 실패하면 Runtime 로그의 `Out of memory`, `Killed` 등 메시지를 확인하고 더 높은 메모리 플랜을 선택해야 할 수 있습니다. **무료 플랜에서의 실제 모델 구동은 검증하지 않았습니다.**

공개 URL과 GitHub 원격 저장소는 사용자의 계정에서 생성해야 하며, 이 소스 파일만으로 자동 생성되지는 않습니다.

## 기술 스택

- Python, NumPy, PyTorch, Gymnasium, Stable-Baselines3 (PPO)
- FastAPI / Pydantic / Uvicorn
- HTML5 / CSS3 / JavaScript
- Render / GitHub (배포 대상)

## License

외부 공개 전 코드 및 학습 데이터의 권리 관계를 확인하고 원하는 라이선스를 별도로 지정하세요.

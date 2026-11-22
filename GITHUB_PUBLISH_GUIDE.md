# GitHub에 코드 업로드하고 Render에 배포하는 순서

## 1. 배포 모델 ZIP 준비

로컬에서 학습이 완료된 파일을 이 프로젝트 내부의 `ppo_zpd_results_v6_3_1/ppo_zpd_v6_3_1.zip`에 복사합니다. 이 파일이 없으면 API가 실제 추천을 실행할 수 없습니다.

## 2. GitHub 새 저장소 생성

GitHub 웹에서 `New repository` → 예: `zpd-math-lab` → `Public` 또는 `Private` 선택 후 생성합니다. 프로젝트 README가 이미 있으므로 새 저장소 만들 때 GitHub의 별도 README 자동 생성 옵션은 해제합니다.

Windows PowerShell에서 프로젝트 루트로 이동한 후:

```powershell
git init
git add .
git commit -m "Initial commit: ZPD PPO math recommendation web app"
git branch -M main
git remote add origin https://github.com/<YOUR_GITHUB_USERNAME>/zpd-math-lab.git
git push -u origin main
```

`<YOUR_GITHUB_USERNAME>`만 실제 계정명으로 교체하세요. GitHub 인증은 계정에서 수행해야 합니다.

> 주의: 모델 ZIP 파일을 공개 저장소에 포함하면 가중치도 외부에 공개됩니다. 공개하지 않으려면 GitHub 저장소를 비공개로 설정하고 Render GitHub 연결 권한을 부여할 수 있습니다. 모델 ZIP이 100 MB 이상이면 일반 GitHub Push에 문제가 발생하므로 별도의 배포 수단이 필요합니다.

## 3. Render 배포

[Render dashboard](https://dashboard.render.com/) → `New` → `Blueprint` → GitHub 저장소 연결 → `render.yaml` 승인 → 배포.

배포 후:
- `https://<your-service>.onrender.com/api/ready` → `{"ready": true}`
- `https://<your-service>.onrender.com/` → 화면 표시
- 기초·중간·상위·Random 입력 → 추천 확인

### 문제 발생 시

- 모델 미발견: `ppo_zpd_results_v6_3_1/ppo_zpd_v6_3_1.zip` 파일이 GitHub에 커밋됐는지 확인
- `Out of memory`, `Killed`: 유료 메모리 인스턴스 또는 최적화 검토 (Render 무료 512 MB는 PyTorch에 부족할 수 있음)
- CPU Torch 설치 오류: Render 빌드 로그 확인, build.sh의 CPU 전용 인덱스 접근성 확인
- `ModuleNotFoundError`: requirements.txt 패키지 설치 및 .python-version 설정 확인
- Health check 실패: 모델 ZIP과 SB3/torch 호환성 확인
- 콜드 스타트: Render 무료 인스턴스는 무활동 후 휴면 상태일 수 있으므로 발표 전 서비스 상태 확인

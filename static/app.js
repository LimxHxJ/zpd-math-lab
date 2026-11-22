"use strict";

const form = document.getElementById("student-form");
const submitButton = document.getElementById("submit-button");
const submitText = document.getElementById("submit-text");
const formError = document.getElementById("form-error");
const resultEmpty = document.getElementById("result-empty");
const resultContent = document.getElementById("result-content");
const serverStatus = document.getElementById("server-status");
const tierScale = document.getElementById("tier-scale");

const presets = {
  beginner: { estimate: 0.10, accuracy: 0.20, relative_time: 0.80, errors: 5, previous_tier: 2, last_hint: 1 },
  middle: { estimate: 0.60, accuracy: 0.70, relative_time: 0.50, errors: 0, previous_tier: 5, last_hint: 0 },
  advanced: { estimate: 0.90, accuracy: 0.80, relative_time: 0.30, errors: 0, previous_tier: 8, last_hint: 0 },
};

function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function makeRandomState() {
  // Uniform over valid displayed inputs; random combinations need not describe a real learner.
  return {
    estimate: randomInt(5, 100) / 100,
    accuracy: randomInt(0, 100) / 100,
    relative_time: randomInt(0, 100) / 100,
    errors: randomInt(0, 5),
    previous_tier: randomInt(1, 9),
    last_hint: randomInt(0, 1),
  };
}

function hideError() {
  formError.hidden = true;
  formError.textContent = "";
}

function showError(message) {
  formError.textContent = message;
  formError.hidden = false;
}

function getNumber(id, label, min, max, integer = false) {
  const el = document.getElementById(id);
  const raw = el.value.trim();
  const value = Number(raw);
  if (raw === "" || !Number.isFinite(value)) {
    throw new Error(`${label}: 값을 입력해 주세요.`);
  }
  if ((integer && !Number.isInteger(value)) || value < min || value > max) {
    throw new Error(`${label}: ${min}~${max} 범위${integer ? "의 정수" : ""}로 입력해 주세요.`);
  }
  return value;
}

function readState() {
  const checked = document.querySelector('input[name="last_hint"]:checked');
  return {
    estimate: getNumber("estimate", "베이지안 추정 숙련도", 0.05, 1.0),
    accuracy: getNumber("accuracy", "최근 정답률", 0, 1),
    relative_time: getNumber("relative_time", "상대 풀이 시간", 0, 1),
    errors: getNumber("errors", "연속 오답 횟수", 0, 5, true),
    previous_tier: getNumber("previous_tier", "직전 문제 난이도", 1, 9, true),
    last_hint: checked ? Number(checked.value) : 0,
  };
}

function resetResult() {
  resultEmpty.hidden = false;
  resultContent.hidden = true;
  hideError();
}

function renderScale(selectedTier) {
  tierScale.replaceChildren();
  for (let tier = 1; tier <= 9; tier++) {
    const item = document.createElement("div");
    item.className = "tier-cell" + (tier === selectedTier ? " selected" : "");
    item.setAttribute("aria-label", `Tier ${tier}, ${10 - tier}등급` + (tier === selectedTier ? ", 추천" : ""));
    const bar = document.createElement("span");
    bar.className = "tier-bar";
    const label = document.createElement("span");
    label.textContent = `T${tier}`;
    const rate = document.createElement("span");
    rate.className = "tier-expected-rate";
    const weights = [0.02, 0.075, 0.17, 0.315, 0.50, 0.685, 0.83, 0.925, 0.98];
    rate.textContent = `${Number(((1 - weights[tier - 1]) * 100).toFixed(1))}%`;
    item.append(bar, label, rate);
    tierScale.appendChild(item);
  }
}

function renderResult(data, state) {
  const tier = Number(data.recommended_tier);
  const grade = Number(data.grade);
  if (!Number.isInteger(tier) || tier < 1 || tier > 9 || grade !== 10 - tier) {
    throw new Error("서버에서 올바른 추천 결과를 받지 못했습니다.");
  }
  document.getElementById("result-grade").textContent = String(grade);
  document.getElementById("result-tier").textContent = `Tier ${tier}`;
  document.getElementById("result-ability").textContent = Number(state.estimate).toFixed(2);
  const difficulty = Number(data.difficulty_weight);
  const hypotheticalCorrect = Number(data.hypothetical_correct_rate_pct);
  if (!Number.isFinite(difficulty) || difficulty < 0 || difficulty > 1 ||
      !Number.isFinite(hypotheticalCorrect) || hypotheticalCorrect < 0 || hypotheticalCorrect > 100 ||
      Math.abs(hypotheticalCorrect - (1 - difficulty) * 100) > 0.051) {
    throw new Error("서버에서 올바른 난이도 지표를 받지 못했습니다.");
  }
  document.getElementById("result-difficulty").textContent = difficulty.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
  document.getElementById("result-correct-rate").textContent = `${hypotheticalCorrect.toFixed(1).replace(/\.0$/, "")}%`;
  const zpd = document.getElementById("result-zpd");
  zpd.textContent = data.zpd_status_label || "판정 확인 불가";
  zpd.className = `zpd-pill ${["appropriate", "too_easy", "too_hard"].includes(data.zpd_status) ? data.zpd_status : ""}`;
  renderScale(tier);
  resultEmpty.hidden = true;
  resultContent.hidden = false;
}

async function checkHealth() {
  try {
    const response = await fetch("/api/health", { cache: "no-store" });
    if (!response.ok) throw new Error("server down");
    const data = await response.json();
    const found = Boolean(data.model_file_found);
    serverStatus.className = `server-status ${found ? "online" : "offline"}`;
    serverStatus.textContent = found ? "모델 파일 확인" : "모델 파일 필요";
  } catch {
    serverStatus.className = "server-status offline";
    serverStatus.textContent = "서버 연결 오류";
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  hideError();
  let state;
  try {
    state = readState();
  } catch (error) {
    showError(error.message);
    return;
  }
  submitButton.disabled = true;
  submitButton.classList.add("loading");
  submitText.textContent = "추천 결과 계산 중...";
  try {
    const response = await fetch("/api/recommend", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
    });
    const data = await response.json();
    if (!response.ok) {
      const detail = typeof data.detail === "string"
        ? data.detail
        : "입력값 또는 모델 파일을 확인해 주세요.";
      throw new Error(detail);
    }
    renderResult(data, state);
  } catch (error) {
    showError(error.message || "추천 요청에 실패했습니다. 서버 연결을 확인해 주세요.");
    resultEmpty.hidden = false;
    resultContent.hidden = true;
  } finally {
    submitButton.disabled = false;
    submitButton.classList.remove("loading");
    submitText.textContent = "맞춤 난이도 추천받기";
    checkHealth();
  }
});

form.addEventListener("input", resetResult);
form.addEventListener("change", resetResult);
document.querySelectorAll("[data-preset]").forEach((button) => {
  button.addEventListener("click", () => {
    const preset = button.dataset.preset === "random" ? makeRandomState() : presets[button.dataset.preset];
    if (!preset) return;
    for (const [name, value] of Object.entries(preset)) {
      if (name === "last_hint") {
        const option = form.querySelector(`input[name="last_hint"][value="${value}"]`);
        if (option) option.checked = true;
      } else {
        const field = document.getElementById(name);
        if (field) field.value = String(value);
      }
    }
    resetResult();
  });
});

checkHealth();

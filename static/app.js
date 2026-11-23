"use strict";

const form = document.getElementById("student-form");
const submitButton = document.getElementById("submit-button");
const submitText = document.getElementById("submit-text");
const formError = document.getElementById("form-error");
const resultEmpty = document.getElementById("result-empty");
const resultContent = document.getElementById("result-content");
const serverStatus = document.getElementById("server-status");
const tierScale = document.getElementById("tier-scale");
const helpPanel = document.getElementById("help-panel");
const helpClose = document.getElementById("help-close");
const helpTriggers = Array.from(document.querySelectorAll("[data-help]"));
const tierGuidePanel = document.getElementById("tier-guide-panel");
const tierGuideOpen = document.getElementById("open-tier-guide");
const tierGuideClose = document.getElementById("close-tier-guide");
let showingTierGuide = false;
let hasRecommendation = false;
let pinnedHelp = null;
let transientHelp = null;

// UI-only explanations. Model inputs and FastAPI endpoints are unchanged.
const helpTopics = {
  estimate: {
    counter: "01 / 06 · 학습 상태", title: "추정 숙련도란?",
    summary: "학생이 현재 수학을 어느 정도 이해하고 있는지를 0.05~1.00 사이의 숫자로 나타낸 값이에요. 숫자가 클수록 익숙한 개념과 해결할 수 있는 문제의 범위가 넓다고 해석합니다. 실제 시험 점수와 동일한 값은 아니에요.",
    example: "0.20은 아직 기초를 익히는 단계, 0.60은 중간 수준, 0.90은 높은 숙련도를 나타내는 예시예요. 이 데모에서는 직접 값을 입력하지만, 실제 학습 시뮬레이션에서는 학생 반응에 따라 베이지안 방식으로 계속 추정해요.",
    usage: "PPO는 이 값을 기준으로 각 Tier의 난이도가 얼마나 적절한지 판단해요. 같은 Tier 7이라도 숙련도가 0.30인 학생에게는 많이 어렵고, 0.80인 학생에게는 적절한 도전이 될 수 있어요.",
    note: "입력 범위: 0.05~1.00 · 점수가 아니라 모델 내부의 숙련도 척도입니다."
  },
  accuracy: {
    counter: "02 / 06 · 학습 상태", title: "최근 정답률이란?",
    summary: "학생이 최근에 풀어본 문제 중 얼마나 많이 맞혔는지를 나타내요. 0.00은 0%, 0.70은 70%, 1.00은 100%를 뜻해요. 최근의 학습 흐름을 이해하기 위한 값이에요.",
    example: "최근 10문제 중 7문제를 맞혔다면 0.70을 입력하면 돼요. 5문제를 풀었고 3문제를 맞혔다면 0.60이에요. 가상 학생 환경에서는 최근 최대 10문제의 평균 정답률을 사용해요.",
    usage: "추정 숙련도가 비슷한 학생이더라도 최근 정답률이 떨어졌다면 학습 상태가 달라졌을 수 있어요. PPO는 다른 다섯 입력값과 함께 이 변화를 참고하여 다음 Tier를 결정합니다.",
    note: "입력 범위: 0.00~1.00 · 백분율 70%를 넣고 싶다면 70이 아니라 0.70을 입력해 주세요."
  },
  relative_time: {
    counter: "03 / 06 · 학습 상태", title: "상대 풀이 시간이란?",
    summary: "실제 분·초가 아니라, 해당 난이도 문제에 설정한 기준 풀이 시간과 비교한 상대적인 속도예요. 0에 가까울수록 빠르게 푼 편이고, 1에 가까울수록 오래 걸린 편이라고 해석해요.",
    example: "0.30 = 기준보다 빠른 편 / 0.50 = 기준 시간과 비슷한 보통 속도 / 0.80 = 기준보다 느린 편. 예를 들어 기준 시간이 2분인 문제를 약 2분에 풀었다면 0.50에 해당해요.",
    usage: "같은 문제를 맞혔더라도 아주 오래 고민했다면 그 문제를 어렵게 느꼈을 수 있어요. 이 입력값은 PPO가 학생의 풀이 부담을 판단하는 데 참고할 수 있는 정보예요.",
    note: "입력 범위: 0.00~1.00 · 0.50은 전체 학생의 실제 평균 측정치가 아니라 시뮬레이션에서 정의한 기준 시간 수준입니다."
  },
  errors: {
    counter: "04 / 06 · 학습 상태", title: "연속 오답 횟수란?",
    summary: "가장 최근까지 문제를 연속으로 몇 번 틀렸는지 나타내요. 학생이 어려움을 겪는 상황인지 살펴보고, 계속 어려운 문제를 추천하지 않도록 돕기 위한 정보예요.",
    example: "최근 풀이 결과가 '오답 → 오답 → 오답'이라면 3회예요. 다음 문제를 맞히면 연속 오답은 다시 0회가 돼요. 5회보다 더 많이 틀린 경우도 이 모델에서는 5회로 동일하게 다뤄요.",
    usage: "연속 오답이 많아지면 모델의 회복 보상은 상대적으로 쉬운 문제를 선택하도록 유도해요. 예를 들어 숙련도 0.80이라도 연속 오답이 3회인 상태에서는 Tier 7 대신 Tier 6을 추천할 수 있어요.",
    note: "입력 범위: 0~5회, 정수만 허용 · 5회 이상은 최대값 5로 처리합니다."
  },
  previous_tier: {
    counter: "05 / 06 · 학습 상태", title: "직전 문제 난이도란?",
    summary: "학생이 바로 직전에 풀었던 문제가 어떤 난이도 단계였는지 선택해요. 여기서는 Tier 1이 가장 쉬운 문제, Tier 9가 가장 어려운 문제를 뜻해요.",
    example: "Tier 3은 프로젝트 기준 7등급 수준, Tier 5는 5등급 수준, Tier 7은 3등급 수준, Tier 9는 1등급 수준 문제로 표시해요. 이는 실제 수능 성적 등급과 동일한 의미는 아니에요.",
    usage: "PPO는 앞서 풀었던 난이도와 학생 상태를 함께 고려해요. 다음 문제를 갑자기 너무 어렵게 바꾸거나 같은 난이도에 오래 머무는지 등을 학습 과정에서 판단할 수 있게 해주는 맥락 정보예요.",
    note: "선택 범위: Tier 1~9 · 내부적으로는 학습 당시 사용한 난이도 가중치로 변환됩니다."
  },
  last_hint: {
    counter: "06 / 06 · 학습 상태", title: "직전 힌트 사용이란?",
    summary: "바로 앞 문제를 풀 때 힌트를 사용했는지 표시해요. '사용 안 함(0)'과 '사용함(1)' 중 하나를 선택하면 돼요.",
    example: "문제를 혼자 풀었다면 0, 풀이 방향이나 단서를 제공받았다면 1을 선택해요. 같은 정답이라도 힌트의 도움으로 해결한 경우와 혼자 해결한 경우는 학습 맥락이 다를 수 있어요.",
    usage: "가상 학생 환경은 힌트를 사용하면 정답 가능성이 높아지는 대신 숙련도 성장 폭을 줄이도록 설계되어 있어요. 이 항목은 PPO가 직전 학습 상황을 파악하기 위해 참고하는 6개 입력 중 하나예요.",
    note: "입력 값: 0 또는 1 · 현재 문제에서 앞으로 힌트를 제공할지 결정하는 버튼은 아닙니다."
  },
  zpd: {
    counter: "교육 이론 · 근접발달영역", title: "ZPD는 어떤 개념인가요?",
    summary: "ZPD(Zone of Proximal Development)는 심리학자 비고츠키(Vygotsky)의 개념이에요. 학생이 혼자서는 아직 해결하지 못하지만, 선생님·친구 같은 사람의 안내나 도움을 받으면 해결할 수 있는 활동의 범위를 뜻해요.",
    example: "이미 혼자 풀 수 있는 문제는 연습이 될 수 있어요. 반면 지금은 너무 어려운 문제는 도움을 받아도 부담스러울 수 있죠. ZPD에 해당하는 문제는 설명이나 힌트를 받으면 도전해 볼 수 있는 문제예요.",
    usage: "이 프로젝트는 학생의 '추정 숙련도'와 문제의 'Tier 난이도'를 비교해 적절한 도전 수준을 계산하고, PPO가 9개 Tier 중 하나를 추천하도록 학습했어요. 즉 교육학 이론을 간단한 수치 모델로 구현한 연구용 데모예요.",
    note: "중요: 'ZPD 적합'은 실제 교사의 관찰이나 학생의 도움 필요성을 실험적으로 측정한 결과가 아니라, 프로젝트에서 정의한 숙련도·난이도 기준의 판정입니다."
  }
};

function refreshRecommendationPanel() {
  const topic = pinnedHelp || transientHelp;
  const showingHelp = Boolean(topic && helpTopics[topic]);
  helpPanel.hidden = !showingHelp;
  tierGuidePanel.hidden = showingHelp || !showingTierGuide;
  resultContent.hidden = showingHelp || showingTierGuide || !hasRecommendation;
  resultEmpty.hidden = showingHelp || showingTierGuide || hasRecommendation;
  helpTriggers.forEach(button => {
    button.setAttribute("aria-expanded", String(showingHelp && button.dataset.help === topic));
  });
  if (showingHelp) {
    const data = helpTopics[topic];
    document.getElementById("help-counter").textContent = data.counter;
    document.getElementById("help-title").textContent = data.title;
    document.getElementById("help-summary").textContent = data.summary;
    document.getElementById("help-example").textContent = data.example;
    document.getElementById("help-usage").textContent = data.usage;
    document.getElementById("help-note").textContent = data.note;
  }
}

function dismissHelp() {
  pinnedHelp = null;
  transientHelp = null;
  refreshRecommendationPanel();
}


// Numeric fields: prevent non-numeric input and clamp only after editing finishes.
// Clamping on each keystroke is avoided so typing values such as 0.05 remains natural.
const numericFields = [
  ["estimate", "추정 숙련도"], ["accuracy", "최근 정답률"],
  ["relative_time", "상대 풀이 시간"], ["errors", "연속 오답 횟수"],
];
const numericInputs = numericFields.map(([id]) => document.getElementById(id));

function numericPattern(integer) {
  return integer ? /^\d*$/ : /^\d*(?:\.\d*)?$/;
}
function updateFieldNotice(el, message = "") {
  const note = el.closest(".field").querySelector(".field-validation");
  note.textContent = message;
  note.hidden = !message;
}
function normalizeNumericInput(el) {
  const integer = el.dataset.integer === "true";
  const min = Number(el.dataset.min);
  const max = Number(el.dataset.max);
  if (!el.value.trim() || !numericPattern(integer).test(el.value) || el.value === ".") {
    updateFieldNotice(el, "숫자 값을 입력해 주세요.");
    return false;
  }
  const n = Number(el.value);
  if (!Number.isFinite(n)) {
    updateFieldNotice(el, "유효한 숫자만 입력해 주세요.");
    return false;
  }
  const normalized = Math.min(max, Math.max(min, integer ? Math.round(n) : n));
  if (normalized !== n) {
    el.value = integer ? String(normalized) : normalized.toFixed(2);
    updateFieldNotice(el, `입력 범위 ${min}~${max}에 맞춰 ${el.value}(으)로 조정했어요.`);
  } else {
    updateFieldNotice(el);
  }
  return true;
}
function normalizeNumericInputs() {
  let valid = true;
  for (const el of numericInputs) {
    if (!normalizeNumericInput(el)) valid = false;
  }
  if (!valid) {
    numericInputs.find(el => !el.value.trim() || el.value === ".")?.focus();
    throw new Error("입력 범위에 맞는 숫자를 모두 입력해 주세요.");
  }
}
for (const el of numericInputs) {
  const pattern = numericPattern(el.dataset.integer === "true");
  el.addEventListener("beforeinput", event => {
    if (!event.data || event.isComposing) return;
    if (event.inputType !== "insertText") return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const candidate = el.value.slice(0, start) + event.data + el.value.slice(end);
    if (!pattern.test(candidate)) {
      event.preventDefault();
      updateFieldNotice(el, "숫자만 입력할 수 있어요.");
    }
  });
  el.addEventListener("paste", event => {
    const pasted = event.clipboardData?.getData("text") ?? "";
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const candidate = el.value.slice(0, start) + pasted + el.value.slice(end);
    if (!pattern.test(candidate)) {
      event.preventDefault();
      updateFieldNotice(el, "문자·부호 없이 숫자만 붙여넣어 주세요.");
    }
  });
  el.addEventListener("input", () => {
    // Fallback for browsers that do not dispatch a cancelable beforeinput.
    const old = el.value;
    const cleaned = old.replace(/[^\d.]/g, "");
    const firstDot = cleaned.indexOf(".");
    el.value = el.dataset.integer === "true"
      ? cleaned.replace(/\./g, "")
      : firstDot < 0 ? cleaned : cleaned.slice(0, firstDot + 1) + cleaned.slice(firstDot + 1).replace(/\./g, "");
    if (el.value !== old) updateFieldNotice(el, "숫자만 입력할 수 있어요.");
    else updateFieldNotice(el);
  });
  el.addEventListener("blur", () => normalizeNumericInput(el));
}

// Tier-Shared model environment's exact ZPD rule; the guide is explanatory only.
const TIER_DIFFICULTIES = [0.02, 0.075, 0.17, 0.315, 0.50, 0.685, 0.83, 0.925, 0.98];
function tierThreshold(index) {
  const w = TIER_DIFFICULTIES;
  const spacing = index === 0 ? w[1] - w[0]
    : index === 8 ? w[8] - w[7]
    : Math.min(w[index] - w[index-1], w[index+1] - w[index]);
  return 0.85 * spacing;
}
function renderTierGuide() {
  const list = document.getElementById("tier-guide-list");
  list.replaceChildren();
  const rawAbility = Number(document.getElementById("estimate").value);
  const validAbility = document.getElementById("estimate").value.trim() !== "" &&
    Number.isFinite(rawAbility) && rawAbility >= 0.05 && rawAbility <= 1;
  document.getElementById("tier-guide-current-caption").textContent = validAbility
    ? `현재 입력한 추정 숙련도: ${rawAbility.toFixed(3)} (하늘색 선)`
    : "숙련도를 0.05~1.00으로 입력하면 현재 위치도 함께 표시해요.";
  TIER_DIFFICULTIES.forEach((difficulty, i) => {
    const tau = tierThreshold(i);
    const low = difficulty - tau;
    const high = difficulty + tau / 2;
    const validLow = Math.max(0.05, low);
    const validHigh = Math.min(1, high);
    const inDomain = validLow <= validHigh;

    const row = document.createElement("div");
    row.className = "tier-guide-row";
    row.setAttribute("aria-label", `Tier ${i+1}, ${9-i}등급, 난이도 ${difficulty.toFixed(3)}, `
      + (inDomain ? `ZPD 추정 숙련도 ${validLow.toFixed(3)}부터 ${validHigh.toFixed(3)}` : "입력 숙련도 범위 내 ZPD 구간 없음"));
    const label = document.createElement("div");
    label.className = "tier-guide-label";
    label.innerHTML = `T${i+1} · ${9-i}등급<small>난이도 ${difficulty.toFixed(3)}</small>`;
    const track = document.createElement("div");
    track.className = "tier-guide-track";
    const band = document.createElement("span");
    band.className = "tier-guide-band" + (inDomain ? "" : " outside");
    band.style.left = `${Math.max(0, low)*100}%`;
    band.style.width = `${Math.max(0, Math.min(1,high)-Math.max(0,low))*100}%`;
    const point = document.createElement("span");
    point.className = "tier-guide-difficulty";
    point.style.left = `${difficulty*100}%`;
    track.append(band,point);
    if (validAbility) {
      const currentMarker = document.createElement("span");
      currentMarker.className = "tier-guide-current";
      currentMarker.style.left = `${rawAbility * 100}%`;
      track.appendChild(currentMarker);
      if (inDomain && rawAbility >= validLow && rawAbility <= validHigh) {
        track.classList.add("tier-guide-current-match");
      }
    }
    const caption = document.createElement("div");
    caption.className = "tier-guide-range" + (inDomain ? "" : " unavailable");
    caption.textContent = inDomain ? `ZPD 숙련도 ${validLow.toFixed(3)} ~ ${validHigh.toFixed(3)}` : "현재 숙련도 입력 범위 내 해당 구간 없음";
    row.append(label,track,caption);
    list.appendChild(row);
  });
}
renderTierGuide();
document.getElementById("estimate").addEventListener("input", renderTierGuide);
document.getElementById("estimate").addEventListener("blur", renderTierGuide);
tierGuideOpen.addEventListener("click", () => {
  pinnedHelp = null;
  transientHelp = null;
  showingTierGuide = true;
  refreshRecommendationPanel();
  if (window.matchMedia("(max-width:1080px)").matches) {
    document.querySelector(".result-panel").scrollIntoView({behavior:"smooth", block:"start"});
  }
});
tierGuideClose.addEventListener("click", () => {
  showingTierGuide = false;
  refreshRecommendationPanel();
});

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
    estimate: getNumber("estimate", "추정 숙련도", 0.05, 1.0),
    accuracy: getNumber("accuracy", "최근 정답률", 0, 1),
    relative_time: getNumber("relative_time", "상대 풀이 시간", 0, 1),
    errors: getNumber("errors", "연속 오답 횟수", 0, 5, true),
    previous_tier: getNumber("previous_tier", "직전 문제 난이도", 1, 9, true),
    last_hint: checked ? Number(checked.value) : 0,
  };
}

function resetResult() {
  hasRecommendation = false;
  refreshRecommendationPanel();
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
  hasRecommendation = true;
  showingTierGuide = false;
  dismissHelp();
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
    normalizeNumericInputs();
    state = readState();
  } catch (error) {
    showError(error.message);
    return;
  }
  dismissHelp();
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
    hasRecommendation = false;
    refreshRecommendationPanel();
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
    renderTierGuide();
  });
});

// Hover preview on desktop, click/tap to keep the explanation open.
helpTriggers.forEach((button) => {
  const topic = button.dataset.help;
  if (!helpTopics[topic]) return;
  button.addEventListener("mouseenter", () => {
    transientHelp = topic;
    refreshRecommendationPanel();
  });
  button.addEventListener("mouseleave", () => {
    if (transientHelp === topic) transientHelp = null;
    refreshRecommendationPanel();
  });
  button.addEventListener("focus", () => {
    transientHelp = topic;
    refreshRecommendationPanel();
  });
  button.addEventListener("blur", () => {
    if (transientHelp === topic) transientHelp = null;
    refreshRecommendationPanel();
  });
  button.addEventListener("click", () => {
    const wasPinned = pinnedHelp === topic;
    pinnedHelp = wasPinned ? null : topic;
    transientHelp = wasPinned ? null : topic;
    refreshRecommendationPanel();
    if (!wasPinned && window.matchMedia("(max-width: 1080px)").matches) {
      document.querySelector(".result-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
});
helpClose.addEventListener("click", dismissHelp);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && (pinnedHelp || transientHelp)) dismissHelp();
});
refreshRecommendationPanel();
checkHealth();

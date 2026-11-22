"""ZPD 기반 적응형 수학 문제 추천 시스템 - PPO v6_3_1 (학습용).

가상 학생 환경 + 베이지안 숙련도 추정 + 6차원 State + 9개 Action.
Actor는 Tier별 공통 점수망을 사용하며, Critic은 64x64 MLP를 사용한다.
기존에 5개 독립 시드로 검증한 환경, 보상, PPO 설정을 유지한다.

학습: python ppo_zpd_v6_3_1.py
웹 데모: python -m uvicorn main:app --reload
"""
from __future__ import annotations

import argparse
from collections import deque
from pathlib import Path

import gymnasium as gym
import numpy as np
import pandas as pd
import torch as th
from gymnasium import spaces
from stable_baselines3 import PPO
from stable_baselines3.common.policies import ActorCriticPolicy
from torch import nn


class MultiStudentMathEnv(gym.Env):
    """학생 1명/에피소드, 진단 10문제 + PPO 추천 100문제."""
    TIER_WEIGHTS = np.array([.02, .075, .17, .315, .50, .685, .83, .925, .98])
    ABILITY_GRID = np.linspace(.05, 1., 192)
    metadata = {'render_modes': []}

    def __init__(self, training_mode=True, episode_length=100, diagnostic_count=10,
                 log_events=False):
        super().__init__()
        self.training_mode = training_mode
        self.episode_length = episode_length
        self.diagnostic_count = diagnostic_count
        self.log_events = log_events
        self.action_space = spaces.Discrete(9)
        self.observation_space = spaces.Box(0., 1., shape=(6,), dtype=np.float32)
        self.event_log = []
        self.student = None
        self.steps = 0
        self.episode = 0
        self._diagnosing = False

    @classmethod
    def zpd_threshold(cls, tier):
        w = cls.TIER_WEIGHTS; i = tier-1
        spacing = w[1]-w[0] if i == 0 else w[8]-w[7] if i == 8 else min(w[i]-w[i-1],w[i+1]-w[i])
        return float(.85*spacing)

    @classmethod
    def zpd_status(cls, ability, tier):
        gap = ability-cls.TIER_WEIGHTS[tier-1]
        threshold = cls.zpd_threshold(tier)
        if -threshold <= gap <= threshold/2: return 'appropriate'
        return 'too_easy' if gap > threshold/2 else 'too_hard'

    @classmethod
    def deterministic_correct_prob(cls, ability, tier):
        """숙련도와 문제 난이도에 따른 정답 확률."""
        gap = np.asarray(ability)-cls.TIER_WEIGHTS[tier-1]
        p = .1 + .9/(1.+np.exp(-12.0*gap-.2))
        return np.clip(p, .02, .99)

    @classmethod
    def hint_probability(cls, p, errors):
        return np.clip(.1+.50*(1.-p)+.04*min(errors, 3), .1, .8)

    @classmethod
    def expected_time(cls, tier):
        return max(float(tier**3), 5.)

    @staticmethod
    def relative_time(t, expected):
        return float(np.clip(t/max(expected,1.)/2., 0., 1.))

    def make_student(self, ability=None):
        if ability is None:
            bins = [(0.05,.25),(.25,.45),(.45,.65),(.65,.85),(.85,.95),(.95,.999)]
            probs = [.18,.16,.16,.16,.16,.18] if self.training_mode else None
            if not self.training_mode: bins = [(0.05,.25),(.25,.45),(.45,.65),(.65,.85),(.85,.995)]
            idx = int(self.np_random.choice(len(bins), p=probs))
            ability = float(self.np_random.uniform(*bins[idx]))
        grid = self.ABILITY_GRID
        posterior = np.exp(-.5*((grid-.5)/.28)**2)
        posterior /= posterior.sum()
        estimate = float(posterior@grid)
        return dict(actual=float(ability), initial=float(ability), posterior=posterior,
                    estimate=estimate, std=float(np.sqrt(posterior@(grid-estimate)**2)),
                    errors=0, correct_streak=0, previous_tier=5, last_time=125.,
                    last_hint=0, results=deque(maxlen=10), hints=deque(maxlen=10))

    def observation(self):
        s=self.student
        accuracy=float(np.mean(s['results'])) if s['results'] else .5
        return np.array([s['estimate'], accuracy,
                         self.relative_time(s['last_time'], self.expected_time(s['previous_tier'])),
                         min(s['errors'], 5)/5.,
                         self.TIER_WEIGHTS[s['previous_tier']-1],
                         float(s['last_hint'])], dtype=np.float32)

    def update_posterior(self, prior, tier, correct, hint, errors):
        """예상 성장과 관측 우도를 반영한 베이지안 갱신."""
        g=self.ABILITY_GRID
        p=self.deterministic_correct_prob(g,tier)
        hint_p=self.hint_probability(p,errors)
        p_hint=np.clip(p+(self.zpd_threshold(tier)),.02,.99)
        challenge=np.exp(-.5*((p-.50)/.22)**2)
        growth=.001*(1.-g)**1.5*challenge*(p<.85)
        drift=growth*((1.-hint_p)*p+.5*hint_p*p_hint)
        positions=(np.clip(g+drift,g[0],g[-1])-g[0])/(g[1]-g[0])
        lo=np.floor(positions).astype(int)
        hi=np.minimum(lo+1,len(g)-1)
        ratio=positions-lo
        predicted=np.zeros_like(prior)
        np.add.at(predicted,lo,prior*(1.-ratio))
        np.add.at(predicted,hi,prior*ratio)
        predicted=.96*predicted+.02*np.r_[predicted[0],predicted[:-1]]+.02*np.r_[predicted[1:],predicted[-1]]
        p_observed=np.clip(p+(self.zpd_threshold(tier) if hint else 0.),.02,.99)
        likelihood=p_observed if correct else 1.-p_observed
        posterior=predicted*np.maximum(likelihood,1e-9)
        posterior/=posterior.sum()
        estimate=float(posterior@g)
        std=float(np.sqrt(posterior@(g-estimate)**2))
        return posterior, estimate, std

    def reward_components(self, tier, obs, prior, correct=None, hint=None, posterior_after=None):
        """ZPD, 도전, 성장, 회복, 응답, 추정 정보량 기반 보상."""
        estimate=float(obs[0]); errors=int(round(float(obs[3])*5))
        diff=float(self.TIER_WEIGHTS[tier-1]); threshold=self.zpd_threshold(tier)
        gap=estimate-diff; severity=min(errors,5)/5.
        zpd_score=float(np.exp(-.5*((gap+threshold/4.)/(.75*threshold))**2))
        zpd_reward=(1.-.85*severity)*2.4*zpd_score
        tier_reward=(1.-.85*severity)*1.4*(tier-1)/8.*zpd_score
        g=self.ABILITY_GRID
        p=self.deterministic_correct_prob(g,tier)
        h=self.hint_probability(p,errors)
        p_hint=np.clip(p+threshold,.02,.99)
        challenge=np.exp(-.5*((p-.50)/.22)**2)
        growth=.001*(1.-g)**1.5*challenge*(p<.85)
        expected_growth=float(prior@(growth*((1.-h)*p+.5*h*p_hint)))
        growth_reward=float(np.clip(300.*expected_growth,0.,.18))
        p_at_estimate=float(self.deterministic_correct_prob(estimate,tier))
        success_goal=.75+.05*severity
        recovery_reward=5.*severity*float(np.exp(-.5*((p_at_estimate-success_goal)/.22)**2))
        recovery_reward+=2.5*severity/(1.+np.exp(-gap/.07))
        response_reward=0.
        if correct is not None:
            response_reward=.18*float(correct)-.06*float(hint)
            response_reward-=.18*severity*(1.-float(correct))
        info_reward=0.
        if posterior_after is not None:
            prior_mean=float(prior@g)
            prior_std=float(np.sqrt(prior@(g-prior_mean)**2))
            post_mean=float(posterior_after@g)
            post_std=float(np.sqrt(posterior_after@(g-post_mean)**2))
            info_reward=.04*float(np.clip((prior_std-post_std)/.05,-1.,1.))
        return {'zpd':zpd_reward,'tier':tier_reward,'growth':growth_reward,
                'recovery':recovery_reward,'response':response_reward,'information':info_reward}

    def reset(self, seed=None, options=None):
        super().reset(seed=seed)
        opts=options or {}
        self.student=self.make_student(opts.get('actual_ability'))
        self.episode+=1
        self.steps=0
        self._diagnosing=True
        for _ in range(self.diagnostic_count):
            self.step(int(self.np_random.integers(9)))
        self._diagnosing=False
        self.steps=0
        self.student['initial']=self.student['actual']
        return self.observation(), {}

    def step(self, action):
        tier=int(action)+1
        if not 1<=tier<=9: raise ValueError('행동은 0~8이어야 합니다.')
        s=self.student; before=self.observation(); prior=s['posterior'].copy()
        prev_actual=s['actual']; err=s['errors']
        base=float(self.deterministic_correct_prob(prev_actual,tier))
        if tier<=7: base=float(np.clip(base+self.np_random.normal(0.,.03 if tier<=2 else .05),.02,.99))
        h_prob=float(self.hint_probability(base,err))
        hint=int(self.np_random.random()<h_prob)
        p_eff=float(np.clip(base+(self.zpd_threshold(tier) if hint else 0.),.02,.99))
        correct=int(self.np_random.random()<p_eff)
        e_time=self.expected_time(tier)
        base_time=e_time*(1.-.15*(prev_actual-self.TIER_WEIGHTS[tier-1]))*(1.1 if hint else 1.)
        solve_time=float(max(5.,self.np_random.normal(base_time,max(e_time*(.10 if correct else .20),1.))))
        growth=0.
        if correct and base<.85:
            challenge=float(np.exp(-.5*((base-.50)/.22)**2))
            time_factor=float(np.clip(1.15-.15*solve_time/e_time,.70,1.15))
            growth=.001*(1.-prev_actual)**1.5*challenge*time_factor*(.5 if hint else 1.)
        s['actual']=float(np.clip(prev_actual+growth,.05,1.))
        s['posterior'],s['estimate'],s['std']=self.update_posterior(prior,tier,bool(correct),bool(hint),err)
        s['errors']=0 if correct else err+1
        s['correct_streak']=s['correct_streak']+1 if correct else 0
        s['last_hint']=hint; s['last_time']=solve_time; s['previous_tier']=tier
        s['results'].append(correct);s['hints'].append(hint)
        components=self.reward_components(tier,before,prior,correct,hint,s['posterior'])
        reward=float(sum(components.values()))
        if not self._diagnosing:
            self.steps+=1
            if self.log_events:
                self.event_log.append(dict(episode=self.episode,step=self.steps,
                    estimate=float(before[0]),actual=prev_actual,errors_before=err,
                    tier=tier,correct=correct,hint=hint,reward=reward,
                    zpd=int(self.zpd_status(float(before[0]),tier)=='appropriate'),
                    ability_gain=float(s['actual']-prev_actual)))
        done=self.steps>=self.episode_length and not self._diagnosing
        info={'tier':tier,'correct':correct,'hint':hint,'actual_ability':s['actual'],
              'estimated_ability':s['estimate'],'reward_components':components}
        return self.observation(),reward,done,False,info


class TierSharedActionHead(nn.Module):
    """9개 Tier에 *같은* 신경망을 적용하여 Categorical logits를 만든다.

    후보별 입력: [6차원 학생 State, 후보 난이도, 상대 난이도, 정규화된 상대 난이도].
    여기서 후보 난이도는 환경의 TIER_WEIGHTS이며, 정답 Action 레이블은 사용하지 않는다.
    """

    def __init__(self):
        super().__init__()
        weights = MultiStudentMathEnv.TIER_WEIGHTS
        thresholds = [MultiStudentMathEnv.zpd_threshold(t) for t in range(1, 10)]
        self.register_buffer('tier_weights', th.tensor(weights, dtype=th.float32).view(1, 9))
        self.register_buffer('thresholds', th.tensor(thresholds, dtype=th.float32).view(1, 9))
        # 6차원 상태 + 난이도 가중치 + 원시 gap + 정규화 gap = 9차원 후보 특성
        self.scorer = nn.Sequential(
            nn.Linear(9, 64), nn.Tanh(),
            nn.Linear(64, 64), nn.Tanh(),
            nn.Linear(64, 1),
        )
        # SB3의 기본 Categorical head와 마찬가지로 초기 logit의 편향을 작게 둔다.
        for layer in self.scorer:
            if isinstance(layer, nn.Linear):
                nn.init.orthogonal_(layer.weight, gain=2**0.5)
                nn.init.zeros_(layer.bias)
        nn.init.orthogonal_(self.scorer[-1].weight, gain=0.01)

    def forward(self, student_state):
        if student_state.ndim != 2 or student_state.shape[1] != 6:
            raise ValueError(f'Actor 입력은 [batch, 6]이어야 합니다: {tuple(student_state.shape)}')
        batch_size = student_state.shape[0]
        state_per_tier = student_state.unsqueeze(1).expand(-1, 9, -1)
        weights = self.tier_weights.expand(batch_size, -1)
        gap = student_state[:, :1] - weights  # 추정 숙련도 - 후보 Tier 난이도
        normalized_gap = th.tanh(gap / self.thresholds / 3.0)
        candidates = th.cat([
            state_per_tier,
            weights.unsqueeze(-1),
            (gap / 0.30).unsqueeze(-1),
            normalized_gap.unsqueeze(-1),
        ], dim=-1)
        return self.scorer(candidates).squeeze(-1)


class TierSharedActorPolicy(ActorCriticPolicy):
    """순수 PPO Actor만 Tier 공유 점수망으로 교체하고 Critic은 64x64 MLP 유지."""

    def __init__(self, *args, **kwargs):
        # pi=[]는 Actor의 기존 MLP를 Identity로 만들어 원본 State를 action_net에 전달.
        # vf=[64,64]는 v6_3의 Critic과 동일한 구조.
        kwargs.setdefault('net_arch', dict(pi=[], vf=[64, 64]))
        super().__init__(*args, **kwargs)

    def _build(self, lr_schedule):
        # SB3가 Critic, 분포, optimizer 등 표준 PPO 구성요소를 초기화한다.
        super()._build(lr_schedule)
        if self.mlp_extractor.latent_dim_pi != 6:
            raise ValueError('TierSharedActorPolicy는 6차원 State가 필요합니다.')
        # PPO가 categorical logits를 얻는 action_net만 교체한다.
        self.action_net = TierSharedActionHead().to(self.device)
        # 위에서 교체한 새 Actor 파라미터가 반드시 optimizer에 포함되도록 재구성.
        self.optimizer = self.optimizer_class(
            self.parameters(), lr=lr_schedule(1), **self.optimizer_kwargs
        )




def baseline_action(name, obs, env, rng):
    """성능 비교 정책: Random / Easy / ZPD Rule."""
    if name == "Random":
        return int(rng.integers(9))

    estimate = float(obs[0])
    if name == "Easy":
        eligible = [tier for tier in range(1, 10)
                    if env.TIER_WEIGHTS[tier - 1] <= estimate - .18]
        return (max(eligible) if eligible else 1) - 1

    matches = [tier for tier in range(1, 10)
               if env.zpd_status(estimate, tier) == "appropriate"]
    if matches:
        return min(matches, key=lambda tier: abs(
            estimate - env.TIER_WEIGHTS[tier - 1] + env.zpd_threshold(tier) / 4
        )) - 1
    return int(np.argmin([
        abs(env.TIER_WEIGHTS[tier - 1] - estimate - env.zpd_threshold(tier) / 4)
        for tier in range(1, 10)
    ]))


def evaluate(model, n_students=50, seed=142):
    """PPO와 3개 기준 정책을 동일한 초기 학생·시드 조건에서 비교한다."""
    records = []
    for student in range(n_students):
        for name in ("PPO", "ZPD Rule", "Random", "Easy"):
            env = MultiStudentMathEnv(training_mode=False, log_events=True)
            try:
                obs, _ = env.reset(seed=seed + student)
                initial_ability = env.student["actual"]
                rng = np.random.default_rng(seed + student + 9999)

                done = False
                while not done:
                    if name == "PPO":
                        action = int(np.asarray(
                            model.predict(obs, deterministic=True)[0]
                        ).item())
                    else:
                        action = baseline_action(name, obs, env, rng)
                    obs, _, done, _, _ = env.step(action)

                log = pd.DataFrame(env.event_log)
                records.append({
                    "policy": name,
                    "student": student,
                    "ability_gain": float(env.student["actual"] - initial_ability),
                    "accuracy": float(log.correct.mean()),
                    "zpd_rate": float(log.zpd.mean()),
                    "avg_tier": float(log.tier.mean()),
                    "hint_rate": float(log.hint.mean()),
                })
            finally:
                env.close()

    details = pd.DataFrame(records)
    summary = details.groupby("policy", as_index=False).agg(
        ability_gain=("ability_gain", "mean"),
        accuracy=("accuracy", "mean"),
        zpd_rate=("zpd_rate", "mean"),
        avg_tier=("avg_tier", "mean"),
        hint_rate=("hint_rate", "mean"),
    )
    return summary, details


def train(args):
    """PPO를 처음부터 학습하고 학습 기록, 비교 결과, 모델 ZIP을 저장한다."""
    output_dir = Path(args.output)
    model_path = output_dir / "ppo_zpd_v6_3_1.zip"
    if model_path.exists():
        raise FileExistsError(
            f"기존 학습 모델 보호: {model_path}\n"
            "새로운 --output 경로로 학습하세요."
        )
    output_dir.mkdir(parents=True, exist_ok=True)

    env = MultiStudentMathEnv(training_mode=True, log_events=True)
    try:
        # 5개 시드 검증 때와 동일한 PPO 파라미터.
        model = PPO(
            TierSharedActorPolicy,
            env,
            learning_rate=1e-4,
            n_steps=2048,
            batch_size=256,
            n_epochs=5,
            gamma=0,
            gae_lambda=0.95,
            clip_range=0.15,
            ent_coef=0.02,
            target_kl=0.025,
            verbose=0,
            seed=args.seed,
        )

        history = []
        for epoch in range(1, args.epochs + 1):
            env.event_log.clear()
            model.learn(total_timesteps=args.steps, reset_num_timesteps=False)
            events = pd.DataFrame(env.event_log)
            if events.empty:
                raise RuntimeError("학습 이벤트가 기록되지 않았습니다.")
            row = {
                "epoch": epoch,
                "steps": model.num_timesteps,
                "reward": float(events.reward.mean()),
                "zpd_rate": float(events.zpd.mean()),
                "accuracy": float(events.correct.mean()),
                "avg_tier": float(events.tier.mean()),
            }
            history.append(row)
            print(
                f"Epoch {epoch:02d}/{args.epochs} | Steps {model.num_timesteps:,} | "
                f"보상 {row['reward']:.3f} | ZPD {row['zpd_rate']:.1%} | "
                f"정답률 {row['accuracy']:.1%}"
            )

        pd.DataFrame(history).to_csv(
            output_dir / "training_history.csv", index=False, encoding="utf-8-sig"
        )
        model.save(str(model_path))
        print(f"\n[PPO 학습 모델 저장] {model_path}")

        if not args.skip_eval:
            # 검증 실험과 같은 평가 시드 규칙: 학습 시드 + 100.
            summary, details = evaluate(
                model, n_students=args.eval_students, seed=args.seed + 100
            )
            summary.to_csv(
                output_dir / "comparison_summary.csv",
                index=False, encoding="utf-8-sig",
            )
            details.to_csv(
                output_dir / "comparison_by_student.csv",
                index=False, encoding="utf-8-sig",
            )
            print("\n[정책 비교]\n" + summary.to_string(index=False))
    finally:
        env.close()


def main():
    parser = argparse.ArgumentParser(
        description="ZPD 기반 수학 문제 추천 PPO v6_3_1 학습"
    )
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--steps", type=int, default=4096)
    parser.add_argument("--eval-students", type=int, default=50)
    parser.add_argument("--skip-eval", action="store_true")
    parser.add_argument("--output", default="ppo_zpd_results_v6_3_1")
    args = parser.parse_args()
    if args.epochs < 1 or args.steps < 2048 or args.steps % 2048:
        parser.error("--epochs >= 1, --steps >= 2048이고 steps는 2048의 배수여야 합니다.")
    if args.eval_students < 1:
        parser.error("--eval-students는 1 이상이어야 합니다.")
    train(args)


if __name__ == "__main__":
    main()

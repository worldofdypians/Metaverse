import { useEffect, useRef, useState } from "react";
import { bsc } from "wagmi/chains";
import {
  readContract,
  writeContract,
  waitForTransactionReceipt,
  switchChain,
  getConnection,
} from "@wagmi/core";
import axios from "axios";
import { wagmiClient } from "../../wagmiConnectors";
import "./_dypianheist.scss";
import vaultOpenSfx from "./assets/vaultOpen.wav";
import vaultRewardSfx from "./assets/vaultReward.wav";

const playSfx = (src) => new Audio(src).play().catch(() => {}); // autoplay can be blocked, never break the flow

const HEIST_API = "https://worldofdypianswebevents-fmg3f9gwezcvbxgg.westeurope-01.azurewebsites.net/api";
export const HEIST_GET_URL =`${HEIST_API}/DypiansHeistGet?code=4E9XTXrwChMxb3f59-2GPgIMlh1MlnqL3a5u3-RD3uHrAzFu15uzQw%3D%3D`;
const HEIST_CLAIM_URL = `${HEIST_API}/DypiansHeistClaim?code=ZxL2JXcEtlSPYsGBi5ff7rJn0PUGZFDMz4bjgL5AOxilAzFuQ3qagw%3D%3D`;
const CLAIM_RETRIES = 6; // backend may not see the tx right away
const SPIN_MS = 1550;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const APPROVE_CRACKS = 100n; // one-time approval covers 100 cracks (10 days at the daily limit)

const read = (address, abi, functionName, args = []) =>
  readContract(wagmiClient, { address, abi, functionName, args, chainId: bsc.id });

const write = async (address, abi, functionName, args = []) => {
  const account = getConnection(wagmiClient);
  if (account?.chainId !== bsc.id) await switchChain(wagmiClient, { chainId: bsc.id });
  const hash = await writeContract(wagmiClient, {
    address, abi, functionName, args, account: account?.address, chainId: bsc.id,
  });
  const receipt = await waitForTransactionReceipt(wagmiClient, { hash, chainId: bsc.id });
  if (receipt.status !== "success") throw new Error("Transaction reverted");
  return receipt;
};

const TIERS = [
  { id: "street", tier: "Street Haul", color: "#3de0ff", interior: "#0f4a66", glow: "rgba(61,224,255,.35)", odds: "60%", w: 60, desc: "2,500 Points", points: 2500, stars: 0, wod: 0 },
  { id: "crew", tier: "Crew Cut", color: "#b896ff", interior: "#3a1f80", glow: "rgba(169,123,255,.4)", odds: "28%", w: 28, desc: "10,000 Points + 5 Stars", points: 10000, stars: 5, wod: 0 },
  { id: "vault", tier: "Vault Score", color: "#ff6fb5", interior: "#6a1048", glow: "rgba(255,79,163,.45)", odds: "10%", w: 10, desc: "25,000 Points + 50 Stars", points: 25000, stars: 50, wod: 0 },
  { id: "kingpin", tier: "Kingpin Jackpot", color: "#f5c542", interior: "#6a4a05", glow: "rgba(245,197,66,.5)", odds: "2%", w: 2, desc: "$100", points: 0, stars: 0, wod: 100 },
];
const DAILY_CRACKS = 10;

// "What's inside" card
const INSIDE = [
  { name: "Leaderboard Points", desc: "20,000 to 80,000 every heist", odds: "100%", color: "#3de0ff" },
  { name: "Bonus Stars", desc: "100 to 200 Stars", odds: "30%", color: "#f5c542" },
];

const fmt = (n) => Number(n).toLocaleString("en-US");

const num = (...vals) => {
  const v = vals.find((x) => x !== undefined && x !== null && !isNaN(Number(x)));
  return v === undefined ? undefined : Number(v);
};

// Maps a heist entry / claim response from the backend onto one of the TIERS,
// keeping the amounts the backend actually awarded.
// Backend shape: { rewards: [{ rewardType: "Points" | "Stars" | <money>, reward: "65598" }] }
const sumRewards = (rewards) =>
  rewards.reduce(
    (s, r) => {
      const type = String(r?.rewardType ?? "").toLowerCase();
      const amount = Number(r?.reward) || 0;
      if (type.includes("point")) s.points += amount;
      else if (type.includes("star")) s.stars += amount;
      else s.wod += amount; // money / usd / cash reward
      return s;
    },
    { points: 0, stars: 0, wod: 0 }
  );

const describe = ({ points, stars, wod }) =>
  [points && `${fmt(points)} Points`, stars && `${fmt(stars)} Stars`, wod && `$${fmt(wod)}`]
    .filter(Boolean)
    .join(" + ") || "-";

export const toHaul = (raw) => {
  const h = raw?.heist ?? raw ?? {};
  const name = String(h.tier ?? h.tierId ?? h.rewardTier ?? "").toLowerCase();
  const fromArray = Array.isArray(h.rewards) ? sumRewards(h.rewards) : null;
  const points = fromArray ? fromArray.points : num(h.points, h.pointsReward, h.rewardPoints);
  const stars = fromArray ? fromArray.stars : num(h.stars, h.starsReward, h.rewardStars);
  const wod = fromArray ? fromArray.wod : num(h.usd, h.money, h.cash, h.wod, h.usdReward, h.rewardUsd, h.amount);

  // pick the tier (colors / background) from the amounts: money = jackpot, else highest tier reached
  const tier =
    (name &&
      TIERS.find((t) => name === t.id || name.replace(/[\s_-]/g, "") === t.tier.toLowerCase().replace(/\s/g, ""))) ||
    (name && TIERS.find((t) => name.includes(t.id))) ||
    (wod > 0 && TIERS.find((t) => t.wod > 0)) ||
    TIERS.find((t) => t.points === points && t.stars === (stars ?? 0)) ||
    [...TIERS].reverse().find((t) => !t.wod && (points ?? 0) >= t.points) ||
    TIERS[0];

  const amounts = { points: points ?? tier.points, stars: stars ?? tier.stars, wod: wod ?? tier.wod };
  return {
    ...tier,
    ...amounts,
    desc: describe(amounts),
    crackNumber: h.crackNumber,
    date: h.date ?? h.timestamp ?? h.createdAt ?? h.claimedAt ?? h.time,
  };
};

export const isTodayUtc = (date) => {
  if (!date) return true; // no date on the entry: assume the API only returns today's
  const d = new Date(date);
  return isNaN(d) || d.toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);
};

const untilUtcMidnight = () => {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${String(m).padStart(2, "0")}m`;
};

const bolts = Array.from({ length: 10 }, (_, i) => {
  const a = (i / 10) * Math.PI * 2;
  return { left: 170 + Math.cos(a) * 151 - 8, top: 170 + Math.sin(a) * 151 - 8 };
});

const ticks = Array.from({ length: 36 }, (_, j) => {
  const long = j % 3 === 0;
  return {
    top: long ? 3 : 5,
    height: long ? 12 : 7,
    background: j === 0 ? "#ff3d9a" : "rgba(30,24,70,.75)",
    transformOrigin: `1px ${long ? 87 : 85}px`,
    transform: `rotate(${j * 10}deg)`,
  };
});

const PointsIcon = () => (
  <img className="dh-logo" src="https://cdn.worldofdypians.com/wod/ai-points-reward-active.webp" alt="" />
);
const StarsIcon = () => (
  <img className="dh-logo" src="https://cdn.worldofdypians.com/wod/ai-star-reward-active.webp" alt="" />
);
const CashIcon = () => (
  <img className="dh-logo" src="https://cdn.worldofdypians.com/wod/ai-reward-active.webp" alt="" />
);

const Stat = ({ icon, value, label }) => (
  <div className="d-flex align-items-center gap-3">
    {icon}
    <div className="d-flex flex-column align-items-start">
      <span className="dh-russo dh-stat-value">{value}</span>
      <span className="dh-muted">{label}</span>
    </div>
  </div>
);

const DypianHeist = ({ onClose, onConnectWallet, coinbase, wallet, email, chainId, history, take, setHistory, setTake, fetchHeists }) => {
  const [phase, setPhase] = useState("idle"); // idle | approving | confirming | spinning | open
  const [dialAngle, setDialAngle] = useState(0);
  const [limit, setLimit] = useState(DAILY_CRACKS);
  const [left, setLeft] = useState(null); // null until read from the contract
  const [reward, setReward] = useState(null);
  const [countdown, setCountdown] = useState(untilUtcMidnight());
  const timers = useRef([]);
  const [selectedCrack, setSelectedCrack] = useState(null); // crackNumber picked from the daily boxes
  const haulsRef = useRef(null);

  // scroll the picked haul into view inside the list (not the whole page)
  useEffect(() => {
    const list = haulsRef.current;
    const el = list?.querySelector(".dh-haul.selected");
    if (el) list.scrollTo({ top: el.offsetTop - list.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
  }, [selectedCrack]);

  const refreshCracks = () => {
    if (!coinbase) return;
    const heist = window.config.dypians_heist_address;
    Promise.all([
      read(heist, window.DYPIANS_HEIST_ABI, "getRemainingCracks", [coinbase]),
      read(heist, window.DYPIANS_HEIST_ABI, "DAILY_LIMIT"),
    ])
      .then(([r, l]) => {
        setLeft(Number(r));
        setLimit(Number(l));
      })
      .catch(console.error);
  };

  useEffect(refreshCracks, [coinbase]);

  const claimReward = async (transactionHash) => {
    let lastError;
    for (let i = 0; i < CLAIM_RETRIES; i++) {
      try {
        const { data } = await axios.post(HEIST_CLAIM_URL, { transactionHash, emailAddress: email, chainId: "bnb" });
        if (data?.result === "false" || data?.result === false) throw new Error(data?.description || data?.message);
        return data;
      } catch (e) {
        lastError = e;
        const status = e?.response?.status;
        if (status && status !== 400) break; // only retry while the backend hasn't seen the tx yet
        await sleep(2000);
      }
    }
    const d = lastError?.response?.data;
    throw new Error(d?.description || d?.message || lastError?.message || "Reward couldn't be collected");
  };

  useEffect(() => {
    const id = setInterval(() => setCountdown(untilUtcMidnight()), 1000);
    return () => {
      clearInterval(id);
      timers.current.forEach(clearTimeout);
    };
  }, []);

  const used = left === null ? 0 : limit - left;
  const isOpen = phase === "open";
  const busy = ["approving", "confirming", "spinning"].includes(phase);
  const wrongWallet = !!coinbase && !!wallet && coinbase.toLowerCase() !== wallet.toLowerCase();
  const wrongChain = !!coinbase && chainId !== bsc.id;

  const switchToBnb = () =>
    switchChain(wagmiClient, { chainId: bsc.id }).catch((e) =>
      window.alertify?.error(e?.shortMessage || e?.message)
    );

  const crack = async () => {
    if (!coinbase || !email || wrongWallet || !left) return;
    const heist = window.config.dypians_heist_address;
    const wod = window.config.wod_token_address;
    let hash;
    try {
      setPhase("confirming");
      const [cost, allowance] = await Promise.all([
        read(heist, window.DYPIANS_HEIST_ABI, "COST_PER_CRACK"),
        read(wod, window.TOKEN_ABI, "allowance", [coinbase, heist]),
      ]);
      if (allowance < cost) {
        setPhase("approving");
        await write(wod, window.TOKEN_ABI, "approve", [heist, cost * APPROVE_CRACKS]);
        setPhase("confirming");
      }
      const receipt = await write(heist, window.DYPIANS_HEIST_ABI, "crackVault");
      console.log("Heist crack receipt:", receipt);
      hash = receipt.transactionHash;
    } catch (e) {
      console.error(e);
      window.alertify?.error(e?.shortMessage || e?.message);
      setPhase("idle");
      return;
    }
    setLeft((l) => l - 1);
    refreshCracks();
    setPhase("spinning");
    playSfx(vaultOpenSfx);
    setDialAngle((a) => a + 1080 + Math.floor(Math.random() * 360));
    try {
      const [data] = await Promise.all([claimReward(hash), sleep(SPIN_MS)]);
      console.log("Heist claim response:", data);
      const t = toHaul(data);
      setReward(t);
      setHistory((h) => [t, ...h]);
      setTake((s) => ({ points: s.points + t.points, stars: s.stars + t.stars, wod: s.wod + t.wod }));
      setPhase("open");
      playSfx(vaultRewardSfx);
    } catch (e) {
      console.error(e);
      window.alertify?.error(`${e?.message}. Your crack was paid (tx ${hash.slice(0, 10)}...), contact support if the reward doesn't show up.`);
      setPhase("idle");
    }
    fetchHeists();
  };

  const onMain = () => {
    if (!coinbase) return onConnectWallet?.();
    if (busy || wrongWallet) return;
    if (!isOpen) return wrongChain ? switchToBnb() : crack();
    setPhase("idle");
    if (left > 0) timers.current.push(setTimeout(crack, 700));
  };

  let btnLabel = "CRACK THE VAULT";
  let btnHint = `${left} of ${limit} daily cracks left · 1 WOD per crack`;
  if (!coinbase) {
    btnLabel = "CONNECT WALLET";
    btnHint = "Connect your wallet to crack the vault";
  } else if (wrongWallet) {
    btnLabel = "WRONG WALLET";
    btnHint = "Use the wallet linked to your game profile";
  } else if (!email) {
    btnLabel = "LOADING...";
    btnHint = "Loading your game profile";
  } else if (wrongChain && !isOpen) {
    btnLabel = "SWITCH TO BNB CHAIN";
    btnHint = "The heist runs on BNB Chain";
  } else if (left === null) {
    btnLabel = "LOADING...";
    btnHint = "Checking your daily cracks";
  } else if (left === 0 && phase === "idle") {
    btnLabel = `UNLOCKS IN ${countdown}`;
    btnHint = "Daily limit reached. Your cracks reset at 00:00 UTC.";
  }
  if (phase === "approving") {
    btnLabel = "APPROVING WOD...";
    btnHint = "One-time approval, confirm in your wallet";
  }
  if (phase === "confirming") {
    btnLabel = "CONFIRMING...";
    btnHint = "Confirm the 1 WOD transaction in your wallet";
  }
  if (phase === "spinning") {
    btnLabel = "CRACKING...";
    btnHint = "Dial is turning";
  }
  if (isOpen) {
    btnLabel = left > 0 ? "CRACK AGAIN" : "LOCK IT UP";
    btnHint = "Added to your account";
  }
  const btnMuted = busy || wrongWallet || (phase === "idle" && !left && !wrongChain);

  const rewardRows = reward
    ? [
        reward.points > 0 && { icon: <PointsIcon />, value: `+${fmt(reward.points)}`, label: "Points" },
        reward.stars > 0 && { icon: <StarsIcon />, value: `+${fmt(reward.stars)}`, label: "Stars" },
        reward.wod > 0 && { icon: <CashIcon />, value: `$${fmt(reward.wod)}`, label: "Rewards" },
      ].filter(Boolean)
    : [];

  return (
    <div className="dh-overlay" onClick={onClose}>
      <div className="dh-popup" onClick={(e) => e.stopPropagation()}>
        <div className="dh-bg" />
        <div className="dh-bg-shade" />

        <div className="dh-content">
          <header className="dh-header">
            <h1 className="dh-title dh-russo">HEIST GTA VI</h1>
            {left === 0 && phase !== "spinning" && (
              <div className="dh-timer">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f5c542" strokeWidth="2" strokeLinecap="round">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <span style={{ color: "#ffd96b" }}>
                  Vault locked. Cracks reset in
                </span>
                <span className="dh-russo dh-timer-value">{countdown}</span>
              </div>
            )}
          </header>

          <div className="dh-grid">
            <section className="dh-col dh-stats">
              <div className="dh-card">
                <p className="dh-label">Today's take</p>
                <Stat icon={<PointsIcon />} value={fmt(take.points)} label="Points" />
                <Stat icon={<StarsIcon />} value={fmt(take.stars)} label="Stars" />
              </div>
              <div className="dh-card">
                <div className="d-flex justify-content-between align-items-baseline">
                  <p className="dh-label">What's inside</p>
                  <span className="dh-muted" style={{ fontSize: 11 }}>Drop rate</span>
                </div>
                {INSIDE.map((t) => (
                  <div key={t.name} className="d-flex align-items-center gap-3">
                    <div className="dh-tier-bar" style={{ background: t.color, boxShadow: `0 0 10px ${t.color}` }} />
                    <div className="d-flex flex-column flex-grow-1" style={{ minWidth: 0 }}>
                      <span className="dh-tier-name">{t.name}</span>
                      <span className="dh-tier-desc">{t.desc}</span>
                    </div>
                    <span className="dh-russo" style={{ fontSize: 14, color: t.color }}>{t.odds}</span>
                  </div>
                ))}
                <p className="dh-muted mb-0" style={{ fontSize: 11 }}>Every crack pays out. No empty vaults.</p>
              </div>
            </section>

            <section className="dh-center">
              <div
                className="dh-glow"
                style={{ background: `radial-gradient(circle, ${isOpen && reward ? reward.glow : "rgba(123,60,255,.35)"} 0%, transparent 62%)` }}
              />
              <div className="dh-safe">
                <div className="dh-safe-body" />
                <div className="dh-hinge" style={{ top: 92 }} />
                <div className="dh-hinge" style={{ bottom: 92 }} />

                <div
                  className="dh-interior"
                  style={{ background: `radial-gradient(circle at 50% 45%, ${isOpen && reward ? reward.interior : "#1a1240"} 0%, #0b0720 70%)` }}
                >
                  {isOpen && reward && (
                    <>
                      <div className={`dh-tier-bg dh-${reward.id}`} />
                      <div className="dh-tier-shade" />
                    </>
                  )}
                  <div className="dh-rays" />
                  {isOpen && reward && (
                    <div className="dh-reward">
                      {/* <span className="dh-reward-tier" style={{ borderColor: reward.color, color: reward.color }}>
                        {reward.tier}
                      </span> */}
                      <div className="dh-reward-box">
                        {rewardRows.map((w) => (
                          <Stat key={w.label} icon={w.icon} value={w.value} label={w.label} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="dh-door" style={{ transform: isOpen ? "rotateY(-112deg)" : "rotateY(0deg)" }}>
                  <div className="dh-door-ring" />
                  <div className="dh-door-face" />
                  {bolts.map((b, i) => (
                    <div key={i} className="dh-bolt" style={b} />
                  ))}
                  <div className="dh-pointer" />
                  <div className="dh-dial" style={{ transform: `rotate(${dialAngle}deg)` }}>
                    {ticks.map((t, i) => (
                      <div key={i} className="dh-tick" style={t} />
                    ))}
                    <div className="dh-spoke" />
                    <div className="dh-spoke" style={{ transform: "rotate(60deg)" }} />
                    <div className="dh-spoke" style={{ transform: "rotate(-60deg)" }} />
                    <div className="dh-knob" style={{ transform: `rotate(-${dialAngle}deg)` }}>
                      <span className="dh-russo">D</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="d-flex flex-column align-items-center gap-2 position-relative">
                <button
                  className={`dh-btn dh-main-btn dh-russo ${btnMuted ? "muted" : ""}`}
                  onClick={onMain}
                >
                  {btnLabel}
                </button>
                <span className="dh-hint">{btnHint}</span>
              </div>
            </section>

            <section className="dh-col dh-side">
              <div className="dh-card dh-card-purple">
                <div className="d-flex justify-content-between align-items-baseline">
                  <p className="dh-label" style={{ color: "#d6ccff" }}>Daily cracks</p>
                  <span style={{ fontSize: 13, color: "#d6ccff" }}>Resets {countdown}</span>
                </div>
                <div className="d-flex align-items-baseline gap-2">
                  <span className="dh-russo dh-cracks">{left ?? "-"}</span>
                  <span style={{ fontSize: 13, color: "#d6ccff" }}>of {limit} left today</span>
                </div>
                <div className="dh-streak">
                  {Array.from({ length: limit }, (_, k) => {
                    const done = k < used;
                    return (
                      <div
                        key={k}
                        className={`dh-day ${done ? "done" : ""} ${k === used ? "today" : ""} ${selectedCrack === k + 1 ? "selected" : ""}`}
                        onClick={() => done && setSelectedCrack((c) => (c === k + 1 ? null : k + 1))}
                      >
                        {done && (
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#2a1a00" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M5 12l5 5L20 7" />
                          </svg>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="dh-card flex-grow-1">
                <p className="dh-label">Your recent hauls</p>
                {history.length === 0 && <p className="dh-muted">Crack the vault to see your hauls here.</p>}
                <div className="dh-hauls" ref={haulsRef}>
                {history.map((h, i) => {
                  const selected = !!selectedCrack && h.crackNumber === selectedCrack && isTodayUtc(h.date);
                  return (
                  <div
                    key={i}
                    className={`dh-haul ${selected ? "selected" : ""}`}
                    style={selected ? { borderColor: h.color, boxShadow: `0 0 12px ${h.glow}` } : undefined}
                  >
                    <span style={{ color: h.color, fontWeight: 600 }}>Heist Score</span>
                    <div className="dh-haul-rewards">
                      {h.points > 0 && (
                        <span className="dh-haul-reward"><PointsIcon />{fmt(h.points)}</span>
                      )}
                      {h.stars > 0 && (
                        <span className="dh-haul-reward"><StarsIcon />{fmt(h.stars)}</span>
                      )}
                      {h.wod > 0 && (
                        <span className="dh-haul-reward"><CashIcon />${fmt(h.wod)}</span>
                      )}
                    </div>
                  </div>
                  );
                })}
                </div>
              </div>
            </section>
          </div>
        </div>

        <div className="dh-frame" />
        <div className="dh-corner tl" />
        <div className="dh-corner bl" />
        <div className="dh-corner br" />
        <div className="dh-notch top" />
        <div className="dh-notch bottom" />
        <div className="dh-notch left" />
        <div className="dh-notch right" />
        <button className="dh-btn dh-close" aria-label="Close" onClick={onClose}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </div>
  );
};

export default DypianHeist;

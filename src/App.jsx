import React, {
  useState, useEffect, useRef, useCallback, useMemo,
  useReducer, useContext, createContext
} from "react";

// ─────────────────────────────────────────────────────────────────────────────
// API
// ─────────────────────────────────────────────────────────────────────────────
const extractJSON = (raw) => {
  const cleaned = raw.replace(/```json|```/g, "").trim();
  const s = cleaned.indexOf("{"), e = cleaned.lastIndexOf("}");
  if (s === -1 || e === -1) throw new Error("No JSON in response");
  return JSON.parse(cleaned.slice(s, e + 1));
};

// Backend URL — change this if you deploy to Railway or use ngrok
const BACKEND_URL = "https://talentsight1-backend-production.up.railway.app";


const callClaude = async (sys, user, maxTokens = 4000, retries = 2) => {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${BACKEND_URL}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sys, user, maxTokens }),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      return data.choices[0].message.content;
    } catch (e) {
      if (attempt === retries) throw new Error(e.message || "API failed");
      await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
    }
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────
const AVATAR_COLOURS = ["#6366f1","#8b5cf6","#ec4899","#f59e0b","#10b981","#3b82f6","#ef4444","#14b8a6"];
const getAvatarColour = n => AVATAR_COLOURS[(n||"?").charCodeAt(0) % AVATAR_COLOURS.length];
const getInitials = n => n ? n.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase() : "?";
const scoreColour = s => s >= 75 ? "#10b981" : s >= 55 ? "#f59e0b" : "#ef4444";
const riskColour  = r => r === "Low" ? "#10b981" : r === "Medium" ? "#f59e0b" : "#ef4444";
const now = () => new Date().toISOString();
const todayStr = () => new Date().toISOString().split("T")[0];

const strSimilarity = (a, b) => {
  a = a.toLowerCase().trim(); b = b.toLowerCase().trim();
  if (a === b) return 1;
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  if (longer.includes(shorter)) return shorter.length / longer.length;
  let matches = 0;
  shorter.split("").forEach(ch => { if (longer.includes(ch)) matches++; });
  return matches / longer.length;
};

// Days since a date string
const daysSince = (dateStr) => {
  const diff = Date.now() - new Date(dateStr).getTime();
  return Math.floor(diff / (1000 * 60 * 60 * 24));
};

const PIPELINE_STAGES = ["Applied","Shortlisted","Interview Scheduled","Offer Made","Hired","Rejected"];
const STAGE_COLOURS = {
  Applied:"#6366f1", Shortlisted:"#3b82f6", "Interview Scheduled":"#f59e0b",
  "Offer Made":"#8b5cf6", Hired:"#10b981", Rejected:"#ef4444"
};
const LOGICAL_NEXT = {
  Applied:["Shortlisted","Rejected"], Shortlisted:["Interview Scheduled","Rejected"],
  "Interview Scheduled":["Offer Made","Rejected"], "Offer Made":["Hired","Rejected"],
  Hired:[], Rejected:["Applied"]
};
const DEFAULT_WEIGHTS = { skillMatch:30, experience:25, interview:20, communication:15, education:10 };

const computeOverall = (scores, weights) => {
  const w = weights || DEFAULT_WEIGHTS;
  return Math.round((scores.skillMatch*w.skillMatch + scores.experience*w.experience +
    scores.interview*w.interview + scores.communication*w.communication + scores.education*w.education) / 100);
};

const computeConfidence = (c) => {
  let conf = 90;
  if (!c.interviewNotes || c.interviewNotes.trim().length < 10) conf -= 15;
  if (c.cv.trim().length < 200) conf -= 10;
  if (!c.cv.includes("20")) conf -= 5;
  return Math.max(conf, 50);
};

// ─────────────────────────────────────────────────────────────────────────────
// AUDIT TRAIL HELPERS
// A score snapshot is immutable once created. Each analysis run produces a new
// snapshot. The current scores object always reflects the latest snapshot, but
// the full history is preserved for audit and comparison purposes.
// ─────────────────────────────────────────────────────────────────────────────
const makeScoreSnapshot = (rawScores, weights, jd, role) => ({
  id: Date.now(),
  timestamp: now(),
  jd: jd,
  role: role,
  weightsUsed: { ...weights },
  rawScores: { ...rawScores },
  overall: computeOverall(rawScores, weights),
});

const SAMPLE_JD = "We are seeking a Senior Marketing Manager to lead brand strategy and digital marketing. 5+ years of B2B marketing experience, proficiency in HubSpot and Salesforce, and a proven track record driving lead generation. SEO/SEM, content marketing, and cross-functional collaboration are essential.";

// Sample candidates now carry scoreHistory arrays
const makeSampleSnapshot = (rawScores) => makeScoreSnapshot(rawScores, DEFAULT_WEIGHTS, SAMPLE_JD, "Senior Marketing Manager");

const SAMPLE_CANDIDATES = [
  { id:1, name:"Ayesha Khan", role:"Senior Marketing Manager", archived:false,
    cv:"Ayesha Khan | Karachi\nMarketing Manager – TechCorp Pakistan (2020–2024)\n- Lead gen +45%, HubSpot + Salesforce for 3 lines\n- Content team of 6, 32% CPL reduction via SEO/SEM\nMarketing Specialist – GrowthCo (2018–2020)\nMBA Marketing – IBA (2018) | BBA – LUMS (2016)\nSKILLS: HubSpot, Salesforce, GA, SEO/SEM",
    interviewNotes:"Excellent communicator. Deep HubSpot knowledge. Strong strategic thinking.",
    scores:{overall:88,skillMatch:91,experience:87,interview:85,communication:90,education:85},
    scoreHistory:[{...makeSampleSnapshot({skillMatch:91,experience:87,interview:85,communication:90,education:85}), overall:88}],
    strengths:["Expert in HubSpot & Salesforce","Proven lead generation results","Strong team leadership"],
    gaps:["Limited international exposure","No direct P&L ownership"],
    insights:["Consistent 4-year tenure","Measurable impact in every role"],
    recommendation:"Strongly Recommend", stage:"Interview Scheduled",
    stageHistory:[{stage:"Applied",date:"2024-01-10"},{stage:"Shortlisted",date:"2024-01-12"},{stage:"Interview Scheduled",date:"2024-01-15"}],
    notes:[], attritionRisk:null, analyzed:true, addedDate:"2024-01-10", scoredWithJD:SAMPLE_JD },
  { id:2, name:"Bilal Ahmed", role:"Senior Marketing Manager", archived:false,
    cv:"Bilal Ahmed | Lahore\nDigital Marketing Lead – StartupXYZ (2022–2024)\n- Social 0→80K in 18 months, $50K/mo ad spend\nMarketing Executive – RetailBrand (2019–2022)\nBBA Marketing – Punjab (2019)\nSKILLS: Social Media, Google/Meta Ads, Basic HubSpot",
    interviewNotes:"Enthusiastic. Strong social media. Limited strategic depth.",
    scores:{overall:67,skillMatch:65,experience:60,interview:72,communication:75,education:62},
    scoreHistory:[{...makeSampleSnapshot({skillMatch:65,experience:60,interview:72,communication:75,education:62}), overall:67}],
    strengths:["Strong social media expertise","High energy","Good analytical mindset"],
    gaps:["Limited B2B experience","Insufficient Salesforce","No team management"],
    insights:["Two jobs in 5 years — moderate flight risk","Strong execution, limited strategy"],
    recommendation:"Consider", stage:"Shortlisted",
    stageHistory:[{stage:"Applied",date:"2024-01-11"},{stage:"Shortlisted",date:"2024-01-14"}],
    notes:[], attritionRisk:null, analyzed:true, addedDate:"2024-01-11", scoredWithJD:SAMPLE_JD },
  { id:3, name:"Sara Malik", role:"Senior Marketing Manager", archived:false,
    cv:"Sara Malik | Islamabad\nHead of Marketing – FinTech Solutions (2019–2024)\n- $2M budget, +60% brand awareness, team of 12\n- HubSpot Enterprise + Salesforce, 55% YoY lead growth\nSenior Marketing Manager – ConsultingFirm (2016–2019)\nMBA Strategy – LUMS (2016) | BS CS – NUST (2013)\nSKILLS: HubSpot Enterprise, Salesforce, GA4, P&L",
    interviewNotes:"Outstanding strategic vision. Exceptional results.",
    scores:{overall:95,skillMatch:97,experience:96,interview:93,communication:95,education:93},
    scoreHistory:[{...makeSampleSnapshot({skillMatch:97,experience:96,interview:93,communication:95,education:93}), overall:95}],
    strengths:["Full P&L ownership","Enterprise HubSpot & Salesforce","Team of 12"],
    gaps:["May be overqualified","Higher salary expectations"],
    insights:["Stable 5-year tenure","CS background rare in marketing"],
    recommendation:"Strongly Recommend", stage:"Offer Made",
    stageHistory:[{stage:"Applied",date:"2024-01-08"},{stage:"Shortlisted",date:"2024-01-10"},{stage:"Interview Scheduled",date:"2024-01-13"},{stage:"Offer Made",date:"2024-01-18"}],
    notes:[], attritionRisk:null, analyzed:true, addedDate:"2024-01-08", scoredWithJD:SAMPLE_JD },
];

// ─────────────────────────────────────────────────────────────────────────────
// Reducer
// ─────────────────────────────────────────────────────────────────────────────
const initialState = {
  candidates: SAMPLE_CANDIDATES,
  jd: SAMPLE_JD,
  company: "TalentSight Demo",
  role: "Marketing Manager",
  weights: DEFAULT_WEIGHTS,
  darkMode: true,
  showArchived: false,
  onboardingComplete: false, // true once user completes or skips setup
};

function reducer(state, action) {
  switch (action.type) {
    case "ADD_CANDIDATE":
      return { ...state, candidates: [...state.candidates, action.payload] };

    case "UPDATE_CANDIDATE":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload.id ? { ...c, ...action.payload.updates } : c) };

    // Archive instead of hard delete
    case "ARCHIVE_CANDIDATE":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload ? { ...c, archived:true, archivedAt:now() } : c) };

    case "ARCHIVE_MANY":
      return { ...state, candidates: state.candidates.map(c =>
        action.payload.includes(c.id) ? { ...c, archived:true, archivedAt:now() } : c) };

    case "RESTORE_CANDIDATE":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload ? { ...c, archived:false, archivedAt:null } : c) };

    case "PURGE_CANDIDATE": // permanent delete — only from archive view
      return { ...state, candidates: state.candidates.filter(c => c.id !== action.payload) };

    case "MOVE_STAGE":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload.id ? { ...c, stage:action.payload.stage,
          stageHistory:[...c.stageHistory,{stage:action.payload.stage,date:todayStr()}] } : c) };

    case "MOVE_STAGE_MANY":
      return { ...state, candidates: state.candidates.map(c =>
        action.payload.ids.includes(c.id) ? { ...c, stage:action.payload.stage,
          stageHistory:[...c.stageHistory,{stage:action.payload.stage,date:todayStr()}] } : c) };

    case "ADD_NOTE":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload.id ? { ...c,
          notes:[...(c.notes||[]),{text:action.payload.text,date:todayStr(),id:Date.now()}] } : c) };

    case "DELETE_NOTE":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload.candId ? { ...c,
          notes:(c.notes||[]).filter(n=>n.id!==action.payload.noteId) } : c) };

    // Append a new score snapshot — never overwrite existing ones
    case "APPEND_SCORE_SNAPSHOT":
      return { ...state, candidates: state.candidates.map(c =>
        c.id === action.payload.id ? {
          ...c,
          scores: { overall: action.payload.snapshot.overall, ...action.payload.snapshot.rawScores },
          scoreHistory: [...(c.scoreHistory||[]), action.payload.snapshot],
          strengths: action.payload.strengths,
          gaps: action.payload.gaps,
          insights: action.payload.insights,
          recommendation: action.payload.recommendation,
          scoredWithJD: action.payload.snapshot.jd,
        } : c) };

    // Weight change: append new snapshots for all analyzed candidates
    case "SET_WEIGHTS": {
      const newCandidates = state.candidates.map(c => {
        const latest = c.scoreHistory && c.scoreHistory[c.scoreHistory.length - 1];
        if (!latest) return c;
        const newSnap = makeScoreSnapshot(latest.rawScores, action.payload, c.scoredWithJD || state.jd, c.role);
        return {
          ...c,
          scores: { overall: newSnap.overall, ...latest.rawScores },
          scoreHistory: [...(c.scoreHistory||[]), newSnap],
        };
      });
      return { ...state, weights: action.payload, candidates: newCandidates };
    }

    case "RESCORE_ALL":
      return { ...state, candidates: action.payload };

    case "SET_JD": return { ...state, jd: action.payload };
    case "SET_COMPANY": return { ...state, company: action.payload };
    case "SET_ROLE": return { ...state, role: action.payload };
    case "TOGGLE_DARK": return { ...state, darkMode: !state.darkMode };
    case "TOGGLE_SHOW_ARCHIVED": return { ...state, showArchived: !state.showArchived };
    case "COMPLETE_ONBOARDING": return { ...state, onboardingComplete: true };
    case "CLEAR_SAMPLE_DATA": return { ...state, candidates: [] };
    case "LOAD": return { ...action.payload };
    default: return state;
  }
}

const AppContext = createContext(null);
const useApp = () => useContext(AppContext);

// ─────────────────────────────────────────────────────────────────────────────
// Persistence
// ─────────────────────────────────────────────────────────────────────────────
function usePersistence(state, dispatch) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    try {
      const s = localStorage.getItem("ts_v6");
      if (s) { const p = JSON.parse(s); if (p.candidates && p.jd) dispatch({type:"LOAD",payload:p}); }
    } catch {}
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => { try { localStorage.setItem("ts_v6", JSON.stringify(state)); } catch {} }, 500);
    return () => clearTimeout(t);
  }, [state, loaded]);
  return loaded;
}

// ─────────────────────────────────────────────────────────────────────────────
// Error Boundary
// ─────────────────────────────────────────────────────────────────────────────
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err:null }; }
  static getDerivedStateFromError(e) { return { err:e }; }
  render() {
    if (this.state.err) return React.createElement("div",{style:{padding:"2rem",textAlign:"center",color:"#ef4444"}},
      React.createElement("div",{style:{fontSize:"2rem",marginBottom:"1rem"}},"⚠️"),
      React.createElement("div",{style:{fontWeight:700,marginBottom:".5rem"}},"Something went wrong"),
      React.createElement("div",{style:{fontSize:".85rem",color:"#7c7f94",marginBottom:"1rem"}},this.state.err.message),
      React.createElement("button",{onClick:()=>this.setState({err:null}),style:{background:"#6366f1",color:"#fff",border:"none",borderRadius:8,padding:".5rem 1.25rem",cursor:"pointer"}},"Try Again")
    );
    return this.props.children;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// CSS
// ─────────────────────────────────────────────────────────────────────────────
const getCSS = (dark) => `
@import url('https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=DM+Sans:wght@300;400;500;600&display=swap');
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:${dark?"#0a0b0f":"#eef0f4"};
  --surface:${dark?"#13141a":"#ffffff"};
  --surface2:${dark?"#1c1e27":"#f5f6f9"};
  --border:${dark?"#2a2d3a":"#cbd0db"};
  --text:${dark?"#f0f0f5":"#0d0f14"};
  --muted:${dark?"#7c7f94":"#525c6e"};
  --subtle:${dark?"#4a4d60":"#8a93a6"};

  /* Accent used ONLY for interactive/active states */
  --accent:#6366f1;--accent2:#8b5cf6;
  --green:#10b981;--amber:#f59e0b;--red:#ef4444;

  /* Semantic tints for informational (non-interactive) elements */
  --tint-accent:${dark?"rgba(99,102,241,.1)":"rgba(99,102,241,.08)"};
  --tint-green:${dark?"rgba(16,185,129,.1)":"rgba(16,185,129,.08)"};
  --tint-amber:${dark?"rgba(245,158,11,.1)":"rgba(245,158,11,.08)"};
  --tint-red:${dark?"rgba(239,68,68,.1)":"rgba(239,68,68,.08)"};

  /* Type scale — 5 levels, used consistently throughout */
  --t-display:1.65rem;  /* page titles */
  --t-title:1.05rem;    /* modal titles, section headers */
  --t-body:0.9rem;      /* primary body text, inputs */
  --t-small:0.82rem;    /* secondary body, descriptions */
  --t-caption:0.75rem;  /* labels, badges, timestamps */
  --t-micro:0.68rem;    /* very small labels only */

  --fd:'Syne',sans-serif;--fb:'DM Sans',sans-serif;
  --r:12px;--t:200ms cubic-bezier(.4,0,.2,1);
  --shadow:${dark?"0 4px 24px rgba(0,0,0,.45)":"0 1px 3px rgba(13,15,20,.07),0 4px 12px rgba(13,15,20,.07)"};
  --shadow-md:${dark?"0 8px 32px rgba(0,0,0,.5)":"0 2px 8px rgba(13,15,20,.08),0 8px 24px rgba(13,15,20,.08)"};

  /* Mobile-safe minimum touch target */
  --touch:44px;
}
body{background:var(--bg);color:var(--text);font-family:var(--fb);font-size:var(--t-body);min-height:100vh;transition:background .3s,color .3s}
::-webkit-scrollbar{width:4px;height:4px}
::-webkit-scrollbar-thumb{background:var(--border);border-radius:4px}

/* Splash */
.splash{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
  padding:2rem;background-image:radial-gradient(ellipse 80% 50% at 50% -20%,rgba(99,102,241,.18),transparent)}
.splash-logo{font-family:var(--fd);font-size:3.5rem;font-weight:800;
  background:linear-gradient(135deg,#6366f1,#8b5cf6,#ec4899);
  -webkit-background-clip:text;-webkit-text-fill-color:transparent;
  margin-bottom:.5rem;animation:fadeUp .6s ease both}
.splash-sub{color:var(--muted);font-size:.9rem;letter-spacing:.2em;text-transform:uppercase;margin-bottom:3rem;animation:fadeUp .6s .1s ease both}
.splash-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:.85rem;max-width:720px;width:100%;margin-bottom:3rem;animation:fadeUp .6s .2s ease both}
.splash-feat{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);padding:1.1rem;text-align:center;transition:var(--t);box-shadow:var(--shadow)}
.splash-feat:hover{border-color:var(--accent);transform:translateY(-2px)}
.splash-feat-icon{font-size:1.5rem;margin-bottom:.35rem}
.splash-feat-label{font-size:.74rem;color:var(--muted)}
.splash-btn{background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;border:none;border-radius:50px;
  padding:.9rem 2.5rem;font-family:var(--fd);font-size:1rem;font-weight:700;cursor:pointer;
  transition:var(--t);animation:fadeUp .6s .3s ease both;box-shadow:0 0 40px rgba(99,102,241,.4)}
.splash-btn:hover{transform:translateY(-2px);box-shadow:0 0 60px rgba(99,102,241,.6)}

/* ── Navbar — two rows, visually unified ── */
.app{display:flex;flex-direction:column;min-height:100vh}
.navbar{display:flex;flex-direction:column;background:var(--surface);
  border-bottom:1px solid var(--border);position:sticky;top:0;z-index:100;
  box-shadow:${dark?"none":"0 1px 0 rgba(13,15,20,.06),0 2px 8px rgba(13,15,20,.04)"}}
.navbar-top{display:flex;align-items:center;padding:0 1.5rem;height:50px;gap:.5rem}
.navbar-tabs{display:flex;padding:0 .75rem;overflow-x:auto;gap:0;
  background:${dark?"rgba(255,255,255,.02)":"rgba(13,15,20,.025)"};
  border-top:1px solid var(--border)}
.navbar-tabs::-webkit-scrollbar{height:0}
.nav-brand{font-family:var(--fd);font-size:1.15rem;font-weight:800;
  background:linear-gradient(135deg,#6366f1,#8b5cf6);-webkit-background-clip:text;
  -webkit-text-fill-color:transparent;white-space:nowrap;flex-shrink:0}
.nav-btn{background:none;border:none;color:var(--muted);padding:0 .9rem;height:40px;cursor:pointer;
  font-family:var(--fb);font-size:.8rem;font-weight:500;transition:var(--t);white-space:nowrap;
  position:relative;display:flex;align-items:center;gap:.3rem;flex-shrink:0;margin:.25rem 0}
.nav-btn:hover{color:var(--text);background:${dark?"rgba(255,255,255,.04)":"rgba(13,15,20,.04)"};border-radius:7px}
.nav-btn.active{color:var(--accent);font-weight:600}
.nav-btn.active::before{content:'';position:absolute;left:0;top:4px;bottom:4px;width:3px;
  background:var(--accent);border-radius:0 3px 3px 0}
.nav-btn.active::after{display:none}
.nav-right{display:flex;align-items:center;gap:.65rem;margin-left:auto;flex-shrink:0}
.role-select{background:var(--surface2);border:1px solid var(--border);color:var(--text);
  border-radius:8px;padding:.38rem .7rem;font-size:.77rem;cursor:pointer;font-family:var(--fb)}
.icon-btn{background:var(--surface2);border:1px solid var(--border);color:var(--text);
  width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:.95rem;
  display:flex;align-items:center;justify-content:center;transition:var(--t);flex-shrink:0}
.icon-btn:hover{border-color:var(--accent)}

.main{flex:1;padding:2rem 1.5rem;max-width:1400px;margin:0 auto;width:100%}
.page-title{font-family:var(--fd);font-size:var(--t-display);font-weight:800;margin-bottom:.35rem;line-height:1.15}
.page-sub{color:var(--muted);font-size:var(--t-small);margin-bottom:1.6rem}

/* ── Cards ── */
.card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);box-shadow:var(--shadow)}
.card-p{padding:1.5rem}
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:1.5rem}
.grid-3{display:grid;grid-template-columns:repeat(3,1fr);gap:1rem}
.grid-4{display:grid;grid-template-columns:repeat(4,1fr);gap:1rem}

/* ── Buttons — accent only on primary, neutral elsewhere ── */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.4rem;
  padding:.6rem 1.2rem;border-radius:8px;border:none;cursor:pointer;
  font-family:var(--fb);font-size:var(--t-small);font-weight:500;
  transition:var(--t);white-space:nowrap;min-height:var(--touch)}
.btn-primary{background:var(--accent);color:#fff;box-shadow:0 1px 2px rgba(99,102,241,.25)}
.btn-primary:hover{background:#5254cc;box-shadow:0 2px 8px rgba(99,102,241,.35)}
.btn-secondary{background:var(--surface2);color:var(--text);border:1px solid var(--border)}
.btn-secondary:hover{border-color:var(--accent);color:var(--accent)}
.btn-danger{background:var(--tint-red);color:var(--red);border:1px solid rgba(239,68,68,.22)}
.btn-danger:hover{background:rgba(239,68,68,.18)}
.btn-archive{background:var(--tint-amber);color:var(--amber);border:1px solid rgba(245,158,11,.22)}
.btn-archive:hover{background:rgba(245,158,11,.18)}
.btn-sm{padding:.4rem .85rem;font-size:var(--t-caption);min-height:36px}
.btn:disabled{opacity:.42;cursor:not-allowed}

/* ── Inputs ── */
.input{width:100%;background:var(--surface2);border:1px solid var(--border);color:var(--text);
  border-radius:8px;padding:.65rem .9rem;font-family:var(--fb);font-size:var(--t-body);
  transition:var(--t);resize:vertical;min-height:var(--touch)}
.input:focus{outline:none;border-color:var(--accent);
  box-shadow:0 0 0 3px ${dark?"rgba(99,102,241,.15)":"rgba(99,102,241,.12)"}}
.input::placeholder{color:var(--subtle)}
select.input{cursor:pointer}
.label{display:block;font-size:var(--t-caption);font-weight:600;color:var(--muted);
  margin-bottom:.4rem;text-transform:uppercase;letter-spacing:.05em}
.field{margin-bottom:1.2rem}

/* ── Badges — use semantic tints, NOT the accent colour ── */
.badge{display:inline-flex;align-items:center;gap:.25rem;padding:.2rem .6rem;
  border-radius:50px;font-size:var(--t-caption);font-weight:600;line-height:1.4}
.badge-green{background:var(--tint-green);color:${dark?"#10b981":"#0c7a56"}}
.badge-amber{background:var(--tint-amber);color:${dark?"#f59e0b":"#92650a"}}
.badge-red{background:var(--tint-red);color:${dark?"#ef4444":"#b91c1c"}}
.badge-blue{background:var(--tint-accent);color:${dark?"#818cf8":"#4338ca"}}
.badge-purple{background:rgba(139,92,246,.1);color:${dark?"#a78bfa":"#6d28d9"}}
.badge-grey{background:var(--surface2);color:var(--muted)}

.avatar{border-radius:50%;display:flex;align-items:center;justify-content:center;
  font-family:var(--fd);font-weight:700;color:#fff;flex-shrink:0}

/* ── Candidate cards ── */
.cand-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);
  padding:1rem 1.2rem;transition:var(--t);box-shadow:var(--shadow)}
.cand-card:hover{border-color:var(--accent);box-shadow:var(--shadow-md),0 0 0 1px rgba(99,102,241,.12)}
.cand-card.bulk-selected{border-color:var(--amber);background:var(--tint-amber)}
.cand-card.archived-card{opacity:.52;border-style:dashed;box-shadow:none}
.score-bar-wrap{margin-bottom:.6rem}
.score-bar-header{display:flex;justify-content:space-between;font-size:var(--t-caption);margin-bottom:.24rem}
.score-bar-track{height:5px;background:var(--surface2);border-radius:3px;overflow:hidden}
.score-bar-fill{height:100%;border-radius:3px;transition:width .8s cubic-bezier(.4,0,.2,1)}

/* AI Honesty banner */
.ai-disclaimer{display:flex;align-items:center;gap:.6rem;padding:.55rem 1rem;
  background:${dark?"rgba(99,102,241,.07)":"rgba(99,102,241,.05)"};
  border:1px solid ${dark?"rgba(99,102,241,.18)":"rgba(99,102,241,.2)"};
  border-radius:8px;font-size:.75rem;color:var(--muted);line-height:1.5;margin-bottom:1.25rem}
.ai-disclaimer-icon{font-size:1rem;flex-shrink:0}

/* Audit trail */
.audit-entry{display:flex;gap:1rem;padding:.6rem 0;border-bottom:1px solid var(--border);font-size:.8rem}
.audit-entry:last-child{border-bottom:none}
.audit-ts{color:var(--muted);font-size:.72rem;white-space:nowrap;flex-shrink:0;min-width:90px}
.audit-detail{flex:1}
.score-delta{display:inline-flex;align-items:center;gap:.3rem;font-size:.75rem;font-weight:600;
  padding:.15rem .5rem;border-radius:4px}
.score-delta.up{background:rgba(16,185,129,.12);color:var(--green)}
.score-delta.down{background:rgba(239,68,68,.12);color:var(--red)}
.score-delta.same{background:var(--surface2);color:var(--muted)}

/* Archive banner */
.archive-banner{background:rgba(245,158,11,.08);border:1px solid rgba(245,158,11,.25);
  border-radius:8px;padding:.65rem 1rem;margin-bottom:1rem;font-size:.82rem;
  color:var(--amber);display:flex;align-items:center;gap:.6rem}

/* ── Pipeline board — cleaner cards, less density ── */
.pipeline-board{display:flex;gap:.85rem;overflow-x:auto;padding-bottom:1rem;align-items:flex-start}
.pipeline-col{flex:0 0 230px;background:var(--surface);border:1px solid var(--border);
  border-radius:var(--r);overflow:hidden;box-shadow:var(--shadow)}
.pipeline-col-header{padding:.7rem 1rem;font-size:.72rem;font-weight:700;text-transform:uppercase;
  letter-spacing:.08em;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:.5rem;
  background:${dark?"rgba(255,255,255,.02)":"rgba(13,15,20,.02)"}}
.pipeline-col-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0}
.pipeline-col-body{padding:.55rem;display:flex;flex-direction:column;gap:.4rem}

/* Simplified pipeline card — less dense, cleaner */
.pipeline-card{background:var(--surface2);border:1px solid var(--border);border-radius:9px;
  padding:.75rem;cursor:pointer;transition:var(--t);position:relative}
.pipeline-card:hover{border-color:var(--accent);transform:translateY(-1px);box-shadow:var(--shadow-md)}
.pipeline-card.stuck{border-left:3px solid var(--amber)}
.stuck-dot{position:absolute;top:.55rem;right:.55rem;width:6px;height:6px;
  border-radius:50%;background:var(--amber);animation:pulse 2s infinite}
.pipe-summary{display:flex;gap:.45rem;margin-bottom:1.25rem;overflow-x:auto;
  padding-bottom:.25rem;flex-wrap:wrap}
.pipe-summary-chip{display:flex;align-items:center;gap:.4rem;background:var(--surface);
  border:1px solid var(--border);border-radius:50px;padding:.28rem .7rem;
  font-size:.76rem;white-space:nowrap;box-shadow:var(--shadow)}
.pipe-summary-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0}

/* KPI cards */
.kpi-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);
  padding:1.2rem;position:relative;overflow:hidden;box-shadow:var(--shadow)}
.kpi-card::before{content:'';position:absolute;top:0;left:0;right:0;height:3px}
.kpi-card.green::before{background:var(--green)} .kpi-card.blue::before{background:var(--accent)}
.kpi-card.amber::before{background:var(--amber)} .kpi-card.purple::before{background:var(--accent2)}
.kpi-val{font-family:var(--fd);font-size:2rem;font-weight:800;margin-bottom:.15rem;line-height:1}
.kpi-label{font-size:var(--t-caption);color:var(--muted);margin-bottom:.2rem}
.kpi-sub{font-size:var(--t-micro);color:var(--subtle);margin-top:.3rem}
.funnel-bar{display:flex;align-items:center;gap:1rem;margin-bottom:.65rem}
.funnel-label{width:160px;font-size:.78rem;color:var(--muted);text-align:right;flex-shrink:0}
.funnel-track{flex:1;height:26px;background:var(--surface2);border-radius:6px;overflow:hidden}
.funnel-fill{height:100%;border-radius:6px;display:flex;align-items:center;padding-left:.65rem;
  font-size:.78rem;font-weight:600;transition:width .8s ease}
.funnel-count{width:2.2rem;font-size:.78rem;font-weight:600}

/* Modal */
.modal-overlay{position:fixed;inset:0;background:${dark?"rgba(0,0,0,.72)":"rgba(13,15,20,.5)"};z-index:200;
  display:flex;align-items:center;justify-content:center;padding:1rem;
  backdrop-filter:blur(6px);animation:fadeIn .2s ease}
.modal{background:var(--surface);border:1px solid var(--border);border-radius:16px;
  width:100%;max-width:700px;max-height:88vh;overflow-y:auto;
  animation:slideUp .3s cubic-bezier(.4,0,.2,1);box-shadow:var(--shadow-md)}
.modal-sm{max-width:480px}
.modal-header{display:flex;align-items:center;justify-content:space-between;
  padding:1.3rem 1.5rem;border-bottom:1px solid var(--border);
  position:sticky;top:0;background:var(--surface);z-index:1}
.modal-title{font-family:var(--fd);font-size:var(--t-title);font-weight:700}
.modal-body{padding:1.5rem;font-size:var(--t-body)}
.close-btn{background:var(--surface2);border:1px solid var(--border);color:var(--text);
  width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:1rem;
  display:flex;align-items:center;justify-content:center;transition:var(--t)}
.close-btn:hover{border-color:var(--red);color:var(--red)}
.toast{position:fixed;bottom:1.75rem;right:1.75rem;background:var(--surface);
  border:1px solid var(--border);border-radius:10px;padding:.85rem 1.2rem;z-index:300;
  animation:slideUp .3s ease;display:flex;align-items:center;gap:.7rem;
  box-shadow:var(--shadow-md);font-size:.88rem}

/* ── Skeleton — used for initial load too ── */
.skeleton{background:linear-gradient(90deg,var(--surface2) 25%,var(--border) 50%,var(--surface2) 75%);
  background-size:200% 100%;animation:shimmer 1.6s infinite;border-radius:6px}
.skel-line{height:13px;margin-bottom:8px}
.skel-card{height:72px;border-radius:var(--r);margin-bottom:.6rem}

.guide-box{position:fixed;bottom:1.75rem;left:50%;transform:translateX(-50%);
  background:var(--surface);border:1px solid var(--accent);border-radius:16px;
  padding:1.5rem 2rem;max-width:460px;width:calc(100% - 2rem);z-index:400;
  box-shadow:0 0 0 9999px ${dark?"rgba(0,0,0,.55)":"rgba(13,15,20,.4)"},0 0 40px rgba(99,102,241,.3);
  animation:slideUp .3s ease}
.guide-step{font-size:.72rem;color:var(--accent);text-transform:uppercase;letter-spacing:.1em;margin-bottom:.4rem;font-weight:700}
.guide-title{font-family:var(--fd);font-size:1.05rem;font-weight:700;margin-bottom:.5rem}
.guide-desc{color:var(--muted);font-size:.87rem;line-height:1.65;margin-bottom:1rem}
.guide-dots{display:flex;gap:.4rem}
.guide-dot{width:6px;height:6px;border-radius:50%;background:var(--border)}
.guide-dot.active{background:var(--accent)}
.section-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:1rem;flex-wrap:wrap;gap:.5rem}
.section-title{font-family:var(--fd);font-size:var(--t-title);font-weight:700}
.empty{display:flex;flex-direction:column;align-items:center;justify-content:center;
  padding:3.5rem 2rem;text-align:center;color:var(--muted)}
.empty-icon{font-size:2.5rem;margin-bottom:.85rem;opacity:.4}
.empty-title{font-family:var(--fd);font-size:var(--t-title);color:var(--text);margin-bottom:.4rem;font-weight:700}
.empty-desc{font-size:var(--t-small);max-width:280px}
.tabs{display:flex;background:var(--surface2);border-radius:10px;padding:3px;
  margin-bottom:1.25rem;width:fit-content;border:1px solid var(--border)}
.tab{padding:.45rem .9rem;border-radius:7px;border:none;background:none;color:var(--muted);
  font-family:var(--fb);font-size:var(--t-small);cursor:pointer;transition:var(--t);font-weight:500;
  min-height:36px}
.tab.active{background:var(--surface);color:var(--text);
  box-shadow:${dark?"0 1px 4px rgba(0,0,0,.3)":"0 1px 3px rgba(13,15,20,.1),0 1px 8px rgba(13,15,20,.06)"}}
.search-wrap{position:relative}
.search-icon{position:absolute;left:.7rem;top:50%;transform:translateY(-50%);color:var(--subtle);pointer-events:none}
.confirm-overlay{position:fixed;inset:0;background:${dark?"rgba(0,0,0,.6)":"rgba(13,15,20,.45)"};
  z-index:500;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(4px)}
.confirm-box{background:var(--surface);border:1px solid var(--border);border-radius:14px;
  padding:2rem;max-width:360px;width:100%;text-align:center;animation:slideUp .25s ease;box-shadow:var(--shadow-md)}
.cmp-row{display:flex;align-items:center;gap:.75rem;margin-bottom:.6rem}
.cmp-label{width:130px;text-align:center;font-size:var(--t-caption);color:var(--muted);flex-shrink:0}
.transcript-box{background:var(--surface2);border:1px solid var(--border);border-radius:var(--r);
  padding:1.2rem;min-height:160px;font-size:var(--t-small);line-height:1.85;white-space:pre-wrap}
.rec-dot{width:8px;height:8px;border-radius:50%;background:var(--red);animation:pulse 1s infinite}
.divider{border:none;border-top:1px solid var(--border);margin:1.25rem 0}
.err-banner{background:var(--tint-red);border:1px solid rgba(239,68,68,.25);border-radius:8px;
  padding:.75rem 1rem;margin-bottom:1rem;font-size:var(--t-small);color:var(--red)}
.warn-banner{background:var(--tint-amber);border:1px solid rgba(245,158,11,.25);border-radius:8px;
  padding:.65rem 1rem;margin-bottom:.75rem;font-size:var(--t-caption);color:${dark?"#f59e0b":"#92650a"};
  display:flex;align-items:center;gap:.5rem}
.dup-banner{background:var(--tint-amber);border:1px solid rgba(245,158,11,.3);border-radius:8px;
  padding:.75rem 1rem;margin-bottom:1rem;font-size:var(--t-small);color:${dark?"#f59e0b":"#92650a"}}
.stale-dot{width:7px;height:7px;border-radius:50%;background:var(--amber);flex-shrink:0}
.weight-slider-wrap{margin-bottom:.9rem}
.weight-slider-header{display:flex;justify-content:space-between;align-items:center;margin-bottom:.3rem}
.weight-slider-label{font-size:var(--t-small);color:var(--text)}
.weight-slider-val{font-family:var(--fd);font-size:var(--t-body);font-weight:700;color:var(--accent);min-width:2.5rem;text-align:right}
input[type=range]{width:100%;accent-color:var(--accent);height:4px;cursor:pointer}
.weights-total{text-align:center;font-size:var(--t-small);padding:.5rem;border-radius:8px;margin-top:.5rem;transition:background .2s}
.weights-total.ok{background:var(--tint-green);color:${dark?"#10b981":"#0c7a56"}}
.weights-total.bad{background:var(--tint-red);color:var(--red)}
.weights-total.close{background:var(--tint-amber);color:${dark?"#f59e0b":"#92650a"}}
.confidence-wrap{display:flex;align-items:center;gap:.5rem;font-size:var(--t-caption);color:var(--muted);margin-bottom:.75rem}
.confidence-bar{flex:1;height:4px;background:var(--surface2);border-radius:2px;overflow:hidden}
.confidence-fill{height:100%;border-radius:2px}
.note-item{background:var(--surface2);border:1px solid var(--border);border-radius:8px;
  padding:.65rem .85rem;margin-bottom:.5rem;font-size:var(--t-small);line-height:1.6;
  display:flex;gap:.5rem;align-items:flex-start}
.note-text{flex:1}
.note-date{font-size:var(--t-caption);color:var(--muted);margin-top:.25rem}
.note-del{background:none;border:none;color:var(--subtle);cursor:pointer;font-size:.85rem;
  padding:.25rem;flex-shrink:0;transition:color .15s;min-width:28px;min-height:28px;
  display:flex;align-items:center;justify-content:center;border-radius:4px}
.note-del:hover{color:var(--red);background:var(--tint-red)}
.memo-section-title{font-size:var(--t-caption);font-weight:700;text-transform:uppercase;
  letter-spacing:.07em;color:var(--accent);margin-bottom:.5rem}
.loading-screen{min-height:100vh;display:flex;flex-direction:column;align-items:center;
  justify-content:center;gap:1rem;color:var(--muted)}
.loading-spinner{width:32px;height:32px;border:3px solid var(--border);
  border-top-color:var(--accent);border-radius:50%;animation:spin .8s linear infinite}

/* Onboarding */
.onboarding-overlay{position:fixed;inset:0;background:var(--bg);z-index:500;
  display:flex;align-items:center;justify-content:center;padding:1.5rem;
  background-image:radial-gradient(ellipse 80% 50% at 50% -20%,rgba(99,102,241,.15),transparent)}
.onboarding-card{background:var(--surface);border:1px solid var(--border);border-radius:20px;
  width:100%;max-width:540px;max-height:90vh;display:flex;flex-direction:column;
  animation:slideUp .4s cubic-bezier(.4,0,.2,1)}
.onboarding-header{padding:1.25rem 2rem;text-align:center;border-bottom:1px solid var(--border);
  flex-shrink:0}
.onboarding-logo{font-family:var(--fd);font-size:1.6rem;font-weight:800;
  background:linear-gradient(135deg,#6366f1,#8b5cf6,#ec4899);
  -webkit-background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:.2rem}
.onboarding-body{padding:1.5rem 2rem;overflow-y:auto;flex:1}
.onboarding-step-title{font-family:var(--fd);font-size:1.15rem;font-weight:700;margin-bottom:.35rem}
.onboarding-step-desc{color:var(--muted);font-size:.85rem;line-height:1.6;margin-bottom:1.25rem}
.onboarding-progress{display:flex;gap:.4rem;justify-content:center;padding:.6rem 2rem;
  border-top:1px solid var(--border);flex-shrink:0}
.onboarding-dot{width:7px;height:7px;border-radius:50%;background:var(--border);
  transition:background .3s,transform .3s}
.onboarding-dot.active{background:var(--accent);transform:scale(1.3)}
.onboarding-dot.done{background:var(--green)}
.onboarding-footer{padding:.75rem 2rem 1.25rem;display:flex;justify-content:space-between;
  align-items:center;flex-shrink:0;border-top:1px solid var(--border)}
.onboarding-skip{background:none;border:none;color:var(--muted);font-size:.82rem;
  cursor:pointer;font-family:var(--fb);transition:color .15s;padding:0}
.onboarding-skip:hover{color:var(--text)}
.step-icon{font-size:2rem;margin-bottom:.75rem;display:block;text-align:center}

/* Retry UI */
.retry-banner{background:rgba(239,68,68,.07);border:1px solid rgba(239,68,68,.22);
  border-radius:10px;padding:1rem 1.25rem;margin-bottom:1.25rem}
.retry-banner-title{font-weight:600;color:var(--red);font-size:.88rem;margin-bottom:.35rem;
  display:flex;align-items:center;gap:.5rem}
.retry-banner-msg{color:var(--muted);font-size:.82rem;line-height:1.6;margin-bottom:.85rem}
.retry-banner-actions{display:flex;gap:.5rem;flex-wrap:wrap}
.retry-attempting{display:flex;align-items:center;gap:.6rem;font-size:.82rem;color:var(--muted);
  padding:.65rem 1rem;background:rgba(99,102,241,.07);border:1px solid rgba(99,102,241,.18);
  border-radius:8px;margin-bottom:1rem;animation:fadeIn .2s ease}
.retry-mini-spinner{width:14px;height:14px;border:2px solid rgba(99,102,241,.3);
  border-top-color:var(--accent);border-radius:50%;animation:spin .7s linear infinite;flex-shrink:0}

.cb{width:16px;height:16px;border-radius:4px;border:2px solid var(--border);cursor:pointer;
  flex-shrink:0;display:flex;align-items:center;justify-content:center;
  transition:var(--t);background:var(--surface2)}
.cb.checked{background:var(--accent);border-color:var(--accent)}
.sort-select{background:var(--surface2);border:1px solid var(--border);color:var(--text);
  border-radius:8px;padding:.4rem .65rem;font-size:.78rem;cursor:pointer;font-family:var(--fb)}
.bulk-bar{background:var(--accent);color:#fff;border-radius:var(--r);padding:.75rem 1.25rem;
  display:flex;align-items:center;gap:1rem;margin-bottom:1rem;flex-wrap:wrap;animation:slideUp .25s ease}
.timeline{position:relative;padding:.5rem 0}
.timeline-track{position:absolute;top:12px;left:12px;right:12px;height:2px;background:var(--border);z-index:0}
.timeline-fill{height:100%;background:var(--accent);border-radius:2px;transition:width .5s ease}
.timeline-steps{display:flex;justify-content:space-between;position:relative;z-index:1}
.timeline-step{display:flex;flex-direction:column;align-items:center;gap:.3rem;flex:1}
.timeline-dot{width:24px;height:24px;border-radius:50%;border:2px solid var(--border);
  background:var(--surface);display:flex;align-items:center;justify-content:center;
  font-size:.65rem;font-weight:700;transition:all .3s ease}
.timeline-dot.done{background:var(--accent);border-color:var(--accent);color:#fff}
.timeline-dot.current{background:var(--surface);border-color:var(--accent);color:var(--accent);
  box-shadow:0 0 0 4px rgba(99,102,241,.2)}
.timeline-dot.rejected{background:var(--red);border-color:var(--red);color:#fff}
.timeline-label{font-size:.62rem;color:var(--muted);text-align:center;max-width:60px;line-height:1.3}
.timeline-date{font-size:.6rem;color:var(--accent);text-align:center}

@keyframes fadeUp{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:translateY(0)}}
@keyframes fadeIn{from{opacity:0}to{opacity:1}}
@keyframes slideUp{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:translateY(0)}}
@keyframes shimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.3}}
@keyframes spin{to{transform:rotate(360deg)}}

@media(max-width:768px){
  .grid-2,.grid-3,.grid-4{grid-template-columns:1fr}
  .main{padding:1rem}
  .navbar{padding:0 1rem}
  .pipeline-board{flex-direction:column}
  .pipeline-col{flex:none;width:100%}
}
`;

// ─────────────────────────────────────────────────────────────────────────────
// UI Primitives
// ─────────────────────────────────────────────────────────────────────────────
function ScoreDial({ score, size=110 }) {
  const [anim, setAnim] = useState(0);
  useEffect(()=>{ const t=setTimeout(()=>setAnim(score),80); return ()=>clearTimeout(t); },[score]);
  const r=42,circ=2*Math.PI*r,col=scoreColour(score);
  return (
    <svg width={size} height={size} viewBox="0 0 100 100">
      <circle cx="50" cy="50" r={r} fill="none" stroke="var(--surface2)" strokeWidth="8"/>
      <circle cx="50" cy="50" r={r} fill="none" stroke={col} strokeWidth="8"
        strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ-(anim/100)*circ}
        transform="rotate(-90 50 50)" style={{transition:"stroke-dashoffset .85s cubic-bezier(.4,0,.2,1)"}}/>
      <text x="50" y="50" textAnchor="middle" dominantBaseline="central"
        fill={col} fontSize="18" fontFamily="'Syne',sans-serif" fontWeight="800">{score}</text>
    </svg>
  );
}

function RadarChart({ scores, scores2=null, colour="#6366f1", colour2="#ec4899", size=200 }) {
  const dims=["Skills","Exp","Interview","Comms","Edu"];
  const vals=[scores.skillMatch,scores.experience,scores.interview,scores.communication,scores.education];
  const vals2=scores2?[scores2.skillMatch,scores2.experience,scores2.interview,scores2.communication,scores2.education]:null;
  const cx=size/2,cy=size/2,r=size*.38;
  const ang=i=>i*2*Math.PI/dims.length-Math.PI/2;
  const pt=(i,v)=>[cx+r*(v/100)*Math.cos(ang(i)),cy+r*(v/100)*Math.sin(ang(i))];
  const poly=vals.map((v,i)=>pt(i,v).join(",")).join(" ");
  const poly2=vals2?vals2.map((v,i)=>pt(i,v).join(",")).join(" "):null;
  return (
    <div style={{display:"flex",justifyContent:"center",padding:".75rem 0"}}>
      <svg width={size} height={size}>
        {[20,40,60,80,100].map(l=><polygon key={l} points={dims.map((_,i)=>pt(i,l).join(",")).join(" ")} fill="none" stroke="var(--border)" strokeWidth="1"/>)}
        {dims.map((_,i)=>{const[x,y]=pt(i,100);return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--border)" strokeWidth="1"/>;} )}
        <polygon points={poly} fill={colour} fillOpacity=".15" stroke={colour} strokeWidth="2"/>
        {poly2&&<polygon points={poly2} fill={colour2} fillOpacity=".15" stroke={colour2} strokeWidth="2"/>}
        {dims.map((d,i)=>{const[x,y]=pt(i,116);return <text key={i} x={x} y={y} textAnchor="middle" dominantBaseline="central" fill="var(--muted)" fontSize="9" fontFamily="DM Sans">{d}</text>;})}
      </svg>
    </div>
  );
}

function ScoreBar({ label, value }) {
  const col=scoreColour(value);
  return (
    <div className="score-bar-wrap">
      <div className="score-bar-header">
        <span style={{color:"var(--muted)"}}>{label}</span>
        <span style={{fontWeight:600,color:col}}>{value}</span>
      </div>
      <div className="score-bar-track"><div className="score-bar-fill" style={{width:value+"%",background:col}}/></div>
    </div>
  );
}

function RecBadge({ rec }) {
  const map={"Strongly Recommend":"green","Recommend":"blue","Consider":"amber","Do Not Recommend":"red"};
  return <span className={"badge badge-"+(map[rec]||"blue")}>{rec}</span>;
}

function Avatar({ name, size=40, fontSize=".85rem" }) {
  return <div className="avatar" style={{width:size,height:size,fontSize,background:getAvatarColour(name)}}>{getInitials(name)}</div>;
}

function ConfidenceBar({ candidate }) {
  const conf=computeConfidence(candidate);
  const col=conf>=75?"var(--green)":conf>=60?"var(--amber)":"var(--red)";
  return (
    <div className="confidence-wrap">
      <span>AI Confidence</span>
      <div className="confidence-bar"><div className="confidence-fill" style={{width:conf+"%",background:col}}/></div>
      <span style={{color:col,fontWeight:600}}>{conf}%</span>
      <span title={conf<70?"Low — add interview notes or more detailed CV for better accuracy":"Good"} style={{cursor:"help"}}>ⓘ</span>
    </div>
  );
}

// AI Disclaimer — persistent, not dismissible
function AIDisclaimer() {
  return (
    <div className="ai-disclaimer">
      <span className="ai-disclaimer-icon">🤖</span>
      <span>
        <strong style={{color:"var(--text)"}}>AI Fit Estimates</strong> — scores are generated by a language model and should be used to <em>support</em> human judgment, not replace it. They are not validated against real hiring outcomes and may reflect biases in the source CV text. Always review the underlying evidence before making a hiring decision.
      </span>
    </div>
  );
}

function StageTimeline({ stageHistory, currentStage }) {
  const ORDERED=["Applied","Shortlisted","Interview Scheduled","Offer Made","Hired"];
  const isRejected=currentStage==="Rejected";
  const stages=isRejected?["Applied","Shortlisted","Interview Scheduled","Offer Made","Rejected"]:ORDERED;
  const doneIdx=isRejected?stages.length-1:stages.indexOf(currentStage);
  const pct=stages.length>1?(doneIdx/(stages.length-1))*100:0;
  const getDate=s=>{const f=stageHistory&&stageHistory.find(h=>h.stage===s);return f?f.date:null;};
  return (
    <div className="timeline">
      <div className="timeline-track"><div className="timeline-fill" style={{width:pct+"%"}}/></div>
      <div className="timeline-steps">
        {stages.map((s,i)=>{
          const isDone=i<doneIdx,isCurrent=i===doneIdx,isRej=s==="Rejected"&&isRejected&&isCurrent;
          const date=getDate(s);
          return (
            <div key={s} className="timeline-step">
              <div className={"timeline-dot"+(isDone?" done":isRej?" rejected":isCurrent?" current":"")}>
                {isDone?"✓":isRej?"✗":(i+1)}
              </div>
              <div className="timeline-label">{s}</div>
              {date&&<div className="timeline-date">{date.slice(5)}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Audit Trail Viewer
// ─────────────────────────────────────────────────────────────────────────────
function AuditTrail({ scoreHistory }) {
  if (!scoreHistory || scoreHistory.length === 0) {
    return <div style={{color:"var(--muted)",fontSize:".82rem"}}>No scoring history yet.</div>;
  }
  return (
    <div>
      {[...scoreHistory].reverse().map((snap, idx) => {
        const prev = scoreHistory[scoreHistory.length - 2 - idx];
        const delta = prev ? snap.overall - prev.overall : null;
        const deltaClass = delta === null ? "" : delta > 0 ? "up" : delta < 0 ? "down" : "same";
        const deltaLabel = delta === null ? "Initial" : delta > 0 ? "+"+delta : delta === 0 ? "No change" : String(delta);
        const ts = new Date(snap.timestamp);
        const tsStr = ts.toLocaleDateString() + " " + ts.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});
        return (
          <div key={snap.id} className="audit-entry">
            <div className="audit-ts">{tsStr}</div>
            <div className="audit-detail">
              <div style={{display:"flex",alignItems:"center",gap:".5rem",marginBottom:".25rem",flexWrap:"wrap"}}>
                <span style={{fontWeight:600,color:scoreColour(snap.overall)}}>{snap.overall}</span>
                <span className={"score-delta "+(deltaClass||"same")}>{deltaLabel}</span>
                <span style={{fontSize:".72rem",color:"var(--muted)"}}>
                  Weights: Skill {snap.weightsUsed.skillMatch}% · Exp {snap.weightsUsed.experience}% · Int {snap.weightsUsed.interview}% · Comm {snap.weightsUsed.communication}% · Edu {snap.weightsUsed.education}%
                </span>
              </div>
              <div style={{fontSize:".75rem",color:"var(--muted)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:340}}>
                JD: {snap.jd ? snap.jd.slice(0,80)+"…" : "—"}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Hooks
// ─────────────────────────────────────────────────────────────────────────────
function useToast() {
  const [t,setT]=useState(null);
  const show=useCallback((msg,type="success")=>{setT({msg,type});setTimeout(()=>setT(null),3200);},[]);
  const ToastEl=t?<div className="toast"><span>{t.type==="success"?"✅":t.type==="error"?"❌":"ℹ️"}</span><span>{t.msg}</span></div>:null;
  return {show,ToastEl};
}

function useConfirm() {
  const [cfg,setCfg]=useState(null);
  const ask=useCallback((msg,onOk,dangerous=false)=>setCfg({msg,onOk,dangerous}),[]);
  const ConfirmEl=cfg?(
    <div className="confirm-overlay" onClick={()=>setCfg(null)}>
      <div className="confirm-box" onClick={e=>e.stopPropagation()}>
        <div style={{fontSize:"1.75rem",marginBottom:".75rem"}}>{cfg.dangerous?"🗑️":"⚠️"}</div>
        <div style={{fontWeight:600,marginBottom:".5rem"}}>Are you sure?</div>
        <div style={{color:"var(--muted)",fontSize:".85rem",marginBottom:"1.5rem"}}>{cfg.msg}</div>
        <div style={{display:"flex",gap:".75rem",justifyContent:"center"}}>
          <button className="btn btn-secondary" onClick={()=>setCfg(null)}>Cancel</button>
          <button className={cfg.dangerous?"btn btn-danger":"btn btn-primary"} onClick={()=>{cfg.onOk();setCfg(null);}}>Confirm</button>
        </div>
      </div>
    </div>
  ):null;
  return {ask,ConfirmEl};
}

function useFocusTrap(active) {
  const ref=useRef(null);
  useEffect(()=>{
    if(!active||!ref.current)return;
    const el=ref.current;
    const focusable=el.querySelectorAll('button,input,select,textarea,[tabindex]:not([tabindex="-1"])');
    const first=focusable[0],last=focusable[focusable.length-1];
    const trap=(e)=>{
      if(e.key!=="Tab")return;
      if(e.shiftKey){if(document.activeElement===first){e.preventDefault();last&&last.focus();}}
      else{if(document.activeElement===last){e.preventDefault();first&&first.focus();}}
    };
    el.addEventListener("keydown",trap);
    first&&first.focus();
    return ()=>el.removeEventListener("keydown",trap);
  },[active]);
  return ref;
}

// ─────────────────────────────────────────────────────────────────────────────
// useRetryQueue — page-level error handling with preserved form state
// Wraps any async operation. On failure, stores the failed op so the user
// can retry without re-entering form data. Transparently auto-retries once
// after 3 seconds before surfacing the error to the user.
// ─────────────────────────────────────────────────────────────────────────────
function useRetryQueue() {
  const [failedOp, setFailedOp] = useState(null); // { label, fn, autoRetrying }
  const timerRef = useRef(null);

  const run = useCallback(async (label, fn, onSuccess) => {
    setFailedOp(null);
    try {
      const result = await fn();
      onSuccess(result);
    } catch (e) {
      // Auto-retry once after 3 seconds before surfacing the error
      setFailedOp({ label, fn, onSuccess, error: e.message, autoRetrying: true });
      timerRef.current = setTimeout(async () => {
        try {
          const result = await fn();
          setFailedOp(null);
          onSuccess(result);
        } catch (e2) {
          setFailedOp({ label, fn, onSuccess, error: e2.message, autoRetrying: false });
        }
      }, 3000);
    }
  }, []);

  const retry = useCallback(async () => {
    if (!failedOp) return;
    const { label, fn, onSuccess } = failedOp;
    setFailedOp(prev => ({ ...prev, autoRetrying: true, error: null }));
    try {
      const result = await fn();
      setFailedOp(null);
      onSuccess(result);
    } catch (e) {
      setFailedOp({ label, fn, onSuccess, error: e.message, autoRetrying: false });
    }
  }, [failedOp]);

  const dismiss = useCallback(() => {
    clearTimeout(timerRef.current);
    setFailedOp(null);
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const RetryEl = failedOp ? (
    failedOp.autoRetrying ? (
      <div className="retry-attempting">
        <div className="retry-mini-spinner"/>
        <span>Auto-retrying <strong>{failedOp.label}</strong>… your data is preserved</span>
      </div>
    ) : (
      <div className="retry-banner">
        <div className="retry-banner-title">⚠ {failedOp.label} failed</div>
        <div className="retry-banner-msg">
          {failedOp.error || "Something went wrong. Your form data has been preserved — you can retry without re-entering anything."}
        </div>
        <div className="retry-banner-actions">
          <button className="btn btn-primary btn-sm" onClick={retry}>↻ Retry</button>
          <button className="btn btn-secondary btn-sm" onClick={dismiss}>Dismiss</button>
        </div>
      </div>
    )
  ) : null;

  return { run, RetryEl, hasFailed: !!failedOp, isAutoRetrying: failedOp?.autoRetrying };
}

// ─────────────────────────────────────────────────────────────────────────────
// OnboardingFlow — 3-step setup wizard shown to first-time users
// Step 1: Company name + role
// Step 2: Paste job description (or use AI generator)
// Step 3: Prompt to add first real candidate or explore with sample data
// ─────────────────────────────────────────────────────────────────────────────
function OnboardingFlow({ onComplete }) {
  const { state, dispatch } = useApp();
  const { show, ToastEl } = useToast();
  const [step, setStep] = useState(0);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [jd, setJd] = useState("");
  const [jdLoading, setJdLoading] = useState(false);
  const [jdForm, setJdForm] = useState({ title:"", industry:"Technology", level:"Senior", tone:"Professional" });
  const [showJdGen, setShowJdGen] = useState(false);
  const totalSteps = 3;

  const generateJD = async () => {
    if (!jdForm.title) { show("Enter a job title first", "error"); return; }
    setJdLoading(true);
    try {
      const raw = await callClaude(
        "Talent acquisition expert. Return ONLY plain text job description — no JSON, no markdown.",
        "Title: "+jdForm.title+"\nIndustry: "+jdForm.industry+"\nLevel: "+jdForm.level+"\nTone: "+jdForm.tone,
        1500
      );
      setJd(raw);
      setShowJdGen(false);
      show("Job description generated");
    } catch { show("Generation failed — paste your JD manually", "error"); }
    setJdLoading(false);
  };

  const finish = (useSampleData) => {
    if (company.trim()) dispatch({ type:"SET_COMPANY", payload:company.trim() });
    if (role.trim()) dispatch({ type:"SET_ROLE", payload:role.trim() });
    if (jd.trim()) dispatch({ type:"SET_JD", payload:jd.trim() });
    if (!useSampleData) dispatch({ type:"CLEAR_SAMPLE_DATA" });
    dispatch({ type:"COMPLETE_ONBOARDING" });
    onComplete();
  };

  const STEPS = [
    {
      icon: "🏢",
      title: "Set up your workspace",
      desc: "Tell TalentSight who you are. This information appears in reports and emails generated by the app.",
      content: (
        <div>
          <div className="field">
            <label className="label">Company Name</label>
            <input className="input" value={company} onChange={e=>setCompany(e.target.value)}
              placeholder="e.g. Acme Technologies" autoFocus/>
          </div>
          <div className="field">
            <label className="label">Role you're hiring for</label>
            <input className="input" value={role} onChange={e=>setRole(e.target.value)}
              placeholder="e.g. Senior Marketing Manager"/>
          </div>
        </div>
      ),
      canNext: true,
    },
    {
      icon: "📋",
      title: "Add your job description",
      desc: "The job description is used by the AI to score every candidate. You can generate one or paste your own.",
      content: (
        <div>
          {!showJdGen ? (
            <>
              <div className="field">
                <label className="label">Job Description</label>
                <textarea className="input" rows={6} value={jd} onChange={e=>setJd(e.target.value)}
                  placeholder="Paste your job description here…"/>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={()=>setShowJdGen(true)}
                style={{marginBottom:"1rem"}}>
                ✦ Generate with AI instead
              </button>
            </>
          ) : (
            <div style={{background:"var(--surface2)",borderRadius:10,padding:"1rem",marginBottom:"1rem"}}>
              <div className="field">
                <label className="label">Job Title</label>
                <input className="input" value={jdForm.title} onChange={e=>setJdForm({...jdForm,title:e.target.value})}
                  placeholder="e.g. Senior Marketing Manager" autoFocus/>
              </div>
              <div style={{display:"flex",gap:".75rem",marginBottom:".75rem"}}>
                <div style={{flex:1}}>
                  <label className="label">Industry</label>
                  <input className="input" value={jdForm.industry} onChange={e=>setJdForm({...jdForm,industry:e.target.value})}/>
                </div>
                <div style={{flex:1}}>
                  <label className="label">Level</label>
                  <select className="input" value={jdForm.level} onChange={e=>setJdForm({...jdForm,level:e.target.value})}>
                    {["Entry","Mid","Senior","Lead","Director"].map(l=><option key={l}>{l}</option>)}
                  </select>
                </div>
              </div>
              <div style={{display:"flex",gap:".5rem"}}>
                <button className="btn btn-primary btn-sm" onClick={generateJD} disabled={jdLoading} style={{flex:1}}>
                  {jdLoading?"Generating…":"✦ Generate"}
                </button>
                <button className="btn btn-secondary btn-sm" onClick={()=>setShowJdGen(false)}>Cancel</button>
              </div>
            </div>
          )}
          {jd && !showJdGen && (
            <div style={{fontSize:".78rem",color:"var(--green)",display:"flex",alignItems:"center",gap:".4rem"}}>
              ✓ Job description ready ({jd.length} characters)
            </div>
          )}
        </div>
      ),
      canNext: true,
    },
    {
      icon: "🚀",
      title: "You're ready to go",
      desc: "TalentSight comes with three sample candidates pre-loaded so you can explore the app immediately. You can keep them or start fresh with your own candidates.",
      content: (
        <div style={{display:"flex",flexDirection:"column",gap:".75rem"}}>
          <button className="btn btn-primary" style={{width:"100%",padding:".85rem"}}
            onClick={()=>finish(false)}>
            <span style={{fontSize:"1.1rem"}}>📂</span>
            <div style={{textAlign:"left"}}>
              <div style={{fontWeight:600}}>Start fresh</div>
              <div style={{fontSize:".78rem",opacity:.8}}>Remove sample data and add your own candidates</div>
            </div>
          </button>
          <button className="btn btn-secondary" style={{width:"100%",padding:".85rem"}}
            onClick={()=>finish(true)}>
            <span style={{fontSize:"1.1rem"}}>👀</span>
            <div style={{textAlign:"left"}}>
              <div style={{fontWeight:600}}>Explore with sample data</div>
              <div style={{fontSize:".78rem",color:"var(--muted)"}}>Keep the 3 pre-loaded candidates to see how TalentSight works</div>
            </div>
          </button>
        </div>
      ),
      canNext: false, // handled by the two buttons above
    },
  ];

  const current = STEPS[step];

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card">
        <div className="onboarding-header">
          <div className="onboarding-logo">TalentSight</div>
          <div style={{fontSize:".75rem",color:"var(--muted)",textTransform:"uppercase",letterSpacing:".1em",fontWeight:600}}>
            {current.icon} Setup · Step {step+1} of {totalSteps}
          </div>
        </div>

        <div className="onboarding-body">
          <div className="onboarding-step-title">{current.title}</div>
          <div className="onboarding-step-desc">{current.desc}</div>
          {current.content}
        </div>

        <div className="onboarding-progress">
          {STEPS.map((_,i)=>(
            <div key={i} className={"onboarding-dot"+(i===step?" active":i<step?" done":"")}/>
          ))}
        </div>

        {current.canNext && (
          <div className="onboarding-footer">
            <button className="onboarding-skip" onClick={()=>finish(true)}>
              Skip setup
            </button>
            <div style={{display:"flex",gap:".5rem"}}>
              {step > 0 && (
                <button className="btn btn-secondary btn-sm" onClick={()=>setStep(s=>s-1)}>← Back</button>
              )}
              <button className="btn btn-primary btn-sm" onClick={()=>setStep(s=>s+1)}>
                {step === totalSteps - 2 ? "Finish →" : "Next →"}
              </button>
            </div>
          </div>
        )}
        {step === totalSteps - 1 && (
          <div className="onboarding-footer" style={{justifyContent:"flex-start"}}>
            <button className="btn btn-secondary btn-sm" onClick={()=>setStep(s=>s-1)}>← Back</button>
          </div>
        )}
      </div>
      {ToastEl}
    </div>
  );
}
// ─────────────────────────────────────────────────────────────────────────────
function CandidateDetailModal({ id, onClose, showToast, onEmail, onPipeline }) {
  const { state, dispatch } = useApp();
  const c = state.candidates.find(x=>x.id===id);
  const [attrLoading,setAttrLoading]=useState(false);
  const [attrData,setAttrData]=useState(null);
  const [noteText,setNoteText]=useState("");
  const [activeTab,setActiveTab]=useState("evidence"); // evidence | notes | audit
  const trapRef=useFocusTrap(true);
  const isStale=c&&c.scoredWithJD&&c.scoredWithJD!==state.jd;
  if (!c) return null;

  const runAttrition=async()=>{
    setAttrLoading(true);
    try{
      const raw=await callClaude("HR retention analyst. Return ONLY valid JSON starting with {. Keys: risk (Low/Medium/High), score (0-100), factors (array 3 strings), mitigation (string).","CV: "+c.cv+"\nRole: "+c.role+"\nFit Estimate: "+c.scores.overall);
      const d=extractJSON(raw);
      dispatch({type:"UPDATE_CANDIDATE",payload:{id:c.id,updates:{attritionRisk:d.risk}}});
      setAttrData(d);showToast("Attrition risk analyzed");
    }catch(e){showToast("Failed: "+e.message,"error");}
    setAttrLoading(false);
  };

  const addNote=()=>{if(!noteText.trim())return;dispatch({type:"ADD_NOTE",payload:{id:c.id,text:noteText.trim()}});setNoteText("");showToast("Note added");};
  const delNote=nid=>dispatch({type:"DELETE_NOTE",payload:{candId:c.id,noteId:nid}});

  const exportPDF=()=>{
    const strengths=c.strengths.map(s=>"<li>"+s+"</li>").join("");
    const gaps=c.gaps.map(g=>"<li>"+g+"</li>").join("");
    const insights=c.insights.map(i=>"<li>"+i+"</li>").join("");
    const histRows=(c.scoreHistory||[]).map(s=>"<tr><td>"+new Date(s.timestamp).toLocaleDateString()+"</td><td><strong>"+s.overall+"</strong></td><td>"+s.jd.slice(0,40)+"…</td></tr>").join("");
    const body="<!DOCTYPE html><html><head><title>"+c.name+" – TalentSight</title>"
      +"<style>body{font-family:sans-serif;max-width:800px;margin:40px auto;color:#111;line-height:1.6}"
      +"h1{color:#6366f1;border-bottom:2px solid #6366f1;padding-bottom:8px}h2{color:#444;margin-top:24px}"
      +".score{font-size:52px;font-weight:900;color:"+scoreColour(c.scores.overall)+"}"
      +".disclaimer{background:#f5f5f5;border-left:4px solid #6366f1;padding:12px;font-size:12px;color:#666;margin:16px 0}"
      +".grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.item{background:#f5f5f5;padding:12px;border-radius:8px}"
      +"table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #ddd;padding:8px;text-align:left}"
      +"th{background:#f0f0f0}footer{margin-top:40px;padding-top:16px;border-top:1px solid #ddd;font-size:11px;color:#888}</style></head><body>"
      +"<h1>TalentSight Report – "+state.company+"</h1>"
      +"<p><strong>"+c.name+"</strong> · "+c.role+" · "+new Date().toLocaleDateString()+"</p>"
      +"<div class='disclaimer'>⚠️ This report contains AI Fit Estimates generated by a language model. Scores should be used to support, not replace, human judgment.</div>"
      +"<div class='score'>"+c.scores.overall+"</div><p>AI Fit Estimate · <strong>"+c.recommendation+"</strong></p>"
      +"<h2>Score Breakdown</h2><div class='grid'>"
      +"<div class='item'>Skill Match: <strong>"+c.scores.skillMatch+"</strong></div>"
      +"<div class='item'>Experience: <strong>"+c.scores.experience+"</strong></div>"
      +"<div class='item'>Interview: <strong>"+c.scores.interview+"</strong></div>"
      +"<div class='item'>Communication: <strong>"+c.scores.communication+"</strong></div>"
      +"<div class='item'>Education: <strong>"+c.scores.education+"</strong></div></div>"
      +"<h2>Strengths</h2><ul>"+strengths+"</ul>"
      +"<h2>Gaps</h2><ul>"+gaps+"</ul>"
      +"<h2>Insights</h2><ul>"+insights+"</ul>"
      +(c.attritionRisk?"<h2>Attrition Risk</h2><p>"+c.attritionRisk+"</p>":"")
      +"<h2>Score History (Audit Trail)</h2><table><tr><th>Date</th><th>Score</th><th>JD Snapshot</th></tr>"+histRows+"</table>"
      +"<footer>TalentSight AI · Generated "+new Date().toLocaleString()+" · Scores are AI estimates and should support, not replace, human judgment.</footer></body></html>";
    const w=window.open("","_blank");
    if(w){w.document.write(body);w.document.close();}
    showToast("Report opened – Print to save as PDF");
  };

  const riskLevel=(attrData&&attrData.risk)||c.attritionRisk;
  const riskRgb=riskLevel==="High"?"239,68,68":riskLevel==="Medium"?"245,158,11":"16,185,129";

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{maxWidth:720,display:"flex",flexDirection:"column",maxHeight:"90vh"}}
        onClick={e=>e.stopPropagation()} ref={trapRef} role="dialog" aria-modal="true">

        {/* ── HEADER: always visible — name, score, recommendation ── */}
        <div style={{padding:"1.25rem 1.5rem",borderBottom:"1px solid var(--border)",flexShrink:0}}>
          {isStale&&<div className="warn-banner" style={{marginBottom:".75rem"}}><div className="stale-dot"/><span>Scored against an older JD. Consider re-analyzing in Settings.</span></div>}
          <div style={{display:"flex",alignItems:"center",gap:"1rem"}}>
            <Avatar name={c.name} size={44}/>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontFamily:"var(--fd)",fontWeight:700,fontSize:"var(--t-title)",display:"flex",alignItems:"center",gap:".5rem",flexWrap:"wrap"}}>
                {c.name}
                {c.archived&&<span className="badge badge-amber" style={{fontSize:"var(--t-micro)"}}>Archived</span>}
              </div>
              <div style={{fontSize:"var(--t-small)",color:"var(--muted)",marginTop:".15rem"}}>{c.role}</div>
              <div style={{marginTop:".4rem",display:"flex",alignItems:"center",gap:".5rem",flexWrap:"wrap"}}>
                <RecBadge rec={c.recommendation}/>
                <span className="badge badge-grey">{c.stage}</span>
                {riskLevel&&<span className="badge" style={{background:"rgba("+riskRgb+",.1)",color:"rgb("+riskRgb+")"}}>⚡ {riskLevel} risk</span>}
              </div>
            </div>
            <div style={{textAlign:"center",flexShrink:0}}>
              <ScoreDial score={c.scores.overall} size={70}/>
              <div style={{fontSize:"var(--t-micro)",color:"var(--muted)",marginTop:"2px"}}>AI Estimate</div>
            </div>
            <button className="close-btn" onClick={onClose} style={{alignSelf:"flex-start",flexShrink:0}}>×</button>
          </div>

          {/* Pipeline journey — always visible */}
          <div style={{marginTop:"1rem"}}>
            <StageTimeline stageHistory={c.stageHistory} currentStage={c.stage}/>
          </div>
        </div>

        {/* ── ACTIONS: always visible, never require scrolling ── */}
        <div style={{padding:".75rem 1.5rem",borderBottom:"1px solid var(--border)",flexShrink:0,
          background:"var(--surface2)",display:"flex",gap:".5rem",flexWrap:"wrap",alignItems:"center"}}>
          <button className="btn btn-primary btn-sm" onClick={()=>{onPipeline(c);onClose();}}>📋 Move Stage</button>
          <button className="btn btn-secondary btn-sm" onClick={()=>{onEmail(c);onClose();}}>✉ Draft Email</button>
          <button className="btn btn-secondary btn-sm" onClick={exportPDF}>⬇ Export PDF</button>
          {!riskLevel&&<button className="btn btn-secondary btn-sm" onClick={runAttrition} disabled={attrLoading}>{attrLoading?"Analyzing…":"⚡ Attrition Risk"}</button>}
        </div>

        {/* ── TABS ── */}
        <div style={{padding:".65rem 1.5rem 0",borderBottom:"1px solid var(--border)",flexShrink:0,display:"flex",gap:0}}>
          {[["evidence","Evidence"],["notes","Notes "+(c.notes&&c.notes.length>0?"("+c.notes.length+")":"")],["audit","Audit Trail"]].map(([id,label])=>(
            <button key={id} onClick={()=>setActiveTab(id)}
              style={{background:"none",border:"none",borderBottom:activeTab===id?"2px solid var(--accent)":"2px solid transparent",
                color:activeTab===id?"var(--accent)":"var(--muted)",
                padding:".5rem 1rem .6rem",cursor:"pointer",fontFamily:"var(--fb)",
                fontSize:"var(--t-small)",fontWeight:activeTab===id?600:400,
                transition:"var(--t)",marginBottom:"-1px"}}>
              {label}
            </button>
          ))}
        </div>

        {/* ── SCROLLABLE BODY ── */}
        <div style={{padding:"1.25rem 1.5rem",overflowY:"auto",flex:1}}>

          {activeTab==="evidence"&&(
            <>
              <AIDisclaimer/>
              <ConfidenceBar candidate={c}/>

              <div className="grid-2" style={{marginBottom:"1rem"}}>
                <div>
                  <ScoreBar label="Skill Match" value={c.scores.skillMatch}/>
                  <ScoreBar label="Experience" value={c.scores.experience}/>
                  <ScoreBar label="Interview" value={c.scores.interview}/>
                  <ScoreBar label="Communication" value={c.scores.communication}/>
                  <ScoreBar label="Education" value={c.scores.education}/>
                </div>
                <RadarChart scores={c.scores} size={180}/>
              </div>

              <div className="grid-2" style={{marginBottom:"1rem"}}>
                <div>
                  <div style={{fontSize:"var(--t-caption)",color:"var(--green)",fontWeight:700,marginBottom:".4rem",textTransform:"uppercase",letterSpacing:".05em"}}>✓ Strengths</div>
                  {c.strengths.map((s,i)=><div key={i} style={{fontSize:"var(--t-small)",marginBottom:".3rem",paddingLeft:".7rem",borderLeft:"2px solid var(--green)"}}>{s}</div>)}
                </div>
                <div>
                  <div style={{fontSize:"var(--t-caption)",color:"var(--red)",fontWeight:700,marginBottom:".4rem",textTransform:"uppercase",letterSpacing:".05em"}}>✗ Gaps</div>
                  {c.gaps.map((g,i)=><div key={i} style={{fontSize:"var(--t-small)",marginBottom:".3rem",paddingLeft:".7rem",borderLeft:"2px solid var(--red)"}}>{g}</div>)}
                </div>
              </div>

              {c.insights&&c.insights.length>0&&(
                <div style={{background:"rgba(139,92,246,.08)",border:"1px solid rgba(139,92,246,.18)",borderRadius:8,padding:".75rem",marginBottom:"1rem"}}>
                  <div style={{fontSize:"var(--t-caption)",color:"var(--accent2)",fontWeight:700,marginBottom:".35rem",textTransform:"uppercase",letterSpacing:".05em"}}>◉ Insights</div>
                  {c.insights.map((ins,i)=><div key={i} style={{fontSize:"var(--t-small)",marginBottom:".2rem"}}>{ins}</div>)}
                </div>
              )}

              {riskLevel&&(
                <div style={{background:"rgba("+riskRgb+",.08)",border:"1px solid rgba("+riskRgb+",.2)",borderRadius:8,padding:".75rem"}}>
                  <div style={{fontSize:"var(--t-caption)",fontWeight:700,marginBottom:".3rem",color:"rgb("+riskRgb+")",textTransform:"uppercase",letterSpacing:".05em"}}>⚡ Attrition Risk: {riskLevel}</div>
                  {attrData&&attrData.factors&&attrData.factors.map((f,i)=><div key={i} style={{fontSize:"var(--t-small)",marginBottom:".2rem"}}>· {f}</div>)}
                  {attrData&&attrData.mitigation&&<div style={{fontSize:"var(--t-caption)",color:"var(--muted)",marginTop:".35rem"}}>💡 {attrData.mitigation}</div>}
                </div>
              )}
            </>
          )}

          {activeTab==="notes"&&(
            <>
              {(!c.notes||c.notes.length===0)&&(
                <div style={{color:"var(--muted)",fontSize:"var(--t-small)",marginBottom:"1rem",padding:"1.5rem",textAlign:"center",background:"var(--surface2)",borderRadius:8}}>
                  No notes yet. Add a timestamped note below.
                </div>
              )}
              {c.notes&&c.notes.map(n=>(
                <div key={n.id} className="note-item">
                  <div className="note-text">{n.text}<div className="note-date">{n.date}</div></div>
                  <button className="note-del" onClick={()=>delNote(n.id)} title="Delete note">✕</button>
                </div>
              ))}
              <div style={{display:"flex",gap:".5rem",marginTop:".75rem"}}>
                <input className="input" value={noteText} onChange={e=>setNoteText(e.target.value)}
                  placeholder="Add a note (e.g. called references, positive feedback)…"
                  onKeyDown={e=>e.key==="Enter"&&addNote()} style={{resize:"none"}}/>
                <button className="btn btn-primary btn-sm" onClick={addNote} style={{flexShrink:0}}>Add</button>
              </div>
            </>
          )}

          {activeTab==="audit"&&(
            <>
              <div style={{fontSize:"var(--t-small)",color:"var(--muted)",lineHeight:1.65,marginBottom:"1rem",padding:".75rem",background:"var(--surface2)",borderRadius:8}}>
                Every time this candidate is analyzed or weights are changed, a new immutable score snapshot is recorded here. No score is ever overwritten. This log supports consistent, auditable hiring decisions.
              </div>
              <AuditTrail scoreHistory={c.scoreHistory}/>
            </>
          )}
        </div>
      </div>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────────────
// EDIT MODAL
// ─────────────────────────────────────────────────────────────────────────────
function EditCandidateModal({ candidate, onClose, showToast }) {
  const { state, dispatch } = useApp();
  const [name,setName]=useState(candidate.name);
  const [role,setRole]=useState(candidate.role);
  const [cv,setCv]=useState(candidate.cv);
  const [notes,setNotes]=useState(candidate.interviewNotes||"");
  const [loading,setLoading]=useState(false);
  const trapRef=useFocusTrap(true);

  const saveBasic=()=>{
    dispatch({type:"UPDATE_CANDIDATE",payload:{id:candidate.id,updates:{name,role,interviewNotes:notes}}});
    showToast("Candidate updated");onClose();
  };

  const reanalyze=async()=>{
    if(!state.jd.trim()){showToast("Add a JD in Settings first","error");return;}
    setLoading(true);
    try{
      const sys="Senior HR analyst. Return ONLY valid JSON starting with {. Keys: overall (0-100), skillMatch (0-100), experience (0-100), interview (0-100), communication (0-100), education (0-100), strengths (array 3-5), gaps (array 2-4), insights (array 2-3), recommendation (Strongly Recommend|Recommend|Consider|Do Not Recommend).";
      const raw=await callClaude(sys,"JD: "+state.jd+"\nCandidate: "+name+"\nRole: "+role+"\nCV:\n"+cv+"\nNotes:\n"+(notes||"None"),2500);
      const d=extractJSON(raw);
      const rawScores={skillMatch:d.skillMatch,experience:d.experience,interview:d.interview,communication:d.communication,education:d.education};
      const snap=makeScoreSnapshot(rawScores,state.weights,state.jd,role);
      dispatch({type:"APPEND_SCORE_SNAPSHOT",payload:{id:candidate.id,snapshot:snap,strengths:d.strengths,gaps:d.gaps,insights:d.insights,recommendation:d.recommendation}});
      dispatch({type:"UPDATE_CANDIDATE",payload:{id:candidate.id,updates:{name,role,cv,interviewNotes:notes}}});
      showToast(name+" re-analyzed — AI Estimate: "+snap.overall);onClose();
    }catch(e){showToast("Failed: "+e.message,"error");}
    setLoading(false);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()} ref={trapRef} role="dialog" aria-modal="true">
        <div className="modal-header"><div className="modal-title">✏️ Edit — {candidate.name}</div><button className="close-btn" onClick={onClose}>×</button></div>
        <div className="modal-body">
          <div className="grid-2">
            <div className="field"><label className="label">Name</label><input className="input" value={name} onChange={e=>setName(e.target.value)}/></div>
            <div className="field"><label className="label">Role</label><input className="input" value={role} onChange={e=>setRole(e.target.value)}/></div>
          </div>
          <div className="field"><label className="label">Interview Notes</label><textarea className="input" rows={3} value={notes} onChange={e=>setNotes(e.target.value)}/></div>
          <div className="field"><label className="label">CV Text</label><textarea className="input" rows={8} value={cv} onChange={e=>setCv(e.target.value)}/></div>
          <div style={{background:"rgba(99,102,241,.08)",border:"1px solid rgba(99,102,241,.2)",borderRadius:8,padding:".85rem",marginBottom:"1rem",fontSize:".82rem",color:"var(--muted)",lineHeight:1.65}}>
            <strong style={{color:"var(--text)"}}>Save Changes</strong> updates name/role/notes without re-running AI.
            <strong style={{color:"var(--text)"}}> Re-analyze</strong> runs a new AI analysis and appends an immutable score snapshot to the audit trail.
          </div>
          <div style={{display:"flex",gap:".75rem"}}>
            <button className="btn btn-secondary" style={{flex:1}} onClick={saveBasic}>Save Changes</button>
            <button className="btn btn-primary" style={{flex:1}} onClick={reanalyze} disabled={loading}>{loading?"Re-analyzing…":"✦ Re-analyze with AI"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// DASHBOARD PAGE
// ─────────────────────────────────────────────────────────────────────────────
function DashboardPage({ setTab }) {
  const { state, dispatch } = useApp();
  const { show, ToastEl } = useToast();
  const { ask, ConfirmEl } = useConfirm();
  const [detailId,setDetailId]=useState(null);
  const [showCompare,setShowCompare]=useState(false);
  const [showEmail,setShowEmail]=useState(null);
  const [showPipeModal,setShowPipeModal]=useState(null);
  const [showEdit,setShowEdit]=useState(null);
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("All");
  const [sortBy,setSortBy]=useState("score");
  const [selected,setSelected]=useState(new Set());

  useEffect(()=>{
    const h=(e)=>{ if(e.key==="n"&&!e.ctrlKey&&!e.metaKey&&document.activeElement.tagName!=="INPUT"&&document.activeElement.tagName!=="TEXTAREA") setTab("add"); };
    window.addEventListener("keydown",h);
    return ()=>window.removeEventListener("keydown",h);
  },[setTab]);

  const activeCandidates = useMemo(()=>state.candidates.filter(c=>state.showArchived?c.archived:!c.archived),[state.candidates,state.showArchived]);

  const sorted = useMemo(()=>{
    const arr=[...activeCandidates];
    if(sortBy==="score") arr.sort((a,b)=>b.scores.overall-a.scores.overall);
    else if(sortBy==="name") arr.sort((a,b)=>a.name.localeCompare(b.name));
    else if(sortBy==="date") arr.sort((a,b)=>new Date(b.addedDate)-new Date(a.addedDate));
    else if(sortBy==="stage") arr.sort((a,b)=>PIPELINE_STAGES.indexOf(a.stage)-PIPELINE_STAGES.indexOf(b.stage));
    return arr;
  },[activeCandidates,sortBy]);

  const filtered=useMemo(()=>sorted.filter(c=>{
    const ms=c.name.toLowerCase().includes(search.toLowerCase())||c.role.toLowerCase().includes(search.toLowerCase());
    const mf=filter==="All"||c.recommendation===filter||c.stage===filter;
    return ms&&mf;
  }),[sorted,search,filter]);

  const toggleSelect=(id)=>setSelected(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n;});
  const selectAll=()=>setSelected(new Set(filtered.map(c=>c.id)));
  const clearSelected=()=>setSelected(new Set());

  const archiveSelected=()=>ask("Archive "+selected.size+" candidates? They can be restored from the Archive view.",()=>{
    dispatch({type:"ARCHIVE_MANY",payload:[...selected]});clearSelected();show(selected.size+" candidates archived");
  });
  const bulkMove=(stage)=>{dispatch({type:"MOVE_STAGE_MANY",payload:{ids:[...selected],stage}});show("Moved "+selected.size+" to "+stage);clearSelected();};

  const archiveOne=(id,name)=>ask("Archive "+name+"? They can be restored at any time.",()=>{
    dispatch({type:"ARCHIVE_CANDIDATE",payload:id});
    if(detailId===id)setDetailId(null);
    show(name+" archived");
  });

  const archivedCount=state.candidates.filter(c=>c.archived).length;

  return (
    <div style={{animation:"fadeUp .4s ease"}}>
      <div className="section-header">
        <div>
          <div className="page-title">{state.showArchived?"Archive":"Candidate Rankings"}</div>
          <div className="page-sub">
            {filtered.length} of {activeCandidates.length} · {state.role}
            {!state.showArchived&&<> · <kbd style={{background:"var(--surface2)",border:"1px solid var(--border)",borderRadius:4,padding:"1px 5px",fontSize:".72rem",fontFamily:"monospace"}}>N</kbd> to add</>}
          </div>
        </div>
        <div style={{display:"flex",gap:".5rem",flexWrap:"wrap"}}>
          {archivedCount>0&&(
            <button className="btn btn-secondary btn-sm" onClick={()=>dispatch({type:"TOGGLE_SHOW_ARCHIVED"})}>
              {state.showArchived?"← Active":"🗄 Archive ("+archivedCount+")"}
            </button>
          )}
          {!state.showArchived&&<button className="btn btn-secondary btn-sm" onClick={()=>setShowCompare(true)}>⇄ Compare</button>}
          {!state.showArchived&&<button className="btn btn-primary btn-sm" onClick={()=>setTab("add")}>+ Add Candidate</button>}
        </div>
      </div>

      {state.showArchived&&(
        <div className="archive-banner">
          🗄 Archived candidates are hidden from the main view and all pipeline boards. They can be restored or permanently deleted here.
        </div>
      )}

      <div style={{display:"flex",gap:".75rem",marginBottom:"1rem",flexWrap:"wrap"}}>
        <div className="search-wrap" style={{flex:1,minWidth:180}}>
          <span className="search-icon">🔍</span>
          <input className="input" placeholder="Search…" value={search} onChange={e=>setSearch(e.target.value)} style={{paddingLeft:"2.2rem"}}/>
        </div>
        {!state.showArchived&&(
          <select className="input sort-select" value={filter} onChange={e=>setFilter(e.target.value)} style={{width:"auto"}}>
            <option>All</option>
            <option>Strongly Recommend</option><option>Recommend</option>
            <option>Consider</option><option>Do Not Recommend</option>
            {PIPELINE_STAGES.map(s=><option key={s}>{s}</option>)}
          </select>
        )}
        <select className="sort-select" value={sortBy} onChange={e=>setSortBy(e.target.value)}>
          <option value="score">↓ Score</option>
          <option value="name">A–Z Name</option>
          <option value="date">Newest first</option>
          <option value="stage">By stage</option>
        </select>
      </div>

      {selected.size>0&&(
        <div className="bulk-bar">
          <div style={{fontWeight:600,fontSize:".88rem",flex:1}}>{selected.size} selected</div>
          {!state.showArchived&&(
            <select className="input" style={{width:"auto",background:"rgba(255,255,255,.15)",color:"#fff",border:"1px solid rgba(255,255,255,.3)",borderRadius:8,padding:".35rem .65rem",fontSize:".82rem",cursor:"pointer"}}
              onChange={e=>{if(e.target.value)bulkMove(e.target.value);e.target.value="";}} defaultValue="">
              <option value="" disabled>Move to stage…</option>
              {PIPELINE_STAGES.map(s=><option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <button className="btn btn-sm btn-archive" style={{background:"rgba(245,158,11,.25)",color:"#fff",border:"none"}} onClick={archiveSelected}>🗄 Archive</button>
          <button className="btn btn-sm" style={{background:"rgba(255,255,255,.15)",color:"#fff",border:"none"}} onClick={clearSelected}>✕ Clear</button>
        </div>
      )}

      {filtered.length===0?(
        <div className="empty card">
          <div className="empty-icon">{state.showArchived?"🗄":"🔍"}</div>
          <div className="empty-title">{state.showArchived?"Archive is empty":"No results"}</div>
          <div className="empty-desc">{state.showArchived?"Archived candidates appear here.":"Adjust your search or filter."}</div>
        </div>
      ):(
        <div style={{display:"flex",flexDirection:"column",gap:".6rem"}}>
          <div style={{display:"flex",alignItems:"center",gap:".75rem",padding:"0 .25rem",marginBottom:".25rem"}}>
            <div className={"cb "+(selected.size===filtered.length&&filtered.length>0?"checked":"")}
              onClick={selected.size===filtered.length&&filtered.length>0?clearSelected:selectAll}>
              {selected.size===filtered.length&&filtered.length>0&&<span style={{color:"#fff",fontSize:".7rem"}}>✓</span>}
            </div>
            <div style={{fontSize:".75rem",color:"var(--muted)",cursor:"pointer"}}
              onClick={selected.size===filtered.length&&filtered.length>0?clearSelected:selectAll}>
              {selected.size===filtered.length&&filtered.length>0?"Deselect all":"Select all"}
            </div>
          </div>

          {filtered.map((c,i)=>(
            <div key={c.id} className={"cand-card"+(selected.has(c.id)?" bulk-selected":"")+(c.archived?" archived-card":"")}>
              <div style={{display:"flex",alignItems:"center",gap:".85rem"}}>
                <div className={"cb "+(selected.has(c.id)?"checked":"")} onClick={()=>toggleSelect(c.id)}>
                  {selected.has(c.id)&&<span style={{color:"#fff",fontSize:".7rem"}}>✓</span>}
                </div>
                <div style={{fontFamily:"var(--fd)",fontSize:"1.1rem",fontWeight:800,color:"var(--border)",width:"1.6rem",textAlign:"center",flexShrink:0}}>{i+1}</div>
                <Avatar name={c.name} size={36}/>
                <div style={{flex:1,minWidth:0,cursor:"pointer"}} onClick={()=>setDetailId(c.id)}>
                  <div style={{display:"flex",alignItems:"center",gap:".4rem"}}>
                    <div style={{fontWeight:600,fontSize:".88rem",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{c.name}</div>
                    {c.scoredWithJD&&c.scoredWithJD!==state.jd&&<div className="stale-dot" title="Scored against older JD"/>}
                    {c.archived&&<span className="badge badge-amber" style={{fontSize:".65rem"}}>Archived</span>}
                  </div>
                  <div style={{fontSize:".75rem",color:"var(--muted)"}}>{c.role}</div>
                  <div style={{display:"flex",gap:".3rem",marginTop:".28rem",flexWrap:"wrap"}}>
                    <RecBadge rec={c.recommendation}/>
                    <span className="badge badge-blue">{c.stage}</span>
                    {c.attritionRisk&&<span className="badge" style={{background:"rgba("+(c.attritionRisk==="High"?"239,68,68":c.attritionRisk==="Medium"?"245,158,11":"16,185,129")+",.15)",color:riskColour(c.attritionRisk)}}>⚡{c.attritionRisk}</span>}
                    {c.scoreHistory&&c.scoreHistory.length>1&&<span className="badge badge-purple" title={c.scoreHistory.length+" score snapshots"}>📊{c.scoreHistory.length}</span>}
                  </div>
                </div>
                <div style={{textAlign:"center",flexShrink:0,cursor:"pointer"}} onClick={()=>setDetailId(c.id)}>
                  <div style={{fontFamily:"var(--fd)",fontSize:"1.35rem",fontWeight:800,color:scoreColour(c.scores.overall)}}>{c.scores.overall}</div>
                  <div style={{fontSize:".6rem",color:"var(--muted)"}}>AI Est.</div>
                </div>
                <button className="btn btn-sm btn-secondary" style={{padding:".3rem .5rem",flexShrink:0}} onClick={()=>setShowEdit(c)} title="Edit">✏️</button>
                {c.archived?(
                  <button className="btn btn-sm btn-secondary" style={{padding:".3rem .5rem",flexShrink:0}} onClick={()=>dispatch({type:"RESTORE_CANDIDATE",payload:c.id})} title="Restore">♻️</button>
                ):(
                  <button className="btn btn-sm btn-archive" style={{padding:".3rem .5rem",flexShrink:0}} onClick={()=>archiveOne(c.id,c.name)} title="Archive">🗄</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {detailId&&<CandidateDetailModal id={detailId} onClose={()=>setDetailId(null)} showToast={show} onEmail={setShowEmail} onPipeline={setShowPipeModal}/>}
      {showCompare&&<CompareModal onClose={()=>setShowCompare(false)}/>}
      {showEmail&&<EmailModal c={showEmail} onClose={()=>setShowEmail(null)} showToast={show}/>}
      {showPipeModal&&<PipelineModal c={showPipeModal} onClose={()=>setShowPipeModal(null)} showToast={show}/>}
      {showEdit&&<EditCandidateModal candidate={showEdit} onClose={()=>setShowEdit(null)} showToast={show}/>}
      {ToastEl}{ConfirmEl}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ADD CANDIDATE PAGE
// ─────────────────────────────────────────────────────────────────────────────
function AddCandidatePage({ setTab }) {
  const { state, dispatch } = useApp();
  const { show, ToastEl } = useToast();
  const { run, RetryEl, hasFailed, isAutoRetrying } = useRetryQueue();
  const [name,setName]=useState("");
  const [cRole,setCRole]=useState(state.role);
  const [cvText,setCvText]=useState("");
  const [notes,setNotes]=useState("");
  const [loading,setLoading]=useState(false);
  const [validationError,setValidationError]=useState("");
  const [dupWarning,setDupWarning]=useState(null);
  const [pdfLoading,setPdfLoading]=useState(false);
  const [pdfError,setPdfError]=useState("");

  useEffect(()=>{
    if(!name.trim()||name.length<3){setDupWarning(null);return;}
    const match=state.candidates.filter(c=>!c.archived).find(c=>strSimilarity(c.name,name)>0.75);
    setDupWarning(match||null);
  },[name,state.candidates]);

  const handlePdfUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setPdfError("");
    setPdfLoading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(BACKEND_URL + "/parse-cv", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || "PDF parsing failed");
      }
      const data = await res.json();
      setCvText(data.text);
      show("✅ CV extracted — " + data.pages + " page(s) read successfully");
    } catch (err) {
      setPdfError("Could not read PDF: " + err.message + ". Try pasting the CV text manually below.");
    }
    setPdfLoading(false);
  };

  const analyze = async () => {
    if(!name.trim()){setValidationError("Candidate name is required.");return;}
    if(!cvText.trim()){setValidationError("CV text is required.");return;}
    if(!state.jd.trim()){setValidationError("Add a job description in Settings first.");return;}
    setValidationError("");
    setLoading(true);

    const capturedName = name.trim();
    const capturedRole = cRole.trim();
    const capturedCv = cvText;
    const capturedNotes = notes;
    const capturedJd = state.jd;
    const capturedWeights = state.weights;

    const operation = async () => {
      const sys = "Senior HR analyst. Return ONLY valid JSON starting with {. Keys: overall (0-100), skillMatch (0-100), experience (0-100), interview (0-100), communication (0-100), education (0-100), strengths (array 3-5), gaps (array 2-4), insights (array 2-3), recommendation (Strongly Recommend|Recommend|Consider|Do Not Recommend).";
      const raw = await callClaude(sys,
        "JD: "+capturedJd+"\nCandidate: "+capturedName+"\nRole: "+capturedRole+"\nCV:\n"+capturedCv+"\nNotes:\n"+(capturedNotes||"None"),
        2500
      );
      const d = extractJSON(raw);
      const rawScores = { skillMatch:d.skillMatch, experience:d.experience, interview:d.interview, communication:d.communication, education:d.education };
      const snap = makeScoreSnapshot(rawScores, capturedWeights, capturedJd, capturedRole);
      return { d, rawScores, snap, capturedName, capturedRole, capturedCv, capturedNotes, capturedJd };
    };

    const onSuccess = ({ d, rawScores, snap, capturedName, capturedRole, capturedCv, capturedNotes, capturedJd }) => {
      dispatch({ type:"ADD_CANDIDATE", payload:{
        id:Date.now(), name:capturedName, role:capturedRole, cv:capturedCv, interviewNotes:capturedNotes,
        scores:{ overall:snap.overall, ...rawScores },
        scoreHistory:[snap],
        strengths:d.strengths, gaps:d.gaps, insights:d.insights,
        recommendation:d.recommendation, stage:"Applied",
        stageHistory:[{stage:"Applied",date:todayStr()}],
        notes:[], attritionRisk:null, analyzed:true, addedDate:todayStr(),
        scoredWithJD:capturedJd, archived:false,
      }});
      show(capturedName+" analyzed — AI Estimate: "+snap.overall);
      setLoading(false);
      setTab("dashboard");
    };

    await run("Candidate analysis", operation, onSuccess);
    setLoading(false);
  };

  const isBusy = loading || isAutoRetrying;

  return (
    <div style={{animation:"fadeUp .4s ease",maxWidth:700}}>
      <div className="page-title">Add Candidate</div>
      <div className="page-sub">Upload a PDF CV or paste text for AI analysis</div>
      <div className="card card-p">
        <AIDisclaimer/>
        {RetryEl}
        {validationError && <div className="err-banner">{validationError}</div>}
        {dupWarning && (
          <div className="dup-banner">
            ⚠️ Possible duplicate: <strong>{dupWarning.name}</strong> already exists. Double-check before proceeding.
          </div>
        )}

        <div className="grid-2">
          <div className="field">
            <label className="label">Name *</label>
            <input className="input" value={name} onChange={e=>setName(e.target.value)} placeholder="Full name"/>
          </div>
          <div className="field">
            <label className="label">Role</label>
            <input className="input" value={cRole} onChange={e=>setCRole(e.target.value)} placeholder="Role applied for"/>
          </div>
        </div>

        <div className="field">
          <label className="label">Upload PDF CV</label>
          <div style={{
            border:"2px dashed var(--border)",borderRadius:10,padding:"1.25rem",
            textAlign:"center",background:"var(--surface2)",marginBottom:".75rem"
          }}>
            <div style={{fontSize:"1.75rem",marginBottom:".35rem"}}>📄</div>
            <div style={{fontSize:".82rem",color:"var(--muted)",marginBottom:".75rem"}}>
              {pdfLoading ? "Extracting text from PDF…" : "Click below to upload a PDF CV"}
            </div>
            <input
              type="file"
              accept=".pdf"
              onChange={handlePdfUpload}
              disabled={pdfLoading}
              style={{display:"block",margin:"0 auto",fontSize:".82rem",color:"var(--muted)",cursor:"pointer"}}
            />
            {pdfLoading && (
              <div style={{marginTop:".75rem",display:"flex",alignItems:"center",justifyContent:"center",gap:".5rem",color:"var(--accent)",fontSize:".82rem"}}>
                <div className="loading-spinner" style={{width:16,height:16,borderWidth:2}}/>
                Reading PDF…
              </div>
            )}
          </div>
          {pdfError && <div className="err-banner">{pdfError}</div>}
        </div>

        <div className="field">
          <label className="label">CV / Resume Text *</label>
          <div style={{fontSize:".75rem",color:"var(--muted)",marginBottom:".4rem"}}>
            {cvText
              ? "✅ CV ready (" + cvText.length + " characters) — edit below if needed"
              : "CV text will appear here after PDF upload, or paste manually"}
          </div>
          <textarea className="input" rows={9} value={cvText} onChange={e=>setCvText(e.target.value)} placeholder="Paste full CV text here, or upload a PDF above…"/>
        </div>

        <div className="field">
          <label className="label">Interview Notes (optional)</label>
          <textarea className="input" rows={3} value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Add notes for better AI confidence…"/>
        </div>

        <button className="btn btn-primary" style={{width:"100%"}} onClick={analyze} disabled={isBusy||pdfLoading}>
          {isBusy ? "✦ Analyzing…" : hasFailed ? "✦ Analyze Candidate (form preserved)" : "✦ Analyze Candidate"}
        </button>

        {isBusy && (
          <div style={{marginTop:"1rem"}}>
            {[70,55,80].map((w,i)=><div key={i} className="skeleton skel-line" style={{width:w+"%"}}/>)}
          </div>
        )}
      </div>
      {ToastEl}
    </div>
  );
}

function PipelinePage() {
  const { state, dispatch } = useApp();
  const { show, ToastEl } = useToast();
  const [detailId,setDetailId]=useState(null);
  const [showEmail,setShowEmail]=useState(null);
  const [showPipeModal,setShowPipeModal]=useState(null);
  const [filter,setFilter]=useState("All");

  const move=(id,stage)=>{dispatch({type:"MOVE_STAGE",payload:{id,stage}});show("Moved to "+stage);};

  // Active (non-archived) candidates only
  const active=useMemo(()=>state.candidates.filter(c=>!c.archived),[state.candidates]);
  const filtered=useMemo(()=>filter==="All"?active:active.filter(c=>c.recommendation===filter),[active,filter]);

  return (
    <div style={{animation:"fadeUp .4s ease"}}>
      <div className="section-header">
        <div>
          <div className="page-title">Hiring Pipeline</div>
          <div className="page-sub">Click any card to open the full profile. Amber border = stuck 7+ days.</div>
        </div>
        <select className="sort-select" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="All">All recommendations</option>
          <option>Strongly Recommend</option><option>Recommend</option>
          <option>Consider</option><option>Do Not Recommend</option>
        </select>
      </div>

      {/* Summary strip */}
      <div className="pipe-summary">
        {PIPELINE_STAGES.map(s=>{
          const n=filtered.filter(c=>c.stage===s).length;
          const stuck=filtered.filter(c=>c.stage===s&&c.stageHistory&&daysSince(c.stageHistory[c.stageHistory.length-1].date)>=7).length;
          return (
            <div key={s} className="pipe-summary-chip">
              <div className="pipe-summary-dot" style={{background:STAGE_COLOURS[s]}}/>
              <span style={{fontWeight:600}}>{s}</span>
              <span className="badge badge-blue" style={{padding:"1px 6px"}}>{n}</span>
              {stuck>0&&<span className="badge badge-amber" style={{padding:"1px 6px"}} title={stuck+" stuck 7+ days"}>⚠{stuck}</span>}
            </div>
          );
        })}
      </div>

      <div className="pipeline-board">
        {PIPELINE_STAGES.map(stage=>{
          const cands=filtered.filter(c=>c.stage===stage);
          return (
            <div key={stage} className="pipeline-col">
              <div className="pipeline-col-header">
                <div className="pipeline-col-dot" style={{background:STAGE_COLOURS[stage]}}/>
                {stage}
                <span className="badge badge-blue" style={{marginLeft:"auto",padding:"2px 7px"}}>{cands.length}</span>
              </div>
              <div className="pipeline-col-body">
                {cands.length===0&&<div style={{color:"var(--muted)",fontSize:".75rem",textAlign:"center",padding:"1rem 0",fontStyle:"italic"}}>Empty</div>}
                {cands.map(c=>{
                  const lastMove=c.stageHistory&&c.stageHistory[c.stageHistory.length-1];
                  const daysHere=lastMove?daysSince(lastMove.date):0;
                  const isStuck=daysHere>=7;
                  const latestSnap=c.scoreHistory&&c.scoreHistory[c.scoreHistory.length-1];
                  return (
                    <div key={c.id} className={"pipeline-card"+(isStuck?" stuck":"")} onClick={()=>setDetailId(c.id)}>
                      {isStuck&&<div className="stuck-dot" title={daysHere+" days in this stage"}/>}

                      {/* Card header: avatar + name + score */}
                      <div style={{display:"flex",alignItems:"center",gap:".6rem",marginBottom:".6rem"}}>
                        <Avatar name={c.name} size={32} fontSize=".72rem"/>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontWeight:600,fontSize:".85rem",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{c.name}</div>
                          <div style={{fontSize:".72rem",color:"var(--muted)",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{c.role}</div>
                        </div>
                        <div style={{textAlign:"center",flexShrink:0}}>
                          <div style={{fontFamily:"var(--fd)",fontSize:"1.1rem",fontWeight:800,color:scoreColour(c.scores.overall)}}>{c.scores.overall}</div>
                          <div style={{fontSize:".58rem",color:"var(--muted)"}}>AI Est.</div>
                        </div>
                      </div>

                      {/* Recommendation badge + days in stage on one line */}
                      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:".55rem"}}>
                        <RecBadge rec={c.recommendation}/>
                        <span style={{fontSize:".68rem",color:isStuck?"var(--amber)":"var(--muted)",fontWeight:isStuck?600:400}}>
                          {daysHere===0?"Today":daysHere+"d"}{isStuck&&" ⚠"}
                        </span>
                      </div>

                      {/* Stage move buttons only — no score bars */}
                      <div style={{display:"flex",gap:".3rem",flexWrap:"wrap"}} onClick={e=>e.stopPropagation()}>
                        {(LOGICAL_NEXT[stage]||[]).map(s=>(
                          <button key={s} className="btn btn-sm btn-secondary"
                            style={{fontSize:".63rem",padding:"2px 6px",borderColor:STAGE_COLOURS[s],color:STAGE_COLOURS[s]}}
                            onClick={()=>move(c.id,s)}>→{s}</button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {detailId&&<CandidateDetailModal id={detailId} onClose={()=>setDetailId(null)} showToast={show} onEmail={setShowEmail} onPipeline={setShowPipeModal}/>}
      {showEmail&&<EmailModal c={showEmail} onClose={()=>setShowEmail(null)} showToast={show}/>}
      {showPipeModal&&<PipelineModal c={showPipeModal} onClose={()=>setShowPipeModal(null)} showToast={show}/>}
      {ToastEl}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ANALYTICS
// ─────────────────────────────────────────────────────────────────────────────
function ScatterPlot({ candidates }) {
  const [hovered,setHovered]=useState(null);
  // Use viewBox so the chart scales to fill its container
  const w=600,h=320,pad=48,plotW=w-pad*2,plotH=h-pad*2;
  const riskScore=r=>r==="High"?85:r==="Medium"?50:r==="Low"?15:null;
  return (
    <div style={{width:"100%"}}>
      <svg viewBox={"0 0 "+w+" "+h} style={{width:"100%",height:"auto",display:"block"}}>
        {[0,25,50,75,100].map(v=>(
          <g key={v}>
            <line x1={pad+v/100*plotW} y1={pad} x2={pad+v/100*plotW} y2={pad+plotH} stroke="var(--border)" strokeWidth="1" strokeDasharray="3,3"/>
            <line x1={pad} y1={pad+v/100*plotH} x2={pad+plotW} y2={pad+v/100*plotH} stroke="var(--border)" strokeWidth="1" strokeDasharray="3,3"/>
            <text x={pad+v/100*plotW} y={pad+plotH+14} textAnchor="middle" fill="var(--muted)" fontSize="8">{v}</text>
            <text x={pad-6} y={pad+v/100*plotH+3} textAnchor="end" fill="var(--muted)" fontSize="8">{v}</text>
          </g>
        ))}
        <text x={pad+plotW/2} y={h-4} textAnchor="middle" fill="var(--muted)" fontSize="10">AI Fit Estimate →</text>
        <text x={10} y={pad+plotH/2} textAnchor="middle" fill="var(--muted)" fontSize="10" transform={"rotate(-90,10,"+(pad+plotH/2)+")"}> Attrition Risk ↓</text>
        <rect x={pad+plotW*0.65} y={pad} width={plotW*0.35} height={plotH*0.45} fill="rgba(16,185,129,.07)" stroke="rgba(16,185,129,.2)" strokeWidth="1" rx="4"/>
        <text x={pad+plotW*.825} y={pad+plotH*.18} textAnchor="middle" fill="rgba(16,185,129,.6)" fontSize="9">Safe Hire Zone</text>
        {candidates.map(c=>{
          const rs=riskScore(c.attritionRisk);
          const x=pad+(c.scores.overall/100)*plotW;
          const y=rs!=null?pad+(rs/100)*plotH:pad+plotH/2;
          const col=rs!=null?getAvatarColour(c.name):"var(--border)";
          const isHov=hovered===c.id;
          const tipX=Math.min(x+12,w-115);
          return (
            <g key={c.id} style={{cursor:"pointer"}} onMouseEnter={()=>setHovered(c.id)} onMouseLeave={()=>setHovered(null)}>
              <circle cx={x} cy={y} r={isHov?10:7} fill={col} opacity={rs!=null?0.85:0.3}/>
              {isHov&&<g>
                <rect x={tipX} y={y-22} width={112} height={38} fill="var(--surface)" stroke="var(--border)" strokeWidth="1" rx="4"/>
                <text x={tipX+6} y={y-8} fill="var(--text)" fontSize="9" fontFamily="DM Sans" fontWeight="600">{c.name}</text>
                <text x={tipX+6} y={y+5} fill="var(--muted)" fontSize="8" fontFamily="DM Sans">{"Est: "+c.scores.overall+" · Risk: "+(c.attritionRisk||"N/A")}</text>
              </g>}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function AnalyticsPage() {
  const { state } = useApp();
  const { show, ToastEl } = useToast();
  const [memo,setMemo]=useState(null);
  const [memoLoading,setMemoLoading]=useState(false);
  const active=useMemo(()=>state.candidates.filter(c=>!c.archived),[state.candidates]);
  const total=active.length;

  if(total===0) return (
    <div style={{animation:"fadeUp .4s ease"}}>
      <div className="page-title">Analytics</div>
      <div className="page-sub">Pipeline health and hiring insights</div>
      <div className="empty card" style={{marginTop:"2rem"}}>
        <div className="empty-icon">📊</div>
        <div className="empty-title">No data yet</div>
        <div className="empty-desc">Add candidates to see funnel analytics, KPIs, scatter plot, and hiring memos.</div>
      </div>
    </div>
  );

  const interviewed=active.filter(x=>["Interview Scheduled","Offer Made","Hired"].includes(x.stage)).length;
  const offered=active.filter(x=>["Offer Made","Hired"].includes(x.stage)).length;
  const hired=active.filter(x=>x.stage==="Hired").length;
  const shortlisted=active.filter(x=>["Shortlisted","Interview Scheduled","Offer Made","Hired"].includes(x.stage)).length;
  const avgScore=Math.round(active.reduce((a,x)=>a+x.scores.overall,0)/total);
  const highRisk=active.filter(x=>x.attritionRisk==="High").length;
  const stuckCount=active.filter(c=>c.stageHistory&&daysSince(c.stageHistory[c.stageHistory.length-1].date)>=7&&!["Hired","Rejected"].includes(c.stage)).length;

  const funnel=[
    {label:"Applied",n:total,col:STAGE_COLOURS.Applied},
    {label:"Shortlisted",n:shortlisted,col:STAGE_COLOURS.Shortlisted},
    {label:"Interviewed",n:interviewed,col:STAGE_COLOURS["Interview Scheduled"]},
    {label:"Offer Made",n:offered,col:STAGE_COLOURS["Offer Made"]},
    {label:"Hired",n:hired,col:STAGE_COLOURS.Hired},
  ];
  const maxN=Math.max(...funnel.map(f=>f.n),1);
  const recMap={"Strongly Recommend":"var(--green)","Recommend":"var(--accent)","Consider":"var(--amber)","Do Not Recommend":"var(--red)"};
  const top3=useMemo(()=>[...active].sort((a,b)=>b.scores.overall-a.scores.overall).slice(0,3),[active]);

  const generateMemo=async()=>{
    if(!top3.length){show("No candidates to summarize","error");return;}
    setMemoLoading(true);setMemo(null);
    try{
      const sys="Hiring committee advisor. Return ONLY valid JSON starting with {. Keys: summary (string), topCandidates (array 3 objects: name,headline,why,concern), recommendation (string), nextSteps (array 3 strings).";
      const raw=await callClaude(sys,"Role: "+state.role+"\nCompany: "+state.company+"\nTop Candidates:\n"+top3.map((x,i)=>(i+1)+". "+x.name+" AI Estimate "+x.scores.overall+" "+x.recommendation+"\nStrengths: "+x.strengths.join(", ")+"\nGaps: "+x.gaps.join(", ")).join("\n\n"),3000);
      setMemo(extractJSON(raw));show("Hiring memo generated");
    }catch(e){show("Failed: "+e.message,"error");}
    setMemoLoading(false);
  };

  return (
    <div style={{animation:"fadeUp .4s ease"}}>
      <div className="page-title">Analytics</div>
      <div className="page-sub">Pipeline health, funnel, and hiring intelligence</div>
      <AIDisclaimer/>
      <div className="grid-4" style={{marginBottom:"1.5rem"}}>
        <div className="kpi-card blue">
          <div className="kpi-val">{total}</div>
          <div className="kpi-label">Active Candidates</div>
          <div className="kpi-sub">{state.candidates.filter(c=>c.archived).length} archived · {hired} hired</div>
        </div>
        <div className="kpi-card amber">
          <div className="kpi-val">{Math.round(interviewed/total*100)}%</div>
          <div className="kpi-label">Interview Rate</div>
          <div className="kpi-sub">{interviewed} of {total} reached interview stage</div>
        </div>
        <div className="kpi-card green">
          <div className="kpi-val" style={{color:scoreColour(avgScore)}}>{avgScore}</div>
          <div className="kpi-label">Avg AI Estimate</div>
          <div className="kpi-sub">{avgScore>=75?"Above threshold":"Below 75 threshold"} · range {Math.min(...active.map(x=>x.scores.overall))}–{Math.max(...active.map(x=>x.scores.overall))}</div>
        </div>
        <div className="kpi-card purple">
          <div className="kpi-val" style={{color:stuckCount>0?"var(--amber)":"var(--green)"}}>{stuckCount}</div>
          <div className="kpi-label">Stuck 7+ Days</div>
          <div className="kpi-sub">{stuckCount===0?"All candidates moving":"Needs attention in pipeline"}</div>
        </div>
      </div>
      <div className="grid-2" style={{marginBottom:"1.5rem"}}>
        <div className="card card-p">
          <div className="section-title" style={{marginBottom:"1rem"}}>Hiring Funnel</div>
          {funnel.map(f=>(
            <div key={f.label} className="funnel-bar">
              <div className="funnel-label">{f.label}</div>
              <div className="funnel-track"><div className="funnel-fill" style={{width:(f.n/maxN*100)+"%",background:f.col}}>{f.n>0&&f.n}</div></div>
              <div className="funnel-count">{f.n}</div>
            </div>
          ))}
        </div>
        <div className="card card-p">
          <div className="section-title" style={{marginBottom:"1rem"}}>AI Recommendations</div>
          {Object.entries(recMap).map(([r,col])=>{
            const n=active.filter(x=>x.recommendation===r).length;
            return(
              <div key={r} className="funnel-bar">
                <div className="funnel-label" style={{width:175}}>{r}</div>
                <div className="funnel-track"><div className="funnel-fill" style={{width:(n/total*100)+"%",background:col}}>{n>0&&n}</div></div>
                <div className="funnel-count">{n}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Scatter plot — full width card for proper breathing room */}
      <div className="card card-p" style={{marginBottom:"1.5rem"}}>
        <div className="section-header" style={{marginBottom:".5rem"}}>
          <div>
            <div className="section-title">AI Fit Estimate vs Attrition Risk</div>
            <div style={{fontSize:".77rem",color:"var(--muted)",marginTop:".2rem"}}>
              Bottom-right = high estimate + low attrition risk (ideal hire zone). Run Attrition Risk on candidates to plot them. Scores are AI estimates, not validated outcomes.
            </div>
          </div>
        </div>
        <ScatterPlot candidates={active}/>
      </div>
      <div className="card card-p">
        <div className="section-header">
          <div>
            <div className="section-title">📋 Hiring Committee Memo</div>
            <div style={{fontSize:".78rem",color:"var(--muted)",marginTop:".2rem"}}>Boardroom-ready summary of your top 3 candidates</div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={generateMemo} disabled={memoLoading}>{memoLoading?"Generating…":"✦ Generate Memo"}</button>
        </div>
        {memoLoading&&<div style={{marginTop:"1rem"}}>{[60,80,55,70].map((w,i)=><div key={i} className="skeleton skel-line" style={{width:w+"%"}}/>)}</div>}
        {memo&&(
          <div style={{marginTop:"1rem"}}>
            <div style={{fontStyle:"italic",color:"var(--muted)",fontSize:".85rem",lineHeight:1.7,marginBottom:"1.25rem",padding:"1rem",background:"var(--surface2)",borderRadius:8}}>{memo.summary}</div>
            {memo.topCandidates&&memo.topCandidates.map((tc,i)=>(
              <div key={i} style={{background:"var(--surface2)",borderRadius:8,padding:".9rem",marginBottom:".6rem",borderLeft:"3px solid "+AVATAR_COLOURS[i]}}>
                <div style={{fontWeight:600,marginBottom:".2rem"}}>{tc.name}</div>
                <div style={{fontSize:".8rem",color:"var(--muted)",marginBottom:".4rem"}}>{tc.headline}</div>
                <div style={{fontSize:".8rem",color:"var(--green)",marginBottom:".2rem"}}>✓ {tc.why}</div>
                <div style={{fontSize:".8rem",color:"var(--amber)"}}>⚠ {tc.concern}</div>
              </div>
            ))}
            <div style={{background:"rgba(99,102,241,.08)",border:"1px solid rgba(99,102,241,.2)",borderRadius:8,padding:".9rem",marginBottom:"1rem"}}>
              <div className="memo-section-title">Recommendation</div>
              <div style={{fontSize:".85rem",lineHeight:1.7}}>{memo.recommendation}</div>
            </div>
            <div style={{marginBottom:"1rem"}}>
              <div className="memo-section-title">Next Steps</div>
              {memo.nextSteps&&memo.nextSteps.map((s,i)=><div key={i} style={{fontSize:".83rem",marginBottom:".35rem"}}>→ {s}</div>)}
            </div>
            <button className="btn btn-secondary btn-sm" onClick={()=>{
              const text="HIRING COMMITTEE MEMO\n"+state.company+" — "+state.role+"\n\nNote: Scores are AI estimates and should be verified with human judgment.\n\n"+memo.summary+"\n\nTOP CANDIDATES\n"+(memo.topCandidates||[]).map(tc=>tc.name+": "+tc.why+". Concern: "+tc.concern).join("\n")+"\n\nRECOMMENDATION\n"+memo.recommendation+"\n\nNEXT STEPS\n"+(memo.nextSteps||[]).join("\n");
              navigator.clipboard.writeText(text);show("Memo copied");
            }}>Copy Memo</button>
          </div>
        )}
      </div>
      {ToastEl}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// INTERVIEW QUESTIONS
// ─────────────────────────────────────────────────────────────────────────────
function InterviewPage() {
  const { state } = useApp();
  const { show, ToastEl } = useToast();
  const [qs,setQs]=useState(null);const [loading,setLoading]=useState(false);const [selId,setSelId]=useState(null);
  const active=useMemo(()=>state.candidates.filter(c=>!c.archived),[state.candidates]);
  const sorted=useMemo(()=>[...active].sort((a,b)=>b.scores.overall-a.scores.overall),[active]);
  const generate=async()=>{
    setLoading(true);setQs(null);
    try{
      const cand=state.candidates.find(c=>c.id===selId);
      const sys="Senior interviewer. Return ONLY valid JSON starting with {. Keys: technical (array 4), behavioral (array 4), cultural (array 3).";
      const raw=await callClaude(sys,"Role: "+state.role+"\nJD: "+state.jd+"\n"+(cand?"Candidate: "+cand.name+"\nGaps: "+cand.gaps.join(", "):""),2000);
      setQs(extractJSON(raw));show("Questions generated");
    }catch(e){show("Failed: "+e.message,"error");}
    setLoading(false);
  };
  return (
    <div style={{animation:"fadeUp .4s ease"}}>
      <div className="page-title">Interview Questions</div>
      <div className="page-sub">Tailored questions for your role and candidate gaps</div>
      <div className="card card-p" style={{marginBottom:"1.5rem",maxWidth:680}}>
        <div className="grid-2">
          <div className="field"><label className="label">Tailor for candidate</label>
            <select className="input" value={selId||""} onChange={e=>setSelId(Number(e.target.value)||null)}>
              <option value="">Generic for role</option>
              {sorted.map(c=><option key={c.id} value={c.id}>{c.name} (Est. {c.scores.overall})</option>)}
            </select>
          </div>
          <div style={{display:"flex",alignItems:"flex-end"}}>
            <button className="btn btn-primary" style={{width:"100%"}} onClick={generate} disabled={loading}>{loading?"Generating…":"✦ Generate Questions"}</button>
          </div>
        </div>
        {loading&&<div style={{marginTop:"1rem"}}>{[80,65,75].map((w,i)=><div key={i} className="skeleton skel-line" style={{width:w+"%"}}/>)}</div>}
      </div>
      {qs&&(
        <div className="grid-3">
          {[["Technical",qs.technical,"#3b82f6"],["Behavioral",qs.behavioral,"#8b5cf6"],["Cultural Fit",qs.cultural,"#10b981"]].map(([label,list,col])=>(
            <div key={label} className="card card-p">
              <div style={{fontSize:".72rem",fontWeight:700,color:col,textTransform:"uppercase",letterSpacing:".08em",marginBottom:".9rem"}}>{label}</div>
              {list&&list.map((q,i)=>(
                <div key={i} style={{display:"flex",gap:".6rem",marginBottom:".8rem"}}>
                  <div style={{width:20,height:20,borderRadius:"50%",background:col,color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:".67rem",fontWeight:700,flexShrink:0,marginTop:2}}>{i+1}</div>
                  <div style={{fontSize:".83rem",lineHeight:1.65}}>{q}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {!qs&&!loading&&<div className="empty card"><div className="empty-icon">❓</div><div className="empty-title">No questions yet</div><div className="empty-desc">Click Generate to create tailored interview questions</div></div>}
      {ToastEl}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TRANSCRIPTION
// ─────────────────────────────────────────────────────────────────────────────
function TranscriptionPage() {
  const { show, ToastEl } = useToast();
  const [transcript,setTranscript]=useState("");
  const [analysis,setAnalysis]=useState(null);
  const [loading,setLoading]=useState(false);
  const [demoRunning,setDemoRunning]=useState(false);
  const [audioLoading,setAudioLoading]=useState(false);
  const [audioError,setAudioError]=useState("");
  const timerRef=useRef(null);
  const DEMO="Interviewer: Walk me through your HubSpot experience.\n\nCandidate: I've used HubSpot for four years. At my last role I set up the entire lead nurturing workflow — we reduced the sales cycle by 30% and improved lead-to-opportunity conversion from 12 to 19% over six months.\n\nInterviewer: How did you measure that?\n\nCandidate: I built a custom dashboard giving sales real-time funnel visibility. We ran A/B tests weekly.\n\nInterviewer: Tell me about managing a team.\n\nCandidate: I led five people — two writers, a designer, a paid media specialist, and a coordinator. Weekly standups, monthly one-on-ones. I enjoy the coaching side.\n\nInterviewer: A campaign isn't performing — what do you do?\n\nCandidate: Diagnose first — awareness, conversion, or retention problem? One hypothesis, one change, measure.";

  const runDemo=()=>{setTranscript("");setDemoRunning(true);const words=DEMO.split(" ");let i=0;timerRef.current=setInterval(()=>{if(i>=words.length){clearInterval(timerRef.current);setDemoRunning(false);return;}setTranscript(p=>p+(i>0?" ":"")+words[i++]);},55);};
  const stopDemo=()=>{clearInterval(timerRef.current);setDemoRunning(false);};
  useEffect(()=>()=>clearInterval(timerRef.current),[]);

  const handleAudioUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setAudioError("");
    setAudioLoading(true);
    setTranscript("");
    setAnalysis(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(BACKEND_URL + "/transcribe", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.detail || "Transcription failed");
      }
      const data = await res.json();
      setTranscript(data.transcript);
      show("✅ Audio transcribed successfully");
    } catch (err) {
      setAudioError("Transcription failed: " + err.message);
    }
    setAudioLoading(false);
  };

  const analyze=async()=>{
    if(!transcript.trim())return;setLoading(true);setAnalysis(null);
    try{
      const sys="Communication analyst. Return ONLY valid JSON starting with {. Keys: overallImpression (string), communicationScore (0-100), keyThemes (array 3), strongPoints (array 3), redFlags (array 2), followUpQuestions (array 2), notesSummary (string).";
      const raw=await callClaude(sys,"Analyze:\n"+transcript,2000);
      setAnalysis(extractJSON(raw));show("Analyzed");
    }catch(e){show("Failed: "+e.message,"error");}
    setLoading(false);
  };

  return (
    <div style={{animation:"fadeUp .4s ease",maxWidth:880}}>
      <div className="page-title">Transcription & Analysis</div>
      <div className="page-sub">Upload interview audio, run the live demo, or paste a transcript</div>
      <div className="card card-p" style={{marginBottom:"1.5rem"}}>

        <div className="field">
          <label className="label">Upload Interview Recording</label>
          <div style={{
            border:"2px dashed var(--border)",borderRadius:10,padding:"1.25rem",
            textAlign:"center",background:"var(--surface2)",marginBottom:".75rem"
          }}>
            <div style={{fontSize:"1.75rem",marginBottom:".35rem"}}>🎙</div>
            <div style={{fontSize:".82rem",color:"var(--muted)",marginBottom:".75rem"}}>
              {audioLoading ? "Transcribing with Whisper AI — please wait…" : "Upload an MP3, WAV, or WEBM recording"}
            </div>
            <input
              type="file"
              accept=".mp3,.wav,.webm,.ogg,.m4a"
              onChange={handleAudioUpload}
              disabled={audioLoading}
              style={{display:"block",margin:"0 auto",fontSize:".82rem",color:"var(--muted)",cursor:"pointer"}}
            />
            {audioLoading && (
              <div style={{marginTop:".75rem",display:"flex",alignItems:"center",justifyContent:"center",gap:".5rem",color:"var(--accent)",fontSize:".82rem"}}>
                <div className="loading-spinner" style={{width:16,height:16,borderWidth:2}}/>
                Transcribing… this may take 15–30 seconds
              </div>
            )}
          </div>
          {audioError && <div className="err-banner">{audioError}</div>}
        </div>

        <div style={{display:"flex",gap:".5rem",marginBottom:"1rem",flexWrap:"wrap",alignItems:"center"}}>
          <span style={{fontSize:".78rem",color:"var(--muted)"}}>Or try the built-in demo:</span>
          {!demoRunning
            ?<button className="btn btn-secondary btn-sm" onClick={runDemo}>▶ Run Live Demo</button>
            :<button className="btn btn-danger btn-sm" onClick={stopDemo}><div className="rec-dot"/> Stop</button>
          }
          <button className="btn btn-secondary btn-sm" onClick={()=>{setTranscript("");setAnalysis(null);}}>Clear</button>
        </div>

        <div className="transcript-box">{transcript||<span style={{color:"var(--muted)"}}>Transcript will appear here after upload or demo…</span>}</div>
        <textarea className="input" rows={3} style={{marginTop:".75rem"}} value={transcript} onChange={e=>setTranscript(e.target.value)} placeholder="Or paste transcript here…"/>
        <button className="btn btn-primary" style={{marginTop:".75rem"}} onClick={analyze} disabled={loading||!transcript.trim()}>
          {loading?"Analyzing…":"✦ Analyze with AI"}
        </button>
      </div>

      {analysis&&(
        <div className="grid-2">
          <div className="card card-p">
            <div className="section-title" style={{marginBottom:".75rem"}}>Communication Analysis</div>
            <ScoreBar label="Communication Score" value={analysis.communicationScore}/>
            <div style={{fontSize:".83rem",color:"var(--muted)",lineHeight:1.75,marginTop:".75rem"}}>{analysis.overallImpression}</div>
            <div style={{marginTop:"1rem"}}>
              <div style={{fontSize:".72rem",color:"var(--green)",fontWeight:700,marginBottom:".35rem",textTransform:"uppercase"}}>Strong Points</div>
              {analysis.strongPoints&&analysis.strongPoints.map((p,i)=><div key={i} style={{fontSize:".8rem",marginBottom:".3rem"}}>✓ {p}</div>)}
            </div>
            <div style={{marginTop:".75rem"}}>
              <div style={{fontSize:".72rem",color:"var(--red)",fontWeight:700,marginBottom:".35rem",textTransform:"uppercase"}}>Red Flags</div>
              {analysis.redFlags&&analysis.redFlags.map((f,i)=><div key={i} style={{fontSize:".8rem",marginBottom:".3rem"}}>⚠ {f}</div>)}
            </div>
          </div>
          <div className="card card-p">
            <div className="section-title" style={{marginBottom:".75rem"}}>Themes & Follow-ups</div>
            <div style={{marginBottom:".5rem"}}>{analysis.keyThemes&&analysis.keyThemes.map((t,i)=><span key={i} className="badge badge-blue" style={{marginRight:".35rem",marginBottom:".35rem"}}>{t}</span>)}</div>
            <div style={{marginTop:".75rem"}}>
              <div style={{fontSize:".72rem",color:"var(--amber)",fontWeight:700,marginBottom:".35rem",textTransform:"uppercase"}}>Follow-up Questions</div>
              {analysis.followUpQuestions&&analysis.followUpQuestions.map((q,i)=><div key={i} style={{fontSize:".82rem",marginBottom:".5rem",lineHeight:1.65}}>→ {q}</div>)}
            </div>
            <div style={{borderTop:"1px solid var(--border)",margin:"1.25rem 0"}}/>
            <div style={{fontSize:".72rem",color:"var(--muted)",fontWeight:600,marginBottom:".35rem",textTransform:"uppercase"}}>Notes Summary</div>
            <div style={{fontSize:".82rem",background:"var(--surface2)",padding:".75rem",borderRadius:8,lineHeight:1.75}}>{analysis.notesSummary}</div>
            <button className="btn btn-secondary btn-sm" style={{marginTop:".65rem"}} onClick={()=>{navigator.clipboard.writeText(analysis.notesSummary);show("Copied!");}}>Copy Summary</button>
          </div>
        </div>
      )}
      {ToastEl}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SETTINGS
// ─────────────────────────────────────────────────────────────────────────────
function SettingsPage() {
  const { state, dispatch } = useApp();
  const { show, ToastEl } = useToast();
  const { ask, ConfirmEl } = useConfirm();
  const [lCompany,setLCompany]=useState(state.company);
  const [lJd,setLJd]=useState(state.jd);
  const [lRole,setLRole]=useState(state.role);
  const [jdLoading,setJdLoading]=useState(false);
  const [rescoreLoading,setRescoreLoading]=useState(false);
  const [localWeights,setLocalWeights]=useState({...state.weights});
  const [form,setForm]=useState({title:state.role,industry:"Technology",level:"Senior",tone:"Professional",skills:""});
  const weightTotal=Object.values(localWeights).reduce((a,v)=>a+v,0);
  const weightDiff=100-weightTotal;
  const staleCount=state.candidates.filter(c=>!c.archived&&c.analyzed&&c.scoredWithJD&&c.scoredWithJD!==state.jd).length;
  const weightDims=[{key:"skillMatch",label:"Skill Match"},{key:"experience",label:"Experience"},{key:"interview",label:"Interview"},{key:"communication",label:"Communication"},{key:"education",label:"Education"}];
  const weightStatus=weightTotal===100?"ok":Math.abs(weightDiff)<=10?"close":"bad";
  const weightMsg=weightTotal===100?"✓ Ready to apply":weightDiff>0?"Need +"+weightDiff+"% more":"Need "+Math.abs(weightDiff)+"% less";

  const save=()=>{dispatch({type:"SET_COMPANY",payload:lCompany});dispatch({type:"SET_JD",payload:lJd});dispatch({type:"SET_ROLE",payload:lRole});show("Settings saved");};

  const applyWeights=()=>{
    if(weightTotal!==100){show("Weights must sum to 100","error");return;}
    dispatch({type:"SET_WEIGHTS",payload:localWeights});
    show("Weights applied — new score snapshots appended to audit trails");
  };

  const generateJD=async()=>{
    setJdLoading(true);
    try{const raw=await callClaude("Talent acquisition expert. Return ONLY plain text JD — no JSON, no markdown.","Title: "+form.title+"\nIndustry: "+form.industry+"\nLevel: "+form.level+"\nTone: "+form.tone+"\nSkills: "+(form.skills||"general"),2000);setLJd(raw);show("JD generated — review and save");}
    catch(e){show("Failed: "+e.message,"error");}
    setJdLoading(false);
  };

  const rescoreAll=async()=>{
    const stale=state.candidates.filter(c=>!c.archived&&c.analyzed);
    if(!stale.length){show("No candidates to re-score","error");return;}
    setRescoreLoading(true);
    try{
      const sys="Senior HR analyst. Return ONLY valid JSON starting with {. Keys: overall (0-100), skillMatch (0-100), experience (0-100), interview (0-100), communication (0-100), education (0-100), strengths (array 3-5), gaps (array 2-4), insights (array 2-3), recommendation (Strongly Recommend|Recommend|Consider|Do Not Recommend).";
      const updated=[];
      for(const c of stale){
        try{
          const raw=await callClaude(sys,"JD: "+state.jd+"\nCandidate: "+c.name+"\nRole: "+c.role+"\nCV:\n"+c.cv+"\nNotes:\n"+(c.interviewNotes||"None"),2000);
          const d=extractJSON(raw);
          const rs={skillMatch:d.skillMatch,experience:d.experience,interview:d.interview,communication:d.communication,education:d.education};
          const snap=makeScoreSnapshot(rs,state.weights,state.jd,c.role);
          updated.push({...c,scores:{overall:snap.overall,...rs},scoreHistory:[...(c.scoreHistory||[]),snap],strengths:d.strengths,gaps:d.gaps,insights:d.insights,recommendation:d.recommendation,scoredWithJD:state.jd});
        }catch{updated.push(c);}
        await new Promise(r=>setTimeout(r,300));
      }
      dispatch({type:"RESCORE_ALL",payload:[...updated,...state.candidates.filter(c=>c.archived)]});
      show("Re-scored "+updated.length+" candidates — snapshots appended to audit trails");
    }catch(e){show("Re-score failed: "+e.message,"error");}
    setRescoreLoading(false);
  };

  const clearAll=()=>ask("Clear all saved data? This cannot be undone.",()=>{localStorage.removeItem("ts_v6");show("Cleared — refresh to reset","error");},true);

  return (
    <div style={{animation:"fadeUp .4s ease"}}>
      <div className="page-title">Settings</div>
      <div className="page-sub">Company details, scoring weights, and job description</div>
      {staleCount>0&&(
        <div className="warn-banner" style={{marginBottom:"1.25rem"}}>
          <div className="stale-dot"/>
          <span>{staleCount} candidate{staleCount>1?"s are":" is"} scored against an older JD.</span>
          <button className="btn btn-sm btn-secondary" style={{marginLeft:"auto",borderColor:"var(--amber)",color:"var(--amber)"}} onClick={rescoreAll} disabled={rescoreLoading}>{rescoreLoading?"Re-scoring…":"↻ Re-score All"}</button>
        </div>
      )}
      <div className="grid-2" style={{marginBottom:"1.5rem"}}>
        <div>
          <div className="card card-p" style={{marginBottom:"1.25rem"}}>
            <div className="section-title" style={{marginBottom:"1rem"}}>Company Details</div>
            <div className="field"><label className="label">Company Name</label><input className="input" value={lCompany} onChange={e=>setLCompany(e.target.value)}/></div>
            <div className="field"><label className="label">Active Role</label><input className="input" value={lRole} onChange={e=>setLRole(e.target.value)}/></div>
            <div className="field"><label className="label">Job Description</label><textarea className="input" rows={8} value={lJd} onChange={e=>setLJd(e.target.value)} placeholder="Paste your job description here…"/></div>
            <button className="btn btn-primary" style={{width:"100%"}} onClick={save}>Save Settings</button>
          </div>
          <div className="card card-p">
            <div className="section-title" style={{marginBottom:".75rem"}}>Data Management</div>
            <div style={{fontSize:".82rem",color:"var(--muted)",marginBottom:"1rem"}}>
              Candidates and settings auto-save to your browser. Archive is preserved and restored on load.
              Archived candidates: <strong>{state.candidates.filter(c=>c.archived).length}</strong>
            </div>
            <button className="btn btn-danger btn-sm" onClick={clearAll}>🗑 Clear All Saved Data</button>
          </div>
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:"1.25rem"}}>
          <div className="card card-p">
            <div className="section-title" style={{marginBottom:".4rem"}}>⚖ Scoring Weights</div>
            <div style={{fontSize:".78rem",color:"var(--muted)",marginBottom:".75rem",lineHeight:1.6}}>
              Adjusting weights appends a new immutable snapshot to every candidate's audit trail — previous scores are never overwritten.
            </div>
            {weightDims.map(({key,label})=>(
              <div key={key} className="weight-slider-wrap">
                <div className="weight-slider-header"><span className="weight-slider-label">{label}</span><span className="weight-slider-val">{localWeights[key]}%</span></div>
                <input type="range" min={0} max={60} step={5} value={localWeights[key]} onChange={e=>setLocalWeights(w=>({...w,[key]:Number(e.target.value)}))}/>
              </div>
            ))}
            <div className={"weights-total "+weightStatus}>Total: {weightTotal}% — {weightMsg}</div>
            <button className="btn btn-primary btn-sm" style={{width:"100%",marginTop:".75rem"}} onClick={applyWeights} disabled={weightTotal!==100}>Apply & Append to Audit Trails</button>
          </div>
          <div className="card card-p">
            <div className="section-title" style={{marginBottom:".75rem"}}>✦ AI Job Description Generator</div>
            <div className="field"><label className="label">Job Title</label><input className="input" value={form.title} onChange={e=>setForm({...form,title:e.target.value})}/></div>
            <div className="field"><label className="label">Industry</label><input className="input" value={form.industry} onChange={e=>setForm({...form,industry:e.target.value})}/></div>
            <div className="grid-2">
              <div className="field"><label className="label">Level</label><select className="input" value={form.level} onChange={e=>setForm({...form,level:e.target.value})}>{["Entry","Mid","Senior","Lead","Director"].map(l=><option key={l}>{l}</option>)}</select></div>
              <div className="field"><label className="label">Tone</label><select className="input" value={form.tone} onChange={e=>setForm({...form,tone:e.target.value})}>{["Professional","Startup","Formal","Friendly"].map(t=><option key={t}>{t}</option>)}</select></div>
            </div>
            <div className="field"><label className="label">Key Skills</label><input className="input" value={form.skills} onChange={e=>setForm({...form,skills:e.target.value})} placeholder="e.g. HubSpot, leadership, SEO…"/></div>
            <button className="btn btn-primary" style={{width:"100%"}} onClick={generateJD} disabled={jdLoading}>{jdLoading?"Generating…":"✦ Generate JD"}</button>
          </div>
        </div>
      </div>
      {ToastEl}{ConfirmEl}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// MODALS
// ─────────────────────────────────────────────────────────────────────────────
function CompareModal({ onClose }) {
  const { state } = useApp();
  const active=useMemo(()=>state.candidates.filter(c=>!c.archived),[state.candidates]);
  const sorted=useMemo(()=>[...active].sort((a,b)=>b.scores.overall-a.scores.overall),[active]);
  const [ids,setIds]=useState(sorted.slice(0,2).map(c=>c.id));
  const a=state.candidates.find(c=>c.id===ids[0]);
  const b=state.candidates.find(c=>c.id===ids[1]);
  const dims=[["Skill Match","skillMatch"],["Experience","experience"],["Interview","interview"],["Communication","communication"],["Education","education"]];
  const trapRef=useFocusTrap(true);
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()} ref={trapRef}>
        <div className="modal-header"><div className="modal-title">⇄ Compare Candidates</div><button className="close-btn" onClick={onClose}>×</button></div>
        <div className="modal-body">
          <div className="grid-2" style={{marginBottom:"1.5rem"}}>
            {[0,1].map(idx=>(
              <div key={idx}><label className="label">Candidate {idx+1}</label>
                <select className="input" value={ids[idx]} onChange={e=>{const n=[...ids];n[idx]=Number(e.target.value);setIds(n);}}>
                  {active.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
            ))}
          </div>
          {a&&b&&ids[0]!==ids[1]&&(
            <>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-around",marginBottom:"1.25rem"}}>
                {[a,b].map((cand,i)=>(
                  <div key={i} style={{textAlign:"center"}}>
                    <Avatar name={cand.name} size={46} fontSize=".9rem"/>
                    <div style={{fontWeight:600,marginTop:".4rem"}}>{cand.name}</div>
                    <div style={{fontFamily:"var(--fd)",fontSize:"1.9rem",fontWeight:800,color:scoreColour(cand.scores.overall)}}>{cand.scores.overall}</div>
                    <div style={{fontSize:".65rem",color:"var(--muted)"}}>AI Estimate</div>
                  </div>
                ))}
                <div style={{fontSize:"1.2rem",color:"var(--muted)"}}>VS</div>
              </div>
              <RadarChart scores={a.scores} scores2={b.scores} colour="#6366f1" colour2="#ec4899" size={210}/>
              <div style={{borderTop:"1px solid var(--border)",margin:"1.25rem 0"}}/>
              {dims.map(([label,key])=>(
                <div key={key} className="cmp-row">
                  <div style={{flex:1,display:"flex",justifyContent:"flex-end",alignItems:"center",gap:".4rem"}}>
                    {a.scores[key]>b.scores[key]&&<span className="badge badge-green" style={{fontSize:".63rem"}}>▲</span>}
                    <span style={{fontSize:".78rem",color:scoreColour(a.scores[key])}}>{a.scores[key]}</span>
                    <div style={{width:a.scores[key]+"%",maxWidth:"100%",height:6,background:"#6366f1",borderRadius:3}}/>
                  </div>
                  <div className="cmp-label">{label}</div>
                  <div style={{flex:1,display:"flex",alignItems:"center",gap:".4rem"}}>
                    <div style={{width:b.scores[key]+"%",maxWidth:"100%",height:6,background:"#ec4899",borderRadius:3}}/>
                    <span style={{fontSize:".78rem",color:scoreColour(b.scores[key])}}>{b.scores[key]}</span>
                    {b.scores[key]>a.scores[key]&&<span className="badge badge-green" style={{fontSize:".63rem"}}>▲</span>}
                  </div>
                </div>
              ))}
            </>
          )}
          {ids[0]===ids[1]&&<div className="err-banner">Select two different candidates.</div>}
        </div>
      </div>
    </div>
  );
}

function EmailModal({ c, onClose, showToast }) {
  const { state } = useApp();
  const [type,setType]=useState("acceptance");const [email,setEmail]=useState("");const [loading,setLoading]=useState(false);
  const trapRef=useFocusTrap(true);
  const generate=async()=>{setLoading(true);try{const raw=await callClaude("HR professional. Return ONLY the email body.","Write a "+type+" email for "+c.name+" applying for "+c.role+" at "+state.company+".",1000);setEmail(raw);}catch(e){showToast("Failed","error");}setLoading(false);};
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e=>e.stopPropagation()} ref={trapRef}>
        <div className="modal-header"><div className="modal-title">✉ Email — {c.name}</div><button className="close-btn" onClick={onClose}>×</button></div>
        <div className="modal-body">
          <div className="tabs"><button className={"tab "+(type==="acceptance"?"active":"")} onClick={()=>setType("acceptance")}>✅ Acceptance</button><button className={"tab "+(type==="rejection"?"active":"")} onClick={()=>setType("rejection")}>✗ Rejection</button></div>
          <button className="btn btn-primary" style={{width:"100%",marginBottom:"1rem"}} onClick={generate} disabled={loading}>{loading?"Generating…":"✦ Generate"}</button>
          {email&&<><textarea className="input" rows={9} value={email} onChange={e=>setEmail(e.target.value)}/><button className="btn btn-secondary btn-sm" style={{marginTop:".65rem"}} onClick={()=>{navigator.clipboard.writeText(email);showToast("Copied!");}}>Copy</button></>}
        </div>
      </div>
    </div>
  );
}

function PipelineModal({ c, onClose, showToast }) {
  const { dispatch } = useApp();
  const move=stage=>{dispatch({type:"MOVE_STAGE",payload:{id:c.id,stage}});showToast("Moved to "+stage);onClose();};
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-sm" onClick={e=>e.stopPropagation()}>
        <div className="modal-header"><div className="modal-title">📋 Pipeline — {c.name}</div><button className="close-btn" onClick={onClose}>×</button></div>
        <div className="modal-body">
          <div style={{marginBottom:"1rem"}}><label className="label">Current Stage</label><span className="badge" style={{background:STAGE_COLOURS[c.stage]+"22",color:STAGE_COLOURS[c.stage],fontSize:".85rem"}}>{c.stage}</span></div>
          <div style={{marginBottom:"1.5rem"}}>
            <label className="label">Move to</label>
            <div style={{display:"flex",flexWrap:"wrap",gap:".5rem",marginTop:".5rem"}}>
              {(LOGICAL_NEXT[c.stage]||[]).map(s=><button key={s} className="btn btn-secondary" style={{borderColor:STAGE_COLOURS[s],color:STAGE_COLOURS[s]}} onClick={()=>move(s)}>→ {s}</button>)}
              {!(LOGICAL_NEXT[c.stage]||[]).length&&<div style={{color:"var(--muted)",fontSize:".85rem"}}>No further stages.</div>}
            </div>
          </div>
          <label className="label" style={{marginBottom:".75rem"}}>Stage History</label>
          <StageTimeline stageHistory={c.stageHistory} currentStage={c.stage}/>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// GUIDE
// ─────────────────────────────────────────────────────────────────────────────
const GUIDE=[
  {title:"TalentSight v6",desc:"Four major changes in this version: audit trail, archive system, AI honesty framing, and improved pipeline board."},
  {title:"Audit Trail",desc:"Every score analysis appends an immutable snapshot to the candidate's history. Open any profile → Audit Trail tab to see every score, when it was made, with which weights, and against which JD."},
  {title:"Archive instead of Delete",desc:"Candidates are never permanently deleted by default. The 🗄 button archives them — they disappear from active views but can be restored at any time. Only from the archive view can you permanently purge."},
  {title:"AI Honesty",desc:"Scores are now labelled 'AI Fit Estimates' throughout the app. A persistent disclaimer appears on every scoring page explaining that these are model outputs, not validated outcomes."},
  {title:"Improved Pipeline Board",desc:"Cards now show mini score bars for top dimensions, days in current stage, and an amber 'stuck' indicator for candidates idle 7+ days. Filter by recommendation to reduce noise at scale."},
  {title:"Weight Changes & Audit Trail",desc:"When you apply new scoring weights in Settings, new snapshots are appended to every candidate's audit trail automatically — old scores are never overwritten."},
];

function Guide({ onClose }) {
  const [step,setStep]=useState(0);
  const s=GUIDE[step];
  return (
    <div className="guide-box">
      <div className="guide-step">Step {step+1} of {GUIDE.length}</div>
      <div className="guide-title">{s.title}</div>
      <div className="guide-desc">{s.desc}</div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div className="guide-dots">{GUIDE.map((_,i)=><div key={i} className={"guide-dot "+(i===step?"active":"")}/>)}</div>
        <div style={{display:"flex",gap:".5rem"}}>
          {step>0&&<button className="btn btn-secondary btn-sm" onClick={()=>setStep(s=>s-1)}>← Back</button>}
          {step<GUIDE.length-1?<button className="btn btn-primary btn-sm" onClick={()=>setStep(s=>s+1)}>Next →</button>:<button className="btn btn-primary btn-sm" onClick={onClose}>Done ✓</button>}
          <button className="btn btn-secondary btn-sm" onClick={onClose}>Skip</button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// SPLASH
// ─────────────────────────────────────────────────────────────────────────────
function Splash({ onLaunch }) {
  return (
    <div className="splash">
      <div className="splash-logo">TalentSight</div>
      <div className="splash-sub">AI Hiring Intelligence · v6</div>
      <div className="splash-grid">
        {[["📊","Audit Trail"],["🗄","Archive System"],["🤖","AI Honesty"],["⚡","Stuck Detection"],["📈","Mini Score Bars"],["⚖","Immutable Snapshots"],["♻️","Restore"],["🔍","Pipeline Filter"]].map(([icon,label])=>(
          <div key={label} className="splash-feat"><div className="splash-feat-icon">{icon}</div><div className="splash-feat-label">{label}</div></div>
        ))}
      </div>
      <button className="splash-btn" onClick={onLaunch}>Launch App →</button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// ROOT
// ─────────────────────────────────────────────────────────────────────────────
const NAV=[
  {id:"dashboard",label:"Dashboard",icon:"📊"},
  {id:"add",label:"Add Candidate",icon:"+"},
  {id:"pipeline",label:"Pipeline",icon:"🔀"},
  {id:"analytics",label:"Analytics",icon:"📈"},
  {id:"interview",label:"Interview Qs",icon:"❓"},
  {id:"transcription",label:"Transcription",icon:"🎙"},
  {id:"settings",label:"Settings",icon:"⚙️"},
];

export default function App() {
  const [state, dispatch] = useReducer(reducer, initialState);
  const loaded = usePersistence(state, dispatch);
  const [page, setPage] = useState("splash");
  const [tab, setTab] = useState("dashboard");
  const [showGuide, setShowGuide] = useState(false);
  const ctx = useMemo(()=>({state,dispatch}),[state]);

  useEffect(()=>{
    let el=document.getElementById("ts-styles");
    if(!el){el=document.createElement("style");el.id="ts-styles";document.head.appendChild(el);}
    el.textContent=getCSS(state.darkMode);
  },[state.darkMode]);

  if(!loaded) return(
    <div className="loading-screen">
      <div className="loading-spinner"/>
      <div style={{fontSize:".85rem"}}>Loading TalentSight…</div>
    </div>
  );

  if(page==="splash") return(
    <AppContext.Provider value={ctx}>
      <Splash onLaunch={()=>setPage("app")}/>
    </AppContext.Provider>
  );

  // Show onboarding for first-time users (no saved state means onboardingComplete is false)
  if(!state.onboardingComplete) return(
    <AppContext.Provider value={ctx}>
      <OnboardingFlow onComplete={()=>{}}/>
    </AppContext.Provider>
  );

  return(
    <AppContext.Provider value={ctx}>
      <div className="app">
        <nav className="navbar">
          <div className="navbar-top">
            <div className="nav-brand">TalentSight</div>
            <div className="nav-right">
              <select className="role-select" value={state.role} onChange={e=>dispatch({type:"SET_ROLE",payload:e.target.value})}>
                {["Marketing Manager","Software Engineer","Product Manager","Data Analyst","HR Manager"].map(r=><option key={r}>{r}</option>)}
              </select>
              <button className="icon-btn" onClick={()=>dispatch({type:"TOGGLE_DARK"})} title="Toggle theme">{state.darkMode?"☀️":"🌙"}</button>
              <button className="btn btn-secondary btn-sm" onClick={()=>setShowGuide(g=>!g)}>? Guide</button>
            </div>
          </div>
          <div className="navbar-tabs">
            {NAV.map(t=>(
              <button key={t.id} className={"nav-btn "+(tab===t.id?"active":"")} onClick={()=>setTab(t.id)}>
                <span>{t.icon}</span>{t.label}
              </button>
            ))}
          </div>
        </nav>
        <main className="main">
          <ErrorBoundary>
            {tab==="dashboard"&&<DashboardPage setTab={setTab}/>}
            {tab==="add"&&<AddCandidatePage setTab={setTab}/>}
            {tab==="pipeline"&&<PipelinePage/>}
            {tab==="analytics"&&<AnalyticsPage/>}
            {tab==="interview"&&<InterviewPage/>}
            {tab==="transcription"&&<TranscriptionPage/>}
            {tab==="settings"&&<SettingsPage/>}
          </ErrorBoundary>
        </main>
      </div>
      {showGuide&&<Guide onClose={()=>setShowGuide(false)}/>}
    </AppContext.Provider>
  );
}

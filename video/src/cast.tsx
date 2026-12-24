import type { CSSProperties, ReactNode } from "react";
import { Easing, interpolate, spring, useCurrentFrame } from "remotion";

export const INK = "#161616", WHITE = "#ffffff", BLUE = "#1b3dff", GREY = "#cbcccb", NIGHT = "#131313";
export const SANS = "'Host Grotesk', sans-serif", MONO = "'Geist Mono', monospace";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

/** 0 to 1 between two frames, with a soft start and stop. */
export const ease = (f: number, a: number, b: number) => interpolate(f, [a, b], [0, 1], { ...clamp, easing: Easing.bezier(0.45, 0, 0.2, 1) });
/** 0 to 1 with a small bounce. */
export const pop = (f: number, at: number) => (f < at ? 0 : spring({ frame: f - at, fps: 30, config: { damping: 11, stiffness: 130 } }));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** On from a to b. */
export const during = (f: number, a: number, b: number) => ease(f, a, a + 8) * (1 - ease(f, b - 8, b));

type At = { x: number; y: number; s?: number; o?: number; r?: number };
/** Everything stands on its own (0, 0), so it squashes and turns from the floor. */
export const Put = ({ x, y, s = 1, o = 1, r = 0, sx = 1, sy = 1, children }: At & { sx?: number; sy?: number; children: ReactNode }) => (
  <g opacity={o} transform={`translate(${x} ${y}) rotate(${r}) scale(${s * sx} ${s * sy})`}>{children}</g>
);

export type Kind = "server" | "skill" | "hook" | "plugin" | "command";
/** The site's signs, 120 wide, standing on the floor. eyes: 0 none, 1 open. sly: narrowed. */
export const Toy = ({ kind, ink = INK, paper = WHITE, eyes = 1, sly = false, look = 0 }: { kind: Kind; ink?: string; paper?: string; eyes?: number; sly?: boolean; look?: number }) => {
  const r = (x: number, y: number, w: number, h: number, fill = ink) => <rect x={x} y={y} width={w} height={h} fill={fill} />;
  const [ex, ey] = { server: [48, 60], skill: [56, 76], hook: [82, 62], plugin: [60, 60], command: [38, 60] }[kind];
  const f = useCurrentFrame();
  const blink = (f + ex * 3) % 78 > 73 ? 0.12 : 1;
  return (
    <g transform="translate(-60 -120)">
      {kind === "server" && [0, 43, 86].map((y) => <g key={y}>{r(0, y, 120, 34)}{r(95, y + 11, 12, 12, paper)}</g>)}
      {kind === "skill" && <><path d="M10 0H74L110 36V120H10Z" fill={ink} />{r(30, 28, 34, 8, paper)}</>}
      {kind === "hook" && (
        <>
          <circle cx="82" cy="19" r="13.5" fill="none" stroke={ink} strokeWidth="15" />
          <path d="M82 34V79A31.5 31.5 0 0 1 19 79V66" fill="none" stroke={ink} strokeWidth="19" />
          <path d="M2 76L19 42L52 76Z" fill={ink} />
        </>
      )}
      {kind === "plugin" && <>{r(26, 0, 20, 40)}{r(74, 0, 20, 40)}{r(10, 36, 100, 48)}{r(49, 80, 22, 40)}</>}
      {kind === "command" && <><path d="M0 14H26L70 60L26 106H0L44 60Z" fill={ink} />{r(66, 87, 54, 19)}</>}
      {eyes > 0 &&
        [-19, 19].map((d) => (
          <g key={d} transform={`translate(${ex + d} ${ey}) scale(1 ${blink})`}>
            <circle r="16" fill={WHITE} stroke={ink} strokeWidth="4" />
            <circle cx={look * 6} cy="1" r="7.5" fill={INK} />
            {sly && <path d={d < 0 ? "M-20 -20H20V0L-20 -12Z" : "M-20 -20H20V-12L-20 0Z"} fill={ink} />}
          </g>
        ))}
    </g>
  );
};

/** The agent. mood: happy, plain or worried. wave: 0 to 1. */
export const Robo = ({ ink = INK, paper = WHITE, mood = "happy", wave = 0, look = 0 }: { ink?: string; paper?: string; mood?: "happy" | "plain" | "worried"; wave?: number; look?: number }) => {
  const f = useCurrentFrame();
  const bob = Math.sin(f / 9) * 5;
  const arm = mix(-24, -146 + Math.sin(f / 3) * 16, wave);
  return (
    <g>
      <rect x="-62" y="-66" width="42" height="66" rx="8" fill={ink} />
      <rect x="20" y="-66" width="42" height="66" rx="8" fill={ink} />
      <g transform={`translate(0 ${bob})`}>
        <line x1="-84" y1="-190" x2="-128" y2="-104" stroke={ink} strokeWidth="30" strokeLinecap="round" />
        <g transform={`translate(84 -190) rotate(${arm})`}><line x1="0" y1="0" x2="0" y2="96" stroke={ink} strokeWidth="30" strokeLinecap="round" /></g>
        <rect x="-92" y="-228" width="184" height="172" rx="30" fill={ink} />
        <rect x="-34" y="-172" width="68" height="52" rx="10" fill={paper} />
        <line x1="0" y1="-420" x2="0" y2="-466" stroke={ink} strokeWidth="12" />
        <circle cx="0" cy="-474" r="17" fill={ink} />
        <rect x="-134" y="-420" width="268" height="182" rx="48" fill={ink} />
        <rect x="-106" y="-392" width="212" height="126" rx="30" fill={paper} />
        <g transform={`translate(${look * 16} 0)`}>
          {mood === "happy" && [-42, 42].map((x) => <path key={x} d={`M${x - 20} -324Q${x} -356 ${x + 20} -324`} fill="none" stroke={ink} strokeWidth="13" strokeLinecap="round" />)}
          {mood !== "happy" && [-42, 42].map((x) => <circle key={x} cx={x} cy="-338" r="15" fill={ink} />)}
          <path d={mood === "worried" ? "M-24 -286Q0 -306 24 -286" : "M-26 -300Q0 -278 26 -300"} fill="none" stroke={ink} strokeWidth="11" strokeLinecap="round" />
        </g>
      </g>
    </g>
  );
};

/** The watchdog, facing right. bark: 0 to 1. sniff: head goes down. */
export const Dog = ({ line = INK, bark = 0, sniff = 0, wag = 1 }: { line?: string; bark?: number; sniff?: number; wag?: number }) => {
  const f = useCurrentFrame();
  const yap = bark > 0 ? Math.max(0, Math.sin(f / 2.4)) * bark : 0;
  const st = { fill: WHITE, stroke: line, strokeWidth: 9, strokeLinejoin: "round" } as const;
  return (
    <g>
      <g transform={`rotate(${Math.sin(f / 3.2) * 17 * wag} -88 -34)`}>
        <path d="M-88 -34Q-158 -46 -150 -124" fill="none" stroke={line} strokeWidth="42" strokeLinecap="round" />
        <path d="M-88 -34Q-158 -46 -150 -124" fill="none" stroke={WHITE} strokeWidth="24" strokeLinecap="round" />
      </g>
      <path d="M-104 0C-128 -120 -62 -206 16 -210H84L92 0Z" {...st} />
      <path d="M-104 -4C-116 -70 -96 -126 -60 -162C-24 -120 -30 -40 -52 -4Z" fill={INK} />
      <path d="M48 -118V0" stroke={line} strokeWidth="9" />
      <ellipse cx="-44" cy="-12" rx="46" ry="17" {...st} />
      <rect x="46" y="-26" width="74" height="28" rx="14" {...st} />
      <g transform={`translate(0 ${-yap * 10}) rotate(${sniff * 26 - yap * 7} 40 -210)`}>
        <rect x="-12" y="-222" width="104" height="26" rx="13" fill={INK} stroke={line === WHITE ? WHITE : INK} strokeWidth="3" />
        <path d="M44 -262H142Q150 -226 112 -222H50Z" {...st} transform={`rotate(${yap * 24} 50 -250)`} />
        <rect x="-42" y="-364" width="158" height="148" rx="56" {...st} />
        <rect x="58" y="-312" width="112" height="66" rx="30" {...st} />
        <rect x="52" y="-306" width="40" height="54" fill={WHITE} />
        <circle cx="160" cy="-303" r="17" fill={INK} />
        <circle cx="58" cy="-326" r="11" fill={INK} />
        <path d="M-20 -356C-76 -350 -84 -262 -50 -246C-18 -250 4 -300 10 -350Z" fill={INK} stroke={line === WHITE ? WHITE : INK} strokeWidth="5" strokeLinejoin="round" />
      </g>
      {yap > 0.25 && [-26, 0, 26].map((a) => <line key={a} x1="206" y1="-280" x2="252" y2="-280" stroke={line} strokeWidth="13" strokeLinecap="round" transform={`rotate(${a} 130 -280)`} />)}
    </g>
  );
};

/** The front of the toy box. Draw toys before it, so they sit inside. */
export const Box = ({ ink = INK, paper = WHITE, name = "Robo's toys", w = 620, h = 210 }: { ink?: string; paper?: string; name?: string; w?: number; h?: number }) => (
  <g>
    <rect x={-w / 2} y={-h} width={w} height={h} fill={ink} />
    <rect x={-w / 2 - 18} y={-h - 14} width={w + 36} height="40" fill={ink} />
    <text x="0" y={-h / 2 + 34} textAnchor="middle" fontFamily={SANS} fontWeight={650} fontSize="60" letterSpacing="-2" fill={paper}>{name}</text>
  </g>
);

/** A speech bubble whose tail ends at (0, 0). side: where the words sit from the tail. */
export const Say = ({ x, y, w, t, children, side = 1, ink = INK, paper = WHITE }: { x: number; y: number; w: number; t: number; children: string; side?: 1 | -1; ink?: string; paper?: string }) => (
  <Put x={x} y={y} s={t} o={t > 0.01 ? 1 : 0}>
    <path d={`M0 0L${side * 30} -52H${side * 84}Z`} fill={paper} />
    <rect x={side > 0 ? 0 : -w} y="-150" width={w} height="104" rx="22" fill={paper} />
    <text x={(side * w) / 2} y="-82" textAnchor="middle" fontFamily={SANS} fontWeight={650} fontSize="46" letterSpacing="-1" fill={ink}>{children}</text>
  </Put>
);

/** The words being told. One sentence at a time. */
export const Tell = ({ from, to, children, color = INK }: { from: number; to: number; children: string; color?: string }) => {
  const f = useCurrentFrame();
  if (f < from || f >= to) return null;
  const style: CSSProperties = { position: "absolute", left: 120, bottom: 74, width: 1680, fontFamily: SANS, fontWeight: 650, fontSize: 80, lineHeight: 1.08, letterSpacing: "-0.04em", color, textWrap: "balance" };
  const words = children.split(" ");
  return <div style={style}>{words.map((w, i) => <span key={i} style={{ opacity: mix(0.12, 1, ease(f, from + i * 2.5, from + i * 2.5 + 7)) }}>{w} </span>)}</div>;
};

/** What a grown-up types for this. */
export const Typed = ({ children, at = 12, note }: { children: string; at?: number; note?: string }) => {
  const f = useCurrentFrame();
  const n = Math.floor(interpolate(f, [at, at + children.length], [0, children.length], clamp));
  return (
    <div style={{ position: "absolute", left: 120, top: 76, display: "flex", alignItems: "center", gap: 28, opacity: ease(f, at - 8, at) }}>
      <div style={{ background: INK, outline: "2px solid rgba(255,255,255,.25)", color: WHITE, fontFamily: MONO, fontWeight: 500, fontSize: 40, padding: "18px 28px", whiteSpace: "pre" }}>{children.slice(0, n).padEnd(children.length)}</div>
      {note && <div style={{ fontFamily: SANS, fontWeight: 500, fontSize: 34, color: WHITE, opacity: 0.75 }}>{note}</div>}
    </div>
  );
};

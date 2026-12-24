import type { CSSProperties, ReactNode } from "react";
import { AbsoluteFill, Easing, Sequence, interpolate, useCurrentFrame } from "remotion";

const C = { bg: "#EDF0E8", ink: "#15251F", soft: "#55655D", line: "#C9D0C4", card: "#FBFCF8", green: "#1D7655", red: "#D2452D", amber: "#B87505", term: "#13201B" };
const SANS = "'Ubuntu Sans', Ubuntu, sans-serif";
const MONO = "'Ubuntu Sans Mono', 'Ubuntu Mono', monospace";
const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = Easing.bezier(0.16, 1, 0.3, 1);

const D = { intro: 165, scan: 240, how: 210, risks: 225, drift: 225, end: 135 };
export const TOTAL = Object.values(D).reduce((a, b) => a + b, 0);

/** Fades and lifts children in at `at`. */
const In = ({ at, children, style }: { at: number; children: ReactNode; style?: CSSProperties }) => {
  const f = useCurrentFrame();
  const p = interpolate(f, [at, at + 20], [0, 1], { ...clamp, easing: ease });
  return <div style={{ opacity: p, translate: `0 ${(1 - p) * 36}px`, ...style }}>{children}</div>;
};

const Scene = ({ dur, children }: { dur: number; children: ReactNode }) => {
  const f = useCurrentFrame();
  const opacity = interpolate(f, [dur - 10, dur], [1, 0], clamp);
  return <AbsoluteFill style={{ padding: "110px 150px", opacity }}>{children}</AbsoluteFill>;
};

const Headline = ({ children, at = 0 }: { children: ReactNode; at?: number }) => (
  <In at={at}>
    <div style={{ fontSize: 100, fontWeight: 750, lineHeight: 1.08, letterSpacing: "-0.025em", textWrap: "balance" }}>{children}</div>
  </In>
);

const card: CSSProperties = { background: C.card, border: `2px solid ${C.line}`, borderRadius: 18 };

const Intro = () => {
  const f = useCurrentFrame();
  const tools = ["MCP servers", "Skills", "Plugins", "Hooks"];
  return (
    <Scene dur={D.intro}>
      <Headline>AI coding agents load many tools.</Headline>
      <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 22, width: 560 }}>
          {tools.map((t, i) => (
            <In key={t} at={28 + i * 9}>
              <div style={{ ...card, height: 112, display: "flex", alignItems: "center", padding: "0 36px", fontSize: 50, fontWeight: 600 }}>{t}</div>
            </In>
          ))}
        </div>
        <svg width="460" height="514" viewBox="0 0 460 514">
          {tools.map((t, i) => {
            const y = 56 + i * 134;
            const p = interpolate(f, [55 + i * 6, 85 + i * 6], [1, 0], { ...clamp, easing: ease });
            return <path key={t} d={`M20 ${y} C 230 ${y}, 230 257, 440 257`} fill="none" stroke={C.green} strokeWidth="5" pathLength={1} strokeDasharray="1" strokeDashoffset={p} />;
          })}
        </svg>
        <In at={75}>
          <div style={{ background: C.ink, color: C.bg, borderRadius: 24, padding: "60px 70px", fontSize: 56, fontWeight: 650, lineHeight: 1.35 }}>
            Claude Code
            <br />
            Codex
            <br />
            Cursor
          </div>
        </In>
      </div>
      <In at={100}>
        <div style={{ fontSize: 60, fontWeight: 600, color: C.red }}>Do you know what all of them are?</div>
      </In>
    </Scene>
  );
};

const Scan = () => {
  const f = useCurrentFrame();
  const cmd = "strayload scan";
  const typed = cmd.slice(0, Math.floor(interpolate(f, [30, 66], [0, cmd.length], clamp)));
  const rows = [
    ["claude-code", "58 skills, 5 plugins, 1 MCP server"],
    ["codex", "7 skills, 10 plugins, 1 MCP server"],
  ];
  return (
    <Scene dur={D.scan}>
      <Headline>One command lists them.</Headline>
      <In at={12} style={{ marginTop: 64 }}>
        <div style={{ background: C.term, color: "#E6EDE4", borderRadius: 24, padding: "56px 64px", height: 580, fontFamily: MONO, fontSize: 46, lineHeight: 1.6 }}>
          <div>
            <span style={{ color: "#7FCBA6" }}>$ </span>
            {typed}
            <span style={{ opacity: f < 78 && f % 20 < 12 ? 1 : 0 }}>▌</span>
          </div>
          <In at={84}><div style={{ marginTop: 34, fontWeight: 700 }}>What your agents can load</div></In>
          {rows.map(([a, b], i) => (
            <In key={a} at={98 + i * 14}>
              <div style={{ display: "flex", whiteSpace: "nowrap" }}>
                <span style={{ color: "#7FCBA6", width: 340 }}>{a}</span>
                {b}
              </div>
            </In>
          ))}
          <In at={134}><div style={{ marginTop: 34 }}>0 critical, 0 high, 0 medium, 2 low</div></In>
        </div>
      </In>
      <In at={150} style={{ marginTop: 34 }}>
        <div style={{ fontSize: 44, color: C.soft }}>Results from a real scan, shortened.</div>
      </In>
    </Scene>
  );
};

const How = () => {
  const steps = [
    ["Reads", "your agents' config files, skills and plugins"],
    ["Checks", "each one against a list of known risks"],
    ["Reports", "what it found, and how to fix it"],
  ];
  return (
    <Scene dur={D.how}>
      <Headline>A scan reads files. It never runs the tools.</Headline>
      <div style={{ marginTop: 84, display: "flex", flexDirection: "column" }}>
        {steps.map(([a, b], i) => (
          <In key={a} at={26 + i * 24}>
            <div style={{ display: "flex", alignItems: "baseline", borderTop: `3px solid ${C.line}`, padding: "40px 0" }}>
              <div style={{ width: 380, fontSize: 72, fontWeight: 750, color: C.green }}>{a}</div>
              <div style={{ fontSize: 52 }}>{b}</div>
            </div>
          </In>
        ))}
      </div>
      <In at={108} style={{ marginTop: "auto" }}>
        <div style={{ fontSize: 50, fontWeight: 600 }}>A normal scan sends nothing.</div>
      </In>
    </Scene>
  );
};

const Risks = () => {
  const risks: [string, string, string, string][] = [
    ["Critical", C.red, "Permission checks are switched off", "Turn approvals back on"],
    ["High", C.red, "A password is written in a config file", "Move it out, then change it"],
    ["Medium", C.amber, "A tool can update itself silently", "Pin it to one version"],
  ];
  return (
    <Scene dur={D.risks}>
      <Headline>It flags risks and tells you the fix.</Headline>
      <div style={{ marginTop: 60, display: "flex", flexDirection: "column", gap: 24 }}>
        {risks.map(([sev, col, what, fix], i) => (
          <In key={sev} at={28 + i * 26}>
            <div style={{ ...card, display: "flex", alignItems: "center", padding: "28px 44px" }}>
              <div style={{ width: 250, fontSize: 48, fontWeight: 750, color: col }}>{sev}</div>
              <div>
                <div style={{ fontSize: 52, fontWeight: 650 }}>{what}</div>
                <div style={{ fontSize: 44, color: C.green, marginTop: 4 }}>Fix: {fix}</div>
              </div>
            </div>
          </In>
        ))}
      </div>
      <In at={100} style={{ marginTop: "auto" }}>
        <div style={{ fontSize: 44, color: C.soft }}>Example findings.</div>
      </In>
    </Scene>
  );
};

const Drift = () => {
  const f = useCurrentFrame();
  const hit = interpolate(f, [92, 108], [0, 1], { ...clamp, easing: ease });
  const names = ["github server", "deploy skill", "format hook"];
  const col = (title: string, at: number, changed: boolean) => (
    <In at={at} style={{ flex: 1 }}>
      <div style={{ fontSize: 50, fontWeight: 650, marginBottom: 26 }}>{title}</div>
      <div style={{ ...card, overflow: "hidden" }}>
        {names.map((n, i) => {
          const on = changed && i === 1 ? hit : 0;
          return (
            <div key={n} style={{ position: "relative", display: "flex", justifyContent: "space-between", padding: "36px 40px", fontSize: 48, borderTop: i ? `2px solid ${C.line}` : "none" }}>
              <div style={{ position: "absolute", inset: 0, background: C.red, opacity: on }} />
              <span style={{ position: "relative", color: on > 0.5 ? "#fff" : C.ink }}>{n}</span>
              <span style={{ position: "relative", color: "#fff", fontWeight: 700, opacity: on }}>changed</span>
            </div>
          );
        })}
      </div>
    </In>
  );
  return (
    <Scene dur={D.drift}>
      <Headline>Scan again to see what changed.</Headline>
      <div style={{ display: "flex", gap: 80, marginTop: 72 }}>
        {col("Last scan", 26, false)}
        {col("Today", 54, true)}
      </div>
      <In at={118} style={{ marginTop: "auto" }}>
        <div style={{ fontSize: 54, fontWeight: 600 }}>If a tool's files change on your computer, you'll see it.</div>
      </In>
    </Scene>
  );
};

const End = () => (
  <AbsoluteFill style={{ background: C.ink, color: C.bg, padding: "0 150px", justifyContent: "center" }}>
    <In at={6}><div style={{ fontSize: 190, fontWeight: 800, letterSpacing: "-0.04em", lineHeight: 1 }}>strayload</div></In>
    <In at={22}><div style={{ fontSize: 68, marginTop: 40 }}>Know what your AI agents can load.</div></In>
  </AbsoluteFill>
);

export const HowItWorks = () => {
  const scenes: [keyof typeof D, () => ReactNode][] = [["intro", Intro], ["scan", Scan], ["how", How], ["risks", Risks], ["drift", Drift], ["end", End]];
  let from = 0;
  return (
    <AbsoluteFill style={{ background: C.bg, color: C.ink, fontFamily: SANS }}>
      {scenes.map(([k, S]) => {
        const start = from;
        from += D[k];
        return (
          <Sequence key={k} name={k} from={start} durationInFrames={D[k]}>
            <S />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

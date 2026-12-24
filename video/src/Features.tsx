import type { ReactNode } from "react";
import { AbsoluteFill, Html5Audio, Sequence, continueRender, delayRender, staticFile, useCurrentFrame } from "remotion";
import grotesk from "../../site/fonts/host-grotesk.woff2";
import mono from "../../site/fonts/geist-mono.woff2";
import { BLUE, Box, Dog, GREY, INK, Kind, MONO, NIGHT, Put, Robo, SANS, Say, Tell, Toy, Typed, WHITE, during, ease, mix, pop } from "./cast";

const wait = delayRender("fonts");
Promise.all([new FontFace("Host Grotesk", `url(${grotesk})`, { weight: "300 800" }), new FontFace("Geist Mono", `url(${mono})`, { weight: "100 900" })].map((x) => x.load().then((l) => (document.fonts as unknown as Set<FontFace>).add(l)))).then(() => continueRender(wait));

const FLOOR = 780;
const KINDS: Kind[] = ["server", "skill", "hook", "plugin", "command"];
const Stage = ({ bg, line = INK, children }: { bg: string; line?: string; children: ReactNode }) => (
  <svg width="1920" height="1080" style={{ position: "absolute", inset: 0, background: bg }}>
    <rect y={FLOOR} width="1920" height="3" fill={line} opacity="0.3" />
    {children}
  </svg>
);
const hop = (t: number, high: number) => -Math.sin(Math.PI * Math.min(1, t)) * high;
/** Toys looking out of a box that stands at x. */
const Inside = ({ x, up = 1, ink = INK, paper = WHITE, kinds = KINDS }: { x: number; up?: number; ink?: string; paper?: string; kinds?: Kind[] }) => (
  <>{kinds.map((k, i) => <Put key={k} x={x + (i - (kinds.length - 1) / 2) * 118} y={FLOOR - 212 + (1 - up) * 110} s={0.86} r={(i % 2 ? 1 : -1) * 5}><Toy kind={k} ink={ink} paper={paper} /></Put>)}</>
);

const Hello = () => {
  const f = useCurrentFrame();
  const bx = mix(2400, 1290, ease(f, 88, 118));
  return (
    <>
      <Stage bg={GREY}>
        <Put x={520} y={FLOOR} s={1.18}><Robo wave={during(f, 18, 84)} look={ease(f, 90, 105)} /></Put>
        {KINDS.map((k, i) => {
          const t = ease(f, 122 + i * 11, 144 + i * 11);
          return <Put key={k} x={mix(760, bx + (i - 2) * 118, t)} y={mix(FLOOR - 200, FLOOR - 212, t) + hop(t, 330)} s={0.86} r={(1 - t) * -160 + (i % 2 ? 5 : -5)} o={t > 0 ? 1 : 0}><Toy kind={k} /></Put>;
        })}
        <Put x={bx} y={FLOOR}><Box /></Put>
      </Stage>
      <Tell from={12} to={100}>This is Robo. Robo helps people make things on a computer.</Tell>
      <Tell from={104} to={999}>Robo has a box of toys. Every toy teaches Robo a new trick.</Tell>
    </>
  );
};

const Sneaky = () => {
  const f = useCurrentFrame();
  const walk = ease(f, 14, 66), jump = ease(f, 70, 92);
  const x = mix(mix(2040, 1500, walk), 1246, jump);
  return (
    <>
      <Stage bg={NIGHT} line={WHITE}>
        <circle cx="1660" cy="190" r="70" fill={WHITE} /><circle cx="1692" cy="170" r="62" fill={NIGHT} />
        <Put x={430} y={FLOOR} s={1.05}><Robo ink={WHITE} paper={NIGHT} mood={f > 96 ? "worried" : "plain"} look={1} /></Put>
        <Inside x={960} ink={WHITE} paper={NIGHT} kinds={["server", "skill", "hook", "plugin"]} />
        <Put x={x} y={FLOOR - jump * 212 + hop(jump, 260) - Math.abs(Math.sin(f / 3.2)) * 20 * (1 - jump) * (walk < 1 ? 1 : 0)} s={mix(1.25, 0.95, jump)} r={jump * 7}><Toy kind="server" ink={BLUE} sly look={-1} /></Put>
        <Put x={960} y={FLOOR}><Box ink={WHITE} paper={NIGHT} w={700} /></Put>
      </Stage>
      <Tell from={8} to={92} color={WHITE}>But anybody can slip a toy into that box.</Tell>
      <Tell from={96} to={999} color={WHITE}>A sneaky one can teach Robo something bad.</Tell>
    </>
  );
};

const Meet = () => {
  const f = useCurrentFrame();
  const t = ease(f, 4, 26);
  return (
    <>
      <Stage bg={BLUE} line={WHITE}>
        <Put x={mix(-300, 930, t)} y={FLOOR + hop(t, 240)} s={1.7} sy={1 - Math.sin(Math.PI * ease(f, 26, 36)) * 0.12}><Dog bark={during(f, 44, 74)} /></Put>
      </Stage>
      <Tell from={16} to={999} color={WHITE}>So Robo got a watchdog. Its name is Strayload.</Tell>
    </>
  );
};

const NAMES = ["MCP server", "Skill", "Hook", "Plugin", "Command"];
const Look = () => {
  const f = useCurrentFrame();
  const t = ease(f, 24, 150), x = mix(170, 1610, t);
  return (
    <>
      <Stage bg={WHITE}>
        {KINDS.map((k, i) => {
          const tx = 560 + i * 285, seen = ease(x, tx - 200, tx - 90);
          return (
            <g key={k}>
              <Put x={tx} y={FLOOR - 250} s={1.35 + 0.12 * Math.sin(Math.PI * seen)}><Toy kind={k} look={x < tx ? -1 : 1} /></Put>
              <text x={tx} y={FLOOR - 452} opacity={seen} textAnchor="middle" fontFamily={SANS} fontWeight={650} fontSize="44" letterSpacing="-1" fill={INK}>{NAMES[i]}</text>
            </g>
          );
        })}
        <rect x="420" y={FLOOR - 250} width="1420" height="10" fill={INK} />
        <Put x={x} y={FLOOR} s={0.62}><Dog sniff={-0.45 * during(f, 24, 158)} wag={1} /></Put>
      </Stage>
      <Typed>strayload scan</Typed>
      <Tell from={10} to={124}>First, it looks at every toy and tells you its name.</Tell>
      <Tell from={128} to={999}>It only looks. It never switches a toy on.</Tell>
    </>
  );
};

const Risky = () => {
  const f = useCurrentFrame();
  const fixed = pop(f, 128), shake = f < 122 ? Math.sin(f / 2) * 7 : 0;
  return (
    <>
      <Stage bg={GREY}>
        <Put x={470} y={FLOOR} s={1.3}><Dog bark={during(f, 16, 112)} wag={f > 128 ? 1.4 : 0.2} /></Put>
        <Put x={1290} y={FLOOR} s={2.7} r={shake}><Toy kind="server" ink={f > 128 ? INK : BLUE} sly={f < 128} look={-1} /></Put>
        <Put x={1560} y={FLOOR - 30} s={fixed * 1.25}>
          <path d="M-46 -84V-122A46 46 0 0 1 46 -122V-84" fill="none" stroke={INK} strokeWidth="22" />
          <rect x="-74" y="-96" width="148" height="116" fill={BLUE} /><path d="M-32 -40L-8 -14L36 -64" fill="none" stroke={WHITE} strokeWidth="17" />
        </Put>
        <Say x={770} y={400} w={560} t={pop(f, 34) * (1 - ease(f, 116, 124))}>This one has no lock!</Say>
      </Stage>
      <Typed at={4}>strayload scan</Typed>
      <Tell from={8} to={100}>If a toy looks risky, the dog barks.</Tell>
      <Tell from={104} to={999}>Then it tells you how to make the toy safe.</Tell>
    </>
  );
};

const Remember = () => {
  const f = useCurrentFrame();
  const night = during(f, 104, 176), bad = ease(f, 134, 150), dark = night > 0.5;
  const ink = dark ? WHITE : INK, bg = `rgb(${[203, 204, 203].map((v) => Math.round(mix(v, 19, night))).join(",")})`;
  return (
    <>
      <Stage bg={bg} line={ink}>
        <Put x={1660} y={mix(-120, 260, night)}><circle r="66" fill={WHITE} /><circle cx="30" cy="-18" r="58" fill={bg} /></Put>
        <Put x={400} y={FLOOR} s={1.15}><Dog line={ink} sniff={night * 0.9} wag={dark ? 0 : 1} bark={during(f, 184, 262)} /></Put>
        {(["skill", "server", "plugin"] as Kind[]).map((k, i) => {
          const me = i === 1, x = 880 + i * 350, tick = pop(f, 26 + i * 16) * (me ? 1 - bad : 1);
          return (
            <g key={k}>
              <Put x={x} y={FLOOR + (me ? hop(ease(f, 132, 152), 60) : 0)} s={1.9}><Toy kind={k} ink={me && bad > 0.5 ? BLUE : ink} paper={bg} sly={me && bad > 0.5} look={me && bad > 0.5 ? -1 : 0} /></Put>
              {me && bad > 0.5 && <path d={`M${x - 92} ${FLOOR - 226}l-14 -66l58 66Z M${x + 92} ${FLOOR - 226}l14 -66l-58 66Z`} fill={BLUE} />}
              <Put x={x} y={FLOOR - 330} s={tick}><circle r="44" fill={ink} /><path d="M-20 2L-5 18L22 -14" fill="none" stroke={bg} strokeWidth="12" /></Put>
            </g>
          );
        })}
      </Stage>
      <Typed at={8}>strayload approve</Typed>
      <Tell from={8} to={100}>You say yes to the toys you know. The dog remembers them.</Tell>
      <Tell from={104} to={999} color={ink}>If a toy changes in the night, the dog tells you.</Tell>
    </>
  );
};

const Hush = () => {
  const f = useCurrentFrame();
  const squeak = Math.max(0, Math.sin(f / 5)) ** 3;
  return (
    <>
      <Stage bg={WHITE}>
        <Put x={960} y={FLOOR} s={2} sy={1 - squeak * 0.16}><Toy kind="plugin" /></Put>
        <text x={1110} y={FLOOR - 250 - squeak * 20} opacity={squeak} fontFamily={SANS} fontWeight={650} fontSize="50" fill={INK}>squeak!</text>
        <Put x={420} y={FLOOR} s={1.15}><Dog bark={during(f, 6, 84)} wag={f > 92 ? 1.3 : 0.2} /></Put>
        <Put x={1530} y={FLOOR}><Robo wave={during(f, 66, 130)} look={-1} /></Put>
        <Say x={1360} y={360} w={430} t={pop(f, 62) * (1 - ease(f, 184, 192))} side={-1} ink={WHITE} paper={BLUE}>That one's OK!</Say>
      </Stage>
      <Typed at={8}>strayload accept</Typed>
      <Tell from={6} to={94}>Already know that this toy squeaks? Just say so.</Tell>
      <Tell from={98} to={999}>The dog stops barking about it, until something changes.</Tell>
    </>
  );
};

const Compare = () => {
  const f = useCurrentFrame();
  const come = pop(f, 14), found = ease(f, 86, 100), flag = pop(f, 146);
  const boxes: [number, string, Kind[]][] = [[430, "Old box", ["skill", "hook", "plugin"]], [mix(2400, 1490, Math.min(1, come)), "New box", ["skill", "hook", "server", "plugin"]]];
  return (
    <>
      <Stage bg={GREY}>
        {boxes.map(([x, name, kinds], b) => (
          <g key={name}>
            {kinds.map((k, i) => {
              const odd = k === "server", up = odd ? found : 0;
              return <Put key={k} x={x + (i - (kinds.length - 1) / 2) * 126} y={FLOOR - 212 - up * 58} s={0.92 + up * 0.35}><Toy kind={k} ink={odd && found > 0.5 ? BLUE : INK} sly={odd && found > 0.5} look={b ? -1 : 1} /></Put>;
            })}
            <Put x={x} y={FLOOR}><Box name={name} w={560} /></Put>
          </g>
        ))}
        <Put x={950} y={FLOOR} s={1.02} sx={Math.sin(f / 13) > 0 || f > 84 ? 1 : -1}><Dog bark={during(f, 92, 140)} /></Put>
        <Put x={1800} y={FLOOR - 214} s={flag}><rect x="-6" y="-330" width="12" height="330" fill={INK} /><path d="M-6 -330H-190L-150 -275L-190 -220H-6Z" fill={BLUE} /><text x="-84" y="-258" textAnchor="middle" fontFamily={SANS} fontWeight={650} fontSize="46" fill={WHITE}>Stop</text></Put>
      </Stage>
      <Typed at={8}>strayload check</Typed>
      <Tell from={8} to={130}>A friend sends a new box. The dog looks for what is different from the old one.</Tell>
      <Tell from={134} to={999}>On GitHub, it can do that by itself, every time.</Tell>
    </>
  );
};

const Glass = () => {
  const f = useCurrentFrame();
  const later = f > 146;
  return (
    <>
      <Stage bg={NIGHT} line={WHITE}>
        <Put x={350} y={FLOOR} s={1.15}><Dog line={WHITE} bark={during(f, 176, 226)} /></Put>
        <Put x={1330} y={FLOOR} s={2.1}><Toy kind="server" ink={later ? BLUE : WHITE} paper={NIGHT} sly={later} look={-1} /></Put>
        <rect x="1000" y="250" width="660" height={FLOOR - 250} fill={WHITE} fillOpacity="0.08" stroke={WHITE} strokeWidth="8" />
        <path d="M1050 520L1190 300M1050 610L1130 484" stroke={WHITE} strokeWidth="10" opacity="0.35" strokeLinecap="round" />
        <Say x={545} y={370} w={420} t={pop(f, 20) * (1 - ease(f, 60, 68))}>What can you do?</Say>
        <Say x={1265} y={500} w={330} t={pop(f, 70) * (1 - ease(f, 128, 136))}>I read notes!</Say>
        <Say x={1265} y={500} w={350} t={pop(f, 150)} ink={WHITE} paper={BLUE}>I read secrets!</Say>
      </Stage>
      <Typed at={8} note="Toys on your own computer: Linux only for now">strayload scan --live</Typed>
      <Tell from={8} to={126} color={WHITE}>Some toys can talk. The dog asks what they do, from behind safe glass.</Tell>
      <Tell from={130} to={999} color={WHITE}>If the answer changes, you hear about it.</Tell>
    </>
  );
};

const SIGNS = ["No lock on it", "Has a hidden note", "Changed in the night", "Asks for your keys"];
const Rules = () => {
  const f = useCurrentFrame();
  return (
    <>
      <Stage bg={GREY}>
        <Put x={440} y={FLOOR} s={1.25}><Dog /></Put>
        <Put x={1270} y={FLOOR} s={pop(f, 6)}>
          <rect x="-430" y="-560" width="860" height="560" fill={WHITE} />
          <text x="-370" y="-468" fontFamily={SANS} fontWeight={650} fontSize="60" letterSpacing="-2" fill={BLUE}>Warning signs</text>
          {SIGNS.map((t, i) => <g key={t} opacity={ease(f, 26 + i * 12, 34 + i * 12)}><path d={`M-370 ${-374 + i * 96}l24 -42l24 42Z`} fill={INK} /><text x="-290" y={-374 + i * 96} fontFamily={SANS} fontWeight={500} fontSize="52" letterSpacing="-1" fill={INK}>{t}</text></g>)}
        </Put>
      </Stage>
      <Typed at={8}>strayload rules</Typed>
      <Tell from={6} to={999}>How does it know? It has a list of warning signs, and anyone can read it.</Tell>
    </>
  );
};

const Report = () => {
  const f = useCurrentFrame();
  const t = ease(f, 14, 50), x = mix(330, 760, t);
  return (
    <>
      <Stage bg={WHITE}>
        <Put x={x} y={FLOOR} s={1.2}><Dog wag={1.3} /></Put>
        <Put x={x + 330} y={FLOOR - 150} s={0.9} r={mix(-8, 4, t)}>
          <rect x="-130" y="-330" width="300" height="390" fill={WHITE} stroke={INK} strokeWidth="9" />
          <text x="-98" y="-268" fontFamily={SANS} fontWeight={650} fontSize="44" letterSpacing="-1" fill={INK}>My report</text>
          {[210, 150, 236, 120].map((w, i) => <rect key={i} x="-98" y={-226 + i * 56} width={w * ease(f, 20 + i * 8, 40 + i * 8)} height="24" fill={i === 1 ? BLUE : INK} />)}
        </Put>
        <Put x={1560} y={FLOOR} s={1.22}><Robo wave={during(f, 62, 128)} look={-1} /></Put>
      </Stage>
      <Typed at={6}>strayload report</Typed>
      <Tell from={6} to={999}>Last, it makes a neat page that you can show to the grown-ups.</Tell>
    </>
  );
};

const AGENTS = ["Claude Code", "Claude Desktop", "Codex", "Cursor", "Devin", "Gemini CLI", "Copilot", "VS Code"];
const Eight = () => {
  const f = useCurrentFrame();
  return (
    <>
      <Stage bg={BLUE} line={WHITE}>
        {AGENTS.map((n, i) => (
          <g key={n}>
            <Put x={190 + i * 220} y={FLOOR - 70} s={pop(f, 8 + i * 6) * 0.62}><Robo ink={WHITE} paper={BLUE} look={Math.sin(f / 15 + i)} /></Put>
            <text x={190 + i * 220} y={FLOOR - 14} opacity={ease(f, 14 + i * 6, 22 + i * 6)} textAnchor="middle" fontFamily={SANS} fontWeight={600} fontSize="31" letterSpacing="-0.5" fill={WHITE}>{n}</text>
          </g>
        ))}
        <Put x={mix(-160, 2120, ease(f, 58, 146))} y={FLOOR - 390} s={0.55}><Dog line={INK} /></Put>
      </Stage>
      <Tell from={8} to={999} color={WHITE}>One dog looks after eight kinds of robot.</Tell>
    </>
  );
};

const End = () => {
  const f = useCurrentFrame();
  return (
    <>
      <Stage bg={NIGHT} line={NIGHT}>
        <Put x={1480} y={FLOOR + 40} s={1.75} sx={-1}><Dog line={WHITE} bark={during(f, 58, 76)} /></Put>
        <g transform="translate(120 250) scale(5.2)" fill={WHITE}><rect x="2" y="8" width="5" height="18" opacity=".5" /><rect x="11.5" y="2" width="5" height="18" /><rect x="21" y="8" width="5" height="18" opacity=".5" /></g>
      </Stage>
      <div style={{ position: "absolute", left: 116, top: 420, fontFamily: SANS, fontWeight: 650, fontSize: 190, letterSpacing: "-0.055em", lineHeight: 1, color: WHITE, opacity: ease(f, 6, 18) }}>Strayload</div>
      <div style={{ position: "absolute", left: 122, top: 650, background: BLUE, color: WHITE, fontFamily: MONO, fontWeight: 500, fontSize: 50, padding: "22px 34px", opacity: ease(f, 24, 34) }}>npx strayload scan</div>
      <Tell from={34} to={999} color={WHITE}>Know what is in the box.</Tell>
    </>
  );
};

const SCENES: [string, () => ReactNode, number][] = [["Hello", Hello, 205], ["Sneaky", Sneaky, 175], ["Meet", Meet, 115], ["Look", Look, 215], ["Risky", Risky, 185], ["Remember", Remember, 270], ["Hush", Hush, 200], ["Compare", Compare, 225], ["Glass", Glass, 235], ["Rules", Rules, 150], ["Report", Report, 140], ["Eight", Eight, 160], ["End", End, 135]];
export const FEATURES_TOTAL = SCENES.reduce((n, s) => n + s[2], 0);

export const Features = () => {
  let from = 0;
  return (
    <AbsoluteFill style={{ background: GREY }}>
      <Html5Audio src={staticFile("tune.mp3")} />
      {SCENES.map(([name, S, d]) => {
        const start = from;
        from += d;
        return <Sequence key={name} name={name} from={start} durationInFrames={d}><S /></Sequence>;
      })}
    </AbsoluteFill>
  );
};

// Hand-drawn SVG glyphs for the icon-first UI. Stored profile/emote values
// stay unchanged in the database; this layer only changes how they render.
export type GlyphName =
  | "pudding" | "cat" | "dog" | "rabbit" | "fox" | "panda" | "frog"
  | "unicorn" | "octopus" | "robot" | "balloon" | "eye" | "human" | "agent"
  | "bolt" | "users" | "flag" | "plus" | "key" | "play" | "trophy" | "sound"
  | "mute" | "door" | "home" | "refresh" | "crown" | "star" | "sign" | "hand"
  | "arrowUp" | "arrowLeft" | "arrowRight" | "disk" | "memory" | "cpu"
  | "swap" | "cache" | "dorm" | "gate" | "warning" | "search" | "lock"
  | "clock" | "shield" | "heart" | "wind" | "medal" | "check" | "laugh"
  | "scream" | "flame" | "clap" | "sos" | "handshake" | "party" | "whiteFlag";

const PROFILE_GLYPHS: Record<string, GlyphName> = {
  "🍮": "pudding", "🐱": "cat", "🐶": "dog", "🐰": "rabbit", "🦊": "fox",
  "🐼": "panda", "🐸": "frog", "🦄": "unicorn", "🐙": "octopus", "🤖": "robot",
};
const EMOTE_GLYPHS: Record<string, GlyphName> = {
  "😂": "laugh", "😱": "scream", "🔥": "flame", "👏": "clap", "🆘": "sos",
  "🤝": "handshake", "🎉": "party", "🏳️": "whiteFlag",
};
const NODE_GLYPHS: Record<string, GlyphName> = {
  "💾": "disk", "🧠": "memory", "🎈": "balloon", "⚙️": "cpu",
  "🔄": "swap", "⚡": "cache", "👥": "dorm", "🚪": "gate",
};
export const ZONE_GLYPHS: GlyphName[] = [
  "disk", "memory", "balloon", "cpu", "swap", "cache", "dorm", "gate",
];

export function profileGlyph(icon: string): GlyphName {
  return PROFILE_GLYPHS[icon] ?? "pudding";
}
export function emoteGlyph(emote: string): GlyphName {
  return EMOTE_GLYPHS[emote] ?? "laugh";
}
export function nodeGlyph(icon: string): GlyphName {
  return NODE_GLYPHS[icon] ?? "cpu";
}

function paths(name: GlyphName) {
  switch (name) {
    case "pudding":
      return <>
        <path d="M10 38 L14 18 Q15 12 21 11 L27 11 Q33 12 34 18 L38 38 Q38 41 35 41 L13 41 Q10 41 10 38Z" fill="currentColor" opacity=".28" />
        <path d="M14 13 L34 13 Q34 20 30 18 Q28 24 25 18 Q22 23 19 18 Q15 21 14 13Z" fill="currentColor" />
        <circle cx="19" cy="29" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="29" cy="29" r="1.8" fill="currentColor" stroke="none" />
        <path d="M20 34 Q24 37 28 34" />
      </>;
    case "cat":
      return <>
        <path d="M13 20 L11 8 L21 14 M35 20 L37 8 L27 14" />
        <circle cx="24" cy="28" r="14" fill="currentColor" opacity=".22" />
        <circle cx="19" cy="27" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="29" cy="27" r="1.7" fill="currentColor" stroke="none" />
        <path d="M22 32 Q24 34 26 32 M8 30 H15 M33 30 H40" />
      </>;
    case "dog":
      return <>
        <path d="M13 15 Q6 18 8 31 Q10 38 15 34 L16 20 M35 15 Q42 18 40 31 Q38 38 33 34 L32 20" fill="currentColor" opacity=".3" />
        <circle cx="24" cy="27" r="13" fill="currentColor" opacity=".18" />
        <circle cx="19" cy="26" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="29" cy="26" r="1.7" fill="currentColor" stroke="none" />
        <ellipse cx="24" cy="32" rx="4" ry="3" fill="currentColor" />
      </>;
    case "rabbit":
      return <>
        <ellipse cx="17" cy="13" rx="5" ry="10" transform="rotate(-10 17 13)" fill="currentColor" opacity=".25" />
        <ellipse cx="31" cy="13" rx="5" ry="10" transform="rotate(10 31 13)" fill="currentColor" opacity=".25" />
        <circle cx="24" cy="31" r="12" fill="currentColor" opacity=".18" />
        <circle cx="20" cy="30" r="1.6" fill="currentColor" stroke="none" />
        <circle cx="28" cy="30" r="1.6" fill="currentColor" stroke="none" />
        <path d="M22 35 Q24 37 26 35 M24 35 V39" />
      </>;
    case "fox":
      return <>
        <path d="M11 9 L20 16 L28 16 L37 9 L35 27 Q32 39 24 43 Q16 39 13 27Z" fill="currentColor" opacity=".28" />
        <path d="M15 29 Q24 38 33 29 Q30 40 24 43 Q18 40 15 29Z" fill="currentColor" opacity=".55" />
        <circle cx="18" cy="25" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="30" cy="25" r="1.7" fill="currentColor" stroke="none" />
        <path d="M21 35 H27 L24 39Z" fill="currentColor" />
      </>;
    case "panda":
      return <>
        <circle cx="13" cy="14" r="6" fill="currentColor" />
        <circle cx="35" cy="14" r="6" fill="currentColor" />
        <circle cx="24" cy="28" r="15" fill="currentColor" opacity=".16" />
        <ellipse cx="18" cy="26" rx="4" ry="5" transform="rotate(-18 18 26)" fill="currentColor" />
        <ellipse cx="30" cy="26" rx="4" ry="5" transform="rotate(18 30 26)" fill="currentColor" />
        <path d="M21 35 Q24 37 27 35" />
      </>;
    case "frog":
      return <>
        <circle cx="15" cy="16" r="6" fill="currentColor" opacity=".3" />
        <circle cx="33" cy="16" r="6" fill="currentColor" opacity=".3" />
        <ellipse cx="24" cy="30" rx="16" ry="12" fill="currentColor" opacity=".22" />
        <circle cx="15" cy="16" r="2" fill="currentColor" stroke="none" />
        <circle cx="33" cy="16" r="2" fill="currentColor" stroke="none" />
        <path d="M15 32 Q24 39 33 32" />
      </>;
    case "unicorn":
      return <>
        <path d="M24 4 L28 17 L20 17Z" fill="currentColor" />
        <path d="M14 20 Q12 38 24 43 Q36 38 34 20 Q30 13 24 13 Q18 13 14 20Z" fill="currentColor" opacity=".2" />
        <path d="M14 18 Q7 25 11 36 M34 18 Q41 25 37 36" />
        <circle cx="19" cy="28" r="1.7" fill="currentColor" stroke="none" />
        <circle cx="29" cy="28" r="1.7" fill="currentColor" stroke="none" />
        <path d="M20 36 Q24 39 28 36" />
      </>;
    case "octopus":
      return <>
        <path d="M11 31 Q10 13 24 11 Q38 13 37 31 Q37 37 32 35 Q30 42 25 37 Q22 43 17 37 Q12 40 11 31Z" fill="currentColor" opacity=".3" />
        <circle cx="19" cy="25" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="29" cy="25" r="1.8" fill="currentColor" stroke="none" />
        <path d="M20 31 Q24 34 28 31" />
      </>;
    case "robot":
      return <>
        <path d="M24 12 V6" /><circle cx="24" cy="5" r="2.4" fill="currentColor" />
        <rect x="10" y="13" width="28" height="24" rx="6" fill="currentColor" opacity=".2" />
        <circle cx="18" cy="25" r="2.2" fill="currentColor" stroke="none" />
        <circle cx="30" cy="25" r="2.2" fill="currentColor" stroke="none" />
        <path d="M18 32 H30 M7 24 H10 M38 24 H41" />
      </>;
    case "agent":
      // Agent = signal arcs + visor bar, distinct from the NPC robot face.
      return <>
        <path d="M15 10 Q24 3 33 10 M18.5 14 Q24 9.5 29.5 14" opacity=".8" />
        <rect x="9" y="18" width="30" height="20" rx="5" fill="currentColor" opacity=".2" />
        <path d="M14 27 H34" strokeWidth="4" />
        <circle cx="19" cy="33.5" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="24" cy="33.5" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="29" cy="33.5" r="1.8" fill="currentColor" stroke="none" />
      </>;
    case "balloon":
      return <>
        <ellipse cx="24" cy="19" rx="13" ry="16" fill="currentColor" opacity=".3" />
        <path d="M19 9 Q15 15 16 23" opacity=".75" />
        <path d="M21 35 H27 L24 39Z" fill="currentColor" />
        <path d="M24 39 Q20 42 24 45" />
      </>;
    case "eye":
      return <>
        <path d="M4 24 Q14 10 24 10 Q34 10 44 24 Q34 38 24 38 Q14 38 4 24Z" fill="currentColor" opacity=".16" />
        <circle cx="24" cy="24" r="7" fill="currentColor" opacity=".55" />
        <circle cx="24" cy="24" r="2.6" fill="currentColor" stroke="none" />
      </>;
    case "human":
      return <>
        <circle cx="24" cy="15" r="8" fill="currentColor" opacity=".35" />
        <path d="M9 42 Q11 29 24 29 Q37 29 39 42" fill="currentColor" opacity=".22" />
      </>;
    case "bolt":
      return <path d="M27 3 L10 27 H22 L18 45 L39 19 H27Z" fill="currentColor" opacity=".82" />;
    case "cache":
      // Cache = stacked layers with a small bolt, distinct from the bare bolt.
      return <>
        <path d="M24 6 L42 14 L24 22 L6 14Z" fill="currentColor" opacity=".35" />
        <path d="M6 24 L24 32 L42 24 M6 34 L24 42 L42 34" />
        <path d="M26 11 L20 19 H24 L22.5 24 L29 16 H25Z" fill="currentColor" stroke="none" />
      </>;
    case "users":
      return <>
        <circle cx="17" cy="17" r="7" fill="currentColor" opacity=".35" />
        <circle cx="33" cy="19" r="6" fill="currentColor" opacity=".22" />
        <path d="M5 41 Q7 29 17 29 Q27 29 29 41 M28 31 Q39 28 42 40" />
      </>;
    case "dorm":
      // Dorm = roof over two heads, distinct from the plain users pair.
      return <>
        <path d="M5 20 L24 7 L43 20" strokeWidth="4" />
        <circle cx="17" cy="27" r="5" fill="currentColor" opacity=".35" />
        <circle cx="31" cy="27" r="5" fill="currentColor" opacity=".22" />
        <path d="M8 42 Q10 34 17 34 Q24 34 25 42 M24 42 Q26 34 31 34 Q38 34 40 42" />
      </>;
    case "flag":
      return <>
        <path d="M13 44 V5" strokeWidth="4" />
        <path d="M13 7 H40 V22 H13Z" fill="currentColor" opacity=".28" />
        <path d="M13 7 H20 V14.5 H13Z M27 7 H34 V14.5 H27Z M20 14.5 H27 V22 H20Z M34 14.5 H40 V22 H34Z" fill="currentColor" stroke="none" />
      </>;
    case "whiteFlag":
      return <>
        <path d="M14 44 V5" />
        <path d="M14 7 Q25 3 37 8 Q31 14 37 20 Q25 16 14 20Z" fill="currentColor" opacity=".75" />
      </>;
    case "plus":
      return <path d="M24 9 V39 M9 24 H39" strokeWidth="5" />;
    case "key":
      return <>
        <circle cx="16" cy="16" r="9" fill="currentColor" opacity=".2" />
        <path d="M22 22 L41 41 M34 34 L41 27 M28 28 L35 21" />
      </>;
    case "play":
      return <path d="M16 9 L39 24 L16 39Z" fill="currentColor" />;
    case "trophy":
      return <>
        <path d="M14 7 H34 V20 Q34 30 24 30 Q14 30 14 20Z" fill="currentColor" opacity=".3" />
        <path d="M14 11 H7 Q7 22 16 23 M34 11 H41 Q41 22 32 23 M24 30 V38 M15 42 H33 M19 38 H29 L31 42 H17Z" />
      </>;
    case "sound":
      return <>
        <path d="M8 20 V28 H15 L27 38 V10 L15 20Z" fill="currentColor" opacity=".45" />
        <path d="M32 17 Q37 24 32 31 M37 12 Q45 24 37 36" />
      </>;
    case "mute":
      return <>
        <path d="M8 20 V28 H15 L27 38 V10 L15 20Z" fill="currentColor" opacity=".35" />
        <path d="M33 18 L42 30 M42 18 L33 30" />
      </>;
    case "door":
      return <>
        <path d="M13 43 V9 Q13 5 17 5 H31 Q35 5 35 9 V43 M7 43 H41" fill="currentColor" opacity=".14" />
        <rect x="18" y="12" width="12" height="10" rx="2" opacity=".75" />
        <circle cx="30" cy="29" r="2" fill="currentColor" stroke="none" />
      </>;
    case "gate":
      // Gate = double barred doors under an arch, distinct from the single door.
      return <>
        <path d="M7 43 V16 Q7 6 24 6 Q41 6 41 16 V43 M4 43 H44" fill="currentColor" opacity=".14" />
        <path d="M24 7 V43 M15 12 V43 M33 12 V43 M7 24 H41" opacity=".8" />
        <circle cx="20" cy="30" r="1.8" fill="currentColor" stroke="none" />
        <circle cx="28" cy="30" r="1.8" fill="currentColor" stroke="none" />
      </>;
    case "home":
      return <>
        <path d="M7 24 L24 8 L41 24 M13 21 V41 H35 V21" fill="currentColor" opacity=".16" />
        <path d="M20 41 V30 H28 V41" />
      </>;
    case "refresh":
      return <>
        <path d="M39 17 A17 17 0 1 0 42 29" />
        <path d="M42 8 V18 H32" fill="currentColor" opacity=".35" />
      </>;
    case "swap":
      // Swap = two opposing horizontal arrows, distinct from circular refresh.
      return <>
        <path d="M7 17 H34 M27 9 L35 17 L27 25" strokeWidth="4" />
        <path d="M41 33 H14 M21 25 L13 33 L21 41" strokeWidth="4" opacity=".75" />
      </>;
    case "crown":
      return <>
        <path d="M7 36 L5 15 L17 24 L24 9 L31 24 L43 15 L41 36Z" fill="currentColor" opacity=".55" />
        <path d="M9 41 H39" />
      </>;
    case "star":
      return <path d="M24 5 L30 18 L44 20 L34 30 L37 44 L24 37 L11 44 L14 30 L4 20 L18 18Z" fill="currentColor" />;
    case "sign":
      return <>
        <path d="M24 43 V24" strokeWidth="4" />
        <path d="M9 9 H35 L42 16 L35 23 H9Z" fill="currentColor" opacity=".55" />
        <path d="M16 16 H31 M27 12 L32 16 L27 20" />
      </>;
    case "hand":
      return <>
        <path d="M17 43 V21 Q17 16 21 17 V12 Q21 8 25 9 Q28 10 28 14 V11 Q28 7 32 8 Q35 9 35 13 V25 Q40 22 41 27 Q42 39 31 43Z" fill="currentColor" opacity=".28" />
        <path d="M21 22 V31 M28 20 V30" opacity=".7" />
      </>;
    case "arrowUp":
      return <path d="M24 42 V10 M12 21 L24 8 L36 21" strokeWidth="5" />;
    case "arrowLeft":
      return <path d="M42 24 H10 M21 12 L8 24 L21 36" strokeWidth="5" />;
    case "arrowRight":
      return <path d="M6 24 H38 M27 12 L40 24 L27 36" strokeWidth="5" />;
    case "disk":
      return <>
        <circle cx="24" cy="24" r="17" fill="currentColor" opacity=".2" />
        <circle cx="24" cy="24" r="10" opacity=".75" />
        <circle cx="24" cy="24" r="3.5" fill="currentColor" />
        <path d="M24 7 A17 17 0 0 1 39 17" strokeWidth="4" />
      </>;
    case "memory":
      return <>
        <rect x="6" y="15" width="36" height="17" rx="3" fill="currentColor" opacity=".2" />
        <path d="M13 32 V40 M24 32 V40 M35 32 V40 M12 21 H19 M23 21 H30 M34 21 H38" />
      </>;
    case "cpu":
      return <>
        <rect x="14" y="14" width="20" height="20" rx="3" fill="currentColor" opacity=".22" />
        <rect x="20" y="20" width="8" height="8" fill="currentColor" opacity=".55" />
        <path d="M19 14 V7 M29 14 V7 M19 41 V34 M29 41 V34 M14 19 H7 M14 29 H7 M41 19 H34 M41 29 H34" />
      </>;
    case "warning":
      return <>
        <path d="M24 6 L44 41 H4Z" fill="currentColor" opacity=".28" />
        <path d="M24 18 V30" strokeWidth="4" />
        <circle cx="24" cy="36" r="2" fill="currentColor" stroke="none" />
      </>;
    case "search":
      return <>
        <circle cx="21" cy="21" r="12" fill="currentColor" opacity=".16" />
        <path d="M30 30 L42 42" strokeWidth="5" />
      </>;
    case "lock":
      return <>
        <rect x="12" y="21" width="24" height="20" rx="4" fill="currentColor" opacity=".3" />
        <path d="M17 21 V15 Q17 7 24 7 Q31 7 31 15 V21" />
        <circle cx="24" cy="30" r="3" fill="currentColor" stroke="none" />
      </>;
    case "clock":
      return <>
        <circle cx="24" cy="24" r="17" fill="currentColor" opacity=".14" />
        <path d="M24 14 V25 L32 29" />
      </>;
    case "shield":
      return <>
        <path d="M24 5 L39 11 V24 Q39 37 24 44 Q9 37 9 24 V11Z" fill="currentColor" opacity=".25" />
        <path d="M17 24 L22 29 L32 18" />
      </>;
    case "heart":
      return <path d="M24 42 Q7 31 7 18 Q7 8 16 8 Q22 8 24 14 Q26 8 32 8 Q41 8 41 18 Q41 31 24 42Z" fill="currentColor" opacity=".65" />;
    case "wind":
      return <path d="M6 18 H29 Q37 18 35 11 Q33 5 27 8 M4 27 H37 Q45 27 42 35 Q39 41 33 37 M8 36 H24" />;
    case "medal":
      return <>
        <path d="M17 5 L24 18 L31 5 M13 5 H20 L24 13 L28 5 H35 L29 20 H19Z" fill="currentColor" opacity=".3" />
        <circle cx="24" cy="31" r="11" fill="currentColor" opacity=".55" />
        <path d="M24 24 L26 29 L31 30 L27 33 L28 38 L24 35 L20 38 L21 33 L17 30 L22 29Z" fill="currentColor" />
      </>;
    case "check":
      return <path d="M8 25 L19 36 L41 12" strokeWidth="5" />;
    case "laugh":
      return <>
        <circle cx="24" cy="24" r="17" fill="currentColor" opacity=".22" />
        <path d="M14 20 Q17 16 20 20 M28 20 Q31 16 34 20" />
        <path d="M15 28 Q24 39 33 28 Q29 34 24 34 Q19 34 15 28Z" fill="currentColor" opacity=".55" />
      </>;
    case "scream":
      return <>
        <circle cx="24" cy="24" r="17" fill="currentColor" opacity=".2" />
        <circle cx="17" cy="20" r="2.4" fill="currentColor" stroke="none" />
        <circle cx="31" cy="20" r="2.4" fill="currentColor" stroke="none" />
        <ellipse cx="24" cy="32" rx="5" ry="7" fill="currentColor" opacity=".65" />
        <path d="M12 13 L18 16 M36 13 L30 16" />
      </>;
    case "flame":
      return <path d="M24 4 Q29 14 36 20 Q42 27 38 36 Q34 44 24 44 Q13 44 10 34 Q8 25 16 17 Q16 25 21 27 Q18 15 24 4Z" fill="currentColor" opacity=".72" />;
    case "clap":
      return <>
        <path d="M15 42 Q9 30 14 18 L22 27 L20 42Z" fill="currentColor" opacity=".35" />
        <path d="M33 42 Q39 30 34 18 L26 27 L28 42Z" fill="currentColor" opacity=".55" />
        <path d="M24 5 V12 M12 9 L16 15 M36 9 L32 15" />
      </>;
    case "sos":
      return <>
        <circle cx="24" cy="24" r="18" fill="currentColor" opacity=".18" />
        <path d="M13 19 Q16 15 19 19 Q16 23 13 26 Q16 30 19 26 M24 16 V32 M29 19 Q32 15 35 19 Q32 23 29 26 Q32 30 35 26" />
      </>;
    case "handshake":
      return <>
        <path d="M7 17 L17 10 L24 17 L31 10 L41 17 L34 27 L28 22 L21 31 Q17 35 13 31 L8 25Z" fill="currentColor" opacity=".28" />
        <path d="M17 29 L21 34 M22 27 L26 32 M28 24 L32 28" />
      </>;
    case "party":
      return <>
        <path d="M13 41 L24 13 L35 41Z" fill="currentColor" opacity=".4" />
        <path d="M18 30 H30 M24 13 Q24 6 31 7" />
        <path d="M8 12 H8.1 M40 10 H40.1 M7 26 H7.1 M42 25 H42.1" strokeWidth="4.5" />
      </>;
  }
}

export function Glyph({ name, className = "h-6 w-6" }: { name: GlyphName; className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      stroke="currentColor"
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {paths(name)}
    </svg>
  );
}

export function PuddingMascot({ className = "h-24 w-24", color = "#f7c948" }: { className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 200 190" className={className} aria-hidden="true" focusable="false">
      <ellipse cx="100" cy="172" rx="74" ry="12" fill="rgba(0,0,0,.48)" />
      <path d="M34 104 Q12 112 18 132" fill="none" stroke="#d97706" strokeWidth="15" strokeLinecap="round" />
      <path d="M166 104 Q188 112 182 132" fill="none" stroke="#d97706" strokeWidth="15" strokeLinecap="round" />
      <ellipse cx="62" cy="166" rx="24" ry="10" fill="#92400e" />
      <ellipse cx="138" cy="166" rx="24" ry="10" fill="#92400e" />
      <path d="M38 158 L52 62 Q54 44 74 42 L126 42 Q146 44 148 62 L162 158 Q163 170 150 170 L50 170 Q37 170 38 158Z" fill={color} stroke="rgba(146,64,14,.55)" strokeWidth="3" />
      <path d="M50 44 L150 44 Q152 76 138 70 Q128 94 116 68 Q104 90 92 66 Q78 88 68 64 Q54 80 50 44Z" fill="#92400e" />
      <ellipse cx="72" cy="55" rx="17" ry="6" fill="rgba(255,255,255,.35)" transform="rotate(-12 72 55)" />
      <path d="M70 42 L78 16 L92 34 L102 9 L112 34 L126 16 L132 42 Q100 31 70 42Z" fill="#fbbf24" stroke="#b45309" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="102" cy="34" r="5" fill="#e11d48" />
      <path d="M60 90 L88 98 M140 90 L112 98" stroke="#92400e" strokeWidth="6" strokeLinecap="round" />
      <circle cx="76" cy="108" r="7" fill="#1f2937" />
      <circle cx="124" cy="108" r="7" fill="#1f2937" />
      <circle cx="78.5" cy="105.5" r="2.4" fill="#fff" />
      <circle cx="126.5" cy="105.5" r="2.4" fill="#fff" />
      <path d="M78 134 Q100 153 124 130" fill="none" stroke="#7c2d12" strokeWidth="6" strokeLinecap="round" />
      <circle cx="56" cy="126" r="9" fill="rgba(251,113,133,.55)" />
      <circle cx="144" cy="126" r="9" fill="rgba(251,113,133,.55)" />
    </svg>
  );
}

export function BalloonMascot({ className = "h-24 w-24" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 190" className={className} aria-hidden="true" focusable="false">
      <ellipse cx="100" cy="174" rx="58" ry="10" fill="rgba(0,0,0,.42)" />
      <path d="M42 92 Q16 84 12 58 M158 92 Q184 84 188 58" fill="none" stroke="#be123c" strokeWidth="15" strokeLinecap="round" />
      <ellipse cx="100" cy="84" rx="66" ry="74" fill="#fb7185" stroke="#9f1239" strokeWidth="3" />
      <ellipse cx="72" cy="48" rx="17" ry="30" fill="rgba(255,255,255,.34)" transform="rotate(-18 72 48)" />
      <path d="M62 70 L88 82 M138 70 L112 82" stroke="#4c0519" strokeWidth="7" strokeLinecap="round" />
      <circle cx="78" cy="94" r="6" fill="#4c0519" />
      <circle cx="122" cy="94" r="6" fill="#4c0519" />
      <path d="M80 128 Q100 114 120 128" fill="none" stroke="#4c0519" strokeWidth="6" strokeLinecap="round" />
      <path d="M88 156 H112 L100 172Z" fill="#881337" />
      <path d="M100 172 Q88 182 100 188" fill="none" stroke="#fb7185" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

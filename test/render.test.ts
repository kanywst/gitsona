import { describe, expect, test } from "bun:test";
import { analyze } from "../src/analyze.ts";
import { contours, makeField, normalize } from "../src/render/contour.ts";
import {
  ellipsize,
  measure,
  shape,
  TYPESET_NAMES,
  TYPESETS,
  useTypeset,
  withDisplayFont,
  wrap,
} from "../src/render/fonts.ts";
import { asciiTerrain, nameLine, RAMP } from "../src/render/hero.ts";
import { render, SECTIONS } from "../src/render/index.ts";
import { contrast, hexToHsl, theme } from "../src/render/theme.ts";
import { fixture } from "./fixture.ts";

describe("contours", () => {
  test("a single hill gives closed rings, one per level", () => {
    const field = normalize(makeField(41, 41, 5, (x, y) => Math.exp(-((x - 100) ** 2 + (y - 100) ** 2) / 2000)));
    const lines = contours(field, [0.25, 0.5, 0.75]);
    expect(lines).toHaveLength(3);
    for (const l of lines) {
      expect(l.d.endsWith("Z")).toBe(true);
      expect(l.d).not.toContain("NaN");
    }
  });
});

describe("ascii terrain", () => {
  const p = analyze(fixture());
  test("fills the grid with ramp characters only", () => {
    const art = asciiTerrain(p, 40, 12);
    expect(art).toHaveLength(12);
    for (const row of art) {
      expect(row).toHaveLength(40);
      for (const c of row) expect(RAMP).toContain(c);
    }
  });

  test("the heaviest glyph sits where the busiest day is, and time runs west to east", () => {
    // One loud day late in the year on an otherwise quiet calendar.
    const loud = 300;
    const days = p.lastYear.days.map((d, i) => ({ ...d, count: i === loud ? 50 : i % 9 === 0 ? 1 : 0 }));
    const q = { ...p, lastYear: { ...p.lastYear, days } };
    const art = asciiTerrain(q, 52, 7);
    const first = new Date(`${days[0]!.date}T00:00:00Z`);
    const offset = (first.getUTCDay() + 6) % 7;
    const weeks = Math.ceil((days.length + offset) / 7);
    const col = Math.round((Math.floor((loud + offset) / 7) / (weeks - 1)) * 51);
    const heaviest = RAMP.at(-1)!;
    const cols = art.flatMap((row) => [...row].flatMap((c, i) => (c === heaviest ? [i] : [])));
    expect(cols.length).toBeGreaterThan(0);
    for (const c of cols) expect(Math.abs(c - col)).toBeLessThanOrEqual(2);
  });
});

describe("text metrics", () => {
  test("wrap never exceeds the width and respects the line cap", () => {
    const text = "Live, visual network-path diagnostic that pinpoints exactly where your connection dies";
    const lines = wrap(text, "regular", 15, 200, 2);
    expect(lines.length).toBeLessThanOrEqual(2);
    for (const l of lines) expect(measure(l, "regular", 15)).toBeLessThanOrEqual(200);
    expect(lines.at(-1)?.endsWith("…")).toBe(true);
  });

  test("ellipsize leaves short text alone", () => {
    expect(ellipsize("short", "regular", 14, 500)).toBe("short");
  });
});

describe("outlined text", () => {
  test("tabular figures share one width", () => {
    expect(shape("1111", "regular", true).width).toBe(shape("8888", "regular", true).width);
  });

  test("text becomes glyph outlines with each glyph defined once", () => {
    const p = analyze(fixture());
    const svg = render(p, { sections: ["traits"], motion: false }, new Map()).files.get("traits-dark.svg")!;
    expect(svg).not.toContain("<text");
    expect(svg).not.toContain("@font-face");
    const ids = [...svg.matchAll(/<path id="([a-z]\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of svg.matchAll(/href="#([a-z]\d+)"/g)) expect(ids).toContain(m[1]);
  });

  test("characters outside the bundled faces fall back to system text", () => {
    const raw = fixture();
    raw.user.name = "丹羽 Ada";
    const svg = render(analyze(raw), { sections: ["hero"], motion: false }, new Map()).files.get("hero-dark.svg")!;
    expect(svg).toContain(">丹羽 Ada</text>");
    expect(shape("丹羽", "display").complete).toBe(false);
  });
});

describe("typeface presets", () => {
  const p = analyze(fixture());
  for (const name of TYPESET_NAMES) {
    test(`${name} draws every section with its own outlines`, () => {
      const out = render(p, { sections: [...SECTIONS], motion: false, typeset: TYPESETS[name] }, new Map());
      for (const [file, svg] of out.files) {
        expect(svg, file).not.toContain("<text");
        expect(svg, file).not.toMatch(/NaN|undefined/);
      }
    });
  }

  test("the mono role is monospace in every preset, so the ASCII terrain keeps its columns", () => {
    for (const name of TYPESET_NAMES) {
      useTypeset(TYPESETS[name]);
      const w = measure("0", "mono", 15);
      for (const c of RAMP.slice(1)) expect(measure(c, "mono", 15), `${name} ${c}`).toBeCloseTo(w, 3);
    }
    useTypeset(TYPESETS.pixel);
  });

  test("fact rows stay inside the card for every preset, even with a long headline", () => {
    const long = { ...p, headline: "Security, authorization, identity and AI agents for the cloud" };
    for (const name of TYPESET_NAMES) {
      const svg = render(long, { sections: ["hero"], motion: true, typeset: TYPESETS[name] }, new Map()).files.get(
        "hero-dark.svg",
      )!;
      // Each typed line carries a cover exactly as wide as its text.
      const covers = [...svg.matchAll(/<rect class="ty" x="([\d.]+)" y="[\d.]+" width="(\d+)"/g)];
      // The prompt, then one cover per value line.
      expect(covers.length, name).toBeGreaterThanOrEqual(1 + long.badges.length + 2);
      for (const c of covers) expect(Number(c[1]) + Number(c[2]), name).toBeLessThanOrEqual(1200 - 44 + 10);
    }
  });

  test("the name and @handle never run past the card, however long they are", () => {
    const avail = 616;
    const cases: [string, string][] = [
      ["kt", "kanywst"],
      ["Ada Example", "a".repeat(39)],
      ["Maximiliana Wolfeschlegelsteinhausen", "b".repeat(39)],
      ["X".repeat(80), "c"],
    ];
    for (const name of TYPESET_NAMES) {
      useTypeset(TYPESETS[name]);
      for (const [n, login] of cases) {
        const line = nameLine(n, login, avail);
        expect(measure(line.name, "display", line.size), `${name} ${n}`).toBeLessThanOrEqual(avail);
        if (line.handle) {
          expect(line.handleX + measure(line.handle, "mono", 20), `${name} ${n}`).toBeLessThanOrEqual(avail);
        }
      }
      // A short name keeps its full handle.
      expect(nameLine("kt", "kanywst", avail).handle).toBe("@kanywst");
    }
    useTypeset(TYPESETS.pixel);
  });

  test("every tone on the card clears 3:1 against the window, in both themes", () => {
    for (const mode of ["light", "dark"] as const) {
      const t = theme(mode, "#00ADD8");
      const svg = render(p, { sections: ["hero"], motion: false, accent: "#00ADD8" }, new Map()).files.get(
        `hero-${mode}.svg`,
      )!;
      // Every fill used on text groups and glyph rows, minus the window background and the palette swatches.
      const fills = new Set([...svg.matchAll(/<g fill="(#[0-9a-f]{6})"/g)].map((m) => m[1]!));
      for (const f of fills) expect(contrast(f, t.bg), `${mode} ${f}`).toBeGreaterThanOrEqual(3);
    }
  });

  test("without motion the card draws its final frame: no styles, no typing covers", () => {
    const svg = render(p, { sections: ["hero"], motion: false }, new Map()).files.get("hero-dark.svg")!;
    expect(svg).not.toContain("<style>");
    expect(svg).not.toContain('class="ty"');
  });
  test("presets draw differently", () => {
    const a = render(p, { sections: ["hero"], motion: false, typeset: TYPESETS.pixel }, new Map()).files.get(
      "hero-dark.svg",
    );
    const b = render(p, { sections: ["hero"], motion: false, typeset: TYPESETS.geist }, new Map()).files.get(
      "hero-dark.svg",
    );
    expect(a).not.toBe(b);
  });

  test("a display font from disk replaces the name and headline faces only", () => {
    const file = new URL("../fonts/SpaceGrotesk.ttf", import.meta.url).pathname;
    const t = withDisplayFont(TYPESETS.pixel, file);
    expect(t.faces.display.file).toBe(file);
    expect(t.faces.text.file).toBe(file);
    expect(t.faces.regular).toEqual(TYPESETS.pixel.faces.regular);
    const svg = render(p, { sections: ["hero"], motion: false, typeset: t }, new Map()).files.get("hero-dark.svg")!;
    expect(svg).not.toContain("<text");
  });
});

describe("theme", () => {
  const colors = ["#00ADD8", "#f1e05a", "#dea584", "#3572A5", "#555555", "#e34c26", "#b07219", "#178600", "#ffffff"];
  for (const c of colors) {
    test(`accent from ${c} stays readable on both grounds`, () => {
      for (const mode of ["dark", "light"] as const) {
        const t = theme(mode, c);
        expect(contrast(t.accent, t.bg)).toBeGreaterThanOrEqual(3);
        expect(contrast(t.ink, t.bg)).toBeGreaterThanOrEqual(12);
        expect(contrast(t.muted, t.bg)).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  test("grey stays grey", () => {
    expect(hexToHsl(theme("dark", "#555555").accent)[1]).toBe(0);
  });
});

describe("render", () => {
  const p = analyze(fixture());
  const out = render(p, { sections: [...SECTIONS], motion: true }, new Map());

  test("draws every section in both modes", () => {
    expect(out.sections).toEqual([...SECTIONS]);
    for (const s of ["hero", "traits", "rhythm", "strata", "upstream"]) {
      expect(out.files.has(`${s}-dark.svg`)).toBe(true);
      expect(out.files.has(`${s}-light.svg`)).toBe(true);
    }
    expect([...out.files.keys()].filter((k) => k.startsWith("project-"))).toHaveLength(p.landmarks.length * 2);
  });

  test("every SVG is self-contained, titled and free of broken numbers", () => {
    for (const [name, svg] of out.files) {
      expect(svg.startsWith("<svg xmlns=")).toBe(true);
      expect(svg).toContain("<title>");
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
      expect(svg).not.toMatch(/(href|src)="https?:/);
      expect(name.endsWith(".svg")).toBe(true);
    }
  });

  test("user text is escaped", () => {
    const card = out.files.get("project-authz-engine-dark.svg")!;
    expect(card).toContain("&lt;fast&gt;");
    expect(card).not.toContain("<fast>");
  });

  test("is deterministic", () => {
    const again = render(p, { sections: [...SECTIONS], motion: true }, new Map());
    expect(again.files.get("hero-dark.svg")).toBe(out.files.get("hero-dark.svg"));
  });

  test("motion can be turned off", () => {
    const still = render(p, { sections: ["hero"], motion: false }, new Map());
    expect(still.files.get("hero-dark.svg")).not.toContain("@keyframes");
    expect(out.files.get("hero-dark.svg")).toContain("prefers-reduced-motion");
  });
});

describe("text lives in the images", () => {
  const p = analyze(fixture());
  test("the hero draws Lately and the last upstream merge as rows, and the bio only when asked", () => {
    const plain = render(p, { sections: ["hero"], motion: false }, new Map()).files.get("hero-dark.svg")!;
    const withBio = render(p, { sections: ["hero"], motion: false, bio: p.bio }, new Map()).files.get(
      "hero-dark.svg",
    )!;
    const h = (s: string) => Number(/viewBox="0 0 \d+ (\d+)"/.exec(s)![1]);
    expect(h(withBio)).toBeGreaterThan(h(plain));
    const q = { ...p, recent: [], upstream: { ...p.upstream, recentMerged: [] } };
    const bare = render(q, { sections: ["hero"], motion: false }, new Map()).files.get("hero-dark.svg")!;
    expect(h(plain)).toBeGreaterThan(h(bare));
  });

  test("the upstream panel lists recently merged pull requests", () => {
    const full = render(p, { sections: ["upstream"], motion: false }, new Map()).files.get("upstream-dark.svg")!;
    const q = { ...p, upstream: { ...p.upstream, recentMerged: [] } };
    const none = render(q, { sections: ["upstream"], motion: false }, new Map()).files.get("upstream-dark.svg")!;
    const h = (s: string) => Number(/viewBox="0 0 \d+ (\d+)"/.exec(s)![1]);
    expect(h(full)).toBeGreaterThan(h(none));
  });
});

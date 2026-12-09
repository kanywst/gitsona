import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyze } from "../src/analyze.ts";
import { miniMarkdown } from "../src/preview.ts";
import { END, mergeReadme, readmeBlock, START } from "../src/readme.ts";
import { SECTIONS } from "../src/render/index.ts";
import { fixture } from "./fixture.ts";

const p = analyze(fixture());
const block = readmeBlock(p, { sections: [...SECTIONS], dir: "./gitsona", bio: p.bio });
const heroOnly = readmeBlock(p, { sections: ["hero"], dir: "./gitsona" });

describe("readme block", () => {
  test("is wrapped in markers and uses picture for both themes", () => {
    expect(block.startsWith(START)).toBe(true);
    expect(block.endsWith(END)).toBe(true);
    expect(block).toContain(`<source media="(prefers-color-scheme: dark)" srcset="./gitsona/hero-dark.svg">`);
    expect(block).toContain(`src="./gitsona/hero-light.svg"`);
  });

  test("writes no text of its own: everything visible is an image", () => {
    for (const b of [block, heroOnly, readmeBlock(p, { sections: ["hero"], dir: ".", bio: p.bio })]) {
      const rest = b
        .replace(START, "")
        .replace(END, "")
        .replace(/<picture>[\s\S]*?<\/picture>/g, "")
        .replace(/\[\]\(https:\/\/github\.com\/[^)]+\)/g, "");
      expect(rest.trim()).toBe("");
    }
  });

  test("alt text carries the facts the images show", () => {
    expect(block).toMatch(/alt="[^"]*Night owl/);
    expect(block).toMatch(/alt="[^"]*dexidp\/dex \(2\)/);
  });

  test("uses no inline HTML beyond picture, source and img", () => {
    const tags = new Set([...block.matchAll(/(?<!\\)<\/?([a-z]+)/g)].map((m) => m[1]));
    expect([...tags].sort()).toEqual(["img", "picture", "source"]);
  });

  test("brackets in alt text cannot end a project link early", () => {
    const raw = fixture();
    raw.repos[0]!.description = "Engine [beta] for policies";
    const b = readmeBlock(analyze(raw), { sections: ["projects"], dir: "." });
    expect(b).toContain("Engine &#91;beta&#93; for policies");
  });

  test("the bio goes into the hero's alt text on one line", () => {
    const b = readmeBlock(p, { sections: ["hero"], dir: ".", bio: "line one\n\n# Owned\n- item" });
    expect(b).toMatch(/alt="[^"]*line one # Owned - item/);
    expect(b).not.toMatch(/^# Owned/m);
  });

  test("links that are not on github.com are left out everywhere", () => {
    const q = analyze(fixture());
    q.recent[0] = { ...q.recent[0]!, url: "javascript:alert(1)" };
    q.landmarks[0] = { ...q.landmarks[0]!, url: "javascript:alert(2)" };
    q.upstream.recentMerged[1] = { ...q.upstream.recentMerged[1]!, url: "javascript:alert(3)" };
    expect(readmeBlock(q, { sections: [...SECTIONS], dir: "." })).not.toContain("javascript:");
  });

  test("leaves the bio out unless it is passed, since GitHub's sidebar shows it", () => {
    expect(heroOnly).not.toContain("care");
    expect(heroOnly).not.toContain(p.website ?? "no website in the fixture");
  });

  test("the hero alt text names recent work and the last upstream merge", () => {
    expect(heroOnly).toMatch(/alt="[^"]*Lately: authz-engine/);
    expect(heroOnly).toMatch(/alt="[^"]*Last merged upstream: Fix &#91;edge&#93; case in spire/);
    expect(heroOnly).toMatch(/alt="[^"]*Night owl: \d+% of commits/);
  });

  test("a bio that ends in a period does not leave a double stop in the alt text", () => {
    expect(readmeBlock(p, { sections: ["hero"], dir: ".", bio: "I build things." })).not.toContain("..");
  });

  test("the upstream alt text lists the recently merged pull requests", () => {
    expect(block).toMatch(/alt="[^"]*Recently merged: /);
  });
});

describe("mergeReadme", () => {
  test("replaces only the block between markers", () => {
    const existing = `# Hi\n\n${START}\nold\n${END}\n\nHand-written footer\n`;
    const merged = mergeReadme(existing, block);
    expect(merged.startsWith("# Hi")).toBe(true);
    expect(merged).toContain("Hand-written footer");
    expect(merged).not.toContain("\nold\n");
    expect(merged.split(START)).toHaveLength(2);
  });

  test("keeps an unmarked README below the new block", () => {
    const merged = mergeReadme("My old README\n", block);
    expect(merged.startsWith(START)).toBe(true);
    expect(merged.trimEnd().endsWith("My old README")).toBe(true);
  });

  test("replace overwrites", () => {
    expect(mergeReadme("My old README\n", block, true)).not.toContain("My old README");
  });

  test("is stable when run twice", () => {
    const once = mergeReadme(null, block);
    expect(mergeReadme(once, block)).toBe(once);
  });
});

describe("cli", () => {
  test("renders from saved raw data without the network", () => {
    const dir = mkdtempSync(join(tmpdir(), "gitsona-"));
    const raw = join(dir, "raw.json");
    writeFileSync(raw, JSON.stringify(fixture()));
    const out = join(dir, "out");
    const r = spawnSync("bun", ["src/cli.ts", "--from-raw", raw, "--out", out, "--preview", "--action", "-q"], {
      encoding: "utf8",
      env: { ...process.env, GITHUB_TOKEN: "" },
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(readFileSync(join(out, "README.md"), "utf8")).toContain(START);
    expect(readdirSync(join(out, "gitsona")).sort()).toEqual(["hero-dark.svg", "hero-light.svg"]);
    expect(existsSync(join(out, "gitsona-preview.html"))).toBe(true);
    expect(existsSync(join(out, ".github/workflows/gitsona.yml"))).toBe(true);
  });

  test("--sections all draws every panel and --bio repeats the bio", () => {
    const dir = mkdtempSync(join(tmpdir(), "gitsona-all-"));
    const raw = join(dir, "raw.json");
    writeFileSync(raw, JSON.stringify(fixture()));
    const out = join(dir, "out");
    const r = spawnSync("bun", ["src/cli.ts", "--from-raw", raw, "--out", out, "--sections", "all", "--bio", "-q"], {
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    expect(readdirSync(join(out, "gitsona")).length).toBeGreaterThan(10);
    expect(readFileSync(join(out, "README.md"), "utf8")).toMatch(/alt="[^"]*with \*care\*/);
  });

  test("removes images an earlier run drew and this one does not", () => {
    const dir = mkdtempSync(join(tmpdir(), "gitsona-prune-"));
    const raw = join(dir, "raw.json");
    writeFileSync(raw, JSON.stringify(fixture()));
    mkdirSync(join(dir, "out", "gitsona"), { recursive: true });
    writeFileSync(join(dir, "out", "gitsona", "project-gone-dark.svg"), "<svg/>");
    writeFileSync(join(dir, "out", "gitsona", "my-photo.png"), "keep");
    writeFileSync(join(dir, "out", "gitsona", "logo-dark.svg"), "<svg/>");
    const r = spawnSync("bun", ["src/cli.ts", "--from-raw", raw, "--out", join(dir, "out"), "-q"], {
      encoding: "utf8",
    });
    expect(r.status).toBe(0);
    const files = readdirSync(join(dir, "out", "gitsona"));
    expect(files).not.toContain("project-gone-dark.svg");
    expect(files).toContain("my-photo.png");
    expect(files).toContain("logo-dark.svg");
    expect(files).toContain("hero-dark.svg");
  });

  test("rejects an unknown typeface preset", () => {
    const r = spawnSync("bun", ["src/cli.ts", "--font", "comic", "--from-raw", "x"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Unknown --font comic");
  });

  test("rejects a display font it cannot use before calling GitHub", () => {
    const dir = mkdtempSync(join(tmpdir(), "gitsona-font-"));
    const woff = join(dir, "x.woff2");
    writeFileSync(woff, "wOF2rest-of-file");
    for (const [arg, msg] of [
      [dir, "is not a file"],
      [woff, "is a web font"],
      [join(dir, "missing.ttf"), "cannot be read"],
      ["README.md", "is not a TrueType or OpenType font"],
    ] as const) {
      const r = spawnSync("bun", ["src/cli.ts", "--display-font", arg, "--from-raw", "x"], { encoding: "utf8" });
      expect(r.status, arg).toBe(2);
      expect(r.stderr, arg).toContain(msg);
    }
  });

  test("the workflow redraws with the same look as the run that wrote it", () => {
    const dir = mkdtempSync(join(tmpdir(), "gitsona-keep-"));
    const raw = join(dir, "raw.json");
    writeFileSync(raw, JSON.stringify(fixture()));
    const args = ["--sections", "hero,rhythm", "--font", "retro", "--accent", "#ff0066", "--bio", "--no-motion"];
    const r = spawnSync(
      "bun",
      ["src/cli.ts", "--from-raw", raw, "--out", join(dir, "out"), "--action", "-q", ...args],
      {
        encoding: "utf8",
      },
    );
    expect(r.status).toBe(0);
    const wf = Bun.YAML.parse(readFileSync(join(dir, "out/.github/workflows/gitsona.yml"), "utf8")) as {
      jobs: { refresh: { steps: { run?: string }[] } };
    };
    const run = wf.jobs.refresh.steps.find((s) => s.run?.includes("npx"))!.run!;
    // Parsed as YAML, so a "#" that YAML took for a comment would be missing here.
    expect(run).toContain('--sections hero,rhythm --font retro --accent "#ff0066" --bio --no-motion');
  });

  test("--schedule picks the workflow cadence and rejects anything else", () => {
    const dir = mkdtempSync(join(tmpdir(), "gitsona-sched-"));
    const raw = join(dir, "raw.json");
    writeFileSync(raw, JSON.stringify(fixture()));
    const run = (...args: string[]) =>
      spawnSync("bun", ["src/cli.ts", "--from-raw", raw, "--out", join(dir, "out"), "--action", "-q", ...args], {
        encoding: "utf8",
      });
    expect(run().status).toBe(0);
    expect(readFileSync(join(dir, "out/.github/workflows/gitsona.yml"), "utf8")).toContain('cron: "23 3 * * *"');
    expect(run("--schedule", "weekly").status).toBe(0);
    expect(readFileSync(join(dir, "out/.github/workflows/gitsona.yml"), "utf8")).toContain('cron: "23 3 * * 1"');
    const bad = run("--schedule", "hourly");
    expect(bad.status).not.toBe(0);
    expect(bad.stderr).toContain("--schedule takes daily or weekly");
  });

  test("rejects unknown sections with a usage error", () => {
    const r = spawnSync("bun", ["src/cli.ts", "--sections", "hero,nope", "--from-raw", "x"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Unknown section: nope");
  });
});

describe("preview markdown", () => {
  test("a quote in a link URL cannot break out of the href", () => {
    const html = miniMarkdown('[title](https://x.test/a"onmouseover="alert(1))');
    expect(html).toContain('href="https://x.test/a&quot;onmouseover=&quot;alert(1"');
    expect(html).not.toMatch(/href="[^"]*" onmouseover=/);
    expect(html).not.toContain('"onmouseover="');
  });

  test("escaped asterisks in a title stay literal, real bold renders", () => {
    const html = miniMarkdown("**Lately** [a \\*\\*b\\*\\*](https://x.test)");
    expect(html).toContain("<strong>Lately</strong>");
    expect(html).toContain("a **b**</a>");
  });
});

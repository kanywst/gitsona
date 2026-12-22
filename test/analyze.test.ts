import { describe, expect, test } from "bun:test";
import { analyze, buildHeadline, isRetired, languageShares, localTime } from "../src/analyze.ts";
import { fixture } from "./fixture.ts";

describe("analyze", () => {
  const p = analyze(fixture());

  test("leaves the profile repository and retired repos out of the picture", () => {
    expect(p.landmarks.map((r) => r.name)).not.toContain("ada");
    expect(p.landmarks.map((r) => r.name)).not.toContain("old-tool");
  });

  test("leaves pinned repositories to GitHub's own Pinned section", () => {
    const raw = fixture();
    raw.pinned = [raw.repos[0]!];
    const names = analyze(raw).landmarks.map((r) => r.name);
    expect(names).not.toContain("authz-engine");
    expect(names).toContain("oidc-kit");
  });

  test("ranks specific domains ahead of generic ones", () => {
    expect(p.domains[0]?.id).toBe("authorization");
    expect(p.headline.toLowerCase()).toContain("authorization");
    expect(p.headline.toLowerCase()).not.toContain("developer tools");
  });

  test("counts upstream work only in projects the person does not own or belong to", () => {
    expect(p.upstream.merged).toBe(4);
    expect(p.upstream.open).toBe(1);
    expect(p.upstream.projects.map((x) => x.repo)).toEqual(["dexidp/dex", "spiffe/spire"]);
    expect(p.upstream.orgsRun).toEqual([{ org: "ada-labs", merged: 1 }]);
    expect(p.summary).toContain("dex and spire");
  });

  test("reads commit hours in the author's own time zone", () => {
    expect(p.rhythm.samples).toBe(45);
    expect(p.rhythm.peakHour).toBe(23);
    expect(p.rhythm.chronotype).toBe("Night owl");
    expect(p.rhythm.window[0]).toBeGreaterThanOrEqual(20);
  });

  test("keeps every trait on its 0..1 scale with evidence", () => {
    expect(p.traits).toHaveLength(4);
    for (const t of p.traits) {
      expect(t.value).toBeGreaterThanOrEqual(0);
      expect(t.value).toBeLessThanOrEqual(1);
      expect(t.evidence.length).toBeGreaterThan(10);
    }
  });

  test("computes the last year window and streaks from the calendar", () => {
    expect(p.lastYear.days).toHaveLength(365);
    expect(p.lastYear.longestStreak).toBe(6);
    expect(p.lastYear.peak.count).toBe(9);
    expect(p.lastYear.activeDays).toBeLessThan(365);
  });

  test("accent follows the top language", () => {
    expect(p.accent).toBe("#00ADD8");
  });

  test("lists recent work by the person's own commits, not by the last push", () => {
    const raw = fixture();
    // A release bot pushed a formula today; the person wrote no commit there.
    raw.repos.push({
      ...raw.repos[2]!,
      name: "homebrew-tap",
      nameWithOwner: "ada/homebrew-tap",
      pushedAt: raw.fetchedAt,
    });
    raw.recentCommits = [
      { repo: "ada/cli-thing", commits: 9 },
      { repo: "ada/authz-engine", commits: 4 },
    ];
    expect(analyze(raw).recent.map((r) => r.label)).toEqual(["cli-thing", "authz-engine"]);
  });

  test("lists public work in the person's organizations by owner/name, and nothing else outside their own", () => {
    const raw = fixture();
    raw.user.orgs = ["acme"];
    const pub = { url: "https://github.com/acme/gateway", isPrivate: false, isFork: false, isArchived: false };
    raw.recentCommits = [
      { repo: "acme/gateway", commits: 20, ...pub },
      { repo: "acme/internal", commits: 30, ...pub, isPrivate: true },
      { repo: "acme/old", commits: 25, ...pub, isArchived: true },
      { repo: "acme/.github", commits: 15, ...pub },
      // Someone else's project: upstream work belongs to the Merged row, not to Lately.
      { repo: "other/upstream", commits: 40, ...pub },
      // Saved before repository state was collected: unknown visibility stays out.
      { repo: "acme/unknown", commits: 18 },
      { repo: "ada/authz-engine", commits: 12 },
    ];
    const recent = analyze(raw).recent;
    expect(recent.map((r) => r.label)).toEqual(["acme/gateway", "authz-engine"]);
    expect(recent[0]!.url).toBe("https://github.com/acme/gateway");
  });

  test("falls back to the last push for raw data saved without recent commits", () => {
    const raw = fixture();
    delete raw.recentCommits;
    raw.repos[1] = { ...raw.repos[1]!, pushedAt: "2026-11-10T00:00:00Z" };
    raw.repos[2] = { ...raw.repos[2]!, pushedAt: "2026-09-01T00:00:00Z" };
    expect(analyze(raw).recent.map((r) => r.label)).toEqual(["oidc-kit", "authz-engine"]);
  });
});

describe("privacy", () => {
  test("private repositories shape the numbers but never appear by name", () => {
    const raw = fixture();
    raw.repos.push({
      ...raw.repos[0]!,
      name: "secret-plan",
      nameWithOwner: "ada/secret-plan",
      description: "Do not show this",
      isPrivate: true,
      stars: 999,
    });
    raw.recentCommits!.push({ repo: "ada/secret-plan", commits: 99 });
    const p = analyze(raw);
    const text = JSON.stringify({ l: p.landmarks, r: p.recent, h: p.headline, s: p.summary, u: p.upstream });
    expect(text).not.toContain("secret-plan");
    expect(text).not.toContain("Do not show this");
    expect(p.totals.repos).toBe(5);
  });
});

describe("helpers", () => {
  test("localTime keeps the wall clock from the ISO offset", () => {
    expect(localTime("2026-11-16T00:55:35.000+09:00")).toEqual({ weekday: 0, hour: 0 });
    expect(localTime("2026-11-15T23:59:00-08:00")).toEqual({ weekday: 6, hour: 23 });
    expect(localTime("nonsense")).toBeNull();
  });

  test("isRetired spots archived and pointer repositories", () => {
    const base = fixture().repos[0]!;
    expect(isRetired({ ...base, isArchived: true })).toBe(true);
    expect(isRetired({ ...base, description: "Moved to other/repo" })).toBe(true);
    expect(isRetired({ ...base, description: "[Merged into x] y" })).toBe(true);
    expect(isRetired(base)).toBe(false);
  });

  test("languageShares sums to one", () => {
    const shares = languageShares(fixture().repos);
    expect(shares.reduce((s, l) => s + l.share, 0)).toBeCloseTo(1, 6);
    expect(shares[0]?.name).toBe("Go");
  });

  test("buildHeadline falls back when there is nothing to say", () => {
    expect(buildHeadline([])).toBe("Software on GitHub");
  });
});

describe("badges", () => {
  test("each label comes with the number behind it", () => {
    const p = analyze(fixture());
    expect(p.badges.map((b) => b.id)).toEqual(["upstream", "cadence", "rhythm", "breadth"]);
    for (const b of p.badges) expect(b.fact).toMatch(/\d/);
  });

  test("an own-repos label is backed by own repositories, not upstream PRs", () => {
    const p = analyze(fixture());
    const b = p.badges.find((x) => x.id === "upstream")!;
    if (b.label === "Own repos") expect(b.fact).toMatch(/public non-fork repositor(y|ies)$/);
    else expect(b.fact).toMatch(/PRs merged/);
    const raw = fixture();
    raw.prs = [];
    const own = analyze(raw).badges.find((x) => x.id === "upstream")!;
    expect(own.label).toBe("Own repos");
    expect(own.fact).toMatch(/public non-fork repositor(y|ies)$/);
    // Under --private the repo list holds private repos too; the number says "public", so it counts public ones only.
    const withPrivate = fixture();
    withPrivate.prs = [];
    const before = Number(
      analyze(withPrivate)
        .badges.find((x) => x.id === "upstream")!
        .fact.split(" ")[0],
    );
    withPrivate.repos.push({
      ...withPrivate.repos[0]!,
      name: "secret-thing",
      isPrivate: true,
      isFork: false,
      isArchived: false,
    });
    const after = Number(
      analyze(withPrivate)
        .badges.find((x) => x.id === "upstream")!
        .fact.split(" ")[0],
    );
    expect(after).toBe(before);
  });

  test("the cadence label follows the active-day count it prints, so they never disagree", () => {
    const label = (active: number) => {
      const raw = fixture();
      const days = raw.years.flatMap((y) => y.days).sort((x, y) => x.date.localeCompare(y.date));
      // Spread the active days evenly (about `active` a year), so the weeks look steady even when few days are active.
      days.forEach((d, i) => {
        d.count = Math.floor((i * active) / 365) !== Math.floor(((i + 1) * active) / 365) ? 3 : 0;
      });
      return analyze(raw).badges.find((b) => b.id === "cadence")!;
    };
    expect(label(60).label).toBe("In bursts");
    expect(label(105).label).toBe("Regularly");
    expect(label(150).label).toBe("Regularly");
    expect(label(200).label).toBe("Most days");
    expect(label(310).label).toBe("Most days");
    expect(label(340).label).toBe("Nearly daily");
    expect(label(365).label).toBe("Every day");
    expect(label(105).fact).toMatch(/^10\d of 36\d days active$/);
  });

  test("the upstream label follows the merged-PR count it prints", () => {
    const at = (n: number) => {
      const raw = fixture();
      const base = raw.prs[0]!;
      raw.prs = Array.from({ length: n }, (_, i) => ({ ...base, url: `${base.url}-${i}`, number: i + 1 }));
      return analyze(raw).badges.find((b) => b.id === "upstream")!;
    };
    expect(at(9).label).toBe("Own repos");
    const ten = at(10);
    expect(ten.label).toBe("Upstream");
    expect(ten.fact).toMatch(/^10 PRs merged/);
  });

  test("the breadth label follows the language numbers it prints", () => {
    const label = (shares: number[]) => {
      const raw = fixture();
      // One repo per language, sized by share, so languageShares reproduces the split.
      raw.repos = shares.map((share, i) => ({
        ...raw.repos[0]!,
        name: `repo-${i}`,
        languages: [{ name: `L${i}`, color: "#000000", size: Math.round(share * 100000) }],
      }));
      return analyze(raw).badges.find((b) => b.id === "breadth")!;
    };
    const spec = label([0.7, 0.2, 0.1]);
    expect(spec.label).toBe("Specialist");
    expect(spec.fact).toBe("L0 is 70% of the code");
    expect(label([0.5, 0.4, 0.1]).label).toBe("Focused");
    const gen = label([0.25, 0.25, 0.2, 0.15, 0.15]);
    expect(gen.label).toBe("Generalist");
    expect(gen.fact).toBe("4 languages cover 80% of the code");
  });

  test("a chronotype needs a clear lean and enough commits; otherwise the badge says Any hour", () => {
    // The fixture leans hard: 45 commits, 89% of them late at night.
    expect(analyze(fixture()).badges.find((b) => b.id === "rhythm")!.label).toBe("Night owl");
    const rhythm = (samples: number) =>
      analyze({ ...fixture(), commitTimes: fixture().commitTimes.slice(0, samples) }).badges.find(
        (b) => b.id === "rhythm",
      );
    // Too few commits to call it.
    const few = rhythm(10);
    expect(few?.label).toBe("Any hour");
    // An even spread over the day: no window clears 30%.
    const raw = fixture();
    raw.commitTimes = Array.from({ length: 240 }, (_, i) => ({
      date: `2026-03-${String(1 + (i % 28)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:15:00+00:00`,
    }));
    const even = analyze(raw);
    expect(even.rhythm.samples).toBe(240);
    expect(even.badges.find((b) => b.id === "rhythm")!.label).toBe("Any hour");
  });

  test("a capped PR search reads as a lower bound", () => {
    const raw = fixture();
    raw.prsTruncated = true;
    const b = analyze(raw).badges.find((x) => x.id === "upstream")!;
    if (b.label === "Upstream") expect(b.fact).toMatch(/^\d+\+ PRs merged in \d+\+ projects$/);
    const many = fixture();
    many.prsTruncated = true;
    const base = many.prs[0]!;
    many.prs = Array.from({ length: 20 }, (_, i) => ({ ...base, url: `${base.url}-${i}` }));
    expect(analyze(many).badges.find((x) => x.id === "upstream")!.fact).toMatch(/^20\+ PRs merged in 1\+ projects$/);
  });

  test("Every day forgives only today being quiet, not a gap earlier in the year", () => {
    const at = (gap: "none" | "today" | "march") => {
      const raw = fixture();
      const days = raw.years.flatMap((y) => y.days).sort((x, y) => x.date.localeCompare(y.date));
      for (const d of days) d.count = 2;
      if (gap === "today") days.at(-1)!.count = 0;
      if (gap === "march") days.find((d) => d.date.endsWith("-03-15"))!.count = 0;
      return analyze(raw).badges.find((b) => b.id === "cadence")!.label;
    };
    expect(at("none")).toBe("Every day");
    expect(at("today")).toBe("Every day");
    expect(at("march")).toBe("Nearly daily");
  });

  test("the own-repos count includes archived public repos, as its wording says", () => {
    const raw = fixture();
    raw.prs = [];
    const before = Number(
      analyze(raw)
        .badges.find((x) => x.id === "upstream")!
        .fact.split(" ")[0],
    );
    raw.repos.push({ ...raw.repos[0]!, name: "old-thing", isArchived: true, isPrivate: false, isFork: false });
    expect(
      Number(
        analyze(raw)
          .badges.find((x) => x.id === "upstream")!
          .fact.split(" ")[0],
      ),
    ).toBe(before + 1);
  });
});

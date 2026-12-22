import type { Profile } from "./analyze.ts";
import { type Section, slug } from "./render/index.ts";

export const START = "<!-- gitsona:start -->";
export const END = "<!-- gitsona:end -->";

/** Attribute-safe, and safe inside Markdown link text: brackets would end the link early. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\[/g, "&#91;")
    .replace(/\]/g, "&#93;");
}

/** Only github.com links go into the README; anything else would be a link we didn't mean to write. */
function ghUrl(u: string): string | null {
  return /^https:\/\/github\.com\/[^\s()]+$/.test(u) ? u : null;
}

function picture(dir: string, base: string, alt: string, width?: string): string {
  const w = width ? ` width="${width}"` : ` width="100%"`;
  return [
    `<picture>`,
    `  <source media="(prefers-color-scheme: dark)" srcset="${dir}/${base}-dark.svg">`,
    `  <img alt="${esc(alt)}" src="${dir}/${base}-light.svg"${w}>`,
    `</picture>`,
  ].join("\n");
}

export interface ReadmeOptions {
  sections: Section[];
  /** Assets directory relative to the README, without a trailing slash. */
  dir: string;
  /** The bio the hero draws (--bio), repeated in its alt text. */
  bio?: string | null;
}

/**
 * The generated block, markers included. Only pictures: every word the profile says is drawn in the
 * images, and the alt text carries it for screen readers.
 */
export function readmeBlock(p: Profile, opts: ReadmeOptions): string {
  const { dir, sections } = opts;
  const out: string[] = [START, ""];
  const has = (s: Section) => sections.includes(s);

  if (has("hero")) out.push(picture(dir, "hero", heroAlt(p, opts.bio ?? null)), "");
  if (has("traits")) out.push(picture(dir, "traits", workingStyleAlt(p)), "");
  if (has("rhythm")) out.push(picture(dir, "rhythm", `${p.rhythm.chronotype}. ${p.rhythm.sentence}`), "");
  if (has("projects") && p.landmarks.length) {
    out.push(
      p.landmarks
        .filter((r) => ghUrl(r.url))
        .map(
          (r) =>
            // A Markdown link around a one-line <picture> keeps the card clickable without <a>.
            `[${picture(dir, `project-${slug(r.name)}`, `${r.name}: ${r.description ?? ""}`, "49%").replace(/\n\s*/g, "")}](${r.url})`,
        )
        .join("\n"),
      "",
    );
  }
  if (has("strata")) {
    const top = p.languages
      .slice(0, 5)
      .map((l) => `${l.name} ${Math.round(l.share * 100)}%`)
      .join(", ");
    out.push(picture(dir, "strata", `Languages by share of code: ${top}.`), "");
  }
  if (has("upstream")) out.push(picture(dir, "upstream", upstreamAlt(p)), "");

  out.push(END);
  return out.join("\n");
}

function heroAlt(p: Profile, bio: string | null): string {
  const parts = [`${p.displayName} (@${p.login})`, p.headline];
  if (bio) parts.push(bio.replace(/\s+/g, " ").trim());
  parts.push(...p.badges.map((b) => `${b.label}: ${b.fact}`));
  const lately = p.recent.slice(0, 3).map((r) => r.label);
  if (lately.length) parts.push(`Lately: ${lately.join(", ")}`);
  const last = p.upstream.recentMerged[0];
  if (last) parts.push(`Last merged upstream: ${last.title} in ${last.repo}`);
  // A bio or title that already ends in a stop would otherwise read "..".
  return `${parts.map((x) => x.replace(/[.\s]+$/, "")).join(". ")}.`;
}

function workingStyleAlt(p: Profile): string {
  return p.traits
    .map((t) => `${t.value >= 0.5 ? t.right : t.left} (${t.left} to ${t.right}): ${t.evidence}`)
    .join(". ");
}

function upstreamAlt(p: Profile): string {
  const top = p.upstream.projects
    .slice(0, 5)
    .map((x) => `${x.repo} (${x.merged})`)
    .join(", ");
  const recent = p.upstream.recentMerged
    .slice(0, 5)
    .map((pr) => `${pr.title} in ${pr.repo}`)
    .join("; ");
  return `${p.upstream.merged} pull requests merged in projects owned by others. Most in ${top}.${recent ? ` Recently merged: ${recent}.` : ""}`;
}

/**
 * Puts the block into an existing README. Hand-written text outside the markers is kept; a README
 * without markers keeps its content below the new block unless `replace` is set.
 */
export function mergeReadme(existing: string | null, block: string, replace = false): string {
  if (!existing || replace) return `${block}\n`;
  const s = existing.indexOf(START);
  const e = existing.indexOf(END);
  if (s >= 0 && e > s) return existing.slice(0, s) + block + existing.slice(e + END.length);
  return `${block}\n\n${existing.replace(/^\s+/, "")}`;
}

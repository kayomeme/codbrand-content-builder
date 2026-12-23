#!/usr/bin/env node
/**
 * validate_pattern.mjs — deterministic validator for generated block markup.
 *
 * This is the HEURISTIC half of the gate: the conventions WordPress cannot know about. The other
 * half is WordPress's own check of every block — on the destination store's check page, or locally
 * with `validate_pattern_wp.cjs`, whichever can run (SKILL.md step 5 (c)). Neither supersedes the
 * other: markup is publishable only when this script AND that check are green. The reference
 * publisher runs both scripts itself — see references/headless-validation.md.
 *
 * Verifies:
 *   - Every <!-- wp:X --> has a matching <!-- /wp:X --> (self-closing /--> ok)
 *   - Block-comment attribute JSON parses as valid JSON
 *   - The outermost (root) block carries the `cod-brand` namespace className
 *   - every class in a core block's JSON "className" is also on its first element (WordPress drops it otherwise)
 *   - wp:button blocks have "url" in JSON and href= in their HTML segment, and a button with an
 *     explicit style.typography.fontSize also carries has-custom-font-size
 *   - wp:separator <hr> carries has-alpha-channel-opacity
 *   - a named fragment link (href="#x") has a matching id/anchor in the same markup
 *   - wp:cover with dimRatio 50 (default) must NOT emit has-background-dim-50;
 *     non-default ratios must emit the matching suffix class
 *   - no key appears twice inside one object of a block-comment JSON (JSON.parse keeps the last)
 *   - no older block form WordPress rewrites on save: a numeric wp:button "width", a wp:cover dim
 *     <span> ahead of its background media, a wp:cover <img> alt that the JSON "alt" does not match
 *   - no HTML outside any block (WordPress silently makes it a Classic block)
 *   - nothing hand-styled inside a wp:html (a Custom HTML block has no settings, so the merchant can
 *     change nothing in it from the block editor), no <table> there (wp:table instead), and an icon svg there
 *     sized in em and coloured with currentColor (warnings)
 *   - every <img> has an alt attribute; empty alts and an alt in another script than the page's text (warnings)
 *   - a card with one destination (its button) links its image and its title there too; a linked image has an alt;
 *     a heading that is a link sets its link colour (warning)
 *   - no min height in % on a block inside nested wp:columns — the pairs never share a height (warning)
 *   - no <style> and no <script> element anywhere in the content
 *   - rows that draw their own divider sit in a container whose Block spacing is set on purpose (warning)
 *   - every attribute has the type the destination declares, given its block types (--block-types); without
 *     them, a quoted number in a cl/ attribute named …Id or …PerPage (warning)
 *   - headings descend one level at a time (warning); with --target, the content's h1 count fits where it lands
 *   - body text estimated over 80 characters per line (warning; the estimate shared with audit_design.mjs)
 *   - a wp:details padded vertically, which leaves most of its row unclickable (warning)
 *   - no blockGap WordPress drops: a value holding "(" (clamp(), calc(), var()), \ & = } or /*, per side and per
 *     device — the blocks would fall back to the default gap
 *   - every space on the 4px scale: padding, margin, blockGap and a spacer's height, per side and per device, in px,
 *     rem or both ends of a clamp(); a clamp() in a space; a Spacing design's variable, which no storefront defines
 *     (warnings — the spacing laws' L6)
 *   - one gap per container: no child margin, zeroed top margin or spacer making a second gap inside a container that
 *     sets one, or, with --block-gap=supported, inside any layout container (warnings — the spacing laws' L7)
 *   - a cover photo on phones: a cover with an attachment id whose phone crop is taller than its file allows, so the
 *     file WordPress's srcset picks is enlarged (with --cover-sizes=drawn, only the covers the store leaves to
 *     WordPress); an "@mobile" / "@tablet" aspect ratio on a cover with a min height (warnings)
 *   - a row of 3+ boxes in an auto-fit grid in a narrow column — --placement=product, --target=products or inside a
 *     wp:column — which breaks with a box alone (warning)
 *   - a custom block's root whose top / bottom space changes per device, adding to the space its placement draws —
 *     off the steps at 768–782px (warning; --target=custom_blocks or --placement)
 *
 * TWO MODES:
 *   node validate_pattern.mjs path/to/markup.html   validate ONE file — what an agent just made
 *   node validate_pattern.mjs                       validate the teaching corpus in ../examples/
 *   … --block-types=<store-types.json>              also check every attribute's type against the store's own
 *                                                   block registry (SKILL.md → "Embedding a plugin (cl/…) block")
 *   … --block-gap=supported                         once you have DETECTED that the destination renders blockGap
 *                                                   (references/snippets.md → "Detect it"): no "confirm it" warning
 *   … --target=pages|pages-with-title|products|custom_blocks
 *                                                   where the content lands (SKILL.md step 2): decides how many h1s
 *                                                   it may hold — one on a page, none under a product
 *   … --placement=product|cart|checkout|thankyou|category|footer
 *                                                   for a custom block, the surface it is placed on: on a product
 *                                                   page a row of boxes sits in a narrow column
 *   … --cover-sizes=drawn                           once the store's api docs say it writes a cover's sizes from its
 *                                                   drawn width (media_upload): no soft-photo warning on the covers
 *                                                   it sizes (references/responsive.md → "A cover photo on phones")
 *
 * The corpus mode exists to keep the examples honest: they are what the next agent learns from, so
 * an example that would not itself pass the gate teaches a defect. It is NOT a publish step —
 * examples are read-only teaching material and are never published anywhere.
 *
 * Outputs a JSON report. Exit 0 when clean, 1 on any error.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// A static import of a module that imports this one back: safe because neither runs the other's code while
// loading — only these functions and constants are read, later, inside checkLineLength.
import { collect as collectDesign, GLYPH_EM, LINE_LENGTH_MAX } from "./audit_design.mjs";

// The teaching corpus lives INSIDE the skill so it ships with it — it is examples an agent learns
// from, not a publishing queue. Resolved relative to this script, not to cwd, so the validator works
// from anywhere.
const EXAMPLES_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "examples");
const CONTENT_FILE = "content.html";

// Our own taxonomy — what we actually build. NOT WordPress's 20 pattern categories: those existed
// only to make a pattern's `Categories:` header valid, and we no longer emit one.
const CATEGORIES = new Set([
  "full-page", "hero", "grid", "listing", "header", "footer",
]);

function readFileSafe(p) {
  try { return fs.readFileSync(p, "utf8"); } catch { return null; }
}

function existsFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

function existsDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/**
 * Tokenize WP block-comment markers. Returns array of:
 *   { kind: "open"|"close"|"self", name, position, attrsRaw, attrs, attrsError }
 * attrsRaw is the raw JSON text ("" when none); attrs is the parsed object or
 * null; attrsError is a message when the JSON failed to parse.
 */
// Exported so audit_design.mjs shares ONE block parser — two parsers would drift.
export function findBlockMarkers(text) {
  const markers = [];
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf("<!--", i);
    if (start === -1) break;
    const end = text.indexOf("-->", start + 4);
    if (end === -1) break;
    const inner = text.slice(start + 4, end).trim();

    if (inner.startsWith("/wp:")) {
      const name = inner.slice(4).split(/\s/)[0];
      markers.push({ kind: "close", name, position: start, attrsRaw: "", attrs: null, attrsError: null });
    } else if (inner.startsWith("wp:")) {
      const isSelf = inner.endsWith("/");
      const stripped = isSelf ? inner.slice(0, -1).trim() : inner;
      const name = stripped.slice(3).split(/[\s{]/)[0];

      // Extract attribute JSON: everything from the first "{" to the end.
      let attrsRaw = "";
      let attrs = null;
      let attrsError = null;
      const braceIdx = stripped.indexOf("{");
      if (braceIdx !== -1) {
        attrsRaw = stripped.slice(braceIdx).trim();
        try {
          attrs = JSON.parse(attrsRaw);
        } catch (e) {
          attrsError = `wp:${name} at offset ${start}: attribute JSON does not parse (${e.message})`;
        }
      }
      markers.push({ kind: isSelf ? "self" : "open", name, position: start, attrsRaw, attrs, attrsError });
    }
    i = end + 3;
  }
  return markers;
}

function validateBalance(markers) {
  const stack = [];
  for (const m of markers) {
    if (m.kind === "open") {
      stack.push(m);
    } else if (m.kind === "close") {
      if (stack.length === 0) {
        return { ok: false, error: `unexpected closing /wp:${m.name} at offset ${m.position}` };
      }
      const top = stack.pop();
      if (top.name !== m.name) {
        return { ok: false, error: `mismatched: opened wp:${top.name} (offset ${top.position}) but closed /wp:${m.name} (offset ${m.position})` };
      }
    }
  }
  if (stack.length > 0) {
    return { ok: false, error: `unclosed: ${stack.map((s) => `wp:${s.name}@${s.position}`).join(", ")}` };
  }
  return { ok: true };
}

/**
 * Pair each "open" marker with its matching "close" so per-block segment
 * checks can inspect the HTML between them. Returns array of
 * { open, close } (close === null for self-closing).
 * Assumes balance has already been validated.
 */
function pairBlocks(markers) {
  const pairs = [];
  const stack = [];
  for (const m of markers) {
    if (m.kind === "open") {
      stack.push(m);
    } else if (m.kind === "self") {
      pairs.push({ open: m, close: null });
    } else if (m.kind === "close") {
      const top = stack.pop();
      if (top && top.name === m.name) pairs.push({ open: top, close: m });
    }
  }
  return pairs;
}

/**
 * Per-block serialization checks driven by the gotchas that have actually
 * broken patterns in this project. `text` is the full file content;
 * segment = text between the open marker and its close (or the next marker
 * for self-closing blocks — those have no HTML body to check).
 */
function checkBlockSerialization(text, markers) {
  const issues = [];
  const pairs = pairBlocks(markers);

  for (const { open, close } of pairs) {
    if (!close) continue; // self-closing (dynamic) blocks have no HTML to check
    const segment = text.slice(open.position, close.position);

    if (open.name === "button") {
      const attrs = open.attrs ?? {};
      if (!attrs.url) {
        issues.push(`wp:button at offset ${open.position}: missing "url" in JSON (mandatory — the button's real destination: a page, a product, or an "#anchor" on this page. A label that goes nowhere is not a button: draw it as a group with a paragraph)`);
      }
      if (!/\shref=/.test(segment)) {
        issues.push(`wp:button at offset ${open.position}: rendered <a> has no href attribute`);
      }
      // Verified against WP's own getSaveContent(): a LITERAL font size on a button
      // adds has-custom-font-size to the <a>. Shipped missing from snippets.md #8
      // until 23-08-2026, because no pattern had ever set a button font size.
      if (attrs.style?.typography?.fontSize && !/class="[^"]*has-custom-font-size/.test(segment)) {
        issues.push(`wp:button at offset ${open.position}: style.typography.fontSize requires class "has-custom-font-size" on the <a> (WordPress writes: has-text-color has-background has-custom-font-size wp-element-button)`);
      }
      // A numeric `width` is how an OLDER core/button saved. WordPress 7.1's button has no `width`
      // attribute: parse() migrates it to style.dimensions.width and the next save rewrites the markup.
      // Found 15-09-2026 on two corpus buttons and snippets.md #8.
      if (typeof attrs.width === "number") {
        issues.push(`wp:button at offset ${open.position}: "width":${attrs.width} is the older form of a button width — WordPress accepts it only as an older version of the block and rewrites it on the next save. Write "style":{"dimensions":{"width":"${attrs.width}%"}} and drop has-custom-width / wp-block-button__width-* from the wrapper (references/snippets.md §8)`);
      }
    }

    if (open.name === "separator") {
      if (!segment.includes("has-alpha-channel-opacity")) {
        issues.push(`wp:separator at offset ${open.position}: <hr> missing required class has-alpha-channel-opacity`);
      }
    }

    if (open.name === "image") {
      const attrs = open.attrs ?? {};
      // Strip <?php ... ?> first: the "?>" inside PHP echoes (src/alt) would
      // otherwise truncate the tag match before the style attribute.
      const cleaned = segment.replace(/<\?php[\s\S]*?\?>/g, "PHP");
      const figureTag = (cleaned.match(/<figure[^>]*>/) ?? [""])[0];
      const imgTag = (cleaned.match(/<img[^>]*>/) ?? [""])[0];
      const figStyleMatch = figureTag.match(/\sstyle="([^"]*)"/);
      if (figStyleMatch) {
        // Only style.spacing.margin legitimately serializes onto the <figure>;
        // border/width/height/object-fit ALL belong on the <img>.
        const nonMargin = figStyleMatch[1]
          .split(";").map((s) => s.trim()).filter(Boolean)
          .filter((p) => !/^margin-/.test(p));
        if (nonMargin.length) {
          issues.push(`wp:image at offset ${open.position}: <figure> inline style may only contain margin-* (got: ${nonMargin.join(", ")}) — border/width/height/object-fit serialize onto the <img>`);
        }
      }
      if (attrs.style && attrs.style.border && !figureTag.includes("has-custom-border")) {
        issues.push(`wp:image at offset ${open.position}: style.border requires class "has-custom-border" on the <figure>`);
      }
      // Verified against WP's own getSaveContent(): border.color puts a SECOND,
      // different class on the <img> itself. Missing it shipped a parser error.
      if (attrs.style && attrs.style.border && attrs.style.border.color && !/class="[^"]*has-border-color/.test(imgTag)) {
        issues.push(`wp:image at offset ${open.position}: style.border.color requires class "has-border-color" on the <img> (distinct from the figure's "has-custom-border" — both are required)`);
      }
      if (/object-fit:/.test(imgTag) && !attrs.scale) {
        issues.push(`wp:image at offset ${open.position}: object-fit in img style requires "scale" in JSON`);
      }
      if (attrs.scale && !imgTag.includes(`object-fit:${attrs.scale}`)) {
        issues.push(`wp:image at offset ${open.position}: "scale":"${attrs.scale}" requires object-fit:${attrs.scale} in the img style`);
      }
      if (/border-style:/.test(imgTag) && !(attrs.style && attrs.style.border && attrs.style.border.style)) {
        issues.push(`wp:image at offset ${open.position}: border-style in img style has no style.border.style in JSON — omit both (WP injects border-style via global CSS when border-width is set)`);
      }
    }

    if (open.name === "cover") {
      const attrs = open.attrs ?? {};
      const ratio = attrs.dimRatio;
      const suffixMatch = segment.match(/has-background-dim-(\d+)/);
      if (ratio === undefined || ratio === 50 || ratio === 0) {
        if (suffixMatch) {
          issues.push(`wp:cover at offset ${open.position}: dimRatio ${ratio ?? "default"} must NOT emit has-background-dim-${suffixMatch[1]} (only has-background-dim)`);
        }
      } else {
        if (!segment.includes(`has-background-dim-${ratio}`)) {
          issues.push(`wp:cover at offset ${open.position}: dimRatio ${ratio} requires class has-background-dim-${ratio}`);
        }
      }
      if (attrs.style && attrs.style.shadow !== undefined) {
        issues.push(`wp:cover at offset ${open.position}: style.shadow is not supported on wp:cover (parser error) — wrap in a wp:group instead`);
      }
      // Two things changed in core/cover — both found 15-09-2026 on three corpus covers and
      // snippets.md #7. Only the cover's OWN background is inspected (everything before its inner
      // container), so a nested cover is judged by its own block, never by its parent's.
      const innerAt = segment.indexOf("wp-block-cover__inner-container");
      const head = innerAt === -1 ? "" : segment.slice(0, innerAt);
      const spanAt = head.indexOf("wp-block-cover__background");
      const mediaAt = head.search(/wp-block-cover__(?:image|video)-background/);
      if (spanAt !== -1 && mediaAt !== -1 && spanAt < mediaAt) {
        issues.push(`wp:cover at offset ${open.position}: the dim <span class="wp-block-cover__background"> comes before the background image/video — that is the older form of the block, which WordPress rewrites on the next save. Put the <img>/<video> first (references/snippets.md §7)`);
      }
      const bgImg = head.match(/<img\b[^>]*\bwp-block-cover__image-background\b[^>]*>/);
      if (bgImg) {
        const altAttr = bgImg[0].match(/\salt="([^"]*)"/);
        const htmlAlt = decodeHtmlAttr(altAttr ? altAttr[1] : "");
        const jsonAlt = typeof attrs.alt === "string" ? attrs.alt : "";
        if (htmlAlt !== jsonAlt) {
          issues.push(`wp:cover at offset ${open.position}: the background <img> has alt="${htmlAlt}" but the JSON "alt" is "${jsonAlt}" — the current core/cover writes alt from the JSON only, so the two must match (references/snippets.md §7)`);
        }
      }
    }
  }

  return issues;
}

/**
 * The outermost block of every pattern must carry the `cod-brand` namespace
 * marker in its className (JSON) and its rendered class list.
 */
function checkCodBrand(text, markers) {
  const issues = [];
  const root = markers.find((m) => m.kind === "open" || m.kind === "self");
  if (!root) {
    issues.push("no block markers found");
    return issues;
  }
  const className = (root.attrs && root.attrs.className) || "";
  if (!className.split(" ").filter(Boolean).includes("cod-brand")) {
    issues.push(`root block wp:${root.name}: JSON className must include "cod-brand" (namespace marker)`);
  }
  // Rendered class list: the first class="..." after the root marker must contain cod-brand.
  const afterRoot = text.slice(root.position);
  const classAttr = afterRoot.match(/class="([^"]*)"/);
  if (classAttr && !classAttr[1].split(" ").filter(Boolean).includes("cod-brand")) {
    issues.push(`root block wp:${root.name}: rendered class list missing "cod-brand" (got "${classAttr[1]}")`);
  }
  return issues;
}

/**
 * A named fragment link (`href="#commander"`) must have something to land on.
 *
 * Read from the block JSON's `"url"`, NOT from the rendered `href`. That is where the value the
 * editor round-trips actually lives; a rendered-href regex also matched escaped/templated forms and
 * missed real cases.
 *
 * A BARE `"url":"#"` is not this check's business: it goes nowhere, and checkDeadLinks reports it as a
 * dead link. (Until 16-10-2026 this comment, two messages and the button snippet offered a bare "#" for
 * a decorative button while checkDeadLinks failed it — reported from a live build.) Only a NAMED
 * fragment with no target is reported here.
 *
 * Found a real one: both CTAs of banner/hachoir-landing pointed at `#commander` while the library
 * contained no `id=` and no `"anchor"` at all — two dead buttons that passed both validators.
 */
function checkFragmentTargets(text, markers) {
  const issues = [];

  const wanted = new Map();
  for (const m of markers) {
    const url = m.attrs && typeof m.attrs.url === "string" ? m.attrs.url : "";
    if (url.length > 1 && url.startsWith("#")) {
      const frag = url.slice(1);
      wanted.set(frag, (wanted.get(frag) ?? 0) + 1);
    }
  }
  if (!wanted.size) return issues;

  // Two ways a pattern can offer a landing point: a literal id in the markup, or a block's
  // `anchor` attribute (which WP serializes INTO an id, so both are the same thing at render).
  const targets = new Set();
  for (const m of text.matchAll(/\sid="([^"]+)"/g)) {
    targets.add(m[1]);
  }
  for (const m of markers) {
    if (m.attrs && typeof m.attrs.anchor === "string" && m.attrs.anchor) {
      targets.add(m.attrs.anchor);
    }
  }

  for (const [frag, count] of wanted) {
    if (!targets.has(frag)) {
      issues.push(
        `dead fragment link: "#${frag}" (${count}×) has no target in this pattern — nothing carries id="${frag}" and no block sets "anchor":"${frag}". Point it at a real destination, or add the anchor.`
      );
    }
  }
  return issues;
}

/**
 * Check for malformed HTML attribute boundaries (e.g. stray "" or '').
 * Strips block comments (and <?php ?> blocks for .php files) before searching,
 * so JSON inside block-comment markup and PHP code aren't falsely flagged.
 */
function checkHtmlCorruption(content, isPhpFile) {
  // Replace stripped sections with a placeholder character (X) instead of "":
  // PHP blocks often live INSIDE attribute values (e.g. href="<?php echo ...; ?>")
  // — collapsing them to empty would leave src="" and trigger false positives.
  let stripped = content.replace(/<!--[\s\S]*?-->/g, "X");
  if (isPhpFile) {
    stripped = stripped.replace(/<\?php[\s\S]*?\?>/g, "X");
  }
  const issues = [];
  // Negative lookbehind for `=` — `attr=""` is a legitimate empty attribute value (e.g. alt="")
  // and must not be flagged. Only flag when "" appears in non-empty-value contexts.
  const patterns = [
    { regex: /(?<!=)""/g, label: '""' },
    { regex: /(?<!=)''/g, label: "''" },
  ];
  for (const { regex, label } of patterns) {
    let m;
    while ((m = regex.exec(stripped)) !== null) {
      const start = Math.max(0, m.index - 24);
      const end = Math.min(stripped.length, m.index + 24);
      const ctx = stripped.slice(start, end).replace(/\s+/g, " ").trim();
      issues.push(`stray ${label} (likely malformed attribute boundary) near: "...${ctx}..."`);
    }
  }
  return issues;
}

/**
 * WHITELIST of inline CSS properties that WP block supports legitimately
 * serialize into style="". Anything outside this set is almost certainly a
 * hand-rolled invention (e.g. display:flex/gap from the `layout` attribute,
 * which serializes to generated classes, NEVER inline) and will trigger
 * "Block contains unexpected or invalid content" on paste.
 *
 * Grounded in a scan of every style="" across the validated library, plus
 * the remaining properties block supports can emit (per-side borders,
 * corner radii, gradients, font-family, object-position, text-decoration).
 * If WP legitimately emits a NEW property, add it here deliberately —
 * that's the point: unknown properties fail loud instead of shipping.
 */
const INLINE_STYLE_WHITELIST = new Set([
  "background", "background-color", "color",
  "font-size", "font-weight", "font-style", "font-family",
  "line-height", "letter-spacing", "text-transform", "text-decoration",
  "border-radius",
  "border-top-left-radius", "border-top-right-radius",
  "border-bottom-left-radius", "border-bottom-right-radius",
  "border-width", "border-style", "border-color",
  "border-top-width", "border-top-style", "border-top-color",
  "border-right-width", "border-right-style", "border-right-color",
  "border-bottom-width", "border-bottom-style", "border-bottom-color",
  "border-left-width", "border-left-style", "border-left-color",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
  "margin-top", "margin-right", "margin-bottom", "margin-left",
  "min-height", "min-width", "max-width", "width", "height",
  "aspect-ratio", "object-fit", "object-position",
  "flex-basis", "box-shadow",
  // core/media-text emits this from its OWN save() (not from block supports):
  //   `grid-template-columns: <mediaWidth>% auto` / `auto <mediaWidth>%`.
  // Verified against WordPress itself via scripts/emit_block.cjs, and
  // validate_pattern_wp.cjs passes markup carrying it. Whitelisted deliberately,
  // per the guidance in this check's own failure message.
  "grid-template-columns",
]);

function checkInlineStyleWhitelist(content) {
  const issues = [];
  const re = /style="([^"]*)"/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    const bad = [];
    for (const decl of m[1].split(";")) {
      const prop = decl.split(":")[0]?.trim().toLowerCase();
      if (prop && !INLINE_STYLE_WHITELIST.has(prop)) bad.push(prop);
    }
    if (bad.length) {
      const ctx = content.slice(Math.max(0, m.index - 40), m.index).replace(/\s+/g, " ").trim();
      issues.push(
        `inline style property NOT in the serialization whitelist (${bad.join(", ")}) near "...${ctx}" — WP block supports never emit this inline (layout/flex/gap serialize to generated classes); remove it, or if WP genuinely emits it, add it to INLINE_STYLE_WHITELIST deliberately`
      );
    }
  }
  return issues;
}

/**
 * The inside of every Custom HTML (`wp:html`) block. It has no inner blocks, so its content runs to the
 * first closing delimiter. Found by the delimiters rather than by the balance walk, so it works on
 * markup that does not balance too.
 */
const HTML_BLOCK_RE = /<!--\s*wp:html(?:\s[^]*?)?-->([\s\S]*?)<!--\s*\/wp:html\s*-->/g;

function htmlBlockSegments(text) {
  const segments = [];
  for (const m of text.matchAll(HTML_BLOCK_RE)) {
    segments.push({ offset: m.index, innerStart: m.index + m[0].indexOf("-->") + 3, inner: m[1] });
  }
  return segments;
}

/**
 * The same text with the inside of every wp:html blanked out, length kept, so offsets still hold. The
 * serialization whitelist is about what WordPress's block supports write; nothing inside a wp:html is
 * written by them, so that check must not read it — checkHtmlBlockContent owns it, with the right advice.
 */
function maskHtmlBlocks(text) {
  let out = text;
  for (const s of htmlBlockSegments(text)) {
    out = out.slice(0, s.innerStart) + " ".repeat(s.inner.length) + out.slice(s.innerStart + s.inner.length);
  }
  return out;
}

/**
 * What sits inside a wp:html — the one place in block markup the merchant cannot change from the block
 * editor. `core/html` declares no settings at all (className, customClassName and customCSS are all off
 * in its block.json), so every colour, size, gap or border written in there is frozen for them. The rule
 * (owner, 30-09-2026): block settings first; CSS that no setting can express goes to a custom-code level,
 * never into the content. So:
 *   - any style="" inside a wp:html is an ERROR — the look belongs to the core blocks around it;
 *   - an icon <svg> there is sized in em and painted with currentColor, so the font size and text colour
 *     of the group around it — both editor settings — size and colour it. A fixed size or colour is a
 *     WARNING: a multi-colour brand logo legitimately keeps its colours.
 *
 * Why a check and not only prose: both halves of the rule were already written in SKILL.md, and a real
 * store still shipped four custom blocks of hand-styled wp:html rows (7-15 findings each by this
 * validator). WordPress's own check passes them — any HTML is valid inside a wp:html — and the store's
 * structural check does not look inside one either, so this validator is the only check that does. One
 * of those boxes also lost 72 of its 252px to the theme's block gap.
 */
const STYLE_ATTR_RE = /<([a-zA-Z][\w:-]*)\b[^>]*?\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const SVG_PAINT_OK = new Set(["currentcolor", "none", "transparent"]);

function checkHtmlBlockContent(text) {
  const errs = [];
  const warns = [];
  for (const seg of htmlBlockSegments(text)) {
    const where = `wp:html at offset ${seg.offset}`;

    const styled = [];
    for (const m of seg.inner.matchAll(STYLE_ATTR_RE)) {
      const props = (m[2] ?? m[3] ?? "").split(";").map((d) => d.split(":")[0].trim().toLowerCase()).filter(Boolean);
      styled.push(`${m[1].toLowerCase()}: ${props.join(", ") || "(empty)"}`);
    }
    if (styled.length) {
      errs.push(`${where}: ${styled.length} hand-written style="" (${styled.slice(0, 4).join("; ")}${styled.length > 4 ? "; …" : ""}) — a Custom HTML block has no settings, so the merchant cannot change any of this in the block editor. Build the look with core blocks and their settings around it: an icon is a bare <svg> in an Icon group (SKILL.md → "Icons", snippets.md #5), text is a paragraph, rows and dividers are groups (snippets.md #13). If no block setting can express it, hand the CSS over with its level instead (SKILL.md step 6) and hook it with the block's className.`);
    }

    // G368 (demo5, 04-12-2026): a nutrition table as a <table> in a wp:html. Measured in a product description on dev1
    // (08-12-2026): columns 0px apart, headers centred — no wp-block-table class, so none of WordPress's table CSS.
    if (/<table\b/i.test(seg.inner)) {
      errs.push(`${where}: a <table> in a Custom HTML block — it has no settings and no wp-block-table class, so none of WordPress's table CSS reaches it (measured: its columns 0px apart, its headers centred) and the merchant can change nothing. Use wp:table: a header row of "th" cells, each column's alignment, the margin above — references/block-supports.md → core/table, snippets.md #15.`);
    }

    for (const open of seg.inner.matchAll(/<svg\b[^>]*>/gi)) {
      const tag = open[0];
      const end = seg.inner.indexOf("</svg>", open.index);
      const whole = seg.inner.slice(open.index, end === -1 ? undefined : end);
      const problems = [];
      const w = (tag.match(/\swidth\s*=\s*["']([^"']*)["']/i) ?? [])[1];
      const h = (tag.match(/\sheight\s*=\s*["']([^"']*)["']/i) ?? [])[1];
      if (w === undefined || h === undefined) {
        problems.push(`no width/height — it fills its container`);
      } else if (!/^\s*[\d.]*em\s*$/i.test(w) || !/^\s*[\d.]*em\s*$/i.test(h)) {
        problems.push(`a fixed size (width="${w}" height="${h}")`);
      }
      const paints = [...new Set([...whole.matchAll(/\s(fill|stroke)\s*=\s*["']([^"']*)["']/gi)]
        .filter((p) => !SVG_PAINT_OK.has(p[2].trim().toLowerCase()))
        .map((p) => `${p[1]}="${p[2]}"`))];
      if (paints.length) {
        problems.push(`a fixed colour (${paints.slice(0, 3).join(", ")}${paints.length > 3 ? ", …" : ""})`);
      }
      if (problems.length) {
        warns.push(`${where}: icon <svg> with ${problems.join(" and ")} — the merchant cannot change it from the block editor. Write width="1em" height="1em" and fill/stroke="currentColor", then size and colour it with the font size and text colour of the Icon group around it (SKILL.md → "Icons"). A multi-colour brand logo keeps its colours; then only the size half applies.`);
      }
    }
  }
  return { errs, warns };
}

/**
 * A <style> or <script> element anywhere in the content. Both were forbidden in prose only (the
 * checklist). Under the rule, CSS and JavaScript that no block setting can express are handed over with
 * the level they go on (SKILL.md step 6), never written into the content, where the merchant can neither
 * see nor change them in the block editor. Block comments are blanked first, so a word inside a
 * block's JSON cannot trip it.
 */
function checkStyleScriptElements(text) {
  const stripped = text.replace(/<!--[\s\S]*?-->/g, (c) => " ".repeat(c.length));
  const issues = [];
  for (const m of stripped.matchAll(/<(style|script)\b/gi)) {
    const tag = m[1].toLowerCase();
    const what = tag === "style" ? "CSS" : "JavaScript";
    issues.push(`<${tag}> element at offset ${m.index} — ${what} does not belong in the content: the merchant can neither see nor change it in the block editor. Use the blocks' own settings; if none can express it, hand the ${what} over with its level instead (SKILL.md step 6).`);
  }
  return issues;
}

/**
 * Emoji used as icon placeholders must be a conscious, documented choice:
 * the accessibility rules (conversion-rules.md) require flagging them to the
 * user, and the pattern's Description header must tell the user to replace
 * them. Sessions have shipped emoji icons silently; this converts that prose
 * rule into an enforced one. Warning (not error) — emoji are legal, shipping
 * them UNDOCUMENTED is the bug.
 */
/**
 * Emoji used as icon placeholders.
 *
 * There is no Description header to document them in any more — that lived on the `.php` twin, which
 * is gone. So any emoji is simply reported: they are never monochrome, they render differently per
 * OS, and an icon asset (snippets.md #5) is almost always what the design actually wanted.
 * Warning, not error — an emoji is legal, shipping one unthinkingly is the bug.
 */
function checkEmojiPlaceholders(text) {
  const found = [...new Set(text.match(/\p{Extended_Pictographic}/gu) ?? [])];
  if (found.length === 0) return [];
  return [
    `emoji glyph(s) ${found.join(" ")} in content — emoji are never monochrome and differ per OS. Prefer an icon asset (snippets.md #5) unless the design genuinely wants an emoji.`,
  ];
}

/**
 * Dead links. A CTA pointing at "#" or "" renders as a button that does nothing — the single most
 * visible way a page can look finished and be broken. Both validators used to pass a page whose
 * every call-to-action was dead, so this is an ERROR, not a warning.
 */
function checkDeadLinks(text) {
  const issues = [];
  for (const m of text.matchAll(/href="(#?)"/g)) {
    issues.push(`dead link href="${m[1]}" at offset ${m.index} — a CTA that goes nowhere. Give it a real destination, or a "#anchor" matching an id in this markup.`);
  }
  for (const m of text.matchAll(/"url":"(#?)"/g)) {
    issues.push(`dead "url":"${m[1]}" at offset ${m.index} — a button / navigation-link / social-link with no destination. Self-closing blocks render no HTML, so this is the only place the dead link is visible.`);
  }
  return issues;
}

/**
 * blockGap is THEME-DEPENDENT and emits no CSS of its own.
 *
 * WordPress only turns blockGap into real CSS when the active theme opts into `spacing.blockGap`
 * (wp-includes/block-supports/layout.php: `$has_block_gap_support = isset($block_gap)`).
 *
 * THERE ARE TWO ROUTES IN, and an earlier version of this comment knew only one. It said a classic
 * theme "never opts in" — FALSE. Besides theme.json, `add_theme_support('appearance-tools')` sets
 * settings.appearanceTools, which WP_Theme_JSON::do_opt_in_into_settings() expands through
 * APPEARANCE_TOOLS_OPT_INS — a list containing ['spacing','blockGap']. So a classic theme with no
 * theme.json anywhere can fully support it. Hence this warns rather than errors: the destination is
 * unknowable from the markup, so the message means "go and confirm", not "remove this".
 *
 * A real page authored against such a theme shipped with 0px between headings and their content,
 * because the markup set blockGap and zeroed the child margins. Both validators passed; a human
 * found it on a screenshot. File-level (not per-occurrence) so the message stays readable.
 *
 * Once the author HAS detected support (--block-gap=supported), the warning has nothing left to ask, so
 * it is not given: it fired on every file built for a theme that renders blockGap (reported from a live
 * build, 29-09-2026).
 */
function checkBlockGapReliance(text, markers, supported = false) {
  if (supported) return [];
  let n = (text.match(/"blockGap"/g) ?? []).length;
  if (n === 0) return [];
  // A divider list's Block spacing belongs to checkDividerRowsGap, whose message carries this same
  // caveat. Counting it here too told the author to undo what that message had just asked for (reported
  // from a live store 03-10-2026: set blockGap as asked → "set explicit margins … instead"). Only on
  // markup that balances (markers given) — otherwise the block tree cannot be trusted.
  if (markers) n -= dividerListsWithGap(markers);
  if (n <= 0) return [];
  return [
    `blockGap used ${n}× — it emits NO CSS by itself and is discarded entirely unless the DESTINATION theme opts into spacing.blockGap (EITHER via theme.json OR via add_theme_support('appearance-tools') on a classic theme — so you must DETECT it, not infer it from the theme being classic). Confirm the destination supports it, or set explicit margins on the children instead.`,
  ];
}

/**
 * A block gap WordPress throws away. wp_sanitize_block_gap_value() (WordPress 7.1, block-supports/layout.php) turns a
 * gap value holding a backslash, "(", "&", "=", "}" or "/*" into null before any CSS is written: clamp(), calc() and
 * var() included. It checks each side of the {top, left} form on its own, and the @mobile / @tablet gap too.
 * Measured on WordPress 7.1.4 (15/16-11-2026): a root "clamp(48px, 6vw, 80px)" gap gave 24px at every width — the
 * theme's default — on a store's Home that passed every check (reported from a live build); a per-side clamp gave the
 * default for that side; a clamp in "@mobile" left the base gap on phones. AN ERROR: the value never renders,
 * whatever the theme. Independent of --block-gap=supported. A preset ("var:preset|spacing|40") holds no "(" and
 * passes here; checkPresetTokens has its own word on it.
 */
const GAP_DROPPED = /[\\(&=}]|\/\*/;
function checkDroppedBlockGap(markers) {
  const errs = [];
  for (const m of markers) {
    if (m.kind === "close" || !m.attrs?.style || typeof m.attrs.style !== "object") continue;
    const style = m.attrs.style;
    const places = [["", style]];
    for (const [key, value] of Object.entries(style)) {
      if (key.startsWith("@") && value && typeof value === "object") places.push([key, value]);
    }
    for (const [state, s] of places) {
      const gap = s.spacing?.blockGap;
      if (gap == null) continue;
      const sides = typeof gap === "object" ? Object.entries(gap) : [["", gap]];
      for (const [side, value] of sides) {
        if (typeof value !== "string" || !GAP_DROPPED.test(value)) continue;
        const where = `${state ? `"${state}" ` : ""}blockGap${side ? `.${side}` : ""}`;
        const instead = state ? `the base gap stays on that device` : side ? `that side gets the default gap` : `its blocks get the theme's default gap (24px on a store measured 15-11-2026)`;
        errs.push(`wp:${m.name} at offset ${m.position}: its ${where} "${value}" is dropped by WordPress — a gap holding "(" (clamp(), calc(), var()) or \\ & = } /* is removed before any CSS is written, so ${instead}, and no other check notices. Give the gap a fixed length, the step on computers ("48px"), with the phone step in "@mobile" and "@tablet" (references/responsive.md → "A different value on phones or tablets").`);
      }
    }
  }
  return errs;
}

/**
 * L6 — every space on the 4px scale (the spacing laws: codbrand-store-blueprint's references/spacing.md, L6). A
 * store's spacing steps are its Spacing designs, and they are chosen FROM this scale, so a value off it is off every
 * store's steps — this needs no store record. Judged: padding, margin and blockGap (each side, base and "@mobile" /
 * "@tablet") and a spacer's height, in px, rem (× 16) or a unitless 0, and both ends of a clamp(). Not judged: var(),
 * presets, %, vw, em, calc(). A negative margin's size is judged. A blockGap WordPress drops is checkDroppedBlockGap's.
 *
 * Measured 20-11-2026 before the check existed: one store's 13 pages held 152 of 670 spaces off the scale (10px ×53,
 * 14px ×53 …), the teaching corpus 75 of 360. WARNINGS for now: errors once the pages are calibrated.
 *
 * Two more shapes, one warning each:
 * - clamp() in a space ramps through every value between its ends, off the scale at the widths a live check measures
 *   (clamp(40px, 5.56vw, 80px) is 43px at 768 and 57px at 1024). The step switches instead: the computer value as the
 *   value, the phone value in "@mobile" and "@tablet" — what the store's own designs do at 768.
 * - var(--cl-spacing-N) is a Spacing design's name in a design system's tokens, never on the storefront: a Spacing
 *   design prints no class and no variable (the plugin writes its px into the designs that use it), so the space
 *   renders as nothing. Plugin 1.2.2034, read 25-11-2026.
 */
const SPACING_SCALE = [0, 2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48, 56, 64, 80, 96];
const STORE_SPACING_VAR = /var\(\s*--cl-spacing-/;

/** Every space a block sets: [where, value], its "@mobile" / "@tablet" ones named so. */
function spacingValues(m) {
  const out = [];
  const style = m.attrs?.style;
  if (style && typeof style === "object") {
    const places = [["", style]];
    for (const [key, value] of Object.entries(style)) {
      if (key.startsWith("@") && value && typeof value === "object") places.push([`"${key}" `, value]);
    }
    for (const [state, s] of places) {
      for (const prop of ["padding", "margin", "blockGap"]) {
        const v = s.spacing?.[prop];
        if (v == null || v === "") continue;
        if (typeof v === "object") for (const [side, sv] of Object.entries(v)) out.push([`${state}${prop}.${side}`, sv, prop]);
        else out.push([`${state}${prop}`, v, prop]);
      }
    }
  }
  if (m.name === "spacer" && m.attrs?.height != null) out.push(["height", m.attrs.height, "height"]);
  return out;
}

/** The px of one length this check judges, or null: px, rem (× 16), a unitless 0. */
function judgedPx(v) {
  if (typeof v === "number") return Math.abs(v);
  const s = String(v).trim();
  let m = s.match(/^-?(\d*\.?\d+)px$/);
  if (m) return Math.abs(parseFloat(m[1]));
  m = s.match(/^-?(\d*\.?\d+)rem$/);
  if (m) return Math.abs(parseFloat(m[1])) * 16;
  if (/^-?0+(\.0+)?$/.test(s)) return 0;
  return null;
}

/** The two ends of a clamp(), or null. */
function clampEnds(v) {
  const m = String(v).trim().match(/^clamp\((.*)\)$/);
  if (!m) return null;
  const parts = m[1].split(",").map((p) => p.trim());
  return parts.length === 3 ? [parts[0], parts[2]] : null;
}

function nearestSteps(px) {
  const below = [...SPACING_SCALE].reverse().find((s) => s < px);
  const above = SPACING_SCALE.find((s) => s > px);
  if (above === undefined) return `the scale ends at ${below}px`;
  return `nearest steps ${below}px and ${above}px`;
}

function checkSpacingScale(markers) {
  const off = new Map();   // px → { n, props: Map, offsets: [] }
  const clamps = [];
  const storeVars = [];
  for (const m of markers) {
    if (m.kind === "close" || !m.attrs) continue;
    const varSides = [];
    for (const [where, value, prop] of spacingValues(m)) {
      if (prop === "blockGap" && typeof value === "string" && GAP_DROPPED.test(value)) continue;
      if (typeof value === "string" && STORE_SPACING_VAR.test(value)) {
        varSides.push(`${where} "${value}"`);
        continue;
      }
      const ends = clampEnds(value);
      if (ends) clamps.push(m.position);
      for (const length of ends ?? [value]) {
        const px = judgedPx(length);
        if (px === null || SPACING_SCALE.includes(px)) continue;
        const entry = off.get(px) ?? { n: 0, props: new Map(), offsets: [] };
        entry.n++;
        entry.props.set(prop, (entry.props.get(prop) ?? 0) + 1);
        if (entry.offsets.length < 3 && !entry.offsets.includes(m.position)) entry.offsets.push(m.position);
        off.set(px, entry);
      }
    }
    if (varSides.length) storeVars.push(`wp:${m.name} at offset ${m.position}: its ${varSides.length > 2 ? `${varSides.slice(0, 2).join(", ")} and ${varSides.length - 2} more` : varSides.join(" and ")}`);
  }
  const warns = [];
  const scale = SPACING_SCALE.join(" ");
  for (const [px, e] of [...off.entries()].sort((a, b) => b[1].n - a[1].n)) {
    const props = [...e.props.entries()].map(([p, n]) => `${p === "height" ? "spacer height" : p} ×${n}`).join(", ");
    warns.push(`${px}px is off the 4px spacing scale — ×${e.n} (${props}), first at offset${e.offsets.length > 1 ? "s" : ""} ${e.offsets.join(", ")}; ${nearestSteps(px)}. Every space is one of the store's steps (its Spacing designs, read from the store: references/theme-tokens.md → "Spacing comes from the store's Spacing designs"), all on the scale ${scale}. Take the step of the role the space plays, else the nearer step (a tie to the larger), and name the change in the hand-over.`);
  }
  if (clamps.length) {
    warns.push(`clamp() in a space ×${clamps.length} (first at offset ${clamps[0]}) — it ramps through every value between its ends, off the scale at the widths a live check measures (clamp(40px, 5.56vw, 80px) is 43px at 768 and 57px at 1024). Write the step on computers as the value and its phone step in "@mobile" and "@tablet" (references/responsive.md → "A different value on phones or tablets").`);
  }
  for (const where of storeVars) {
    warns.push(`${where} name a Spacing design's variable, which the storefront never defines — a Spacing design prints no class and no variable (the plugin writes its px into the designs that use it), so the space renders as nothing (measured: padding 0px on a store, 25-11-2026). Write the design's px on computers as the value and its phone px in "@mobile" and "@tablet" (references/theme-tokens.md → "Spacing comes from the store's Spacing designs").`);
  }
  return warns;
}

/**
 * L7 — one gap per container, set on the parent (spacing.md, L7: "children carry no margins"). In a container that sets
 * a blockGap — with --block-gap=supported, every layout container, since each then takes the theme's gap — a child
 * that sets a margin where it faces a sibling makes a second gap: in a stack (flow) its margin-top REPLACES the gap
 * (the inline margin wins over WordPress's layout rule) and its margin-bottom collapses into it; in a row or a grid
 * the margin ADDS to the gap. A margin-top of 0 on a later child of a flow stack cancels the gap — the two touch. A
 * spacer in such a container is a second gap too. The fix is the same each time: a different space between some
 * children is a nested group with its own gap.
 *
 * Not a fault: margin 0 on the first child's top or on any bottom (WordPress already sets them to 0 there); a
 * blockGap {top, left} with two values (row and column are different axes, as in a grid's two settings); the first
 * child's margin-top and the last one's margin-bottom (an inset question, not a gap). Measured 20-11-2026 on one
 * store's 13 pages: 11 containers (38 with --block-gap=supported), among them a 4px margin-top under an 18px gap and
 * margin-top 0 under a 10px flow gap. A WARNING, as L6.
 */
const GAP_CONTAINERS = new Set(["group", "column", "columns", "buttons", "social-links", "gallery", "cover"]);
const ROW_BLOCKS = new Set(["columns", "buttons", "social-links", "gallery"]);

function isZeroLength(v) {
  return v === 0 || (typeof v === "string" && /^-?0+(\.0+)?(px|rem|em|%)?$/.test(v.trim()));
}

function checkGapBuildRule(markers, blockGapSupported = false) {
  const warns = [];
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m.kind !== "open" || !GAP_CONTAINERS.has(m.name)) continue;
    const gap = m.attrs?.style?.spacing?.blockGap;
    const gapSet = gap !== undefined && gap !== null && gap !== "";
    if (!gapSet && !blockGapSupported) continue;
    const layout = m.attrs?.layout ?? {};
    const type = layout.type ?? (ROW_BLOCKS.has(m.name) ? "flex" : "default");
    const flow = type === "default" || type === "constrained";
    const axis = type === "grid" ? "grid" : (type === "flex" && layout.orientation !== "vertical") || ROW_BLOCKS.has(m.name) ? "row" : "stack";
    const axisGap = !gapSet ? null : typeof gap === "object" ? (axis === "row" ? gap.left : gap.top) : gap;
    const gapText = gapSet ? `sets its gap (${JSON.stringify(gap)})` : "takes the theme's gap (block-gap support is on)";
    const kids = directChildren(markers, i).filter((k) => k.kind !== "close");
    if (kids.length < 2) continue;

    const margin = (k) => k.attrs?.style?.spacing?.margin;
    const tops = kids.slice(1).map((k) => margin(k)?.top);
    const carried = gapSet && isZeroLength(axisGap) && axis === "stack" && tops.every((t) => t != null && t !== "" && !isZeroLength(t));
    if (carried) {
      const values = [...new Set(tops.map(String))];
      warns.push(values.length > 1
        ? `wp:${m.name} at offset ${m.position}: its gap is "0" and its children's top margins make ${values.length} gaps (${values.slice(0, 3).join(" / ")}) — one gap per container, set on the parent (the spacing laws, L7: codbrand-store-blueprint → references/spacing.md). Give the ${m.name} one blockGap (the step on computers, the phone step in "@mobile" / "@tablet" as references/responsive.md → "A different value on phones or tablets" says) and put the children spaced differently in a nested group with its own gap.`
        : `wp:${m.name} at offset ${m.position}: its gap is "0" and every child after the first carries the space as margin-top "${values[0]}" — the space belongs on the parent (the spacing laws, L7: codbrand-store-blueprint → references/spacing.md): give the ${m.name} that blockGap (the step on computers, the phone step in "@mobile" / "@tablet" as references/responsive.md → "A different value on phones or tablets" says; a gap takes no clamp()) and remove the children's margins.`);
      continue;
    }

    const found = [];
    kids.forEach((k, n) => {
      const nth = `child ${n + 1} (wp:${k.name})`;
      if (k.name === "spacer") { found.push(`${nth} is a spacer — a second gap`); return; }
      const states = [["", k.attrs?.style]];
      for (const [key, value] of Object.entries(k.attrs?.style ?? {})) {
        if (key.startsWith("@") && value && typeof value === "object") states.push([`"${key}" `, value]);
      }
      for (const [state, s] of states) {
        const mg = s?.spacing?.margin;
        if (!mg || typeof mg !== "object") continue;
        const facing = axis === "row" ? [n > 0 && "left", n < kids.length - 1 && "right"]
          : axis === "grid" ? ["top", "bottom", "left", "right"]
          : [n > 0 && "top", n < kids.length - 1 && "bottom"];
        for (const side of facing.filter(Boolean)) {
          const v = mg[side];
          if (v == null || v === "" || isZeroLength(v)) continue;
          const effect = flow && side === "top" ? "replaces the gap" : flow ? "collapses into the gap" : "adds to the gap";
          found.push(`${nth} ${state}margin-${side} "${v}" ${effect}`);
        }
        const gapLive = gapSet ? !isZeroLength(axisGap) : true;
        if (flow && n > 0 && gapLive && mg.top != null && mg.top !== "" && isZeroLength(mg.top)) {
          found.push(`${nth} ${state}margin-top "${mg.top}" cancels the gap — the two touch`);
        }
      }
    });
    if (!found.length) continue;
    warns.push(`wp:${m.name} at offset ${m.position} ${gapText} but its children make another: ${found.slice(0, 3).join("; ")}${found.length > 3 ? `; and ${found.length - 3} more` : ""}. One gap per container, set on the parent (the spacing laws, L7: codbrand-store-blueprint → references/spacing.md): remove the children's margins, and put children that need a different space in a nested group with its own gap.`);
  }
  return warns;
}

/** The blocks directly inside the container opened at markers[i] (depth 0 only). */
function directChildren(markers, i) {
  const kids = [];
  if (markers[i].kind !== "open") return kids;
  let depth = 0;
  for (let j = i + 1; j < markers.length; j++) {
    const m = markers[j];
    if (m.kind === "close") {
      if (depth === 0) break;
      depth--;
      continue;
    }
    if (depth === 0) kids.push(m);
    if (m.kind === "open") depth++;
  }
  return kids;
}

/**
 * A cover photo on phones. WordPress gives a cover's <img> (one that keeps its attachment id, or the featured image)
 * a srcset with sizes "(max-width: Wpx) 100vw": the browser picks the file for the screen's WIDTH. object-fit:cover
 * draws the photo at the cover's height × the file's ratio, which on a phone is wider than the screen as soon as the
 * crop is taller than the file — so the picked file is enlarged. Sharp needs 1.5 file px per CSS px on a 2× phone
 * (Lighthouse's 0.75 × density 2). Measured on WordPress 7.1.5 (one store, 29-11-2026, headless Chrome without
 * cache): a 390px phone at 2× gets WordPress's 1024px size, so the photo stays sharp drawn up to 1024 ÷ 1.5 = 683px;
 * a 620px cover with a 2400 × 1792 photo is drawn 830px wide — 1.23 file px per CSS px; 1.85 on a 3× screen; sharp
 * from 768 up. A cover with no min height is still 430px tall (WordPress's cover CSS).
 * The markup never holds the file's size: a WordPress size in the url ("-1024x765.") gives it, otherwise a 3:2 photo
 * is assumed and the message gives the ratio that would be sharp. A cover without an attachment id gets no srcset —
 * its one file goes to every screen — and is not judged.
 * Also: a cover's min height is the same on every device, and an aspect ratio in "@mobile" / "@tablet" does not
 * shorten it — the min height wins and the cover grows WIDER than the screen (measured: 827px on a 390px screen).
 * --cover-sizes=drawn (options.coverSizesDrawn): the store writes a cover's sizes from its drawn width — its api docs
 * say so (media_upload → "A cover block's photo"; CodBrand, live on the demos network 04-12-2026:
 * sizes="max(100vw, 1102px)") — so a cover it sizes is not judged: an attachment id, no featured image, no aspect
 * ratio, a min height in px / rem / vh / vw or none. The rest keep WordPress's sizes and are still judged.
 * WARNINGS.
 */
const PHONE = { width: 390, height: 844 };
const STORE_SIZED_UNITS = ["px", "rem", "vh", "vw"]; // the min height units the store carries into sizes (04-12-2026)

/** Why a cover keeps WordPress's sizes on a store that writes them from the drawn width, or null when the store sizes it. */
function coverLeftToWordPress(a) {
  if (a.useFeaturedImage) return "a cover showing the featured image";
  if (ratioValue(a.style?.dimensions?.aspectRatio)) return "a cover sized by an aspect ratio";
  if (a.minHeight != null && a.minHeight !== "") {
    const unit = String(a.minHeightUnit || "px").toLowerCase();
    if (!STORE_SIZED_UNITS.includes(unit)) return `a min height in ${unit} (the store carries ${STORE_SIZED_UNITS.join(" / ")})`;
  }
  return null;
}
const SHARP_DRAWN_PX = 683; // 1024 ÷ 1.5: a 390px phone at 2× gets WordPress's 1024px size (measured 29-11-2026)
const COVER_DEFAULT_MIN_HEIGHT = 430; // wp-includes/blocks/cover/style.css, WordPress 7.1.5
const ASSUMED_RATIO = 1.5;

function ratioValue(v) {
  if (typeof v === "number") return v > 0 ? v : null;
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^([\d.]+)\s*(?:\/\s*([\d.]+))?$/);
  if (!m) return null;
  const r = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  return r > 0 && Number.isFinite(r) ? r : null;
}

/** The cover's height on a 390 × 844 phone (its least: content can make it taller), or null when unknown. */
function coverPhoneHeight(a) {
  const aspect = ratioValue(a?.style?.dimensions?.aspectRatio);
  if (aspect) return { px: PHONE.width / aspect, how: `aspect ratio ${a.style.dimensions.aspectRatio}` };
  const n = Number(a?.minHeight);
  if (a?.minHeight == null || a.minHeight === "") return { px: COVER_DEFAULT_MIN_HEIGHT, how: `no min height: WordPress's cover CSS gives ${COVER_DEFAULT_MIN_HEIGHT}px` };
  if (!(n > 0)) return null;
  const unit = String(a.minHeightUnit || "px").toLowerCase();
  const per = { px: 1, em: 16, rem: 16, vh: PHONE.height / 100, svh: PHONE.height / 100, lvh: PHONE.height / 100,
    dvh: PHONE.height / 100, vw: PHONE.width / 100, svw: PHONE.width / 100, lvw: PHONE.width / 100, dvw: PHONE.width / 100 }[unit];
  if (!per) return null;
  return { px: n * per, how: `min height ${n}${unit}` };
}

function checkCoverPhoneCrop(markers, options = {}) {
  const warns = [];
  for (const m of markers) {
    if (m.kind === "close" || m.name !== "cover") continue;
    const a = m.attrs ?? {};
    if (a.minHeight != null && a.minHeight !== "") {
      for (const state of ["@mobile", "@tablet"]) {
        const ar = a.style?.[state]?.dimensions?.aspectRatio;
        if (ar == null || ar === "" || ar === "auto") continue;
        warns.push(`wp:cover at offset ${m.position}: "${state}" aspectRatio "${ar}" does not shorten a cover that has a min height (${a.minHeight}${a.minHeightUnit || "px"}) — the min height wins and the cover grows wider than the screen (measured on WordPress 7.1.5: 827px wide on a 390px screen). A cover's min height is the same on every device; for a shorter cover on phones see references/responsive.md → "A cover photo on phones".`);
      }
    }
    if (a.backgroundType && a.backgroundType !== "image") continue;
    if (a.hasParallax || a.isRepeated) continue;
    if (!(a.id || a.useFeaturedImage)) continue;
    const leftToWordPress = coverLeftToWordPress(a);
    if (options.coverSizesDrawn === true && !leftToWordPress) continue;
    const h = coverPhoneHeight(a);
    if (!h) continue;
    const sized = String(a.url || "").match(/-(\d+)x(\d+)(?:-[a-z0-9]+)?\.(?:jpe?g|png|webp|avif|gif)(?:\?|$)/i);
    const ratio = sized ? Number(sized[1]) / Number(sized[2]) : ASSUMED_RATIO;
    const drawn = Math.max(PHONE.width, h.px * ratio);
    if (drawn <= SHARP_DRAWN_PX) continue;
    const H = Math.round(h.px);
    const fit = (SHARP_DRAWN_PX / h.px).toFixed(2);
    const fileText = sized ? `its file (${sized[1]} × ${sized[2]}, ${ratio.toFixed(2)}:1)` : "a 3:2 photo (the markup does not say the file's size)";
    warns.push(`wp:cover at offset ${m.position}: on a 390px phone this cover is ${H}px tall (${h.how}), so ${fileText} is drawn ${Math.round(drawn)}px wide — ${(drawn / PHONE.width).toFixed(1)}× the screen — while WordPress's srcset picks the file for the screen's width (a 2× phone gets the 1024px size): soft (measured on WordPress 7.1.5: a 620px cover, a 4:3 photo, 1.23 file px per CSS px where 1.5 is sharp). Sharp needs the photo drawn no wider than ${SHARP_DRAWN_PX}px: a file no wider than ${fit}:1 for this height (a crop of the photo as tall as the phone's), or a cover no taller than ${Math.floor(SHARP_DRAWN_PX / ratio)}px on phones for this file — references/responsive.md → "A cover photo on phones".${sized ? "" : " If the file is already that tall, this does not apply."}${
      options.coverSizesDrawn === true
        ? ` --cover-sizes=drawn does not cover it: ${leftToWordPress} keeps WordPress's sizes.`
        : leftToWordPress
          ? ""
          : ` A store whose api docs say it writes a cover's sizes from its drawn width (media_upload → "A cover block's photo") fixes this: keep the id and pass --cover-sizes=drawn.`}`);
  }
  return warns;
}

/**
 * A row of boxes in a narrow column. WordPress writes a grid with a minimum column width and no column count — or
 * neither (it then uses 12rem), or a column count WITH a minimum width — as auto-fill: it drops a column whenever the
 * container is narrower than N × the minimum + the gaps, so a row of 3 boxes goes 2 + 1, one box alone. In a narrow
 * column that happens on computers. Measured on WordPress 7.1.5 (one store, 29-11-2026), 3 boxes in a 448px column:
 * minimum 11rem → 2 + 1 at 768 / 1024 / 1440; column count 3 + minimum 8rem → 3, but 2 + 1 at 375 and in a 360px
 * column; column count 3 with "@tablet" / "@mobile" column count 1 → 1 + 1 + 1 at 390 and 768, 3 at 1024 and 1440.
 * Judged where the column is known to be narrow: --placement=product, --target=products, or inside a wp:column.
 * WARNINGS.
 */
const PLACEMENTS = ["product", "cart", "checkout", "thankyou", "category", "footer"];

function lengthPx(v) {
  const m = String(v ?? "").trim().match(/^([\d.]+)(px|rem|em)$/);
  return m ? Number(m[1]) * (m[2] === "px" ? 1 : 16) : null;
}

function checkBoxRowGrid(markers, options = {}) {
  const warns = [];
  const productPage = options.placement === "product" || options.target === "products";
  const where = options.placement === "product" ? "on a product page (--placement=product)" : "in a product's content (--target=products)";
  const stack = [];
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m.kind === "close") { stack.pop(); continue; }
    const inColumn = stack.some((s) => s.name === "column");
    if (m.kind === "open") stack.push(m);
    if (m.kind !== "open" || m.name !== "group") continue;
    const layout = m.attrs?.layout ?? {};
    if (layout.type !== "grid") continue;
    if (layout.columnCount && !layout.minimumColumnWidth) continue;
    if (!productPage && !inColumn) continue;
    const n = directChildren(markers, i).filter((k) => k.kind !== "close").length;
    if (n < 3) continue;
    const min = layout.minimumColumnWidth || "12rem";
    const minPx = lengthPx(min);
    const gap = m.attrs?.style?.spacing?.blockGap;
    const gapPx = lengthPx(typeof gap === "object" ? gap?.left : gap);
    const cols = layout.columnCount ? Math.min(layout.columnCount, n) : n;
    const need = minPx != null ? ` (${cols} × ${minPx}px${gapPx != null ? ` + ${cols - 1} × ${gapPx}px` : " + the gaps"} = ${cols * minPx + (cols - 1) * (gapPx ?? 0)}px${gapPx != null ? "" : " and more"})` : "";
    const kind = layout.columnCount ? `a column count of ${layout.columnCount} WITH a minimum column width "${min}", which WordPress also writes as auto-fill` : layout.minimumColumnWidth ? `an auto-fit grid (minimum column width "${min}")` : `an auto-fit grid (no column count: WordPress uses a 12rem minimum)`;
    const counts = [...Array(n).keys()].map((k) => k + 1).filter((d) => n % d === 0);
    const pick = [...counts].reverse().find((d) => d > 1 && d <= 3) ?? n;
    warns.push(`wp:group at offset ${m.position} is a row of ${n} boxes in ${kind}, ${inColumn && !productPage ? "inside a wp:column" : where} — it drops a column whenever the column is narrower than ${cols} boxes need${need}, and the row breaks with a box alone (measured on WordPress 7.1.5: 3 boxes at minimum 11rem went 2 + 1 in a 448px column at 1024 and 1440). Give the row a fixed column count per device, one that leaves no box alone (for ${n}: ${counts.join(", ")}): "layout":{"type":"grid","columnCount":${pick}} with "style":{"@tablet":{"layout":{"columnCount":1}},"@mobile":{"layout":{"columnCount":1}}} — references/responsive.md → "A row of boxes in a narrow column".`);
  }
  return warns;
}

/**
 * A custom block's outer space that changes per device. Where the block is placed, the store already draws the space
 * above and below it (the placement, a zone, a Spacing design) and switches it to phones below 768px on a CodBrand
 * store, while a block's "@tablet" runs to 782px. A root top / bottom margin — or padding, when the root paints no
 * background — with a "@mobile" or "@tablet" value ADDS to that space and reads a phone step plus a computer step
 * at 768–782px. Measured on one store (02-12-2026): a root padding-top 32px (24 in both states) first in a product
 * page's bottom zone (32 / 24px) gave 48 / 56 / 64 / 64px at 390 / 768 / 1024 / 1440; with the space on the
 * placement's box design instead, 48 / 64 / 64 / 64. Judged only where the content is a custom block
 * (--target=custom_blocks or --placement). A WARNING.
 */
function paintsItsBox(m) {
  const a = m.attrs ?? {};
  if (m.name === "cover") return true;
  return Boolean(a.backgroundColor || a.gradient || a.style?.color?.background || a.style?.color?.gradient
    || a.style?.background?.backgroundImage);
}

function checkCustomBlockOuterSpace(markers, options = {}) {
  if (!(options.target === "custom_blocks" || options.placement)) return [];
  const root = markers.find((m) => m.kind !== "close");
  if (!root || root.kind === "close") return [];
  const found = [];
  const painted = paintsItsBox(root);
  for (const state of ["@mobile", "@tablet"]) {
    const sp = root.attrs?.style?.[state]?.spacing;
    if (!sp || typeof sp !== "object") continue;
    for (const prop of painted ? ["margin"] : ["margin", "padding"]) {
      for (const side of ["top", "bottom"]) {
        const v = sp[prop]?.[side];
        if (v == null || v === "") continue;
        found.push(`"${state}" ${prop}-${side} "${v}"`);
      }
    }
  }
  if (!found.length) return [];
  return [`wp:${root.name} at offset ${root.position} is this custom block's root and sets its outer space per device (${found.slice(0, 4).join(", ")}), which adds to the space its placement and the store already put around it. A CodBrand store switches its own spaces to phones below 768px, WordPress's "@tablet" runs to 782px: at 768–782px the sum is a phone step plus a computer step, off the steps (measured on one store, 02-12-2026: 56px between a product page's buy box and its bottom zone at 768, where 48 / 64 were meant). Carry the space on ONE side — the placement's box design (its padding, computer and phone) or the store's space settings — and remove it from the block: references/output-format.md → custom_blocks.`];
}

/** A row that draws its own divider: a top or bottom border and no other side. A full border is a card. */
function drawsOnlyADivider(attrs) {
  const b = attrs?.style?.border;
  if (!b || b.width || b.color || b.style || b.left || b.right) return false;
  return Boolean(b.top || b.bottom);
}

/**
 * Rows that draw their own divider, in a container that never chose its Block spacing.
 *
 * The rows' own padding and divider are the spacing of such a list; any gap on top of them is dead space
 * under each line. A container that sets no blockGap does not get 0 — on a destination with block-gap
 * support every child after the first takes WordPress's default gap. Measured on one storefront
 * (30-09-2026): 24px under each of three dividers, 72 of a 252px trust box, on a theme whose support is
 * on. With support OFF the blockGap is discarded and a flow container gives 0 (a flex one 0.5em —
 * snippets.md → blockGap), so a FLOW list with blockGap "0" renders 0 on both kinds of theme.
 *
 * A WARNING: the markup cannot see the destination. In flow layout a row that sets its own top margin
 * overrides the default gap, so a list whose rows all do is left alone; in flex or grid only the gap
 * itself counts. Cards with a full border want a gap and are not rows here; rows with padding but no
 * divider are too ambiguous to judge from markup and stay in prose (SKILL.md step 3).
 *
 * This rule OWNS the spacing advice for such a list: its message names both routes and the detect step,
 * and checkBlockGapReliance does not count the list's blockGap once it is set, so following this message
 * never meets a contrary one.
 */
const DIVIDER_CONTAINERS = new Set(["group", "column"]);

/** The direct children of the container at markers[i] that each draw only a divider. */
function dividerRows(markers, i) {
  return directChildren(markers, i).filter((k) => drawsOnlyADivider(k.attrs));
}

const hasValue = (v) => v !== undefined && v !== null && v !== "";

/** How many divider lists (≥ 2 divider rows) set their own Block spacing — this rule owns their advice. */
function dividerListsWithGap(markers) {
  let owned = 0;
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m.kind !== "open" || !DIVIDER_CONTAINERS.has(m.name)) continue;
    if (!hasValue(m.attrs?.style?.spacing?.blockGap)) continue;
    if (dividerRows(markers, i).length >= 2) owned++;
  }
  return owned;
}

function checkDividerRowsGap(markers) {
  const issues = [];
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m.kind !== "open" || !DIVIDER_CONTAINERS.has(m.name)) continue;
    if (hasValue(m.attrs?.style?.spacing?.blockGap)) continue;
    const rows = dividerRows(markers, i);
    if (rows.length < 2) continue;
    const type = m.attrs?.layout?.type ?? "default";
    const flow = type === "default" || type === "constrained";
    const ownMargins = rows.every((k) => hasValue(k.attrs?.style?.spacing?.margin?.top));
    if (flow && ownMargins) continue;
    issues.push(`wp:${m.name} at offset ${m.position}: ${rows.length} of its rows draw their own divider (a top or bottom border only), but the ${m.name} sets no Block spacing (style.spacing.blockGap). On a destination with block-gap support WordPress puts its default gap between every divider and the next row — measured on one storefront: 24px under each of three dividers, 72 of a 252px box. Choose its spacing on purpose, after detecting the destination (snippets.md → "blockGap renders ONLY if the destination theme opts in"). With block-gap support: set the ${m.name}'s blockGap — "0" when the rows' own padding and dividers are the spacing. Without it: blockGap is discarded; a flow ${m.name} then gives 0, and any other gap is a top margin on each row (a flex or grid ${m.name} falls back to 0.5em). Recipe: snippets.md #13.`);
  }
  return issues;
}

/**
 * No typeface anywhere. A file that sets no fontFamily inherits whatever the theme defaults to —
 * very often Inter, the most-defaulted face on the web — and reads as "unstyled" however careful
 * the layout is. Detectable in one line; was missed by a human review pass.
 *
 * A store's typography preset class (cl-preset-N in a block's className) counts as a font too: its CSS
 * may set font-family, inherited by everything inside the block. Reported from a live store (19-11-2026):
 * two custom blocks whose every paragraph carried a typography preset that sets font-family were warned
 * as having no font. Read from the parsed blocks, so the words "cl-preset-5" in a paragraph's text do not
 * count. The validator cannot see what a preset holds (a typography preset may set only size or colour):
 * references/theme-tokens.md says how to confirm it sets the face.
 */
const STORE_PRESET_CLASS = /(^|\s)cl-preset-\d+(\s|$)/;
function checkTypefaceSet(text, markers = []) {
  if (/"fontFamily"/.test(text)) return [];
  if (markers.some((m) => m.kind !== "close" && STORE_PRESET_CLASS.test(String(m.attrs?.className ?? "")))) return [];
  return [
    `no fontFamily set anywhere in this file — every character will render in the destination theme's default face. Set style.typography.fontFamily (or a named font slug) on at least the headings, or give the text one of the store's typography presets that sets the face (its cl-preset-N class in the block's className — references/theme-tokens.md), or confirm the theme's default is genuinely the design intent.`,
  ];
}

/**
 * An empty wp:column is not free. It collapses to height:0 as expected, but the parent columns
 * block still applies its row-gap BETWEEN the two children when they stack — leaving dead scroll on
 * mobile (measured: ~192px across six sections). A single wp:column inside wp:columns is legal and
 * takes its own width, so an empty partner is never needed to hold a narrower measure.
 */
function checkEmptyColumns(markers) {
  const issues = [];
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m.name !== "column") continue;
    if (m.kind === "self") {
      issues.push(`empty wp:column at offset ${m.position} — it still costs a row-gap when the columns stack. Delete it; a lone wp:column keeps its own width.`);
      continue;
    }
    if (m.kind !== "open") continue;
    let depth = 0;
    let hasChild = false;
    for (let j = i + 1; j < markers.length; j++) {
      const n = markers[j];
      if (n.kind === "open") {
        if (depth === 0) hasChild = true;
        depth++;
      } else if (n.kind === "self") {
        if (depth === 0) hasChild = true;
      } else if (n.kind === "close") {
        if (depth === 0) break;
        depth--;
      }
    }
    if (!hasChild) {
      issues.push(`empty wp:column at offset ${m.position} — it still costs a row-gap when the columns stack. Delete it; a lone wp:column keeps its own width.`);
    }
  }
  return issues;
}

/**
 * Cards in nested columns cannot share a height (G369, demo5, 04-12-2026). A wp:columns of 2 whose columns each hold a
 * wp:columns of 2 (4 → 2 × 2) gives each inner pair its own height; a card's min height in % fills only its own pair,
 * and wp:columns has no min height setting to stretch the pairs. Measured on dev1 (WordPress 7.1.5, 08-12-2026): cards
 * 314.59 / 314.59 / 353.11 / 353.11px in one row at 1024; one grid with a tablet and phone column count gave 353.11 × 4.
 * WARNING (references/responsive.md → "Equal-height cards").
 */
function checkNestedColumnsMinHeight(markers) {
  const byOuter = new Map(); // outermost wp:columns → the blocks inside it with a min height in %
  const stack = [];
  for (const m of markers) {
    if (m.kind === "close") { stack.pop(); continue; }
    const mh = m.attrs?.style?.dimensions?.minHeight;
    const columns = stack.filter((s) => s.name === "columns");
    if (columns.length >= 2 && typeof mh === "string" && /%\s*$/.test(mh)) {
      const outer = columns[0];
      if (!byOuter.has(outer)) byOuter.set(outer, []);
      byOuter.get(outer).push(`wp:${m.name} at offset ${m.position} ("${mh}")`);
    }
    if (m.kind === "open") stack.push(m);
  }
  return [...byOuter].map(([outer, found]) => `wp:columns at offset ${outer.position}: ${found.length} block${found.length > 1 ? "s" : ""} with a min height in % inside nested wp:columns (${found.slice(0, 2).join("; ")}${found.length > 2 ? "; …" : ""}) — each inner wp:columns sizes itself, so the % fills only its own pair: cards in different pairs get different heights in one row (measured 314.59 / 353.11px at 1024). Put the cards directly in ONE wp:group grid, a column count with "@tablet" / "@mobile" counts that divide it (4 → 2 × 2), and no min height: references/responsive.md → "Equal-height cards".`);
}

/**
 * Images and their alt text (handoff cdiu, 08-12-2026: the demos' image rules; WCAG 1.1.1, 3.1.2).
 *   - An <img> with no alt attribute is an ERROR. WordPress's own block check treats a missing alt like an empty one
 *     and passes it; the api stores it as written and the page serves it without alt (dev1, page 4039, 08-12-2026) —
 *     screen readers then read the file name. A wp:html <img> is never checked by WordPress at all.
 *   - Empty alts are one WARNING per file: pure decoration may be empty, a photo that shows something may not, and
 *     only the author can tell (W3C's decorative-images tutorial) — so the agent is asked to judge each.
 *   - An alt in another script than the page's text is a WARNING: a screen reader reads it with the page's voice.
 *     Only the script is seen (Arabic, Latin, Cyrillic…), never the language within one script.
 */
const ALT_SCRIPTS = ["Arabic", "Latin", "Cyrillic", "Hebrew", "Greek", "Han", "Hiragana", "Katakana", "Hangul", "Thai", "Devanagari"];
const SCRIPT_RE = Object.fromEntries(ALT_SCRIPTS.map((s) => [s, new RegExp(`\\p{Script=${s}}`, "gu")]));
function scriptCounts(text) {
  const out = {};
  for (const s of ALT_SCRIPTS) out[s] = (String(text).match(SCRIPT_RE[s]) || []).length;
  return out;
}
function dominantScript(text, minLetters) {
  const c = scriptCounts(text);
  const total = Object.values(c).reduce((a, b) => a + b, 0);
  if (total < minLetters) return null;
  const [name, n] = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  return n / total >= 0.6 ? name : null;
}

function checkImageAlt(text, markers, balanced) {
  const errs = [];
  const warns = [];
  const pairs = balanced ? pairBlocks(markers) : [];
  const blockAt = (offset) => {
    let best = null;
    for (const p of pairs) {
      if (!p.close || p.open.position > offset || p.close.position < offset) continue;
      if (!best || p.open.position > best.open.position) best = p;
    }
    return best ? `wp:${best.open.name}` : "outside any block";
  };
  const missing = [];
  const empty = {};
  const alts = [];
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const alt = tag.match(/\salt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const where = blockAt(m.index);
    if (!alt && !/\salt(\s|\/?>|$)/i.test(tag)) {
      missing.push(`${where} at offset ${m.index}`);
      continue;
    }
    const value = decodeHtmlAttr(alt ? (alt[1] ?? alt[2] ?? "") : "").trim();
    if (!value) empty[where] = (empty[where] || 0) + 1;
    else alts.push({ where, offset: m.index, value });
  }
  if (missing.length) {
    errs.push(`${missing.length} <img> with no alt attribute (${missing.slice(0, 3).join("; ")}${missing.length > 3 ? "; …" : ""}) — WordPress's own check passes it and the page serves it with no alt, so a screen reader reads the file name (WCAG 1.1.1). Write alt="what it shows, in the page's language", or alt="" for pure decoration — on a wp:cover in its JSON "alt" too: references/conversion-rules.md → "Accessibility rules".`);
  }
  const emptyCount = Object.values(empty).reduce((a, b) => a + b, 0);
  if (emptyCount) {
    const list = Object.entries(empty).map(([w, n]) => `${w} ×${n}`).join(", ");
    warns.push(`${emptyCount} image${emptyCount > 1 ? "s" : ""} with an empty alt (${list}) — empty is only for pure decoration (an ornament, an icon beside a label that says the same). A photo that shows the product or the store's world says what it shows, in the page's language (WCAG 1.1.1): references/conversion-rules.md → "Accessibility rules".`);
  }
  const pageText = text.replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]*>/g, " ");
  const pageScript = dominantScript(pageText, 40);
  if (pageScript) {
    const off = alts.filter((a) => {
      const c = scriptCounts(a.value);
      return c[pageScript] === 0 && Object.values(c).some((n) => n > 0);
    });
    if (off.length) {
      warns.push(`${off.length} alt text${off.length > 1 ? "s" : ""} in another script than the page's ${pageScript} text (${off.slice(0, 3).map((a) => `${a.where} at offset ${a.offset}: "${a.value.slice(0, 40)}"`).join("; ")}${off.length > 3 ? "; …" : ""}) — a screen reader reads an alt with the page's voice (WCAG 3.1.2). Write it in the page's language: references/conversion-rules.md → "Accessibility rules".`);
    }
  }
  return { errs, warns };
}

/**
 * A class in a block's JSON "className" that its HTML does not carry is DROPPED — silently.
 *
 * WordPress keeps a custom class only when the saved HTML holds it: the JSON-only class makes the block fail its first
 * check, and the built-in fix (@wordpress/blocks fixCustomClassname) rebuilds "className" from the classes on the
 * block's FIRST element, then passes it. So both WordPress's check and the store's check page say "valid", the class
 * never reaches the page, and the editor removes it from the JSON on the next save. Found 08-12-2026: a wp:table with
 * "className":"cb-nutrition" in the JSON only — the store's custom CSS for that class matched nothing.
 *
 * Measured 09-12-2026 on the pinned @wordpress/block-library (registerCoreBlocks, 107 types): each of the 35 core
 * blocks that saves HTML puts the custom class on its first element, drops a JSON-only one, and keeps it when the HTML
 * carries it. Judged: core blocks (no namespace) with saved HTML. Not judged: the 7 that take no custom class at all
 * (below), dynamic blocks (no saved HTML) and plugin blocks, whose save we do not know. The root's "cod-brand" is
 * checkCodBrand's.
 */
const NO_CUSTOM_CLASS = new Set(["html", "missing", "more", "nextpage", "block", "shortcode", "freeform"]);
const FIRST_TAG = /^<([a-zA-Z][\w:-]*)((?:\s+[^\s=>"'/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*\/?>/;
function checkClassNameOnRoot(text, markers) {
  const issues = [];
  const rootMarker = markers.find((m) => m.kind === "open" || m.kind === "self");
  for (const { open, close } of pairBlocks(markers)) {
    if (!close || open.name.includes("/") || NO_CUSTOM_CLASS.has(open.name)) continue;
    const className = open.attrs && typeof open.attrs.className === "string" ? open.attrs.className : "";
    let wanted = className.split(/\s+/).filter(Boolean);
    if (open === rootMarker) wanted = wanted.filter((c) => c !== "cod-brand");
    if (!wanted.length) continue;
    const after = text.slice(text.indexOf("-->", open.position) + 3, close.position).replace(/^\s+/, "");
    if (!after || after.startsWith("<!--")) continue; // no element of its own before its inner blocks
    const tag = after.match(FIRST_TAG);
    if (!tag) continue;
    const cls = tag[2].match(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    const have = new Set((cls ? (cls[1] ?? cls[2]) : "").split(/\s+/).filter(Boolean));
    const missing = wanted.filter((c) => !have.has(c));
    if (missing.length) {
      issues.push(`wp:${open.name} at offset ${open.position}: "className" holds ${missing.map((c) => `"${c}"`).join(", ")} but its first element <${tag[1]}${cls ? ` class="${cls[1] ?? cls[2]}"` : ""}> does not — WordPress keeps a class only when the HTML carries it, so it drops ${missing.length > 1 ? "them" : "it"} without a word (both checks pass) and the page never has ${missing.length > 1 ? "them" : "it"}. Add ${missing.length > 1 ? "them" : "it"} to that element's class list too (references/block-supports.md → "A class goes in BOTH places").`);
    }
  }
  return issues;
}

/**
 * A border colour needs the class "has-border-color" on the element that carries the border, or WordPress refuses the
 * block ("This block contains unexpected or invalid content"). Found 20-12-2026: 17 of 40 test pages had a button with
 * a border colour and no class; this check said nothing.
 *
 * Measured 22-12-2026 on the pinned @wordpress/block-library (107 types), every block saved with a border colour, then
 * with the class taken out: the 27 blocks below (wp:image, the 27th, is judged in its own branch) write the class for
 * `style.border.color`, and the strict check fails each of them without it. The class sits on the block's first
 * element, except a button's <a> and a table's <table>. Not judged, because WordPress passes them or writes no class:
 * a colour on one side only, a width or a radius with no colour, a palette name (`borderColor`), and the blocks whose
 * save ignores a border.
 */
const BORDER_CLASS_BLOCKS = new Set([
  "accordion", "accordion-heading", "accordion-item", "accordion-panel", "button", "buttons", "code", "column",
  "columns", "comments", "cover", "details", "file", "gallery", "group", "heading", "list", "list-item", "media-text",
  "paragraph", "preformatted", "pullquote", "quote", "social-links", "table", "verse",
]);
const BORDER_ELEMENT = { button: /<(a|button)\b[^>]*\bwp-block-button__link\b[^>]*>/, table: /<(table)\b[^>]*>/ };
function checkBorderColorClass(text, markers) {
  const issues = [];
  for (const { open, close } of pairBlocks(markers)) {
    if (!close || !BORDER_CLASS_BLOCKS.has(open.name)) continue;
    const color = open.attrs?.style?.border?.color;
    if (typeof color !== "string" || !color) continue;
    const own = text.slice(text.indexOf("-->", open.position) + 3, close.position).replace(/^\s+/, "");
    const tag = own.match(BORDER_ELEMENT[open.name] ?? FIRST_TAG);
    if (!tag) continue;
    const cls = tag[0].match(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)')/);
    if ((cls ? (cls[1] ?? cls[2]) : "").split(/\s+/).includes("has-border-color")) continue;
    issues.push(`wp:${open.name} at offset ${open.position}: style.border.color requires the class "has-border-color" on its <${tag[1]}> — without it WordPress refuses the block ("This block contains unexpected or invalid content"). Add it to that element's class list (references/block-supports.md → "Per-side borders", rule 2)`);
  }
  return issues;
}

/**
 * A card with ONE destination links its photo and its title there too (found on a store's Home, 09-12-2026).
 *
 * A store's Home taste cards and its media + text feature had a photo, a heading and one button, with only the button
 * linked: a visitor taps the photo or the title, the natural target, and nothing happens. Both checks pass it.
 * A "card" is found from each wp:button with a url: the smallest wp:group / wp:column / wp:columns / wp:media-text
 * around it that holds an image (a wp:image, or a wp:media-text's media) and a heading. It is judged only when it
 * looks like one: at most 2 headings and 2 images, a heading other than an h1 (a page title is never a card's), and
 * every link in it going to the SAME page — not an in-page "#…" jump, not tel: / mailto:. A button inside a wp:cover
 * is the cover's (a cover cannot link). Two destinations: nothing is asked (the rule links neither).
 *   - ERROR: such a card's image or heading not linked to its destination.
 *   - ERROR: a linked image with an empty alt — an image alone in a link with no text is a link with no name (WCAG
 *     F89; 2.4.4, 4.1.2). Anywhere, not only in cards.
 *   - WARNING: a heading whose text is a link with no link colour — it takes the theme's link colour (dev1,
 *     09-12-2026: the browser's blue, rgb(0,0,238)); "inherit" keeps the heading's own colour on any theme.
 * Measured on dev1 (WordPress 7.1.5, page 4066) at 390 / 768 / 1024 / 1440: the photo's and the title's centres open the
 * button's page; 3 tab stops per card (WCAG lists merging them as advisory, H2 — never a failure).
 */
const CARD_UNITS = new Set(["group", "column", "columns", "media-text"]);
function blockTree(markers) {
  const roots = [];
  const stack = [];
  for (const m of markers) {
    if (m.kind === "close") { const n = stack.pop(); if (n) n.close = m; continue; }
    const node = { m, name: m.name, attrs: m.attrs || {}, children: [], parent: stack[stack.length - 1] || null, close: null };
    (node.parent ? node.parent.children : roots).push(node);
    if (m.kind === "open") stack.push(node);
  }
  return roots;
}
const treeNodes = (list) => list.flatMap((n) => [n, ...treeNodes(n.children)]);
const normDest = (h) => {
  const v = decodeHtmlAttr(String(h)).trim();
  return v.length > 1 ? v.replace(/\/+$/, "") || "/" : v;
};
const pageDest = (h) => h && !h.startsWith("#") && !/^(tel|mailto|sms|javascript|whatsapp):/i.test(h);
function checkCardLinks(text, markers) {
  const errs = [];
  const warns = [];
  const nodes = treeNodes(blockTree(markers));
  const html = (n) => text.slice(n.m.position, n.close ? n.close.position : text.indexOf("-->", n.m.position) + 3);
  // A node's OWN html: without its inner blocks (a media-text's media, a heading's text, an image's figure).
  const ownHtml = (n) => n.children.reduce((s, c) => s.replace(html(c), ""), html(n));
  const mediaLink = (n) => {
    const own = ownHtml(n);
    const a = (n.name === "media-text" ? own.match(/wp-block-media-text__media[^>]*>\s*<a\b[^>]*\shref="([^"]*)"/) : own.match(/<a\b[^>]*\shref="([^"]*)"[^>]*>\s*<img\b/));
    return a ? normDest(a[1]) : null;
  };
  const isMedia = (n) => n.name === "image" || (n.name === "media-text" && n.m.kind === "open" && /<img\b/.test(ownHtml(n)));
  const seen = new Set();
  for (const btn of nodes.filter((n) => n.name === "button" && typeof n.attrs.url === "string")) {
    let unit = null;
    for (let p = btn.parent; p; p = p.parent) {
      if (p.name === "cover") break;
      if (!CARD_UNITS.has(p.name)) continue;
      const inside = [p, ...treeNodes(p.children)];
      if (inside.some(isMedia) && inside.some((n) => n.name === "heading")) { unit = { p, inside }; break; }
    }
    if (!unit || seen.has(unit.p)) continue;
    seen.add(unit.p);
    const { p, inside } = unit;
    const media = inside.filter(isMedia);
    const headings = inside.filter((n) => n.name === "heading");
    const titles = headings.filter((n) => (n.attrs.level ?? 2) !== 1);
    if (media.length > 2 || headings.length > 2 || !titles.length) continue;
    const dests = new Set(inside.filter((n) => n.name === "button" && typeof n.attrs.url === "string").map((n) => normDest(n.attrs.url)));
    for (const a of html(p).matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) dests.add(normDest(a[1]));
    if (dests.size !== 1) continue;
    const [dest] = dests;
    if (!pageDest(dest)) continue;
    const missing = [];
    const unlinkedMedia = media.filter((n) => mediaLink(n) !== dest);
    if (unlinkedMedia.length) missing.push(`its ${unlinkedMedia.map((n) => `wp:${n.name}${n.name === "media-text" ? "'s media" : ""} (offset ${n.m.position})`).join(" and ")}`);
    if (!titles.some((n) => /<a\b[^>]*\shref=/.test(ownHtml(n)))) missing.push(`its title (wp:heading at offset ${titles[0].m.position})`);
    if (missing.length) {
      errs.push(`wp:${p.name} at offset ${p.m.position}: a card whose one destination is "${btn.attrs.url}" (its button) leaves ${missing.join(" and ")} unlinked — a visitor taps the photo or the title first, and nothing happens. Link them to the same page: the image's "linkDestination":"custom" + "href" (an <a href> around its <img>; on a wp:media-text the same two keys), the title's text in an <a href> with "style":{"elements":{"link":{"color":{"text":"inherit"}}}}. references/conversion-rules.md → "A card with one destination".`);
    }
  }
  for (const n of nodes) {
    if (isMedia(n) && mediaLink(n) !== null) {
      const img = ownHtml(n).match(/<img\b[^>]*>/);
      const alt = img && img[0].match(/\salt="([^"]*)"/);
      if (img && !(alt && decodeHtmlAttr(alt[1]).trim())) {
        errs.push(`wp:${n.name} at offset ${n.m.position}: a linked image with an empty alt — the image is the link's only content, so the link has no name (WCAG F89; a screen reader reads the address or nothing). Its alt says what it shows, in words that also name where it leads ("Citrus gummies"): references/conversion-rules.md → "A card with one destination".`);
      }
    }
    if (n.name === "heading" && /<a\b[^>]*\shref=/.test(ownHtml(n)) && !n.attrs.style?.elements?.link?.color?.text) {
      warns.push(`wp:heading at offset ${n.m.position}: its text is a link with no link colour — it takes the theme's link colour, not the heading's (dev1, 09-12-2026: the browser's blue, rgb(0,0,238)). Set "style":{"elements":{"link":{"color":{"text":"inherit"}}}} (WordPress adds has-link-color and writes the CSS itself), or a colour of the design.`);
    }
  }
  return { errs, warns };
}

/**
 * Fixed px horizontal padding used to control text MEASURE.
 *
 * padding is a FIXED length: it does not shrink. Capping line length with it works at the width you
 * were looking at and fails at every narrower one. Measured failure: `padding-right: 260px` on a
 * <details> block consumed 260 of the ~327px usable inside a 375px phone (the store's mobile gutters
 * take 24px a side), so the questions rendered in a sliver and broke words mid-word. BOTH validators
 * passed, because both are static.
 *
 * ONLY px is judged. A `%`, `em`/`rem` or `var:preset|…` value shrinks with, or is owned by, its
 * container — none of them is the defect being caught here.
 *
 * Thresholds are grounded, not taste: the teaching corpus's own maximum is 80px (40+40 across 57
 * padding declarations), and a phone leaves ~327px (24px gutters then; ~343px with the 16px page edge shipped since plugin 1.2.1840). So >120px is already generous, and >=200px (or
 * >=150px on ONE side) cannot survive a phone under any layout. Below the error band it stays a
 * WARNING because the check cannot see the container width — see SKILL.md, "never enforce an
 * advisory rule as an error".
 */
const PX_ONLY = /^(-?[\d.]+)px$/;
function paddingPx(v) {
  const m = typeof v === "string" && v.match(PX_ONLY);
  return m ? parseFloat(m[1]) : null;   // null = not px = shrinks or theme-owned = not our business
}

/** Containers the skill paints sections and cards with. Deliberately NOT `cover`, whose core
 *  styles give its inner container its own inset -- flagging it would be a guess. */
const PAINTED_CONTAINERS = new Set(["group", "column"]);

/** Blocks that put TEXT directly against their parent's edge. */
const DIRECT_TEXT_BLOCKS = new Set([
  "heading", "paragraph", "list", "quote", "pullquote", "details", "preformatted", "verse", "table",
]);

/** A block given the store's padded width (its per-block Width mode: `cl-full-width-padded`, `cl-boxed-mode-padded`
 *  in className) is padded by the store's own CSS, phone value included — references/conversion-rules.md → "one
 *  owner of the width". It needs no horizontal padding of its own. */
const STORE_PADDED_WIDTH = /(^|\s)cl-(full-width|boxed-mode)-padded(\s|$)/;
const hasStorePaddedWidth = (attrs) => STORE_PADDED_WIDTH.test(String(attrs?.className || ""));

/** True when a side is left at zero: absent, empty, or an explicit 0. A preset or any non-px unit
 *  is REAL padding -- paddingPx returns null for those on purpose, so never read null as zero. */
function zeroSide(v) {
  if (v === undefined || v === null) return true;
  const s = String(v).trim();
  if (s === "") return true;
  if (/^0(px|rem|em|%)?$/.test(s)) return true;
  return paddingPx(v) === 0;
}

/** Does the block paint a SIDE edge of its own -- background, gradient, a full border, or a left or
 *  right border? Only then is its side boundary visible, and only then does zero horizontal padding
 *  become visible too.
 *  A top- or bottom-only border is a DIVIDER: it has no side edge for the text to touch, and a list of
 *  divider rows inside a padded card is correct with 0 horizontal padding on the rows. Counting it here
 *  failed the core-block rebuild of a real trust box with one false error per divider row (30-09-2026). */
function paintsAnEdge(attrs) {
  const style = attrs.style || {};
  const color = style.color || {};
  if (color.background || color.gradient) return true;
  if (attrs.backgroundColor || attrs.gradient) return true;
  const b = style.border || {};
  return Boolean(b.width || b.color || b.right || b.left);
}

/** Markers are a flat list, so walk forward to this block's own close and look at depth-0 children
 *  only. A block whose children are all CONTAINERS is fine -- those own their inset and are each
 *  checked in their own right. */
function hasDirectTextChild(markers, i) {
  if (markers[i].kind !== "open") return false;
  let depth = 0;
  for (let j = i + 1; j < markers.length; j++) {
    const m = markers[j];
    if (m.kind === "close") {
      if (depth === 0) return false;
      depth--;
      continue;
    }
    if (depth === 0 && DIRECT_TEXT_BLOCKS.has(m.name)) return true;
    if (m.kind === "open") depth++;
  }
  return false;
}

function checkHorizontalPadding(markers) {
  const errs = [];
  const warns = [];
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (m.kind === "close" || !m.attrs) continue;
    const pad = ((m.attrs.style || {}).spacing || {}).padding;
    const where = `wp:${m.name} at offset ${m.position}`;

    // ---- THE FLOOR. Runs BEFORE the bail below, because the defect shape is a padding object
    // carrying only top and bottom -- on which the old early-continue skipped the block entirely.
    if (PAINTED_CONTAINERS.has(m.name) && paintsAnEdge(m.attrs) && !hasStorePaddedWidth(m.attrs)) {
      const p = pad && typeof pad === "object" ? pad : {};
      if (zeroSide(p.left) && zeroSide(p.right) && hasDirectTextChild(markers, i)) {
        errs.push(`${where}: paints a background/border AND holds text directly, but sets no horizontal padding. The text will sit exactly ON the band's visible edge, both sides. The page width mode does NOT rescue this -- it insets the block INCLUDING its background, so the gap between the edge and the text stays 0 at every width mode and every viewport. Decide which of the three you meant: the PAGE should be this colour (use PUT /pages/{id}/plugin with background=var(--cl-page-bg-colorN) and drop this background), a full-width BAND (publish the page width_mode="none" AND pad this block), or a CARD (pad it and give it a radius). The corpus norm is 40px per side. Measured on a live store 20-09-2026: all SEVEN authored pages shipped "background-color:#ffffff;padding-top:72px;padding-bottom:80px" and every line touched the card edge.`);
      }
    }

    if (!pad || typeof pad !== "object") continue;
    const left = paddingPx(pad.left);
    const right = paddingPx(pad.right);
    if (left === null && right === null) continue;
    const sum = (left ?? 0) + (right ?? 0);
    const worst = Math.max(left ?? 0, right ?? 0);
    if (sum >= 200 || worst >= 150) {
      errs.push(`${where}: horizontal padding ${left ?? 0}px + ${right ?? 0}px = ${sum}px. A 375px phone leaves ~343px inside a store's page edge (16px a side as shipped since plugin 1.2.1840; a store may set its own), so this leaves ~${Math.max(0, 343 - sum)}px for content. Padding does NOT shrink — never use it to control line length. Use a constrained contentSize or a % column width instead (conversion-rules.md).`);
    } else if (sum > 120) {
      warns.push(`${where}: horizontal padding ${left ?? 0}px + ${right ?? 0}px = ${sum}px — fixed px padding does not shrink, and this leaves ~${343 - sum}px on a 375px phone inside a store's shipped page edge. Verify at a narrow viewport, or use a mechanism that shrinks (conversion-rules.md).`);
    }
  }
  return { errs, warns };
}

/**
 * A paragraph with a background and sides left unpadded. WordPress's block library prints
 * `:root :where(p.has-background){padding:1.25em 2.375em}` on every page, for any paragraph whose
 * background is set (a colour, a palette colour or a gradient), so each side the block leaves unset
 * renders padded anyway. Measured on one storefront (WordPress 7.1.2, 07-10-2026): 17px step-number
 * dots, drawn as 48x48 circles by page CSS, rendered as 80x48 ovals; both validators passed them.
 * WARNING, not an error: on a text panel that padding can be exactly what was meant. On a badge, pill
 * or dot, set every side yourself — 0 when the shape comes from elsewhere.
 */
function checkPaintedParagraphPadding(markers) {
  const warns = [];
  for (const m of markers) {
    if (m.kind === "close" || m.name !== "paragraph" || !m.attrs) continue;
    const color = (m.attrs.style || {}).color || {};
    if (!(color.background || color.gradient || m.attrs.backgroundColor || m.attrs.gradient)) continue;
    const pad = ((m.attrs.style || {}).spacing || {}).padding;
    if (typeof pad === "string" && pad.trim()) continue;
    const p = pad && typeof pad === "object" ? pad : {};
    const unset = ["top", "right", "bottom", "left"].filter((s) => p[s] === undefined || p[s] === null || String(p[s]).trim() === "");
    if (!unset.length) continue;
    warns.push(`wp:paragraph at offset ${m.position}: a background and no padding of its own on ${unset.join(", ")}, so WordPress pads ${unset.length === 4 ? "it" : "those sides"} anyway (1.25em top and bottom, 2.375em left and right: :root :where(p.has-background)). Right for a text panel; for a badge, pill or dot set style.spacing.padding on every side — 0 when the shape comes from elsewhere (block-supports.md → core/paragraph).`);
  }
  return warns;
}

/**
 * `var:preset|…` on a theme that has no presets.
 *
 * A preset string resolves through a preset SCALE in the theme's theme.json
 * (`settings.color.palette`, `typography.fontSizes`, `spacing.spacingSizes`). A theme that declares
 * none has no presets, so the value resolves to nothing and the padding/colour/size SILENTLY
 * VANISHES. Nothing errors; the design just quietly loses it.
 *
 * ⚠️ CORRECTED 19-09-2026: this said "the plugin's own `codbrand` companion theme ships no
 * theme.json at all". It ships one. The verdict for codbrand is unchanged — that file sets
 * default{Palette,FontSizes,SpacingSizes} to false and declares no scales, so presets still resolve
 * to nothing — but "has a theme.json" was never the right test, and reading it as one also implies
 * codbrand discards `blockGap`, which is false (`appearanceTools: true`).
 *
 * WARNING, not an error, and deliberately so: the same string is CORRECT on a block theme. The check
 * cannot know the destination, so it surfaces the dependency rather than forbidding it — see
 * references/theme-tokens.md, which makes discovering the theme step one.
 *
 * Safe by measurement: the teaching corpus contains ZERO `var:preset|` occurrences, so this cannot
 * fire on house-style markup.
 */
function checkPresetTokens(text) {
  const found = [...new Set(text.match(/var:preset\|[a-z-]+\|[a-zA-Z0-9-]+/g) ?? [])];
  if (found.length === 0) return [];
  return [
    `${found.length} theme-preset token(s) used (${found.slice(0, 3).join(", ")}${found.length > 3 ? ", …" : ""}) — these resolve ONLY where the theme declares a preset SCALE (settings.color.palette / typography.fontSizes / spacing.spacingSizes). A theme.json alone is not enough — the plugin's own codbrand has one but declares no scales, so they resolve to nothing there and the value silently vanishes. Confirm the destination's theme, or use literals — see references/theme-tokens.md.`,
  ];
}

/**
 * Six sequences must be \uXXXX-escaped inside block-comment JSON, because WordPress escapes them when
 * it serializes attributes (`serialize_block_attributes`, wp-includes/blocks.php).
 *
 * This defect is invisible to BOTH validators by construction: plain "--" still PARSES, so ground
 * truth passes and the page renders correctly today. It diverges only when the editor next re-saves
 * the post — long after delivery, with no error anywhere. A page using CSS custom properties hits it
 * on EVERY occurrence (22-27 in real conversions), which is exactly the kind of counting a human does
 * not do reliably. Hence a check rather than a paragraph.
 *
 * "--" errors because it is the one that can end the comment early: a "}" followed by a space and
 * "-->" inside a string value closes the comment there, and WordPress drops every attribute of that
 * block (measured on WordPress 7.1's parser, 15-09-2026; a lone "--" or "-->" still parses). The rest
 * warn because they only diverge. Each `esc` below is what the author must TYPE, so its backslash is
 * written twice: with one, JavaScript turns the escape into the very characters the message flags.
 * \" and \ are also escaped by WP but are not checked here — they are rare and hard to distinguish
 * from ordinary JSON escaping, so they stay documented rather than enforced.
 */
const JSON_COMMENT_ESCAPES = [
  { seq: "--", esc: "\\u002d\\u002d", hard: true,  why: 'a "} -->" inside a value ends the comment early' },
  { seq: "&",  esc: "\\u0026",        hard: false, why: "WP rewrites it on the next save" },
  { seq: "<",  esc: "\\u003c",        hard: false, why: "WP rewrites it on the next save" },
  { seq: ">",  esc: "\\u003e",        hard: false, why: "WP rewrites it on the next save" },
];

function checkCommentJsonEscaping(markers) {
  const errs = [];
  const warns = [];
  for (const m of markers) {
    if (!m.attrsRaw) continue;
    for (const { seq, esc, hard, why } of JSON_COMMENT_ESCAPES) {
      const n = m.attrsRaw.split(seq).length - 1;
      if (n === 0) continue;
      const msg =
        `wp:${m.name} at offset ${m.position}: ${n} unescaped "${seq}" inside the block-comment JSON — ` +
        `write "${esc}" instead. WordPress escapes it when it serializes (${why}), so this parses and ` +
        `renders correctly NOW but diverges the next time the editor saves the post. See ` +
        `references/block-supports.md → "Six sequences MUST be escaped inside block-comment JSON".`;
      (hard ? errs : warns).push(msg);
    }
  }
  return { errs, warns };
}

/**
 * Text outside every block. WordPress reads it as a Classic (freeform) block, and both the block editor and
 * WordPress's own validation accept that without a word — so a store's check page passes it too. In block
 * markup it is always a slip: a stray wrapper, a <style>, a paragraph left outside the root block.
 * Found 15-09-2026 by the side-by-side test behind SKILL.md step 5: the one case where the check page and the
 * local ground-truth validator disagree. Runs only on balanced markup, where the depth count means something.
 */
function checkHtmlOutsideBlocks(text, markers) {
  const issues = [];
  const report = (from, gap) => {
    const at = gap.search(/\S/);
    if (at !== -1) {
      issues.push(`HTML outside any block at offset ${from + at}: WordPress reads it as a Classic block, and the editor and a store's check page accept that silently — put it inside a block or remove it (starts: ${JSON.stringify(gap.trim().slice(0, 60))})`);
    }
  };
  let depth = 0;
  let cursor = 0;
  for (const m of markers) {
    if (depth === 0) {
      report(cursor, text.slice(cursor, m.position));
    }
    if (m.kind === "open") {
      depth++;
    } else if (m.kind === "close") {
      depth--;
    }
    cursor = text.indexOf("-->", m.position) + 3;
  }
  report(cursor, text.slice(cursor));
  return issues;
}

/**
 * A key written twice inside ONE object of a block-comment JSON. JSON.parse keeps only the LAST copy
 * and says nothing, so the first copy's values are silently lost. Found 15-09-2026 on a corpus
 * paragraph whose "margin" appeared twice: its margin-right vanished from the block's attributes, and
 * WordPress rewrote the block on the next save. findBlockMarkers() cannot see it — it parses.
 */
function duplicateKeysIn(raw) {
  const dups = [];
  const stack = []; // one Set of seen keys per open object, null per open array
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < raw.length && raw[j] !== '"') {
        j += raw[j] === "\\" ? 2 : 1;
      }
      let k = j + 1;
      while (k < raw.length && /\s/.test(raw[k])) {
        k++;
      }
      const top = stack[stack.length - 1];
      if (top instanceof Set && raw[k] === ":") {
        const key = raw.slice(i + 1, j);
        if (top.has(key)) {
          dups.push(key);
        } else {
          top.add(key);
        }
      }
      i = j;
    } else if (ch === "{") {
      stack.push(new Set());
    } else if (ch === "[") {
      stack.push(null);
    } else if (ch === "}" || ch === "]") {
      stack.pop();
    }
  }
  return dups;
}

function checkDuplicateJsonKeys(markers) {
  const issues = [];
  for (const m of markers) {
    if (!m.attrs) continue; // no JSON, or JSON that does not parse (already reported)
    for (const key of duplicateKeysIn(m.attrsRaw)) {
      issues.push(`wp:${m.name} at offset ${m.position}: key "${key}" appears twice in the same object of the block-comment JSON — JSON keeps only the last copy, so the first one's values are silently lost. Merge the two.`);
    }
  }
  return issues;
}

/** The entities an HTML attribute value realistically carries, decoded so it can be compared with JSON. */
function decodeHtmlAttr(value) {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * A block attribute written with the wrong type — most often a number written as a string, `"categoryId":"3"`.
 *
 * The two sides of WordPress disagree, which is why it survives: the server renders "3" (a number attribute only has
 * to pass is_numeric()), while the editor's parser keeps a value only when `typeof value === "number"` and otherwise
 * falls back to the declared default — so the next save writes the block WITHOUT it. Measured on one store
 * (13-10-2026): a category listing rendered right for two weeks, then showed every category's products once the page
 * had been re-saved. Nothing else sees it: WordPress's own check (c) does not count a wrong type as an invalid block,
 * and a dynamic (cl/…) block saves no HTML for the local ground truth to compare.
 *
 * The declared types belong to the destination, so they come in from it: `--block-types=<file>` is the store's own
 * registry, read on its check page (SKILL.md → "Embedding a plugin (cl/…) block", rule 2). With it, every block — core
 * and plugin — is checked, as an ERROR. Without it, a WARNING on the one shape that is never right: a quoted number in a
 * cl/ attribute named …Id or …PerPage (all 11 of the plugin's number attributes end that way and none of its string
 * attributes do — read in the six block.json files, 15-10-2026), plus a note that the types were not checked.
 */
// WordPress's own rule (@wordpress/blocks isOfType). A type a comment value cannot be judged by (rich-text, …) is
// left alone.
const JSON_TYPE_TESTS = {
  string: (v) => typeof v === "string",
  number: (v) => typeof v === "number",
  integer: (v) => typeof v === "number",
  boolean: (v) => typeof v === "boolean",
  array: (v) => Array.isArray(v),
  object: (v) => !!v && typeof v === "object" && !Array.isArray(v),
  null: (v) => v === null,
};
const fullBlockName = (name) => (name.includes("/") ? name : `core/${name}`);
const actualType = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
const QUOTED_NUMBER = /^\s*-?\d+(\.\d+)?\s*$/;

function checkAttributeTypes(markers, blockTypes) {
  const issues = [];
  for (const m of markers) {
    if (m.kind === "close" || !m.attrs) continue;
    const declared = blockTypes[fullBlockName(m.name)];
    if (!declared || typeof declared !== "object") continue;
    for (const [key, value] of Object.entries(m.attrs)) {
      const spec = declared[key];
      if (spec === undefined || spec === null) continue;                 // undeclared — not this check's job
      const isSpecObject = typeof spec === "object" && !Array.isArray(spec);
      if (isSpecObject && spec.source) continue;                         // WordPress reads it from the HTML, not the comment
      const want = isSpecObject ? spec.type : spec;
      const types = (Array.isArray(want) ? want : [want]).filter(Boolean);
      if (!types.length || types.some((t) => !JSON_TYPE_TESTS[t])) continue;
      if (types.some((t) => JSON_TYPE_TESTS[t](value))) continue;
      const numeric = types.some((t) => t === "number" || t === "integer");
      const fix = numeric && typeof value === "string" && QUOTED_NUMBER.test(value) ? ` Write "${key}":${Number(value)}.` : "";
      issues.push(`wp:${m.name} at offset ${m.position}: "${key}" is a ${actualType(value)} (${JSON.stringify(value)}) but this store's block declares ${types.join(" or ")}. The server may still render it, but the editor drops a wrongly typed attribute and the next save writes the block without it, at its default.${fix}`);
    }
  }
  return issues;
}

const NUMERIC_NAME = /(Id|PerPage)$/;

function checkQuotedNumbersInPluginBlocks(markers) {
  const issues = [];
  for (const m of markers) {
    if (m.kind === "close" || !m.attrs || !m.name.startsWith("cl/")) continue;
    for (const [key, value] of Object.entries(m.attrs)) {
      if (!NUMERIC_NAME.test(key) || typeof value !== "string" || !/^\s*-?\d+\s*$/.test(value)) continue;
      issues.push(`wp:${m.name} at offset ${m.position}: "${key}":"${value}" is a number written as a string — every cl/ attribute named …Id or …PerPage is declared a number. The server still renders it, but the editor drops it on the next save and the block falls back to its default. Write "${key}":${Number(value)}.`);
    }
  }
  return issues;
}

function pluginBlocksUnchecked(markers) {
  const names = [...new Set(markers.filter((m) => m.kind !== "close" && m.name.startsWith("cl/")).map((m) => m.name))];
  if (!names.length) return [];
  return [`${names.join(", ")}: attribute types not checked against this store — read its block types on the check page and pass them with --block-types=<file> (SKILL.md → "Embedding a plugin (cl/…) block", rule 2). WordPress's own checks do not flag a wrongly typed attribute.`];
}

/** A wp:heading's level; core/heading's default is 2. */
function headingLevel(m) {
  const level = Number(m.attrs?.level ?? 2);
  return Number.isInteger(level) && level >= 1 && level <= 6 ? level : null;
}

/**
 * A heading that skips a rank (an h2 followed by an h4). The skill's rule (conversion-rules.md →
 * Accessibility) is descending levels without gaps: a screen-reader user who moves by heading meets an h4
 * with no h3 above it. A WARNING — W3C's page-structure tutorial says skipped ranks "should be avoided where
 * possible", not that they fail WCAG on their own. Measured on one storefront (01-11-2026): its contact page
 * went h1 → h3 where every other page used h2 for the same kind of section.
 */
function checkHeadingLevels(markers) {
  const issues = [];
  let prev = null;
  for (const m of markers) {
    if (m.kind === "close" || m.name !== "heading") continue;
    const level = headingLevel(m);
    if (level === null) continue;
    if (prev !== null && level > prev + 1) {
      const missing = level - prev === 2 ? `an h${prev + 1}` : `h${prev + 1}–h${level - 1}`;
      issues.push(`wp:heading at offset ${m.position}: h${prev} → h${level} skips ${missing}. Headings descend one level at a time — make it an h${prev + 1}, or give it the level its section's other headings use.`);
    }
    prev = level;
  }
  return issues;
}

/**
 * The page's h1 (conversion-rules.md → "The page's ONE <h1> comes from its hero pattern"). How many the
 * content may hold depends on where it lands, so this runs only with --target:
 *   pages             exactly one — the theme prints no page title unless the page's show_title is on
 *   pages-with-title  none — the theme prints the shown title as the h1
 *   products          none — the product page prints the product's title as its h1 (read on a store, 01-11-2026)
 *   custom_blocks     none expected — a custom block shows on pages that carry their own h1 (a warning)
 * Measured on one storefront (01-11-2026): its Home and Shop shipped with no h1 at all, every check green.
 */
const TARGETS = ["pages", "pages-with-title", "products", "custom_blocks"];

function checkH1ForTarget(markers, target) {
  const errs = [];
  const warns = [];
  if (!target) return { errs, warns };
  const h1s = markers.filter((m) => m.kind !== "close" && m.name === "heading" && headingLevel(m) === 1);
  const at = h1s.map((m) => m.position).join(", ");
  if (target === "pages") {
    if (!h1s.length) {
      errs.push(`no h1 on this page — its one h1 is the hero's heading ("level":1). The theme prints no title unless the page's show_title is on; then pass --target=pages-with-title and write none. Without an h1, screen readers and search engines get no topic for the page (WCAG 2.4.6).`);
    } else if (h1s.length > 1) {
      warns.push(`${h1s.length} h1s on this page (offsets ${at}) — keep one, the hero's, and make the others h2.`);
    }
  } else if (h1s.length) {
    const why = target === "pages-with-title" ? "the page shows its title, which the theme prints as the h1"
      : target === "products" ? "the product page prints the product's title as its h1"
      : "a custom block shows on pages that carry their own h1";
    (target === "custom_blocks" ? warns : errs).push(`h1 at offset ${at} — ${why}. Start this content at h2.`);
  }
  return { errs, warns };
}

/**
 * Characters per line of body text, from audit_design.mjs's own estimate (one implementation, two readers):
 * above LINE_LENGTH_MAX a WARNING here, beside the other findings, rather than only in the advisory block. An
 * ESTIMATE — the message says so and asks for the rendered measurement. Measured on one storefront
 * (01-11-2026): 13px body in a 640px column read 105–119 characters per line on seven pages, with the advisory
 * (then at 90) as the only signal.
 */
function checkLineLength(markup) {
  let measures;
  try {
    measures = collectDesign(markup).measures;
  } catch {
    return [];
  }
  const long = measures.filter((m) => m.chars > LINE_LENGTH_MAX && m.textLen > LINE_LENGTH_MAX);
  if (!long.length) return [];
  const worst = long.reduce((a, b) => (b.chars > a.chars ? b : a));
  const fit = Math.round(LINE_LENGTH_MAX * worst.size * GLYPH_EM);
  return [`~${worst.chars} characters per line ESTIMATED (${worst.size}px text at ${worst.width})` +
    (long.length > 1 ? ` — ${long.length} paragraphs over ${LINE_LENGTH_MAX}` : "") +
    `. Body text reads best at 45-75 characters; WCAG 1.4.8 names ${LINE_LENGTH_MAX} as the limit. Narrow the measure to about ${fit}px at ${worst.size}px, or raise the size. The count assumes an average glyph of half the font size — measure the longest line on the rendered page before calling it fixed (SKILL.md checklist).`];
}

/**
 * A wp:details padded vertically. The block's padding lands on <details>, so it pads the whole row while only
 * the one-line <summary> opens it: measured on one storefront (01-11-2026), the clickable summary was 17px of a
 * 50px row, and a click 6px into the row did nothing. core/details has no setting for the summary, so its
 * padding is handed-over CSS — references/snippets.md §10. A WARNING.
 */
function checkDetailsRowPadding(markers) {
  const warns = [];
  for (const m of markers) {
    if (m.kind === "close" || m.name !== "details" || !m.attrs) continue;
    const pad = m.attrs.style?.spacing?.padding;
    const padded = typeof pad === "string" ? !zeroSide(pad)
      : Boolean(pad) && (!zeroSide(pad.top) || !zeroSide(pad.bottom));
    if (!padded) continue;
    warns.push(`wp:details at offset ${m.position}: its padding pads the whole row, but only the one-line <summary> opens it, so most of the row does nothing when tapped. Leave the block's top and bottom padding at 0 and pad the summary with the FAQ snippet's handed-over CSS (references/snippets.md §10).`);
  }
  return warns;
}

/**
 * THE VALIDATOR. Takes MARKUP, not a path — so an agent can check what it just generated without
 * writing a file first, which is the whole point of the corpus/output split: what the agent produces
 * is its own business, and this skill only has to be able to tell it whether the markup is sound.
 * Everything below this function is file plumbing over the top of it.
 *
 * options.blockTypes — the destination's declared attribute types ({ "<block>": { "<attr>": type | {type, source} } }),
 * as the store's check page returns them. Optional; see checkAttributeTypes.
 * options.blockGapSupported — true once the author has detected that the destination renders blockGap; see
 * checkBlockGapReliance.
 * options.target — where the content lands (one of TARGETS); it decides how many h1s it may hold. Optional; see
 * checkH1ForTarget.
 * options.placement — for a custom block, the surface it is placed on (one of PLACEMENTS); on a product page a row of
 * boxes sits in a narrow column. Optional; see checkBoxRowGrid.
 * options.coverSizesDrawn — true once the store's docs say it writes a cover's sizes from its drawn width; see
 * checkCoverPhoneCrop.
 */
export function validateMarkup(markup, options = {}) {
  const errors = [];
  const warnings = [];

  const markers = findBlockMarkers(markup);
  for (const m of markers) {
    if (m.attrsError) errors.push(m.attrsError);
  }
  for (const issue of checkDuplicateJsonKeys(markers)) errors.push(issue);

  const balance = validateBalance(markers);
  if (!balance.ok) {
    errors.push(balance.error);
  } else {
    for (const issue of checkBlockSerialization(markup, markers)) errors.push(issue);
    for (const issue of checkCodBrand(markup, markers)) errors.push(issue);
    for (const issue of checkClassNameOnRoot(markup, markers)) errors.push(issue);
    for (const issue of checkBorderColorClass(markup, markers)) errors.push(issue);
    for (const issue of checkFragmentTargets(markup, markers)) errors.push(issue);
    for (const issue of checkHtmlOutsideBlocks(markup, markers)) errors.push(issue);
    for (const issue of checkDividerRowsGap(markers)) warnings.push(issue);
    for (const issue of checkGapBuildRule(markers, options.blockGapSupported === true)) warnings.push(issue);
    for (const issue of checkBoxRowGrid(markers, options)) warnings.push(issue);
    for (const issue of checkCustomBlockOuterSpace(markers, options)) warnings.push(issue);
    for (const issue of checkNestedColumnsMinHeight(markers)) warnings.push(issue);
    const cards = checkCardLinks(markup, markers);
    for (const issue of cards.errs) errors.push(issue);
    for (const issue of cards.warns) warnings.push(issue);
  }
  const imgs = checkImageAlt(markup, markers, balance.ok);
  for (const issue of imgs.errs) errors.push(issue);
  for (const issue of imgs.warns) warnings.push(issue);
  for (const issue of checkCoverPhoneCrop(markers, options)) warnings.push(issue);
  for (const issue of checkSpacingScale(markers)) warnings.push(issue);

  for (const issue of checkHtmlCorruption(markup, false)) errors.push(issue);
  for (const issue of checkInlineStyleWhitelist(maskHtmlBlocks(markup))) errors.push(issue);
  const html = checkHtmlBlockContent(markup);
  for (const issue of html.errs) errors.push(issue);
  for (const issue of html.warns) warnings.push(issue);
  for (const issue of checkStyleScriptElements(markup)) errors.push(issue);
  for (const issue of checkDeadLinks(markup)) errors.push(issue);
  for (const issue of checkEmojiPlaceholders(markup)) warnings.push(issue);
  for (const issue of checkBlockGapReliance(markup, balance.ok ? markers : null, options.blockGapSupported === true)) warnings.push(issue);
  for (const issue of checkDroppedBlockGap(markers)) errors.push(issue);
  for (const issue of checkTypefaceSet(markup, markers)) warnings.push(issue);
  for (const issue of checkEmptyColumns(markers)) warnings.push(issue);
  for (const issue of checkPaintedParagraphPadding(markers)) warnings.push(issue);
  for (const issue of checkPresetTokens(markup)) warnings.push(issue);
  for (const issue of checkHeadingLevels(markers)) warnings.push(issue);
  for (const issue of checkDetailsRowPadding(markers)) warnings.push(issue);
  for (const issue of checkLineLength(markup)) warnings.push(issue);
  const h1 = checkH1ForTarget(markers, options.target);
  for (const issue of h1.errs) errors.push(issue);
  for (const issue of h1.warns) warnings.push(issue);
  const hpad = checkHorizontalPadding(markers);
  const esc = checkCommentJsonEscaping(markers);
  for (const issue of esc.errs) errors.push(issue);
  for (const issue of esc.warns) warnings.push(issue);
  for (const issue of hpad.errs) errors.push(issue);
  for (const issue of hpad.warns) warnings.push(issue);
  if (options.blockTypes) {
    for (const issue of checkAttributeTypes(markers, options.blockTypes)) errors.push(issue);
  } else {
    for (const issue of checkQuotedNumbersInPluginBlocks(markers)) warnings.push(issue);
    for (const issue of pluginBlocksUnchecked(markers)) warnings.push(issue);
  }

  return { errors, warnings };
}

/** One example folder: <category>/<name>/content.html */
function validateExample(folderPath, options = {}) {
  const name = path.basename(folderPath);
  const category = path.basename(path.dirname(folderPath));
  const rel = `${category}/${name}`;
  const file = path.join(folderPath, CONTENT_FILE);

  const errors = [];
  const warnings = [];

  if (!CATEGORIES.has(category)) {
    errors.push(`category "${category}" is not one of: ${[...CATEGORIES].join(", ")}`);
  }
  if (!existsFile(file)) {
    errors.push(`missing ${CONTENT_FILE}`);
    return { path: rel, category, name, status: "error", errors, warnings };
  }

  const r = validateMarkup(readFileSafe(file) ?? "", options);
  errors.push(...r.errors);
  warnings.push(...r.warnings);

  return { path: rel, category, name, status: errors.length === 0 ? "ok" : "error", errors, warnings };
}

function walkExamples(root) {
  const out = [];
  if (!existsDir(root)) return out;
  for (const category of fs.readdirSync(root).sort()) {
    if (category.startsWith(".") || category.startsWith("_")) continue;
    const catPath = path.join(root, category);
    if (!existsDir(catPath)) continue;
    for (const name of fs.readdirSync(catPath).sort()) {
      if (name.startsWith(".")) continue;
      const p = path.join(catPath, name);
      if (existsDir(p)) out.push(p);
    }
  }
  return out;
}

/**
 * The design audit is ADVISORY, and until now NOTHING ran it — only a sentence in SKILL.md asked
 * the agent to. Prose has already failed this project three times (blockGap, the typeface rule,
 * the boundary rule), so the findings ride along in THIS output instead: every publish route must
 * run this validator, so the agent sees them without being asked.
 *
 * They never touch errorCount and never change the exit code — a design opinion must not block a
 * publish. Imported lazily because a static import would be circular (audit_design.mjs imports
 * findBlockMarkers from this file), and wrapped so an audit failure can never break validation.
 */
async function designFindings(markup) {
  try {
    const audit = await import("./audit_design.mjs");
    // Line length is a warning of this validator now (checkLineLength), so it is not repeated here.
    return audit.analyse(audit.collect(markup)).filter((f) => f.id !== "line-length").map((f) => `[${f.severity}] ${f.message}`);
  } catch {
    return [];
  }
}

/**
 * `[markup file or examples dir] [--block-types=<file>] [--block-gap=supported] [--target=<where it lands>]
 * [--placement=<surface>] [--cover-sizes=drawn]`, each also as `--option value`. An option's value is never taken for
 * the markup file.
 */
function parseArgs(argv) {
  let target = null;
  let typesFile = null;
  let blockGap = null;
  let landsOn = null;
  let placedOn = null;
  let coverSizes = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--block-types") { typesFile = argv[++i] ?? ""; continue; }
    if (a.startsWith("--block-types=")) { typesFile = a.slice("--block-types=".length); continue; }
    if (a === "--block-gap") { blockGap = argv[++i] ?? ""; continue; }
    if (a.startsWith("--block-gap=")) { blockGap = a.slice("--block-gap=".length); continue; }
    if (a === "--target") { landsOn = argv[++i] ?? ""; continue; }
    if (a.startsWith("--target=")) { landsOn = a.slice("--target=".length); continue; }
    if (a === "--placement") { placedOn = argv[++i] ?? ""; continue; }
    if (a.startsWith("--placement=")) { placedOn = a.slice("--placement=".length); continue; }
    if (a === "--cover-sizes") { coverSizes = argv[++i] ?? ""; continue; }
    if (a.startsWith("--cover-sizes=")) { coverSizes = a.slice("--cover-sizes=".length); continue; }
    if (a.startsWith("--")) continue;
    if (target === null) target = a;
  }
  return { target, typesFile, blockGap, landsOn, placedOn, coverSizes };
}

/** --cover-sizes takes one value, `drawn`, given once the store's docs say it writes a cover's sizes from its drawn width. */
function readCoverSizes(value) {
  if (value === null) return { coverSizesDrawn: false };
  if (value === "drawn") return { coverSizesDrawn: true };
  return { error: `--cover-sizes: "${value}" is not a value this validator knows. Pass --cover-sizes=drawn once the store's api docs say it writes a cover's sizes from its drawn width (media_upload → "A cover block's photo"; references/responsive.md → "A cover photo on phones"); until then leave it out.` };
}

/** --placement names the surface a custom block is placed on, as the placements door names it. Unknown → an error. */
function readPlacement(value) {
  if (value === null) return { placement: null };
  if (PLACEMENTS.includes(value)) return { placement: value };
  return { error: `--placement: "${value}" is not one of ${PLACEMENTS.join(", ")} — the surface a custom block is placed on (its placement's consumer_compo, /docs/custom_block_placements).` };
}

/** --target names where the content lands (SKILL.md step 2). An unknown value is an error, never a silent skip. */
function readTarget(value) {
  if (value === null) return { target: null };
  if (TARGETS.includes(value)) return { target: value };
  return { error: `--target: "${value}" is not one of ${TARGETS.join(", ")} — the resource the content is written to (SKILL.md step 2), or pages-with-title for a page that shows its title.` };
}

/** --block-gap takes one value, `supported`, given once support is detected. Any other value is an error, never a silent skip. */
function readBlockGap(value) {
  if (value === null) return { blockGapSupported: false };
  if (value === "supported") return { blockGapSupported: true };
  return { error: `--block-gap: "${value}" is not a value this validator knows. Pass --block-gap=supported once you have detected that the destination renders blockGap (references/snippets.md → "Detect it BEFORE you choose a spacing strategy"); until then leave it out.` };
}

/** The store's declared types, from the file --block-types names. An unusable file is an error, never a silent skip. */
function loadBlockTypes(file) {
  if (file === null) return { blockTypes: null };
  try {
    const json = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), file), "utf8"));
    if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("expected an object keyed by block name");
    return { blockTypes: json };
  } catch (e) {
    return { error: `--block-types: cannot use "${file}" (${e.message}). Pass the JSON the store's check page returns (SKILL.md → "Embedding a plugin (cl/…) block", rule 2).` };
  }
}

async function main() {
  const { target: arg, typesFile, blockGap, landsOn, placedOn, coverSizes } = parseArgs(process.argv.slice(2));
  const types = loadBlockTypes(typesFile);
  const gap = readBlockGap(blockGap);
  const lands = readTarget(landsOn);
  const placed = readPlacement(placedOn);
  const sizes = readCoverSizes(coverSizes);
  const optionErrors = [types.error, gap.error, lands.error, placed.error, sizes.error].filter(Boolean);
  const options = { blockTypes: types.blockTypes, blockGapSupported: gap.blockGapSupported, target: lands.target, placement: placed.placement, coverSizesDrawn: sizes.coverSizesDrawn };

  // SINGLE-FILE MODE — validate one markup file (what an agent just generated).
  if (arg && existsFile(path.resolve(process.cwd(), arg))) {
    const file = path.resolve(process.cwd(), arg);
    const markup = readFileSafe(file) ?? "";
    const r = validateMarkup(markup, options);
    r.errors.unshift(...optionErrors);
    const design = await designFindings(markup);
    process.stdout.write(JSON.stringify({
      tool: { name: "validate_pattern", version: "1.0.0" },
      mode: "file",
      file,
      errorCount: r.errors.length,
      warningCount: r.warnings.length,
      errors: r.errors,
      warnings: r.warnings,
      designAdvisory: design,
    }, null, 2) + "\n");
    process.exit(r.errors.length > 0 ? 1 : 0);
  }

  // CORPUS MODE — validate the teaching examples that ship with the skill.
  const root = arg ? path.resolve(process.cwd(), arg) : EXAMPLES_ROOT;
  if (!existsDir(root)) {
    process.stdout.write(JSON.stringify({
      tool: { name: "validate_pattern", version: "1.0.0" },
      error: `examples root not found at ${root}. Pass a markup file, or a directory of <category>/<name>/${CONTENT_FILE}.`,
    }, null, 2) + "\n");
    process.exit(1);
  }

  if (optionErrors.length) {
    process.stdout.write(JSON.stringify({ tool: { name: "validate_pattern", version: "1.0.0" }, error: optionErrors.join(" ") }, null, 2) + "\n");
    process.exit(1);
  }
  const results = walkExamples(root).map((p) => validateExample(p, options));
  for (const r of results) {
    const f = path.join(root, r.path.split("/").join(path.sep), CONTENT_FILE);
    r.designAdvisory = await designFindings(readFileSafe(f) ?? "");
  }
  const errorCount = results.filter((r) => r.status === "error").length;
  const warningCount = results.reduce((a, r) => a + r.warnings.length, 0);

  process.stdout.write(JSON.stringify({
    tool: { name: "validate_pattern", version: "1.0.0" },
    mode: "corpus",
    root,
    count: results.length,
    errorCount,
    warningCount,
    examples: results,
  }, null, 2) + "\n");
  process.exit(errorCount > 0 ? 1 : 0);
}
// Run only when invoked directly. Without this guard, `import`ing this module (audit_design.mjs
// reuses findBlockMarkers) would execute a full corpus validation as a side effect.
// COMPARE REAL PATHS, NOT AS-TYPED ONES. Node resolves symlinks in `import.meta.url` but leaves
// `process.argv[1]` exactly as invoked. When this skill is reached through a SYMLINK (e.g.
// ~/.claude/skills/<skill> linked to a clone), that is how every agent runs it -- and the two
// sides never matched, the main block was skipped, and the script exited 0 having checked
// NOTHING. Measured 20-09-2026: a file with real errors passed silently through the symlink and
// failed correctly via the real path. Reported by a merchant build that published unvalidated
// markup believing it had passed.
const __realPath = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
if (process.argv[1] && __realPath(process.argv[1]) === __realPath(fileURLToPath(import.meta.url))) {
  main();
}

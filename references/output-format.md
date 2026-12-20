# Output Format

What you produce is **one file of block markup** and four facts about it: a title, a slug, which
resource it belongs on, and the width the page should render at — plus a fifth only when something
could not be a block setting: the **forced CSS or JavaScript**, with its level and the class it hooks
(below). That is the whole deliverable. There is no pattern header, no `.php` twin, no folder
convention, and no library to add it to.

The file plus those four facts is everything a publish needs — with the fifth applied at its level
when there is one — whatever route does the publishing:

```
content     →  out/crepiere-landing.html          (the markup file, read by path)
title       →  "Crêpière Électrique 6 Baghrir"
slug        →  crepiere-electrique-landing
target      →  pages
width_mode  →  none                               (full-bleed; "" inherits the theme default)
```

How they are handed over is route-specific — an MCP tool call, a REST request body, WP-CLI flags, or
the editor's own fields. The reference publisher that ships alongside this skill takes all four, as
`--content` / `--title` / `--slug` / `--target` / `--width-mode`. *(An earlier version of this page
said it had no width flag and that the width was a manual second call on that route; the flag was
added 19-09-2026 and the publisher now makes the `PATCH {id}/plugin` call itself.)* On a route with
no width of its own, it stays a second call: `PATCH pages/{id}/plugin {"width_mode": "…"}`. State
the value in your report either way — an unstated width is the one that silently comes back inset.

## The markup file

Raw block markup. Literal text. No PHP, no escaping calls, no header comment. It is exactly what you
would paste into the block editor's code view, and exactly what the API stores byte-for-byte.

```html
<!-- wp:group {"className":"cod-brand","align":"full","style":{"spacing":{"padding":{"top":"var:preset|spacing|80","bottom":"var:preset|spacing|80","left":"var:preset|spacing|50","right":"var:preset|spacing|50"}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group cod-brand alignfull" style="padding-top:var(--wp--preset--spacing--80);padding-right:var(--wp--preset--spacing--50);padding-bottom:var(--wp--preset--spacing--80);padding-left:var(--wp--preset--spacing--50)">
  <!-- wp:heading {"textAlign":"center","level":1,"fontSize":"xx-large"} -->
  <h1 class="wp-block-heading has-text-align-center has-xx-large-font-size">Big bold headline</h1>
  <!-- /wp:heading -->

  <!-- wp:paragraph {"align":"center"} -->
  <p class="has-text-align-center">A single supporting line that pitches the page.</p>
  <!-- /wp:paragraph -->
</div>
<!-- /wp:group -->
```

**Where you keep that file is your own business.** A scratch directory, a temp path, wherever — it is
read by path and nothing looks for it in any particular place. This skill commits it nowhere, and once
published the site's own revision history is the durable copy.

## The four facts (and the optional fifth)

| | | |
|---|---|---|
| **title** | The human-readable name. | Shown in the site's admin list. |
| **slug** | **The identity.** | Most routes look this slug up on the live site: found → UPDATE that row, absent → CREATE. That is the entire mechanism behind "re-publishing updates instead of duplicating", so a changed slug creates a second page rather than editing the first. Usually defaults to the slugified title — confirm it for your route. |
| **target** | Which resource the content lands on. | The names below are a CodBrand storefront's; another destination will have its own set. |
| **width_mode** | How wide the content renders. | `""` inherits the theme default (`cl-full-width-padded` on codbrand — a gutter on both sides), **`none`** removes the wrapper for true edge-to-edge, or name one of the four store width classes. **A banded, full-bleed layout needs `none`** — `align:"full"` alone cannot escape the wrapper's padding, and **no store setting controls an ordinary page's width**, so if you do not deliver this value nobody else will. See `conversion-rules.md` → "`align:\"full\"` does NOT mean full-bleed". A destination without per-page width simply ignores it. |
| *forced CSS / JS* | Only what no block setting can express — a hover (not a button's: `block-supports.md`), an animation, a `::before`, a breakpoint of your own (a phone or tablet value is a setting: `responsive.md`). Most deliveries have none. | The code, **the level it goes on** (the narrowest one that reaches every place the content shows — a page, a product, the design of the one surface a custom block sits on, or the store) and **the class it hooks**, set on the block as `className`. Merge into what the level already holds; never overwrite. Never a block's own "Custom CSS" field — it does not survive a save through an API. Rule: `SKILL.md` step 6; long form: `procedure-in-full.md` → step 6. |

## Choosing the target

**Where content lands is the DESTINATION's fact, not this skill's** — get it from the destination
(step 0), because it changes with that site. On a CodBrand storefront the answer is
`/cl-api/v1/docs/dynamic_components/chapters/where_your_content_is_rendered`; the short version is:

- **`pages`** — your markup IS the page. You own everything on it.
- **`products`** — the plugin renders its own product UI (gallery, price, quantity offers,
  add-to-cart) and your content is appended **BELOW** it. Do not write a second hero, a second price,
  or your own order button; use the plugin's real one.
- **`custom_blocks`** — a reusable fragment, shown wherever it is placed: on a CodBrand storefront through
  its placements door (`/cl-api/v1/docs/custom_block_placements` — writing the block shows it nowhere).
  Authored and checked exactly like a page, and placed to render WITH the page — a block loaded after the
  page loses the CSS behind its layout settings (`SKILL.md` step 2). **The host may draw around it:** a
  placement can wear a frame, or a collapsible header and body, from the store's design, while other routes
  show the block bare — the doc says which. So decide who draws the box before you write it: no card of the
  content's own where the host frames it, or a placement whose look you choose to fit a content that draws
  its own — never both, which shows as a box inside a box. **The same for its side gutter:** inside a host
  that already pads (a product page's info column, a box in the checkout), the block takes no side padding of
  its own. Measured on one store (01-11-2026): a custom block's own side padding, added to the host's 20px,
  put its heading 16px further in than everything around it on phones. **And for the space above and below it:** the
  placement carries it (its box design's padding, the store's space settings), never the block's root top / bottom
  padding or margin as well. Two sides that add switch to phones at different widths — a CodBrand store's own spaces
  below 768px, a block's `"@tablet"` up to 782px (`responsive.md` → "A different value on phones or tablets") — so at
  768–782px the sum is a phone step plus a computer step, off the steps. Measured on one store (02-12-2026): a custom
  block's root padding-top 32px (24 in both states), first in a product page's bottom zone (32 / 24px), read 48 / 56 /
  64 / 64px at 390 / 768 / 1024 / 1440; with the space moved to the placement's box design (32, 24 on phones) and the
  block's padding removed, 48 / 64 / 64 / 64. A painted root's padding is inside its own paint, not between it and
  its neighbours. *(Corrected 16-10-2026: this said the merchant places it "from the plugin's admin".)*

On any other destination, establish the equivalent before authoring. If you cannot, assume your
content owns the whole page and has to say everything itself.

## What is NOT in scope any more

The two-file `pattern.html` + `pattern.php` format is retired, along with the WordPress pattern file
header (`Title:` / `Slug:` / `Categories:` / `Viewport Width:` …) and the `esc_html_e()` translation
wrapping that went with it.

**Why:** those existed to make a file that a *theme* could auto-register from its `/patterns` folder.
Delivery is now the API, and **the API cannot register a theme pattern** — theme patterns are PHP
files read off disk by the theme, so writing one requires filesystem access to the active theme,
which no REST endpoint of ours (or WordPress core's) offers. Keeping a `.php` twin meant maintaining
a second copy of every byte, kept in step by a drift check, for a delivery route we do not use.

If a theme-registered pattern is ever genuinely wanted, that is a file dropped into a theme by hand —
a different job from this skill, not a variant of it.

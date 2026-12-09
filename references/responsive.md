# Responsive Without Custom CSS

Native blocks already handle mobile. Use them correctly and the pattern is responsive by default.

## Core rules

1. **No media queries of your own.** Patterns must not include `<style>` tags. A value that changes on phones or tablets is the block's own `"@mobile"` / `"@tablet"` setting (WordPress 7.1, "A different value on phones or tablets" below), at WordPress's sizes; a breakpoint of the design's own is a theme.json or custom-CSS concern — not a pattern concern.
2. **`wp:columns` auto-stacks** below 782px (default). Don't fight it. Don't set `isStackedOnMobile:false` unless the design specifically needs side-by-side at all sizes (rare).
3. **`wp:group` with flex + `flexWrap:"wrap"`** lets children wrap to new rows when horizontal space is tight. Use this for logo rows, badge rows, button rows.
4. **Padding: prefer a preset ONLY on a block theme.** `var:preset|spacing|XX` scales on mobile *when the theme defines it* — a block theme's `theme.json` typically does. On a **CLASSIC theme there are no presets**, so `var:preset|…` resolves to nothing and the padding silently vanishes; the plugin's own `codbrand` companion theme is classic. Discover which you are on first (`theme-tokens.md`), then use presets or literals accordingly. *(An earlier version of this rule said "prefer presets over fixed `px`" unconditionally — that is wrong on half of all destinations.)*
5. **Use `align:"full"` for full-width sections, `align:"wide"` or no align for content-width sections.** ⚠️ **On a CodBrand storefront `align:"full"` does NOT produce full-BLEED** — the store's width mode owns the page gutters and the theme's only rule is `.alignfull { max-width: none }`, which cannot escape a parent's padding. Measured: 80px gutters on desktop, 24px on mobile. Read `conversion-rules.md` → "`align:\"full\"` does NOT mean full-bleed" before promising an edge-to-edge design. *(An earlier version of this rule said "full-bleed"; the class is correct markup, the promise was not.)*

## Common responsive patterns

### Logo / badge row that wraps
```json
"layout": {
  "type": "flex",
  "flexWrap": "wrap",
  "justifyContent": "space-between"
}
```
Gap is controlled by `style.spacing.blockGap`.

### 3-column card grid → 1-column on mobile
Use `wp:columns` with three `wp:column` children. Auto-stacks. No extra config.

### Side-by-side that should stay side-by-side (e.g. icon + label)
```json
"layout": { "type": "flex", "verticalAlignment":"center" }
```
With `flexWrap:"nowrap"` if absolutely needed.

### Hero with image and text, image on left desktop / above on mobile
Use `wp:media-text`. `mediaPosition:"left"` or `"right"`. Below 600px it stacks, image above the text, while
`isStackedOnMobile` is on — the default. Its text keeps an 8% inset on each side even when stacked
(`block-supports.md` → `core/media-text`). *(Corrected 16-10-2026: this line said it stacks "above" 600px.)*

### A different value on phones or tablets — `"@mobile"` / `"@tablet"` (WordPress 7.1)

A block's own style settings can take a second value for phones and one for tablets: the same `style` keys,
nested under `"@mobile"` or `"@tablet"`. It is a block setting, so the merchant can change it: in the editor's
device menu (top bar) → Tablet or Mobile with **Responsive styles** on, the sidebar says "Style changes apply to the
Mobile viewport." and shows these values — and the editor writes exactly this shape.

```html
<!-- wp:group {"style":{"spacing":{"blockGap":"80px"},"@mobile":{"spacing":{"blockGap":"48px"}}},"layout":{"type":"default"}} -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>First</p>
<!-- /wp:paragraph -->

<!-- wp:paragraph -->
<p>Second</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->

<!-- wp:group {"style":{"color":{"background":"#ede9fe"},"spacing":{"padding":{"top":"12px","right":"48px","bottom":"12px","left":"48px"}},"@tablet":{"spacing":{"padding":{"left":"32px","right":"32px"}}},"@mobile":{"spacing":{"padding":{"left":"20px","right":"20px"}}}},"layout":{"type":"default"}} -->
<div class="wp-block-group has-background" style="background-color:#ede9fe;padding-top:12px;padding-right:48px;padding-bottom:12px;padding-left:48px"><!-- wp:paragraph -->
<p>Padded 48px, 32px on tablets, 20px on phones</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->
```

- **Write only the comment JSON.** The saved HTML keeps the base value; WordPress prints the phone and tablet values as
  scoped CSS when it renders the page. Set only what changes: a side left out keeps the base value.
- **The sizes are WordPress's** — phone up to 480px, tablet 481–782px, unless the theme sets its own
  (`settings.viewport`) — the same as "Phones only, or not on phones" below, not a store's own phone width (767px on a
  CodBrand storefront, whose 481–767px is WordPress's tablet).
- **A space that differs on phones is always written this way** (since 25-11-2026): the store's step on computers
  as the value, its phone step in `"@mobile"`, and in `"@tablet"` the phone step **when the store's computer steps have
  it too** — a store's phone is narrower than 768px, so WordPress's tablet range (481–782px) is mostly the store's
  phone, but at 768–782px the store is on its computer steps. A phone step the computer steps lack takes, in
  `"@tablet"`, the nearest value both lists share (a tie to the larger). On the shipped Spacing designs that is only
  Group's 20px → 24 (both lists share 8 / 12 / 16 / 24 / 48px). Measured on one store (02-12-2026): a grid gap of 64px
  with 20 in both states read 20px at 768, off the computer steps (the store's live check, L6); with 48 in
  `"@tablet"`, nothing at 768. The steps come from the
  store's Spacing designs (`theme-tokens.md` → "Spacing comes from the store's Spacing designs"); a loose value above
  20px takes `max(20, the scale step nearest 0.7 × the computer value)` on phones, 20px or less stays the same (the
  spacing laws' phone rule). A `clamp()` ramps through values off the scale between its ends (next section), so (a)
  warns on one in a space. Measured on dev1 (WordPress 7.1, 25-11-2026): a gap of 16px with 12px in both states gave
  12 / 12 / 16 / 16px at 390 / 768 / 1024 / 1440. Measured on one store (dev1, WordPress 7.1.4, 16-11-2026) at 390 / 600 / 768 / 1423px: the gap above
  48 / 80 / 80 / 80, the padding 20 / 32 / 32 / 48, a margin 64 with a phone value of 24 → 24 / 64 / 64 / 64. All pass
  both validators.
- **Except where the space touches one the store draws.** A CodBrand store's own spaces (zones, placements, Spacing
  designs) switch to phones below 768px, `"@tablet"` up to 782px: a block's space that ADDS to the store's reads a
  phone step plus a computer step at 768–782px. Set such a space on one side only — the store's (a custom block's
  placement, its box design): `output-format.md` → `custom_blocks`, measured there (56px at 768 where 48 / 64 were
  meant). Inside the block, both sides are WordPress's and the rule above holds.
- **A gap must still be a fixed length here** — a `clamp()` in `"@mobile"` is dropped like any other (below).
- **A grid's column count takes a state too** — `"@mobile":{"layout":{"columnCount":1}}`: "A row of boxes in a narrow
  column". **A cover's height takes none**: "A cover photo on phones".
- A button's or a navigation link's hover is a setting of the same kind: `block-supports.md` → "A button's hover".

### `clamp()` for a spacing step that ramps — padding and margin, never the block gap

⚠️ **The older way for a space — kept for pages built before 25-11-2026, and for a font size.** A new space that
differs on phones switches instead (the section above): a ramp passes through values off the store's scale between
its ends — `clamp(40px, 5.56vw, 80px)` is 43px at 768 and 57px at 1024, widths a live check measures — and the gap
recipe below puts the space on the children's margins, which the spacing laws' L7 forbids. (a) warns on both. The
values in this section are the source's from that build, not steps. What follows is how a `clamp()` behaves, for
reading and keeping a page that has one.

A media query switches; `clamp()` ramps between two sizes, with no setting per device. When the source's only mobile
change is a spacing step and a ramp is acceptable, `clamp()` needs no custom CSS:

```json
"padding":{"top":"0","right":"clamp(20px, 3vw, 40px)","bottom":"clamp(44px, 5vw, 60px)","left":"clamp(20px, 3vw, 40px)"}
```

For a source with `padding: 0 40px 60px` and `0 20px 44px` under `@media (max-width:700px)`, this hits
**both authored states exactly** — measured 20/44 at 375px and 40/60 at 1440px.

⚠️ **Never in a `blockGap`.** WordPress drops a gap value holding "(" — `clamp()`, `calc()`, `var()`, and also
`\ & = } /*` — before it writes any CSS (WordPress 7.1, `wp_sanitize_block_gap_value()`), on each side of a
`{"top","left"}` gap and in `"@mobile"` / `"@tablet"` too. Nothing else notices: on one store (15-11-2026) a Home whose
root gap was `clamp(48px, 6vw, 80px)` passed every check and rendered every section 24px apart, the theme's default;
(a) now errors on it. For a gap that changes, use a fixed gap with a phone value (above), or set the gap to `"0"` and
put the ramp on each following child's `margin-top`:

```html
<!-- wp:group {"style":{"spacing":{"blockGap":"0"}},"layout":{"type":"default"}} -->
<div class="wp-block-group"><!-- wp:group {"layout":{"type":"default"}} -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>First section</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->

<!-- wp:group {"style":{"spacing":{"margin":{"top":"clamp(40px, 5.56vw, 80px)"}}},"layout":{"type":"default"}} -->
<div class="wp-block-group" style="margin-top:clamp(40px, 5.56vw, 80px)"><!-- wp:paragraph -->
<p>Next section</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group --></div>
<!-- /wp:group -->
```

Measured on dev1 (15-11-2026): 40 / 40 / 79px at 390 / 600 / 1408px.

⚠️ **It matches at the ENDPOINTS and RAMPS between them — it does not reproduce the media query.**
A media query switches at one width; two `clamp()`s cross over at their own widths, and not together:

| viewport | clamp gives | the source gives | |
|---|---|---|---|
| 375px | 20 / 44 | 20 / 44 | ✓ |
| 700px | 21 / 44 | 20 / 44 | ramping |
| **900px** | **27 / 45** | **40 / 60** | ← **13px and 15px apart** |
| 1440px | 40 / 60 | 40 / 60 | ✓ |

`clamp(20px,3vw,40px)` pins at its max only above **1333px** and at its min only below **667px**;
`clamp(44px,5vw,60px)` pins above **1200px** and below **880px**. So between roughly 667px and 1333px
the two paddings are mid-ramp and out of step with each other.

**That is usually an improvement** — a smooth ramp instead of a jump — but it is a DIFFERENT behaviour
from the source, so it is a change to name in the delivery report, not a silent substitution
(conversion-rules.md → Step 0b). **Verify at the widths that matter to the design, not only at the two
endpoints, where agreement is guaranteed by construction.**

ℹ️ An earlier write-up of this pattern called it an exact reproduction of the media query, on the
strength of two measurements taken at 375px and 1440px — the two widths where a correctly-fitted clamp
*must* agree. The table above is what the intermediate widths actually do.

⚠️ **On `font-size`, fit a clamp with the letter-spacing term included** — text width is
`k × fontSize + (charCount × letterSpacing)`, not `k × fontSize`. See SKILL.md → Failure modes.

## Block-by-block responsive notes

| Block | Mobile behavior |
|---|---|
| `wp:columns` | Stacks to single column below 782px. Configurable via `isStackedOnMobile`. |
| `wp:group` (flex) | Children flow horizontally. Add `flexWrap:"wrap"` to allow wrap. |
| `wp:group` (grid, columnCount) | Grid keeps fixed column count — does NOT auto-stack, never wraps. A different count on tablets or phones is `"@tablet"` / `"@mobile"` `{"layout":{"columnCount":N}}` — "A row of boxes in a narrow column". |
| `wp:group` (grid, minimumColumnWidth) | Auto-fit grid — best for "as many columns as fit" across a page; never for a row of boxes in a narrow column (below). |
| `wp:cover` | Min-height applies on all viewports (none set: 430px, WordPress's cover CSS); a `"@mobile"` aspect ratio does not change it. Its photo on phones: "A cover photo on phones". |
| `wp:media-text` | Stacks with image above text below ~600px. |
| `wp:gallery` | Reflows to fewer columns on smaller widths. |

## Equal-height cards — USE GRID. Do not simulate it.

If the source was `display: grid`, **use `layout:{"type":"grid"}`**. CSS Grid stretches every item to
the row height for free — that stretching IS the property you are trying to recover, so reach for it
rather than approximate it with a height constraint.

```html
<!-- wp:group {"metadata":{"name":"Cards"},"className":"cod-brand","style":{"spacing":{"blockGap":"16px"}},"layout":{"type":"grid","minimumColumnWidth":"20rem"}} -->
<div class="wp-block-group cod-brand">
	<!-- the card wp:group blocks go here DIRECTLY — no wp:column wrappers, no minHeight -->
</div>
<!-- /wp:group -->
```

Measured on a live storefront, two different rows, **no tuned constants in either**:

| Row | `minimumColumnWidth` | 1440px | 1024px | 375px |
|---|---|---|---|---|
| 2-up | `20rem` | 376×2, heights **400/400** | 376×2, **400/400** | stacked, `min-height:auto` |
| 3-up | `220px` | 248×3, **205/205/205** | 248×3, **205/205/205** | stacked, `min-height:auto` |

Bottom-edge spread **0** at every desktop width, no horizontal overflow, and it self-stacks on mobile
with no constraint left behind.

**Cards that go 4 → 2 × 2 on tablets and phones (never 3 + 1):** a fixed count, and a count for tablets and phones that
divides it ("A row of boxes in a narrow column" below) — an auto-fit `minimumColumnWidth` passes through 3 + 1 on the
way down. The cards go in directly, with no `minHeight`:

```html
<!-- wp:group {"metadata":{"name":"Cards"},"style":{"spacing":{"blockGap":"24px"},"@tablet":{"layout":{"columnCount":2}},"@mobile":{"layout":{"columnCount":2}}},"layout":{"type":"grid","columnCount":4}} -->
<div class="wp-block-group"><!-- the four card wp:group blocks --></div>
<!-- /wp:group -->
```

⛔ **Never nested columns for it** — a `wp:columns` of 2 whose columns each hold a `wp:columns` of 2
(`isStackedOnMobile:false`): each inner pair sizes itself, and a card's `minHeight:100%` fills only its own pair.
`wp:columns` has no min height setting, so the pairs cannot be stretched to each other. Measured on dev1 (WordPress
7.1.5, 08-12-2026), the same four cards, one text longer — card heights:

| | 390 | 768 | 1024 | 1440 |
|---|---|---|---|---|
| nested columns, cards `minHeight:100%` | 2 × 2 | 2 × 2 | **314.59, 314.59, 353.11, 353.11** | **391.35, 391.35, 429.87, 429.87** |
| the grid above | 2 × 2 | 2 × 2 | 353.11 × 4 | 429.87 × 4 |

(The two rows of a 2 × 2 keep their own heights in both.) (a) warns on a `minHeight` in % inside nested columns.

**Two things to know before you use it:**

1. ⚠️ **The `blockGap` in that snippet is theme-gated — the GAP may not render.** WordPress emits
   `grid-template-columns` unconditionally (`layout.php` ~line 886) but gates `gap` behind
   `$has_block_gap_support` (~line 909). The two halves therefore fail apart: **where the destination
   has not opted in, the equal-height still works and the cards TOUCH.** Confirm the gap actually
   rendered; if it did not, the theme must opt into `spacing.blockGap`.
   ⚠️ **An earlier version of this line said that gap is what happens "on a classic theme".
   That premise was FALSE** — a classic theme with `add_theme_support('appearance-tools')` supports
   `blockGap` with no `theme.json` at all. Detect the destination; do not infer it from the theme
   being classic. See snippets.md → "blockGap renders ONLY if the destination theme opts in".
2. **Auto-fit drops a column EARLIER than `wp:columns` stacks.** Measured: a 2-up grid went to one
   column below ~856px, where `wp:columns` held two columns down to 782px. That is a real behaviour
   change, not a detail — in the measured case two cramped 277px cards were worse than stacking, so it
   was taken deliberately. Decide it, do not discover it.

### Fallback — `minHeight`, ONLY when a row must stay N-up below grid's auto-fit threshold

⛔ **Both forms of this recipe have now failed on a real store. Use it only when grid cannot, and
measure the result.**

**Form 1 — `clamp(0px, Nvw, Max)`** — fails when any ancestor caps the width. The cards stop growing,
their natural height becomes a **constant**, and `vw` keeps climbing away from it. Measured: body
capped at 760px needed **≥46vw** to hold at the 782px breakpoint but **≤31vw** to avoid dead space at
1152px. Empty range, by construction — one side is a ratio of a constant to a rising number.

**Form 2 — a fixed px `minHeight`** — fails for a *different* reason on this platform.

> ⚠️ **An earlier version of this file justified form 2 like this: _"once the columns stack, each card
> is narrower than it was on desktop … so its natural height is greater than the desktop value. The
> constraint is therefore inert exactly where you need it inert."_ THAT PREMISE IS INVERTED HERE, and
> it is corrected rather than deleted because markup was authored on it.**

Measured on the real store:

| Viewport | Layout | Container | Card width | Tallest card |
|---|---|---|---|---|
| 800px | 2-col | 585px | **277px** | **484px** |
| 375px | stacked | 327px | **287px** | **463px** |

The stacked mobile card is **WIDER** (287 > 277) and therefore **SHORTER** (463 < 484). Desktop needs
≥484px, mobile needs ≤463px: empty range again.

**Root cause, and it is a property of every CodBrand storefront:** the reasoning assumed horizontal
chrome is constant across viewports. **The store's gutters are not** — the store's page edge (a store setting: read
it) was 80px per side on computers and 24px on phones on the store measured here (a store ships 48px / 16px since
plugin 1.2.1840). That **160px vs 48px** asymmetry shrinks the
desktop container faster than the viewport shrinks, so just above the stacking breakpoint two columns
are each narrower than one stacked card. Any rule that compares "desktop card width" with "mobile card
width" on this platform must account for the gutters — neither form of this recipe did.

**So if you must use `minHeight`: measure the tallest card at BOTH the width just above the breakpoint
AND at 375px, and only proceed if the mobile value is genuinely the larger one.** If it is not, the
range is empty and no constant exists — go back to grid.

## A row of boxes in a narrow column — a fixed column count per device

A row of N boxes (trust badges, three steps, a set of features) is a grid with a **fixed column count**, changed per
device as a setting — **never an auto-fit grid in a narrow column**: a product page's info or gallery column, a
`wp:column`, a footer column, a box in the checkout. WordPress writes a minimum column width — alone, or WITH a column
count — as `repeat(auto-fill, minmax(…))`: the grid drops a column whenever the column is narrower than N × the minimum
+ the gaps, so 3 boxes go 2 + 1, one box alone. In a narrow column that happens on computers.

```html
<!-- wp:group {"metadata":{"name":"Trust boxes"},"className":"cod-brand","style":{"spacing":{"blockGap":"12px"},"@tablet":{"layout":{"columnCount":1}},"@mobile":{"layout":{"columnCount":1}}},"layout":{"type":"grid","columnCount":3}} -->
<div class="wp-block-group cod-brand"><!-- wp:group {"style":{"spacing":{"padding":{"top":"12px","right":"12px","bottom":"12px","left":"12px"}}},"layout":{"type":"default"}} -->
<div class="wp-block-group" style="padding-top:12px;padding-right:12px;padding-bottom:12px;padding-left:12px"><!-- wp:paragraph -->
<p>BOX 1</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->

<!-- wp:group {"style":{"spacing":{"padding":{"top":"12px","right":"12px","bottom":"12px","left":"12px"}}},"layout":{"type":"default"}} -->
<div class="wp-block-group" style="padding-top:12px;padding-right:12px;padding-bottom:12px;padding-left:12px"><!-- wp:paragraph -->
<p>BOX 2</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->

<!-- wp:group {"style":{"spacing":{"padding":{"top":"12px","right":"12px","bottom":"12px","left":"12px"}}},"layout":{"type":"default"}} -->
<div class="wp-block-group" style="padding-top:12px;padding-right:12px;padding-bottom:12px;padding-left:12px"><!-- wp:paragraph -->
<p>BOX 3</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group --></div>
<!-- /wp:group -->
```

- The row above is a custom block's root (hence `cod-brand`); inside a section, drop the class.
- **A grid's column count takes `"@tablet"` / `"@mobile"`** (WordPress 7.1 reads `layout` under a state). Pick a count
  that leaves no box alone — one that divides N (3 → 3 or 1; 4 → 4, 2 or 1). One column on phones and in WordPress's
  tablet range (481–782px) is the usual pick. Lines on phones instead of boxes is two copies of the row, shown by device
  ("Phones only, or not on phones" below) — only when the phone layout is a different thing.
- **Read the boxes at the narrowest width each count serves.** A fixed count never wraps, it squeezes: on computers a
  product page's column is narrowest just above 782px (one store: 320px, ~99px per box at 3). If they do not hold
  there, use fewer columns on computers too.
- The merchant changes it in the block editor: the device menu → Mobile with **Responsive styles** on shows the grid's
  "Max. columns" at its phone value (1); Desktop shows 3.
- (a) warns on an auto-fit grid of 3+ boxes with `--placement=product` (a custom block placed on the product page) or
  `--target=products`, and on one inside a `wp:column`.

Measured on dev1 (WordPress 7.1.5, 29-11-2026, test page `/cb-test-g265-p4/`; at 390 the 448px column is the phone's
375px), boxes per row:

| 3 boxes | 390 | 768 | 1024 | 1440 |
|---|---|---|---|---|
| in a 448px column, auto-fit (minimum 11rem) | 2 + 1 | 2 + 1 | 2 + 1 | 2 + 1 |
| in a 448px column, column count 3 + minimum 8rem | 2 + 1 | 3 | 3 | 3 |
| in a 448px column, column count 3, `"@tablet"` / `"@mobile"` 1 | 1 + 1 + 1 | 1 + 1 + 1 | 3 | 3 |
| in a 360px column, column count 3 + minimum 8rem | 2 + 1 | 2 + 1 | 2 + 1 | 2 + 1 |
| in a 360px column, column count 3 | 3 | 3 | 3 | 3 |

All pass both validators and the store's structural check; the editor reads every block as valid. The case behind it
(one store's product page, 29-11-2026): trust boxes in an auto-fit grid (11rem) went 2 + 1 in the 448px info column at
1024; a computer copy at column count 3 + minimum 8rem still went 2 + 1 at 783–900px (a 320–379px column) and held 3
from 960px.

## A cover photo on phones — the crop decides the file

**First ask the store.** Read its api docs, `GET /docs/media_upload` → "A cover block's photo". When they say the store
writes a cover photo's `sizes` from its drawn width, **keep the cover's `id` and the `wp-image-{id}` class** and pass
`--cover-sizes=drawn` to (a): a phone then downloads a copy as wide as the photo it shows, and the bound below does not
apply. Live on CodBrand's demos network (04-12-2026): a 620px hero with a 2400 × 1350 photo renders
`sizes="max(100vw, 1102px)"`. The rest of this section is for the covers those docs leave to WordPress, and for a store
whose docs do not say it.

A cover fills its box with its photo, cropped (`object-fit: cover`). On a phone the box is the screen's width by the
cover's height; when that crop is taller than the photo's own ratio, the photo is drawn **wider than the screen**:
height × the file's width ÷ height (a 620px cover, a 3:2 photo: 930px). WordPress gives a cover that keeps its
attachment id (or uses the featured image) a `srcset` with `sizes="(max-width: …px) 100vw, …px"`, so the browser picks
the file for the screen's width, not the drawn width — and the picked file is enlarged. Sharp needs 1.5 file px per CSS
px on a 2× phone (Lighthouse's "appropriate resolution": 0.75 × the screen's density). A 390px phone at 2× gets
WordPress's 1024px size, so **the photo stays sharp while it is drawn no wider than 683px**:
height × ratio ≤ 683 — 455px for a 3:2 file, 510px for 4:3, 384px for 16:9.

Measured (dev1, WordPress 7.1.5, 29-11-2026: WordPress's own markup and files, in Chrome with no cache), a cover 620px
tall with its attachment id, file picked → file px per CSS px:

| Photo | 390, 2× | 390, 3× | 768, 2× | 1024, 2× | 1440, 2× |
|---|---|---|---|---|---|
| 2400 × 1792 (4:3) | 1024 → **1.23** | 1536 → 1.85 | 1536 → 1.85 | 2048 → 2.03 | 2400 → 1.68 |
| the same, cropped 3:4 (1792 × 2400) | 1147 → 2.48 | 1529 → 3.30 | 1792 → 2.38 | 1792 → 1.78 | 1792 → **1.26** |
| 2400 × 1792, no attachment id | 2.89 | 2.89 | 2.89 | 2.38 | 1.68 — the one file to every screen |

Also measured there: a cover with **no min height is 430px tall** (WordPress's cover CSS), and a cover's min height is
the same on every device — **an aspect ratio in `"@mobile"` does not shorten it**: the min height wins and the cover
grows wider than the screen (827px on a 390px screen, the page scrolling sideways).

**Keep the subject where every crop keeps it.** A cover cuts a wide photo's sides on a phone and a tall photo's top and
bottom on a computer. Pick a photo whose subject sits in its middle; when it does not, set the cover's focal point on
the subject — `"focalPoint":{"x":0.3,"y":0.6}` in the JSON, and on the `<img>` `style="object-position:30% 60%"` and
`data-object-position="30% 60%"` after `data-object-fit="cover"` (WordPress's `save()`; live on dev1, 08-12-2026: the
computed `object-position` is `30% 60%`). Then look at it cropped at 390 and at 1440. When no single point survives
both crops, crop the file itself (item 2 below).

What to do, in this order:

1. **A phone height the file can fill** (height × ratio ≤ 683 on a 390px phone). For a cover taller on computers, set
   its min height in **`vw`**: it shrinks with the screen and the content sets the phone height (43vw: 606px at 1440,
   440 at 1024, 330 at 768, the content's own height at 390 — measured, sharp at every width); then read the phone
   height against the bound. A min height in px is the same on phones.
2. **A tall phone crop is the design → a file as tall as the crop**: a crop of the photo no wider than 683 ÷ the
   height (a 620px cover: 1.1:1 — square or portrait), the subject placed with the focal point. The id stays and phones
   get small files; computers show a band of it, and at 1440px on a 2× screen it wants a file ≥ 2160px wide —
   WordPress scales an upload over 2560px down, so a 3:4 file stops at 1920px wide (1.35): say so in the hand-over.
3. **Last: no attachment id, one file ≥ 1.5 × the widest drawn width** (a 620px cover, a 16:9 photo: 1102px drawn on a
   phone → 1653px; 2160px for 1440px at 2×). Every screen downloads it — one store's hero, 2400px WebP: 536 KB on a
   phone. Name its weight in the hand-over.

(a) warns on a cover with an attachment id whose phone height × ratio passes 683px — the file's ratio from a WordPress
size in its url ("-1024x765."), else a 3:2 photo assumed (a file already that tall: the warning does not apply); with
`--cover-sizes=drawn`, only on a cover the store leaves to WordPress (the featured image, a height from an aspect ratio,
a min height in `em`). It also warns on an aspect ratio in `"@mobile"` / `"@tablet"` on a cover with a min height,
with or without the flag.

## Phones only, or not on phones — WordPress's per-device visibility

A block setting since WordPress 7.0, kept in the block's own comment JSON: `false` hides the block on that
size. This is the canonical pair — one section for tablets and computers, one for phones:

```html
<!-- wp:group {"metadata":{"name":"Hero — tablets and computers","blockVisibility":{"viewport":{"mobile":false}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>Shown on tablets and computers.</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->

<!-- wp:group {"metadata":{"name":"Hero — phones","blockVisibility":{"viewport":{"tablet":false,"desktop":false}}},"layout":{"type":"constrained"}} -->
<div class="wp-block-group"><!-- wp:paragraph -->
<p>Shown on phones only.</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->
```

- **It is the merchant's own control.** In the block editor: the block's toolbar → **Hide block** → one
  "Hide on …" box per size; the editor writes exactly this JSON, and only for the boxes ticked. "Omit from
  published content" writes `"blockVisibility":false` instead — the block is not published at all, so never
  use it for a device choice. Write nothing else: WordPress adds the `wp-block-hidden-mobile` (`-tablet`,
  `-desktop`) class and its CSS itself when it renders the page.
- **The sizes are WordPress's**, not the store's phone width: phone up to 480px, tablet up to 782px, computer
  above — unless the theme sets its own (`settings.viewport` in its `theme.json`). A phone held sideways is
  wider than 480px, often wider than 782px, so it gets the tablet's or even the computer's choice.
- **Between 481 and 781px nothing is a phone yet, but `wp:columns` already stack** (below 782px, unless
  `"isStackedOnMobile":false`). A row whose second column hides on phones therefore shows **both columns,
  stacked full width**, there — measured on one store (01-11-2026): a split hero of two 540–584px panels, its
  only button pushed below the first screen on small tablets. Choose on purpose, then look at 600 and 768px:
  hide that column on tablets too (`{"mobile":false,"tablet":false}`: one panel up to 782px), or keep the row
  side by side (`"isStackedOnMobile":false` and no column widths: two panels from 481px, and on phones the
  remaining column fills the row). Measured on dev1 (01-11-2026): at 600px the first way showed one 585px
  panel and the second two 280px panels side by side; at 390px both showed one panel, 375px wide. A store's
  own phone layout may end elsewhere (767px on a CodBrand storefront): 768–781px is then its desktop and
  WordPress's tablet.
- **It is CSS.** A hidden block is still in the page, and its images still download. Two heavy heroes, one per
  size, cost both on every device: prefer one block that adapts (stacking, `clamp()`) and keep this for what
  really differs.
- **Not every block has it.** On WordPress 7.1.3 `wp:html` and `wp:shortcode` (among others) opt out, so the
  value does nothing there — put the block in a group and set it on the group. The `cl/…` blocks do not opt out.
- **It is not the store's phone layout.** What a store renders for a phone on the server, from the user agent
  (below), is a separate mechanism.

Measured on one store (WordPress 7.1, the codbrand theme, 16-10-2026), the two settings on paragraphs:
`{"mobile":false}` hidden at 375px and shown at 600 and 1423px; `{"tablet":false,"desktop":false}` the
reverse. The 375/600px figures come from a same-origin frame, which is a fair test here because the setting
is pure CSS.

## Verifying at a narrow viewport (MANDATORY for width/padding/margin/contentSize changes)

**Both validators are static and browser-free.** They cannot see a layout that only breaks below a
certain width, so a fully green run is compatible with a page that is unusable on a phone. A real
page verified only at 1280px shipped its FAQ questions in a **5px-wide column** at 375px, breaking
words mid-word.

**The procedure:**

1. Look at the page at **375px** as well as desktop. 375px is the common small-phone width and it is
   below every stacking breakpoint that matters (`wp:media-text` stacks at 600px, `wp:columns` at
   781px), so it exercises the stacked layout too. **With per-device visibility or `wp:columns` on the
   page, look at 600 and 768px as well**: between 481 and 781px WordPress hides nothing as a phone while
   columns already stack ("Phones only, or not on phones" above).
2. **Report MEASUREMENTS, not impressions.** "The question column computes to 5px wide and wraps
   mid-word" is a finding; "looks a bit tight on mobile" is not, and cannot be acted on.
3. Check the elements the change actually touched — computed width, the horizontal padding sum, and
   whether any text is breaking inside words.
4. **Say which way you looked** — the ways below do not show the same page.

**How to look at 375px, and what each way can show:**

| Way | Changes | The store's phone-only output? |
|---|---|---|
| a narrow browser window, or the page in a 375px-wide frame on the store's own origin (measured through the frame's `contentDocument`) | the CSS width only: media queries, stacking, wrapping | **no** — the server still sees a computer |
| a browser's device mode, or a headless browser, with a **phone user agent** | the width AND what the server sends | **yes** |
| the store's own phone preview, where its docs offer one | what that preview covers | only there |

Some of what a store renders for a phone is chosen **on the server, from the user agent** (WordPress's
`wp_is_mobile()`), not by a media query. A frame never shows it, so a page can look right at 375px in a
frame and still differ on a real phone. Measured on one store (29-09-2026): a products listing's phone
filter and the header's phone menu never appeared in a 375px frame. Two more traps: a page cache that
keeps one copy for every device can serve the computer copy to a phone (the store's docs say how it
caches), and a tablet can get either output, depending on what its browser says it is.

### Do the edges line up?

Where your sections sit next to the store's own blocks (a listing, reviews), their left edges must match at
every width — no markup check can see it, because the store's blocks are drawn only when the page renders.
On the published page, at 390, 768 and desktop width, run this in the browser: it lists each top-level
block and the left edge of its content (inside the store's width class when it has one), between the left edge of
the site's header and of its footer — the leftmost thing each shows (a logo, a text, an icon), with what it is.

```js
(() => { let box = document.querySelector('.cod-brand')?.parentElement; if (!box) return 'no .cod-brand block'; while (box.children.length === 1) box = box.firstElementChild; const W = '[class*="cl-boxed-mode"], [class*="cl-full-width"]'; const rows = [...box.children].map((el) => { const t = el.matches(W) ? el : el.querySelector(W) || el; const r = t.getBoundingClientRect(), cs = getComputedStyle(t); return r.width ? `${String(el.className).split(' ').slice(0, 2).join(' ')} → ${Math.round(r.left + parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth))}` : null; }).filter(Boolean); const land = (s) => [...document.querySelectorAll(s)].find((e) => !e.parentElement.closest('main, article, aside, section')); const first = (root) => { let x = Infinity, by = ''; for (const n of [root, ...root.querySelectorAll('*')]) { if (n.checkVisibility && !n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue; const rs = /^(IMG|svg|INPUT|SELECT|VIDEO|CANVAS)$/.test(n.tagName) ? [n.getBoundingClientRect()] : [...n.childNodes].filter((c) => c.nodeType === 3 && c.textContent.trim()).map((c) => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect(); }); for (const r of rs) if (r.width > 1 && r.height > 1 && r.left >= 0 && r.left < innerWidth && r.left < x) { x = r.left; by = n.tagName.toLowerCase() + ' ' + String(n.className?.baseVal ?? n.className).split(' ')[0]; } } return isFinite(x) ? `${Math.round(x)} (${by.trim()})` : 'nothing visible'; }; const h = land('header, [role="banner"]'), f = land('footer, [role="contentinfo"]'); return [`header → ${h ? first(h) : 'none found'}`, ...rows, `footer → ${f ? first(f) : 'none found'}`]; })()
```

Sections meant to share the page's text column should report the same number as the store's blocks **and as the
header and footer**; full-bleed rows report 0 by design. The header and footer are measured by what they show, not by
their width class: a footer's width element can start at 0 while its first column's text starts at 60 (dev1,
15-11-2026). A text edge reads about 1px inside its box (the letter's own side space), so 15 next to 16 is in line.
Measured with this version (16-11-2026): one store's test page with unpadded sections printed header 60, sections 0,
footer 60 at desktop — the mismatch the earlier version, without the header and footer, never showed; a store's Home
built to one gutter printed 48 / 48 / 47 (desktop and 768px) and 16 / 16 / 15 (390px). Measured on one store (dev1, 01-11-2026) at 768px: sections with the store's width
class and the products listing at 60, a section padded with `clamp(16px, 3.4vw, 48px)` at 26. The fix is
`conversion-rules.md` → "The rule — ONE owner of the width per page".

**⚠️ Guard every measurement with a width assertion first.** If the browser reports
`window.innerWidth === 0` the pane is collapsed or hidden, and **every number derived from it is
garbage that looks exactly like a broken page** — zero-width columns, mid-word wrapping, elements
stacked at x=0. Assert a plausible width before you trust a single figure:

```js
if (window.innerWidth === 0) throw new Error('pane collapsed — re-open it and re-measure');
```

Re-measure rather than reporting. A false "the layout is broken" costs a rebuild of something that
was never wrong.

## ⛔ `Viewport Width` header — RETIRED, do not set it

**There is no pattern file to put it in.** The two-file `pattern.html` + `pattern.php` format is gone
and the WordPress pattern header went with it — `output-format.md` → "What is NOT in scope any more"
is the authority, and it names `Viewport Width:` explicitly. The deliverable is one markup file plus
a title, a slug and a target resource; nothing reads a `Viewport Width:` line.

*(An earlier version of this section told you to set `Viewport Width: 1400` for full-bleed sections,
`1200` for standard, `800` for narrow. Retired rather than deleted because the header may still
appear in older files — there it is inert, not harmful, and can simply be dropped.)*

**Nothing declarative replaced it, and that is the point.** The header only ever changed the
inserter's *preview iframe*, never the rendered output — so it never actually answered "does this
hold up at another width?", it only looked as if it did. That question is now answered by measuring:
see **"Verifying at a narrow viewport"** above — check at 375px as well as desktop, and report
numbers rather than impressions.

## Mobile-friendly navigation: `wp:navigation`

For nav menus that need to collapse into a hamburger on mobile, use the native `wp:navigation` block instead of stacking `wp:paragraph` blocks (which just wrap awkwardly on small screens). Its `overlayMenu` attribute controls when the hamburger overlay appears:

| Value | Behavior |
|---|---|
| `"never"` | Always horizontal — no collapse |
| `"mobile"` | Desktop horizontal, mobile hamburger (most common) |
| `"always"` | Always show hamburger button regardless of viewport |

`wp:navigation` is a **dynamic block** — its saved markup is just the comment with config + inner `wp:navigation-link` / `wp:navigation-submenu` blocks. The HTML wrapper (`<nav>`, `<ul>`, etc.) is generated server-side at render time, so the saved pattern is short:

```
<!-- wp:navigation {"overlayMenu":"mobile","style":{"color":{"text":"#ffffff"},"typography":{"fontSize":"15px","fontWeight":"600"}},"layout":{"type":"flex","justifyContent":"left","flexWrap":"wrap"}} -->
<!-- wp:navigation-link {"label":"Home","url":"/"} /-->
<!-- wp:navigation-link {"label":"Shop","url":"/shop"} /-->
<!-- wp:navigation-link {"label":"On Sale","url":"/sale","style":{"color":{"text":"#e8b923"}}} /-->
<!-- /wp:navigation -->
```

**Per-link styling:** each `wp:navigation-link` accepts its own `style.color.text` for highlighting (e.g. gold "ON SALE" link). Block-level typography on `wp:navigation` cascades to all children.

**Submenus:** for items with dropdown menus, wrap them in `wp:navigation-submenu` instead of `wp:navigation-link`. Submenus auto-render a chevron and the dropdown opens on hover/click.

**Overlay colors on mobile:** by default the overlay inherits the navigation's text/background colors. Override with `overlayBackgroundColor` / `overlayTextColor` (slugs) or `customOverlayBackgroundColor` / `customOverlayTextColor` (hex).

**Caveat — first paste behavior:** when a pattern with `wp:navigation` is pasted into a new site, WP creates a new `wp_navigation` post entry from the inner blocks. Different pages using the same pattern may end up with separate navigation entries unless the user manually unifies them via the Site Editor.

**When NOT to use `wp:navigation`:**
- Footer link lists where mobile collapse is unnecessary — stacked `wp:paragraph` blocks are simpler and editable per-item.
- Inline brand-style links with custom typography per-item (the navigation block applies uniform styling across all links).

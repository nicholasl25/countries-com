---
name: Countries-CoM
description: Daily map game — guess the population center of mass
colors:
  ink: "#000000"
  ink-soft: "#555555"
  paper: "#ffffff"
  mist: "#f2f2f2"
  land: "#1d5fd1"
  accent: "#ff4d1a"
  accent-text: "#c43a12"
  link: "#1d5fd1"
  com: "#ff4d1a"
  danger: "#c01818"
  past-land: "#c62828"
  forest-land: "#1b7f3a"
  lights-land: "#111111"
  cows-land: "#c9a227"
typography:
  brand:
    fontFamily: "Fraunces, Times New Roman, serif"
    fontWeight: 550
    letterSpacing: "-0.03em"
  body:
    fontFamily: "Figtree, Segoe UI, sans-serif"
    fontWeight: 400
    lineHeight: 1.45
rounded:
  none: "0"
  pill: "999px"
spacing:
  stage: "clamp(1rem, 2.5vw, 1.75rem)"
components:
  button-primary:
    backgroundColor: "{colors.land}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    padding: "0.65rem 1.1rem"
  mast:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
---

## Overview

Countries-CoM is a light, map-first **Operate** surface with editorial brand type. The visual system is black mast + white stage + blue land fill, with a sharp orange accent for CoM markers and brand punctuation. Metric modes (forest / lights / cows) and time travel recolor `--land` / `--com` without changing structure.

## Colors

- **Ink / paper** define high-contrast chrome (borders, mast, type).
- **Land** (`--land`) is the interactive blue and primary button fill; soft ink (`--ink-soft`) is secondary copy.
- **Accent** (`--accent`) is for non-text chrome (CoM dots, brand dot). Use **`--accent-text`** for any accent-colored text on white (≥4.5:1).
- **Link** matches land for body links.
- Theme classes (`.is-past`, `.is-forest`, `.is-lights`, `.is-cows`) only retokenize land/com/region fills.

## Typography

- **Fraunces** for brand and display headings.
- **Figtree** for UI and body.
- Prefer weight and size for emphasis; avoid gradient text and kicker labels.

## Layout

- Sticky black mast; centered stage (`max-width` ~920px for game, tighter for About).
- One primary action per moment (guess → next / copy score).
- Footer credit line, then the mydaily.games listed badge linking to https://mydaily.games/.

## Elevation & Depth

- Prefer hard 2–3px black borders over soft multi-layer shadows.
- Occasional soft shadow on popovers/panels only (CoM popup, time-travel panel).

## Shapes

- Rectilinear game chrome (maps, buttons, panels).
- Pills for mast nav items, the circular profile trigger, and daily-results actions.

## Components

- **Map board**: 4:3 SVG with land fill, optional heat map, guess X, CoM pin, zoom stack. After a Capitals guess, an in-map card shows the capital name, photo, a short fact, score, distance, and population. Catalog capital pins still open the smaller city popup.
- **Game context**: shared pages keep the active game in the path (`/catalog` or `/capitals/catalog`). The brand and Daily return to that game. Random ends with Open Catalog, which opens the territory on screen, and a white version button on one row. A catalog territory puts that version button on the same row as Play. Catalog lists end with the white version button. After a Daily finishes, the page offers the other game with the yellow button.
- **Auth modal**: sign-in / sign-up only (focus-trapped). Signed-in profile opens the active game’s Account page.
- **Account page**: email, CoM Daily / Capitals Daily tabs, today / avg / best like the finish popup, and a year calendar of finishes.
- **Daily chips**: score-tinted fills after play; keyboard-reachable when reviewing.
- **Daily results**: after the last guess, both dailies wait one second so the reveal stays visible, then the finish popup opens below the mast with copy/share under the score, histogram, round scores, sign-in to keep scores, and a yellow cross-game button (NEW Play Countries-Cap, or Play Countries-CoM). Popup actions are pill buttons. On Dec 24, 2026, a yellow pill above those buttons asks players to help Countries-CoM remain ad free by sharing with friends.
- **About tabs**: tablist with arrow-key navigation and bullet panels.

## Do's and Don'ts

**Do**

- Keep the map as the visual hero of play surfaces.
- Preserve black/blue/orange identity when adding features.
- Prefer CSS variables over new hard-coded hex for chrome and text.

**Don't**

- Introduce purple gradients, Inter/Roboto defaults, or card grids as page structure.
- Use bright `--accent` for small body text on white.
- Add floating promo badges over the map.

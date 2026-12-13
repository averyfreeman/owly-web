# Owly First-Order UX Design Principles

This specification defines reusable, first-order UX engineering principles for **`owly-web`** and **`owly-desktop`**. It builds on the visual tokens in [design-system.md](../design-system.md) and serves as the shared standard for `Settings → Configuration` and every future screen (`Models`, `Connections`, `Tools`, `Scheduled`, `Cost Tracking`, `Memory`, `Planner`, `Dashboard`).

> **Target Audience Lens:** Owly is built for employers, operations teams, and non-technical staff—not just CLI power users. Every screen should make safe, effective operation obvious without requiring users to memorize `.toml` syntax, backend internals, or obscure flags.

---

## 1. Control-to-Constraint Fidelity (Poka-Yoke / Mistake-Proofing)

Never force a person to type raw syntax when the backend defines a constrained domain. Choose the tightest control that accurately represents the valid input space:

| Data Shape | Required Control | Interaction & Guardrails | Examples |
| :--- | :--- | :--- | :--- |
| `boolean` | Reka `Switch` (`src/components/ui/switch`) | Immediate On/Off state with plain-language label; never display bare `"true"`/`"false"` buttons. | `Require device pairing`, `Encrypt stored secrets` |
| Finite enum (`2–4` options) | `SegmentedControl` (radio group) | Shows all valid choices side-by-side so users compare options at a glance without opening a menu. | `Autonomy level` (`Read-only` / `Supervised` / `Full`), `Runtime kind` (`Native` / `Docker`) |
| Finite enum (`5+` options) | Styled `Select` (`src/components/ui/select`) | Human-readable labels with optional secondary identifier; preserves unknown legacy values as `(current)` so nothing is silently dropped. | `Memory backend`, `TTS voice`, `Default provider` |
| Bounded numeric range | `Slider` + synced numeric input + unit badge | Dragging updates continuously; typing allows exact precision; always displays units (`s`, `ms`, `USD`, `%`, `MiB`, `days`) and clamps to safe `min`..`max`. | `Default temperature (0.0–2.0)`, `Daily limit (USD)`, `Warn threshold (%)` |
| Unbounded / large integer | Numeric stepper input + unit badge | Rejects non-numeric text, displays unit, and provides sensible defaults. | `Gateway port (1–65535)`, `Max response size (bytes)` |
| String list (`Vec<String>`) | Interactive `ChipList` | Press `Enter` or `,` to add chips, click `×` to remove, prevent duplicates, offer 1-click preset suggestions, and flag wildcard `"*"` entries when risky. | `Forbidden paths`, `Allowed commands`, `Allowed domains`, `No-proxy bypass` |
| File / directory path | `PathInput` with suggestion menu | Offers host-resolved suggestions (`~/...`, workspace defaults, common OS locations) without requiring manual typing of full paths. | `Local skills directory`, `Runtime trace file`, `Chromium executable` |
| Secret / API key / token | Masked `SecretInput` | Distinguishes **Keep existing secret** vs **Replace secret**; never echoes masked backend placeholders (`••••••••`) back into saved payloads. | `API key`, `Bot token`, `Tunnel auth token`, `Brave Search API key` |
| Long / structured text | Multi-line `Textarea` | Auto-sized monospace or prose box with inline syntax validation (e.g., JSON/regex). | `Inline AIEOS identity JSON`, `Heartbeat message` |

---

## 2. Plain-Language Labels First, Technical Keys Second

- **Primary title:** Write a clear, task-oriented label in sentence case (e.g., **Daily spending limit** instead of `daily_limit_usd`).
- **Secondary key:** Display the exact canonical key (`cost.daily_limit_usd`) subtly beneath in muted monospace (`text-[11px] font-mono text-muted-foreground`) so documentation, CLI commands, and support logs remain 1:1 traceable.
- **Universal search:** Search inputs must match across **plain labels, canonical keys, descriptions, and section names** simultaneously.

---

## 3. Self-Documenting Controls (`InfoTooltip` on Every Parameter)

Every configurable parameter must include an accessible info trigger (`?` icon using Reka UI `<Tooltip>`) that opens on **both pointer hover and keyboard focus** (`Tab` / `Shift+Tab`, never hover-only).

Each tooltip follows a strict 3-part structure:
1. **What it does:** 1–2 crisp sentences in plain English explaining the setting's purpose.
2. **Example & effect:** A concrete value and what observable behavior changes when you use it (e.g., *"Example: `0.2` produces repeatable financial math; `0.9` gives more varied marketing drafts."*).
3. **Default:** The built-in fallback value (paired with a 1-click **Reset** action on modified rows).

---

## 4. Three-Tier Risk Stratification & Progressive Disclosure

Every setting is assigned one of three risk tiers so everyday screens remain calm while power users retain full control:

| Risk Tier | Visual Treatment | Disclosure Rule | Examples |
| :--- | :--- | :--- | :--- |
| **`standard`** | Clean neutral row, no badge clutter. | Always visible in its subsection. | `default_model`, `default_temperature`, `cost.daily_limit_usd`, `memory.auto_save` |
| **`advanced`** | Subtle amber `Advanced` pill. | Collapsed per subsection behind **"Show Advanced Settings (N)"** (auto-expands if search matches or if the user modified a value). | `gateway.idempotency_ttl_secs`, `memory.embedding_cache_size`, `runtime.docker.network`, `browser.native_webdriver_url` |
| **`danger`** | High-contrast warning badge + inline risk callout explaining exact blast radius. | Visible when active or under Advanced; **triggers an inline warning banner when set to an unsafe value** and requires explicit confirmation on Save when newly weakened. | `gateway.allow_public_bind = true`, `gateway.require_pairing = false`, `gateway.trust_forwarded_headers = true`, `autonomy.level = "full"`, `autonomy.workspace_only = false`, `autonomy.allowed_commands = ["*"]`, `autonomy.block_high_risk_commands = false`, `secrets.encrypt = false`, `gui_verification.approval_gate = "never"`, `gui_verification.click_at_preflight = "none"` |

---

## 5. Anticipatory Impact & Safe Persistence

- **Restart signaling before save:** Sections whose changes require a daemon restart (matching `owly-backend`'s `config_requires_restart()`) display a quiet **`Restart required`** pill *before* the user commits changes—never as a surprise only afterward.
- **Structured round-trip over regex editing:** Mutate configuration via a spec-compliant parser/serializer, preserving nested tables, multiline arrays, and masked secrets safely.
- **Sticky review bar & keyboard save:** Show exact change count (`3 unsaved changes across 2 sections`), `Discard`, `Review`, and `Save (⌘S)` in a sticky footer. Guard navigation away with `DiscardChangesDialog`.
- **Power-user escape hatch:** Offer an opt-in **Raw TOML** drawer/view (with live parse validation) and **Add Custom Key** action so advanced operators are never locked out of newly introduced daemon flags.

---

## 6. Layout, Ergonomics & Cross-Surface Parity (Web + Desktop)

- **Minimum viewport discipline:** Design cleanly down to `owly-desktop`'s minimum window width (`900px × 640px` per `tauri.conf.json`) as well as standard desktop (`1280px+`) and narrow web widths.
- **Grouped navigation rail:** Replace cramped single-line `<select>` menus for multi-section workspaces with a searchable left navigation rail grouped by user mental model (*Core & Providers*, *Agent & Autonomy*, *Security & Gateway*, *Memory & Storage*, *Channels*, *Tools & Web*, *Networking & Proxy*, *Voice & Media*, *Automation & Observability*) showing per-section dirty dots.
- **Theme & contrast parity:** Use semantic CSS custom properties (`--background`, `--card`, `--foreground`, `--muted-foreground`, `--border`, `--destructive`) from `design-system.md` so Light (warm cream) and Dark (warm charcoal) themes stay WCAG AA compliant.
- **Keyboard & ARIA hygiene:** Every icon-only button has an `aria-label`, every slider/switch/select is keyboard operable, and focus-visible rings are never suppressed.
- **Platform boundary:** Web and Desktop share `owly-web` via automatic submodule sync (`sync-ui.yml` + `pnpm tauri:build:local`). Native mobile clients live in `owly-mobile` and consume backend API contracts documented in `/Users/avery/build/owly/MOBILE_HANDOFF.md`.

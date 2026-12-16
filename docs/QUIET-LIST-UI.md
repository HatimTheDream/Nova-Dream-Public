# Quiet List UI contract

This is the selected shared direction for Nova's interface: clear reading order, useful density, content-driven height, and familiar raised controls. Use it with [the design decisions and supporting research](DESIGN-SYSTEM.md#what-to-keep-visible). It describes the current source contract, not exhaustive visual acceptance or proof of a live release.

## Identity and hierarchy

- Keep Nova's warm canvas, gold primary actions, semantic status colors, rounded surfaces, and square mascot artwork. Scale the mascot proportionally; do not crop it into a circle or use it as repeated decoration.
- Organize a page around the decisions and information it serves. Use headings, aligned rows, spacing, and subtle dividers before introducing another bordered card.
- Give the immediate next action a clear emphasis. Secondary actions use quiet controls or an accessible disclosure. Every actionable item retains a visible route to its source, full content, or result.
- Use color to communicate selection, status, or a saved personal choice. Avoid arbitrary category backgrounds, ornamental icons, heavy stacked shadows, and nested boxes without a grouping purpose.
- Preserve authored labels and all user-entered or imported text. Visual cleanup must not rewrite saved content, weaken approval boundaries, or hide unknown outcomes.

## Shared spacing, text, and controls

Use the semantic roles in `theme.css` and the preference handling in `typography.css`. Reuse these tokens rather than creating a second component scale.

| Role | Default before text preferences |
| --- | --- |
| Body | 16px / 24px line height |
| Secondary text and controls | 14px / 20px line height |
| Metadata | 12px; essential instructions use secondary or body text |
| Small / medium / large heading | 16px / 18px / 20px, with matching semantic leading |
| Spacing | 4, 8, 12, 16, 24, 32px |
| Standard / spacious card inset | 16px / 24px |
| Dialog inset | 24px, reducing to 16px on narrow screens |
| Standard action / icon-button minimum target | 44px high / 44px square |
| Control / card radius | 12px / 16px |

Full-size action buttons have a 12px radius and a solid lower edge. Primary actions and the active destination use a gold face, a transparent 2px border and a 4px edge. Neutral buttons use a 2px divider border and 2px edge. [Compact actions](DESIGN-SYSTEM.md#controls-surfaces-and-accessibility) are flat and use smaller desktop minimums. Keep 44px touch targets. Full content rows, calendar cells and text disclosures keep their own flat geometry. The desktop rail uses named icons with hover and focus labels. The phone dock includes visible captions.

The container owns its content inset. A card's status block, header, body, and actions must have an explicit shared inset; paragraph margins only separate paragraphs. Do not rely on a paragraph's horizontal margin to keep text away from a card edge. Do not add competing blanket descendant resets.

Rows and action groups must yield to long content. Use `min-width: 0`, wrapping labels, flexible columns, and content-driven height. Keep a short action beside the name when both fit. Let the action group wrap when the remaining column becomes too narrow to read. A deliberately bounded preview must offer a route to the full content.

Keep interface and message preferences independent. Semantic text tokens resolve the interface scale; the existing build transform handles supported literal sizes and control-token consumers. Do not multiply an already scaled semantic token again. Assistant prose and saved answer text keep the user's message font and size. Growing text must grow its container, including focusable controls.

The 44px target is Nova's product default. Spatial cells and inline content require deliberate treatment rather than an indiscriminate minimum height on every element. Maintain visible keyboard focus, accessible names, native semantics, and keyboard alternatives to drag. Selection, disabled, destructive, pending, failure, and unknown states must remain distinguishable without relying on color alone.

## Current surfaces and adapters

| Surface | Application of the contract |
| --- | --- |
| Shared shell, cards, dialogs, notices, and action groups | `theme.css`, `buttons.css`, and `quiet-ui.css` provide common roles, raised controls, wrapping headers, and consistent dialog slots. These shared styles affect existing screens; they do not constitute a separate redesign of every screen. |
| Responsive navigation | At 800 px and below, a labeled horizontal strip follows saved order and keeps Settings fixed. The number of visible slots adapts to the available space and text size. Wider windows use the rail. Preserve navigation preferences when resizing. |
| Home: Today | A single reading order presents the greeting, upcoming schedule, grouped briefing rows, and Assistant activity. Details and secondary actions expand within the relevant row. |
| Home · Library, Ideas and Feed | Use the existing four Home tabs. Distinguish source types, preserve saved selections and show the way back. Retain legacy widget writing and settings when presenting sources. |
| Assistant plans and approvals | Padded status containers, readable semantic labels, restrained dividers, and wrapping controls. Exact proposal versions, decision handlers, retained writing, and recovery actions retain their existing authority. |
| Saved question receipts | Questions and answers retain their pairing and full saved text, with consistent separation and keyboard-accessible disclosure. Secret answers remain hidden. |
| Records and existing module views | Shared controls and surface adapters reduce visual inconsistency while preserving the module's editing and navigation model. Further screen-specific redesigns need their own scope and evidence. |

Earlier Home work also separated an explicit saved-draft preview from ordinary Assistant/activity navigation, used a ticking clock for the upcoming schedule, and restored the complete inherited palette for an uncolored clock section. These prevent stale destinations, frozen time labels, and mixed light/dark control colors. Rendered coverage remains partial.

## Intentional exceptions

- **Calendar:** preserve spatial day/week/month relationships, time axes, event placement, and calendar-specific keyboard behavior. Apply shared text, focus, and action roles without flattening the calendar into a generic list.
- **Inbox:** preserve a denser message list, folder navigation, thread reading, and composer layout. Density must still allow readable text, identifiable selection, and usable targets.
- **Content Board and Calendar views:** preserve grouping, columns, and date placement where they carry meaning. This exception does not justify unrelated mixed-size dashboard tiles.
- **Hub:** preserve its spatial scene, actors, inspection, and movement model. Shared controls and detail panels follow the contract without converting the scene into cards or rows.

An exception is justified by the task and interaction, not by a desire to make a screen look different. Its surrounding controls, writing, status, and recovery should remain recognizable as Nova.

## Checklist for the next feature

1. Choose the content order and primary action before choosing containers; identify any meaningful spatial exception.
2. Reuse semantic tokens and container-owned padding. Check long titles, empty content, error/status text, and action wrapping.
3. Preserve exact source navigation, saved writing, identities, approval semantics, and uncertain outcomes.
4. Check the affected journey at wide, actual narrow desktop, and phone widths, with enlarged text, keyboard use, and both themes. Keep before/after evidence tied to the same state and dimensions.
5. Report what was source-reviewed, exercised, rendered, and delivered separately. Shared styling coverage is not proof that every feature or button has been accepted.

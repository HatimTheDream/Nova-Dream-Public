# Nova Dream Design System

Living visual and interaction reference · original baseline 1.8.4 · updated 14 December 2026.

Use this reference with the [Quiet List layout contract](QUIET-LIST-UI.md). The design decisions below guide new work. Observations describe the inspected source. Proposals and historical references are identified separately. Keep both editions synchronized.

## What To Keep Visible

A good Nova screen lets someone recognize their work, choose the next action and leave with confidence that they can come back. Spend space on the differences that matter to that choice. Keep the warm canvas, distinct lynx, gold action, rounded controls and helpful illustrations. Let the person's work be the most prominent thing on the screen.

| Decision | Keep in view | Reveal when requested |
| --- | --- | --- |
| Which source do I want? | User title, a recognizable type, distinguishing detail, selected state and any version warning | Full address, source text and technical identity |
| What will this Idea do? | Outcome, Preview, selected context, scope and the action that opens a draft | Alternative settings and less frequent organization tools |
| Where will this message go? | Current project or recipient, draft, attachments and the actual send or review action | Routing details, secondary settings and diagnostics |
| Did my work go through? | Confirmed outcome or uncertainty, what was kept and a safe way to resume | Operation identifiers and detailed logs |

**When it feels crowded**, remove repeated text and decorative containers first. Let the name take the flexible column. Keep a short action beside it while they both fit. Let content grow or move a related group below when larger text needs the space. Keep the 44 px phone target even when the glyph is small. Avoid making a user open every result to tell them apart.

For example, if a saved link has a descriptive title, show its site once. A pasted link may already have the site as its title. In that case the path helps distinguish two pages from the same site. Keep the complete URL searchable and available for inspection. A warning about an older version takes priority over shortening a row.

### Evidence Behind These Choices

These findings inform the design. The applications to Nova are design decisions. Customer studies of other products cannot establish usability in this workspace.

- **Keep frequent actions findable.** [Slack’s design team](https://slack.design/articles/how-our-biggest-redesign-yet-came-to-be/) moved Search back after pilot customers and usage data showed it was hard to find. [Nielsen Norman Group’s study](https://www.nngroup.com/articles/hamburger-menus/) of 179 people across six sites found poorer discovery with hidden navigation. Keep primary destinations and actions visible. Use a menu for occasional operations such as reordering. Validate each choice in its own context.
- **Keep the details that distinguish similar choices.** [Baymard’s shopping usability tests](https://baymard.com/research-articles/product-listing-information) found that missing attributes forced shoppers to guess or visit individual pages. In Nova, check whether two similar sources can be told apart before opening them. A larger row count alone proves little.
- **Protect the working area.** [VS Code’s account of developer feedback](https://code.visualstudio.com/blogs/2026/10/15/modern-ui) describes how extra padding displaced code and terminal output. Compare the same work at the same width. Reclaim duplicate controls and empty space before changing type size. Keep the user's chosen font and text scale.
- **Test what an icon means.** [NN/g’s icon research](https://www.nngroup.com/articles/how-to-test-digital-icons/) separates recognizing a shape from understanding its action. Reuse Nova Rounded artwork. Keep short labels on ambiguous actions, an accessible name on every control and a text alternative to hover. Preserve icons and emoji in user content.
- **Keep corrections close to the decision.** [Amershi and colleagues](https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/) evaluated AI interaction guidance with 49 design practitioners across 20 products. Let people inspect, dismiss and correct suggestions. Keep a proposed draft editable and make the actual commitment explicit.

### How To Check A Design With People

Give someone a realistic task without telling them which control to use. For example, ask them to find the correct one of two saved pages from the same site, preview it, include it in an Idea, and return without sending. Then ask them to move a source without dragging. Before they act, ask what they expect to happen. Afterwards, ask what was saved and where they would resume.

Record the first action, successful completion, wrong openings, backtracking, requests for help and any lost selection or writing. Keep first-use observations separate from repeat use. Compare the same content on desktop and phone, including large text. Use a wrong prediction to improve a label or placement before adding a tutorial. A screenshot can establish a clipped control. Only observed use can establish whether people understand it.

## Vision And Accepted Principles

Nova Dream 4.0 is a personal workspace for sustained work with an Assistant. Chat, Work, projects, sources and drafts should feel connected. Keep the current task, its context and a clear way back. The earlier [Assistant parity study](ASSISTANT-PARITY.md) records reference journeys. Preserve Nova’s own identity and verify what the product actually supports.

- Keep response settings as a compact current effort, model chooser, slider and speed/reset control. Capability parity does not require a separate form section or permanent label for every setting.
- Keep questions and choices close to the composer. Show one progress indicator for the active step and remove it on confirmed completion. Preserve visible uncertainty when work cannot be confirmed.
- Make actions recognizable before hover. Use one coherent button family, clear selection and visible focus.
- Remove redundant navigation arrows and ornamental icons from cards. An icon should identify an action, state or meaningful category.
- Use Title Case for authored UI headings and short labels. Preserve normal sentence case in explanatory prose and preserve user-entered titles, messages and imported data exactly. Do not add subtitles that merely repeat a heading.
- Prefer useful information density to empty oversized cards. Let ordinary rows grow with their content. Preserve meaningful spatial relationships in calendars, boards and the Hub.
- Preserve drafts, attachments, selection and saved work across navigation, retries and updates. Report state honestly; visual polish must not hide uncertainty.
- Keep recurring routines, the next actionable task and the next appointment distinct. They answer different questions.

### What Might Earn A Preference

**Proposed positioning.** Help someone come back to unfinished work, see which sources shaped it and decide when to act. A useful test is whether a person returning to a draft can identify the exact saved version, recover their own words and say whether anything was sent. This is a hypothesis to test against the person's existing tools. The individual features have strong alternatives.

- [ChatGPT Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt) keeps chats, instructions and files together. [Notion Enterprise Search](https://www.notion.com/help/enterprise-search) supports scoped search and source citations. Make the current context visible and easy to inspect.
- [Google’s notebook](https://support.google.com/gemininotebook/answer/16179559) allows source selection and inspection of cited passages. [Todoist](https://www.todoist.com/help/todoist/todoist-and-ai/capture-tasks-from-text-images-and-documents-cAflh0WKe) lets someone review extracted tasks before confirmation. Separate preview, inclusion and commitment.
- [Research on resuming programming tasks](https://www.microsoft.com/en-us/research/publication/evaluating-cues-for-resuming-interrupted-programming-tasks/) describes the strategies of 371 surveyed programmers. Test recovery after an interruption. Count wrong source choices, lost writing, unintended actions and time to resume.

## Current Palette And Color Roles

**Observed implementation:** [theme.css](../apps/client/src/theme.css) defines the following roles. The warm light canvas, neutral surfaces and gold action color are current behavior. Brand red is already `#D93643`, including startup treatments. Red is the identity color; that does **not** authorize replacing every gold control with red.

| Role / Token | Light | Dark |
| --- | --- | --- |
| Canvas `--canvas` | `#F7F6F2` | `#171720` |
| Surface `--surface` | `#FFFFFF` | `#22222D` |
| Raised Surface `--raised` | `#FFFFFF` | `#2C2B39` |
| Text `--text-rgb` | `#282634` | `#F7F4FF` |
| Muted Text `--muted-rgb` | `#635F70` | `#C5BFD3` |
| Dim Text `--dim-rgb` | `#706B79` | `#B4AEC2` |
| Divider / Edge `--line` | `#E1DFD6` | `#41404E` |
| Essential Control Border `--control` | `#918B7F` | `#928C9F` |
| Brand Red `--brand-red` | `#D93643` | `#D93643` |
| Primary Action / Gold `--gold` | `#F6C453` | `#F6C453` |
| Action Ink `--gold-ink` | `#352300` | `#352300` |
| Action Edge `--action-edge` | `#B78722` | `#B78722` |
| Accent / Hover | `#84570C` / `#6B4507` | `#F6CF70` / `#FFDC8E` |
| Violet | `#5B4BB7` | `#B8ADFF` |
| Sky | `#236889` | `#79C9EC` |
| Success / Green | `#16664F` | `#6DD8B1` |
| Danger | `#B4232F` | `#FF909C` |
| Focus | `#245FAC` | `#8CCFFF` |
| Soft Gold | `#FFF0BB` | `#443B23` |
| Soft Violet | `#EFE8FF` | `#383052` |
| Soft Green | `#E7F5D9` | `#293D2A` |
| Soft Sky | `#E3F2FC` | `#273C4D` |
| Soft Peach | `#FFE8DC` | `#483329` |

`--action` aliases gold; `--action-ink` aliases gold ink. Selection uses soft gold and text ink, with an edge mixed from 40% gold and the divider color. Color mixtures and translucent overlays require checking the rendered composite, not just the starting tokens. Keep unselected navigation neutral and use one shared selected treatment. Do not assign an unrelated background color to every module.

Danger, success and focus remain semantic roles. A red brand element is not automatically an error; communicate errors with understandable content and state as well. Essential control boundaries must remain discernible even where decorative separators are subtle.

## Typography And Content

[Typography preferences](../apps/client/src/typography.ts) default to the system font at standard size. Sora and serif are choices. Interface preferences and message reading preferences are independent. [Typography CSS](../apps/client/src/typography.css) defines the scaled roles. See [Quiet List](QUIET-LIST-UI.md#shared-spacing-text-and-controls) for the shared values.

UI size choices map to 0.93×, 1×, 1.10× and 1.20×. Message size choices independently map to 14, 15, 17 and 20 px with 1.6 leading. Preserve the [font stacks](../apps/client/src/typography.css). Check actual component geometry at each size. In Library, the heading can adapt to its Home container with a 20 px floor and 27 px standard cap at 540 px and below. At 315 px or less it uses the small heading.

Use 16/24 px for reading and 14/20 px for secondary content at standard size. The 12 px metadata token is for supporting detail. Give warnings and essential instructions the secondary or body role. Use the 16, 18 and 20 px heading roles for hierarchy. Keep a single page heading and preserve the existing 32 px desktop and 27 px mobile page-title tokens where they fit. Glance displays such as a clock have their own geometry.

Keep labels readable without inflating every line to heading weight. Use tabular numerals for times and changing counts where alignment matters. Truncate bounded previews deliberately and provide a useful route to the full content; never silently alter stored text to fit the layout.

Clickable content keeps the same spelling and case as its source. Shared button styling preserves saved record rows, file and model names, search excerpts and supporting prose. When a new control mixes an authored action with a user-entered or imported value, put `preserve-case` on that value's element; put it on the button when the entire label is content. Title Case applies to the authored action, not its data.

## Controls, Surfaces And Accessibility

**Current shared control contract:** [buttons.css](../apps/client/src/buttons.css), loaded after the main component styles, defines 12 px ordinary corners and weight 650. Filled primary/selected actions have a clean face without a colored perimeter outline and a 4 px solid lower edge. Neutral actions retain a subtle 2 px border and 2 px lower edge. Pressing moves each control by its resting depth and compresses that lower edge completely. Primary and selected navigation actions use gold with the action ink and edge. Other selected controls use soft gold. Navigation controls use the shared app-tile shape described under App Identity And Character.

[Compact controls](../apps/client/src/compact-controls.css) have a flat lower edge, including when selected. The neutral face retains a 2 px border. These are separate properties. Shared full-size controls translate by their resting depth on press. The borderless Home logo uses a 4 px red accent edge. Red and Cream artwork keep their full tile dimensions.

| Control at standard scale | Minimum height | Vertical × horizontal padding | Type / line height | Lower edge |
| --- | --- | --- | --- | --- |
| Primary | 44 px | 11 × 12 px | 14 px / 1.45 | 4 px |
| Neutral | 44 px | 10 × 12 px | 14 px / 1.45 | 2 px |
| Compact action | 36 px | 6 × 10 px | 13 px / 1.35 | 0 |
| Compact utility | 32 px | 4 × 8 px | 13 px / 1.35 | 0 |

With a coarse pointer or a viewport up to 800 px, compact buttons have a 44 px minimum height and 8 px vertical padding. Compact icon buttons use 32 px squares on fine-pointer desktop and 44 px squares on touch or narrow layouts, with zero padding. Full-size buttons can exceed their minimum as labels grow. Disabled buttons use 55% opacity and at most 2 px depth. Standard keyboard focus uses a 3 px outline and 3 px offset. Keep inset focus where an outer outline would clip.

Button-shaped links share neutral feedback while preserving native link behavior and user-authored labels. Keyboard focus outlines remain distinct from decorative resting borders.

This family governs interactive actions, not every content surface. Content rows, checkboxes, calendar cells/events, drag artwork and translucent dismissal overlays retain specialized geometry; nested action buttons should still belong to the shared family. The shared card radius is 16 px. Use flat rows for repeated content and group them within one surface. Avoid unnecessary nested cards and excessive outlines around ordinary text.

**Accepted reference direction, 19 September 2026:** the owner selected the Nova × Duo comparison, specifically preferring the lower accent edge over the accent outline surrounding the face. The primary Get Started control on [Duolingo's public website](https://www.duolingo.com/) uses a solid 4 px lower edge, 12 px corners and 15 px/700 uppercase text. Its white secondary control uses a bordered face and a smaller separate lower shadow. Nova adopts the clean filled face and lower-edge treatment while retaining Title Case, the chosen typeface, gold actions and red identity. The comparison reconstructed Duolingo's website; its font and press motion were approximations, not native-app measurements.

Small visible icons may sit inside a generous hit area. Nova's internal primary touch-target goal remains **44 × 44 CSS px**, including compact widget controls. Visible artwork need not fill that target. [Apple’s button guidance](https://developer.apple.com/design/human-interface-guidelines/buttons) uses 44 × 44 points on iOS. Nova’s CSS target is a web design choice. Verify comfort on hardware. WCAG 2.2's [Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) is 24 × 24 CSS px with defined exceptions; do not mistake that minimum for Nova's preferred comfortable target or ignore the exceptions when evaluating a screen.

Keep keyboard focus visible against the actual surface, including when focus is inset. Sidebar focus is inset to avoid clipping. Retain visible keyboard focus, accessible names for icon-only controls and distinguishable disabled/selected states. Tooltips help identify icons but must not be the only accessible name. Menus must close predictably and return focus to the originating control when appropriate.

Check text against its actual background: [Contrast (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) requires 4.5:1 for ordinary text and 3:1 for qualifying large text, subject to the criterion's exceptions. This document is not a certified accessibility audit; color tokens alone do not establish compliance.

## Layout, Spacing And Settings

**Accepted direction:** align tab labels to the center of their own equal targets; keep padding balanced so selected tabs do not look shifted. Headers, cards and form rows should share intentional alignment. Keep Settings reachable with comfortable inset space, and separate the product version from optional diagnostic build details.

Use the 4, 8, 12, 16, 24 and 32 px spacing tokens in [theme.css](../apps/client/src/theme.css). Align content edges across headings, rows and actions.

## Home, Library And Ideas

[Home](../apps/client/src/Home.tsx) has Today, Library, Ideas and Feed. Use flat tabs with a clear selected state. Preserve the current choice and recoverable writing on return. The older fixed-size widget board is historical. Keep saved widget titles, settings, order and original content intact. Avoid imposing tile dimensions on the current Home views.

- **Today** separates the next action, upcoming appointments and recurring work. Date and status should help someone decide what to do.
- **Library** supports scanning in Compact and browsing in Cards. Keep source names, type marks and version warnings consistent. Keep opening, selecting, inspecting and moving independent. Use the saved-version identity throughout a handoff.
- **Ideas** shows an example of the actual output. In the source picker, a tap on Preview must leave selection and directions intact. Show the complete address once when inspecting a link.
- **Feed** keeps the origin and return route with a saved source. A missing or changed source must remain legible.

## Reordering And Motion

When opening and selecting are the everyday actions, restrict dragging to the designated handle. A familiar type mark can reveal a grip on hover, press or keyboard focus. Keep the visible action menu and name the move commands. See Atlassian’s [drag design](https://atlassian.design/components/pragmatic-drag-and-drop/design-guidelines) and [accessible alternatives](https://atlassian.design/components/pragmatic-drag-and-drop/accessibility-guidelines).

Keep the moved item reachable and announce the result. Escape should cancel a drag or close an action menu without changing the order. After closing a menu, return focus to its trigger unless a new destination owns focus. [GitHub’s keyboard navigation work](https://github.blog/engineering/user-experience/accessibility-considerations-behind-code-search-and-code-view/) documents how a sort operation could strand users back at the header. Use the [WAI action menu example](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/examples/menu-button-actions/) to check focus and key handling.

Current shared motion uses a 350 ms hold, 220 ms neighbor movement and 180 ms landing, with `cubic-bezier(.2,.75,.25,1)`. Standard button feedback uses 120 ms transitions. Respect reduced-motion preferences; positional changes must remain understandable when animation is removed. Do not make regular work depend on bounce or whole-screen motion.

Reordering must not trigger navigation or activate content after drop. Preserve touch scrolling before pickup, support cancellation, retain focus and save the final order. Keyboard support is necessary, but [Dragging Movements](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) also calls for a single-pointer alternative without dragging unless an exception applies. A drag handle alone is not that alternative; verify the actual accessible route for each surface.

## App Identity And Character

**Accepted identity:** a flat, straight-ahead lynx fills the app tile, with black eyebrows and facial details, gold eyes, a charcoal suit and red tie. The artwork has **no black perimeter frame or decorative outline**; its background reaches every edge of an opaque square. Preserve the selected face scale and proportions rather than shrinking the character into unused background space or adding a rendered 3D tile. The accepted source artwork and platform exports are recorded in [the brand asset guide](../assets/brand/README.md).

**Implemented choices:** Red is the default; Cream is its light companion with red markings and the same executive identity. Settings → General → Appearance → App Icon contains only the two visual preview controls, labelled **Red** and **Cream**, with an obvious selected state and accessible names. Do not add a repetitive subtitle or explanatory paragraph. This saved workspace preference is independent of the light/dark interface theme and follows the existing layout save/conflict handling. It selects the in-app mark, startup logo, favicon, notification artwork, touch export, installation manifest and Assistant illustration palette. Assistant listening and speaking expressions are automatic activity states, not additional Appearance choices. Earlier outfit alternatives remain archived concepts.

Keep source artwork, in-app marks and Apple touch exports opaque. The in-app presentation uses a 24% rounded-corner fallback. Browsers supporting `corner-shape: squircle` use that native CSS shape with a 50% radius. Desktop and ordinary web-app launcher exports bake that same fourth-power superellipse into transparent, antialiased corners, because Windows does not apply the app's CSS mask. Keep original source pixels and face scale intact; add no border or surrounding padding. ImageGen colors are approximate: the icon palette is retained, while the interface's exact brand-red token remains `#D93643`. Do not claim exact color matching or perfect mathematical symmetry from the prompt. Review small-size clarity and real rendered backgrounds.

**Assistant expressions:** `NovaAssistantMark` uses the selected Red or Cream palette in the welcome view and all inline or floating voice panels. Resting artwork reuses the approved 192 px app mark. Listening and speaking use their dedicated 256 px square exports, preserving the same executive identity and CSS corner shape. The voice mascot uses a 104 × 104 CSS px squircle with the shared lower accent edge and no padded outer frame; the header logo and navigation tiles use the approved 44 × 44 scale. Compact 44 px call controls sit below the larger face. Listening has a distinct paired ear-wave cue even during ready silence. Welcome artwork displays at 92 × 92, reduced to 76 × 76 in narrow layouts. Keep voice controls in a compact overlay above the composer so the transcript remains visible on both sides. Shared dock-clearance tokens keep the last message reachable. Latest stays centered without voice; during a call it shares the controls’ row with a 44 px target and a 12 px gap. Showing or hiding Latest must not lift the mascot or move the call controls.

Select listening whenever a connected, unmuted microphone is ready for the next turn, including silence before speech. Select speaking for actual Assistant audio playback in a connected call, including while the microphone is muted. Processing, muted, ending, ended and error states use the resting expression. Permission, preparation and connection use an indeterminate pulsing rounded square in the exact brand red; disable its animation for reduced motion. Omit visible state subtitles and the disclosure chevron. Retain screen-reader status, tooltips, microphone/interrupt/end controls and expandable call details, including sound and caption recovery. A normal hang-up dismisses the panel after the call and captions are confirmed saved; uncertain closure or unsaved words retain recovery controls. Per-turn expression changes never change the saved App Icon choice, favicon, manifest or operating-system icon. Saved personal agent appearances and the portrait/pixel rendering engines are unchanged; these shared Assistant images do not replace them.

Voice artwork motion must follow measured sound: input amplitude while listening, audible playback amplitude while speaking. Silence is still; mute, interruption and ended calls clear the relevant levels. Use a separate artwork subscription so audio samples do not rerender the transcript. Reduced motion keeps the expression and listening cue static. Captions request the provider's balanced transcription delay as a quality hint, not an admission requirement: an omitted or normalized delay must not block a correctly acknowledged transcription model and captured conversation context. Captions remain a separate recognition result from the audio understood by the voice model and must never be reconstructed from its reply. Connection errors open their details automatically. The Latest action is an accessible down-arrow button beside the voice controls during a call.

**Current navigation.** Above 800 CSS px the [side rail](../apps/client/src/NavigationRail.tsx) uses named icons and hover or focus labels. At 800 px and below, the [bottom dock](../apps/client/src/BottomNavigation.tsx) uses visible captions and horizontal scrolling with Settings pinned. The available width and text scale determine how many destinations fit. Preserve saved order across resizing. Check focus, bottom safe areas and the last reachable control using [the current shell styles](../apps/client/src/app-navigation.css).

**Implemented export distinction:** Opaque 1024 × 1024 px platform masters, 192 px in-app marks and 180 px Apple touch icons derive from the high-resolution unmasked source; 192/512 px ordinary launchers and desktop PNG/ICO exports have transparent squircle corners. The authored source images are 1254 × 1254 px, separate from platform export dimensions. Modern Apple [App Icons guidance](https://developer.apple.com/design/human-interface-guidelines/app-icons) specifies a 1024 × 1024 px square layout for iOS/iPadOS/macOS and system-applied rounded masking. The web touch export remains 180 × 180 and opaque. Both choice manifests retain the same app identity and advertise ordinary icons; different platform crops need their own review. Desktop PNG/ICO packaging defaults to Red. Existing installed shortcuts may retain a cached icon and need a local icon refresh. No physical iPhone installation has been tested for this change.

## Assistant States And Reliability

Keep the composer to its writing area and one compact action row. Account selection belongs in an icon-only button beside the model control, using the shared button face, lower edge and focus treatment. Account names, usage, routing details and selection errors appear inside its disclosure. When the conversation is too narrow for another 44 px target, include account selection in the response menu instead of adding a permanent row or shrinking the controls. Check the rendered composer with both wide and narrow conversation columns before delivery.

Readiness, execution and result presentation must reflect actual state. Distinguish connecting, ready, working, waiting for approval, interrupted, unavailable, failed and complete where those distinctions affect the next action. Show progress only when supported by real progress; use an honest indeterminate state otherwise. Do not present a staged draft as a sent message or a prepared artifact as a published result.

Preserve unsent writing, attachments and context through navigation and recoverable errors. Keep actionable recovery near the affected work, with technical diagnostics available in details. Long Assistant conversations may scroll normally. Keep the active reading position and a clear return to recent work. Team and agent activity should help users understand who is working, what needs attention and what can be resumed, without decorative motion implying activity that is not occurring.

## Acceptance And Next Tranches

Inspect the affected task at a wide width, a narrow desktop container and a phone width. Check both sides of 800 px for navigation changes. At 320 CSS px, ordinary vertical content should reflow without horizontal scrolling. Check text enlargement separately. Spatial content has specific exceptions under [WCAG Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html). Exercise long titles, empty and failed states, keyboard focus, reduced motion, both themes and return to unsent writing. Record what was observed on real devices separately from emulation and source inspection.

Proposed next tranches, subject to selection and implementation:

1. Verify the accepted icon exports on actual newly installed devices, including platform masking and icon-cache behavior; do not count browser gallery previews as physical-device acceptance.
2. Review typography and control exceptions with representative content, including long source titles and narrow panes.
3. Improve Assistant and team-work state clarity while preserving drafts and execution semantics.
4. Consider further character or agent appearance work separately from the implemented shared Assistant expressions; preserve saved personal avatars and do not present static concepts as delivered behavior.

Update the accepted decisions and observed baseline after delivery. Keep pending proposals visibly pending, and explain what changed, why, how it was verified and what remains unfinished.

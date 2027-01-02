# UI design principles

Approved after the Studio Library first-viewport correction on 2026-11-05. This project guide is the canonical UI policy for Estio and Substo; apply it within the shared app shell.

## Serve the primary task first

The first viewport should help the user do the page's primary task. On collection screens, prioritize existing content, navigation, search and filters. Keep the header compact; avoid marketing-style introductions, duplicated headings and excess whitespace that push useful content below the fold.

Disclose secondary creation flows on demand through a compact action. Library uses **Add source** to open a dialog because browsing saved sources is its primary task. This is not a rule that every form belongs in a modal: primary creation and editing screens can remain forms. Choose the disclosure pattern appropriate to the task and form complexity.

Design populated, genuinely empty and filtered-empty states distinctly. An empty-state action may open the creation flow only after the user activates it. Background automation must not consume the first viewport with idle/no-op telemetry such as “0 sources updated.” Show active progress unobtrusively near the affected content; meaningful results can be transient or presented in context.

## Studio page navigation

The owner confirmed this preference on 20 December 2026 for Estio and Substo. Give every signed-in Studio page one breadcrumb. Start with **Studio** linking directly to `/studio`. On Overview, mark Studio as current. Keep useful parent links, including filtered return paths. Mark the current page once and leave it unlinked.

Use `StudioPageHeader` or `StudioBreadcrumb` inside the existing toolbar. The page frame owns the top and left inset. Use 16 px below 768 px and 24 px from 768 px. Keep 10 px between the trail and the title row. Align narrow forms to the same edge as collections. Keep the Settings origin from the shared shell. CRM-origin Settings, invitations and Location selection keep their own navigation.

DearBuild records this as shared project guidance in Playbook. Ask AI receives the same preference. This rule does not grant execution permission or approve a Product proposal.

## Settings navigation

The owner confirmed this rule on 2 January 2027 for Estio and Substo. Match the menu, URL, breadcrumb and active tab. Give a distinct destination its own path. Keep filters and temporary state in the query string. Use the shared Settings header. Start at Settings and link each accessible parent page. Show the current page once without a link. Keep descriptive names for records and services.

Use [device routes](../lib/settings/device-routes.ts) for links from CRM, Studio and the companion. Add new parent pages to [the Settings trail](../app/(main)/settings/_components/settings-trail.ts). Check direct links, keyboard navigation and browser history in both editions.

## Accessible disclosure

Use the app’s Dialog and AlertDialog for interaction prompts. Destructive confirmations use AlertDialog and name the action and its consequence. Report failures inline or in the dialog. Avoid native browser prompts (`window.alert`, `window.confirm`, and `window.prompt`).

Reuse the project's Radix/shadcn Dialog components for modal flows. Provide a visible title, useful description and close control; put initial focus on the appropriate input, contain keyboard focus, support Escape, and return focus to the invoking action. Constrain the dialog to the viewport with scrolling for short screens. Keep pending/error/save outcomes truthful and visible; saving metadata must not imply that summary generation succeeded.

## Verify the actual states

Inspect populated and empty views on desktop and phone, including wrapped filters and long content. Verify that content appears usefully in the first viewport for the actual app shell and viewport being tested. Record viewport dimensions and any evidence limits rather than applying a universal pixel threshold. Check horizontal overflow, keyboard opening, initial focus, Tab/Shift+Tab containment, Escape, focus return, and pending/error/success behavior. Static markup and unit tests do not establish real browser or keyboard acceptance.

## Rationale and scope

[Nielsen Norman Group: Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/) supports keeping secondary options available without overwhelming the primary task. It informs the Library's on-demand add flow; it does not mandate dialogs on every page.

[WAI-ARIA APG: Modal Dialog Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) describes focus containment, Escape, labelling and focus return when a modal is used. Use these interaction requirements with the existing component rather than creating a parallel modal implementation.

## Media detail and assistants

The source workspace keeps its main tabs visible while scrolling. The Source tab has its own sticky section links and contains the player or thumbnail, title, channel, summary, details, comments, transcript and slides. Other workspace tabs show their own content. Section navigation uses real anchors. A page assistant is scoped to the one source, sits beside the content on desktop and in a Radix Sheet on small screens (focus moves in, is trapped, Escape closes and focus returns to the opener). Anything the model proposes is shown for review; saving or creating is a separate, explicit action, and the funding route and consent are visible before each request.

## Visual reference (adopted 2026-12-03)

The approved outline mockup and the briefing mockup’s dark overview establish the visual language for new and revised app surfaces. Use the shared `--studio-*` tokens and opt-in component styles in [`app/globals.css`](../app/globals.css). The Knowledge subject page is the first implementation. Existing surfaces can adopt these styles as they are revised.

### Tokens

| Token | Value and rule |
| --- | --- |
| Canvas, surface, ink | `#f6f6f5` for the workspace, `#fff` for cards and controls, `#111` for headings and prominent text. |
| Body, muted, line, soft | `#333` for supporting prose, `#5f6368` for metadata, `#e4e4e1` for one-pixel borders, `#f0f0ee` for hover and subtle dividers. |
| Primary | `#111` with white text, `#2a2a2a` on hover. Use for the main action and selected navigation or controls. |
| Status | Verified uses `#176b3a` on `#e6f4ea`, Unconfirmed uses `#8a5a00` on `#fff3d6`, and Planned uses `#274a9c` on `#e8eefc`. Always include the status text. |
| Questions and cross-cutting topics | Questions use `#fffbee` with a solid `#e3c36b` border and a white inset with dashed `#d9bf7a`. Cross-cutting topics use `#fdfcf8` with dashed `#b9b8b0`. |
| Type | Use the system UI stack at 15px and 1.5 line height. Use 12px for labels and badges, 13px for compact controls, 14px for standard controls, 17px for topic titles, 19px for the workspace title and 21px for the overview headline. Use 400 for text, 500 for controls, 600 for section headings and status, and 650 for topic and workspace titles. |
| Spacing | Use 2, 4, 6, 8, 10, 12, 14, 16, 20, 22 and 24px. Use 6–8px between controls, 12–14px inside outline and question cards, and 22px for the desktop reading gutter. |
| Corners and elevation | Use 6px for small labels, 8px for section and inset controls, 9px for rail rows, 10px for buttons, 12px for groups, 14px for cards, 18px for the overview and pill radii for chips. Use borders on reading surfaces. Reserve shadows for dialogs (`0 20px 60px rgb(0 0 0 / 20%)`) and bottom sheets (`0 -10px 40px rgb(0 0 0 / 20%)`). |
| Diff | Removed text is struck through in `--studio-removed` (#9b1c1c) on `--studio-removed-bg` (#fdecea); added text uses `--studio-added` and `--studio-added-bg` (the Verified pair). Pair every tint with a visible label or screen-reader text. |
| Focus | Use a 2px `#2563eb` focus-visible outline with a 2px offset. Leave room around focusable elements and preserve visible focus on selected controls. |

### Component patterns

- **Workspace header.** Put the breadcrumb, compact title and optional context chip together. Wrap actions within the header and use black for the primary action, white bordered buttons for secondary actions and a compact count pill where it helps the user.
- **Topic rail.** Use a 240px canvas rail divided from the reading column. Use small uppercase group labels, compact rows and a black active row. Keep page and cross-cutting topics distinguishable by icon.
- **Reading toolbar.** Place Headlines, Bullets and Full text in one bordered white group with a black selected segment. Keep the 1/2/3 shortcuts and the companion Expand all or Collapse all action. Wrap category pills on the next line.
- **Outline.** Keep the reading column within 900px. Use white bordered cards, fine dividers between sections and compact numbered disclosure rows. Indent expanded evidence under its section on desktop. Use a black rule for direct quotes and `#6b7cc7` for code references. Use the warm dashed treatment for cross-cutting topics.
- **Overview.** Set one concise headline on a black card with 20px by 24px padding. Use light-gray supporting text and numbered circles. Let the supporting lines form columns where there is room. At Full text, continue the overview with the brief behind a `#333` divider.
- **Questions.** Use the amber question card with the reason and a white inset for a suggested answer. Keep Accept, Edit and Skip adjacent. Use a labeled field for inline editing.
- **Chips and badges.** Use neutral outlined pills for context and filters, black for an active filter and labeled status colors for verification. Keep the Ask AI “Talking about” chip removable.
- **Small screens.** Below 900px, or when the available reading area is too narrow for a rail, stack the toolbar and reading pane. Show a horizontal topic strip and keep the Topics sheet available for the full hierarchy and topic actions. Use a 12px reading gutter, a smaller 18px overview headline, and shallow section indents. Let header actions wrap and use a bottom sheet for Ask AI on phones.

/**
 * Form design system components. Styles: components/form/tokens.css (values) and form.css (components), loaded by
 * app/(main)/layout.tsx. Wrap a page in <FormScope> to give it Form, including the shadcn theme inside it.
 * Guide: documentation/design-system.md. Specimens: /admin/platform/build/design.
 */
export { FormScope, useFormScopeClass, useFormBridgeClass, type FormTheme } from "./scope";
export { FormButton, FormButtonLink, Kbd, formButtonClass, type FormButtonVariant, type FormButtonSize, type ForcedState } from "./button";
export { SearchField, Chip, ChipGroup, SegmentedControl, type Segment } from "./controls";
export { SubjectCard, SubjectArtwork, formArtwork, ListRow, ListRowButton, Citation, StatementBlock, OutlineRail, NotificationItem, EmptyState, FormPage, Crumbs, Field, type ArtworkName, type RailGroup } from "./content";
export { ReviewBar, Diff, DiffBlock, EvidenceCard } from "./review";
export { FormDialog, FormToastRegion, useFormToast, type FormToastMessage } from "./overlays";
export { isSlashShortcut, isTypingTarget, nextSegmentIndex, reviewKeyAction, type ReviewAction } from "./keyboard";
export { formTabsListClass, formTabTriggerClass } from "./tabs";

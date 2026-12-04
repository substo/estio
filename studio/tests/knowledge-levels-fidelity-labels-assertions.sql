DO $$
DECLARE
 design_source text:='The principles, visual reference, components and patterns are adopted and live. Planned: roll the visual reference out to the other pages.';
 design_levels jsonb:='{"headline":"Design and brand","bullets":["The design principles are live.","The visual reference is adopted.","Rolling the visual reference out to other pages is planned."]}';
 updates_source text:=$source$Proposed changes arrive in Updates, where you keep, edit or skip each one. The agent can sort them using your stated preferences, but your own decision always wins. Anything the agent had to guess stays marked unconfirmed until you answer, so a guess is never mistaken for an approved fact. Automatic changes can be undone. Each control shows its state once and offers the inverse, for example "Unmark as our business" when a subject is already marked, never both at once. This keeps the screen glanceable: you see what is true now and the one action that reverses it.$source$;
 updates_levels jsonb:=$levels${"headline": "How proposed changes are reviewed in Updates", "bullets": [{"text": "Changes are proposed in Updates, where you keep, edit or skip them. The agent can sort them by your preferences, and your decision always wins.", "citations": []}, {"text": "Guesses are unconfirmed until you answer so they cannot be mistaken for approved facts. You can undo automatic changes.", "citations": []}, {"text": "Each control shows its current state and one inverse action, such as \"Unmark as our business\" for a marked subject.", "citations": []}]}$levels$;
BEGIN
 ASSERT NOT studio.studio_reading_levels_faithful(
   jsonb_set(design_levels,'{headline}','"Components and patterns are planned"'),design_source);
 ASSERT studio.studio_reading_levels_faithful(updates_levels,updates_source);
 ASSERT studio.studio_reading_levels_faithful(
   jsonb_set(updates_levels,'{headline}','"Proposed changes and the Unconfirmed badge"'),updates_source);
 ASSERT NOT studio.studio_reading_levels_faithful(
   jsonb_set(updates_levels,'{bullets,0,text}','"Changes are unconfirmed."'),updates_source);
 PERFORM studio.studio_validate_reading_level_result(jsonb_build_object('levels',updates_levels,'parent',NULL,'fullText',NULL),
   jsonb_build_object('direction','derive','targetKind','takeaway','citationVersion',1,'text',updates_source));
 ASSERT NOT studio.studio_reading_levels_faithful(
   jsonb_set(design_levels,'{bullets,3}','"Components and patterns are planned."'),design_source);
 ASSERT studio.studio_reading_levels_faithful(
   '{"headline":"Offer status","bullets":["The offer is unconfirmed."]}','The offer is proposed and unconfirmed.');
 ASSERT NOT studio.studio_reading_levels_faithful(
   jsonb_set(updates_levels,'{bullets,1,text}','"Guesses are unconfirmed and planned."'),updates_source);
END $$;

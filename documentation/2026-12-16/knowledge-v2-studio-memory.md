# Studio memory for creative work

16 December 2026 · Knowledge 4.20 · Local candidate

## What changes

The Brand profile already describes the business, its offer, audience and voice. Studio can also consult approved Knowledge. The source overview and suggested ideas describe the saved material. They cannot establish why someone saved it.

An admin can now keep a small set of notes for future creative work. Use **Settings → Knowledge → Studio memory** or **Remember for future chats** on a completed Assistant reply. When the Assistant finds a lasting statement, choose **Review suggested notes**. Check the original words, select a category, edit and choose **Save for team**. Type or dictate a note. Browser speech support varies. The editor supports up to 12 notes of 240 characters each. Use Edit to replace an older note or Forget to remove it from later turns.

Purpose, present capabilities, limits, differences, experience, goals, preferences and things to avoid have separate labels. A creator, research group or service provider can use the same fields. A future goal does not establish a current capability. A tool seen in a video does not establish a preference.

For example, a creator might want to extract a visual principle for their own interface. A useful angle would be to show one reference, identify its design rules and test those rules on a second screen. Confirm the actual implementation before claiming a result. Studio helps prepare the brief and script. The repository's development skill for making a design canvas is a separate tool. Studio does not install a skill from a video.

## Boundaries

- Only a signed-in admin can manage notes. The server verifies the active Location, app, session and membership. The write checks the current version and locks the row. A conflicting save requires review. Saving a note affects the whole team's creation chats in that Location.
- The model can suggest up to three short excerpts from the current admin message. The reply never saves them as team notes. Studio checks the text against the message. An admin can also select a quoted draft decision or their Brainstorm feedback. The original turn remains in chat history.
- The new table stores short confirmed notes. There is no background import of T3 conversations or other chat history. There is no second business profile. No automatic Knowledge link, publication, script change or public profile update occurs.
- Only Studio creation chats use the notes. Source extraction and the shared synthesis stay grounded in the saved material. Creative chats keep their existing AI routing and funding. The model sees saved notes as untrusted background. Goals and preferences cannot supply citations or permissions.
- **What this answer used** identifies the memory version supplied to that round. The first round fixes the note set for the turn. If the set would exceed the 23,000-byte input limit, Studio leaves out the whole set to keep limits together with claims. Earlier messages, saved prompts and already started turns keep their existing context.
- The web migration is `20261219291000_studio_creator_memory`. Apply it after the synthesis handoff migration. Release the matching web and worker before updating the idle Mac to Companion 104. Older companions can return standard replies without note suggestions.

## Verification

- The final disposable PostgreSQL 17 and pgvector run of `scripts/test-studio-ai-routing.sh` passed the SQL assertions and 150 tests. The first run exposed a test error in the response path. The corrected assertion reads the recorded turn.
- The Assistant fixture captured a simulated Codex request. It contained the current offer, audience and confirmed limitation. It excluded the other brand marker. A subsequent turn omitted the forgotten limitation. The test recorded two exact suggestions in the chat and verified that Studio memory stayed empty.
- Two simultaneous saves at the same version produced one success. The test rejected unauthorized membership, a different app, duplicate text, excess length and a stale removal.
- 53 focused tests passed for the Assistant, memory, Brainstorm, video map, synthesis and Companion. Seven route tests passed, including wrong workspace, foreign origin and impersonation.
- Three Settings checks and two Chrome fixtures passed. The memory editor covered loading, empty and saved states, keyboard controls, conflicts, editing, removal and focus return at 360 and 1280 pixels. The wider source flow passed at 320, 360, 1024 and 1280 pixels. Browser tests used synthetic data. Dictation on a physical device remains unverified.
- Strict TypeScript passed for changed entries and imports after narrowing a test fixture type. Git whitespace and shell syntax checks passed.

No production data or settings changed. The full build, production migration rehearsal, rollout, signed-in acceptance and evaluation of real model suggestions remain open. The fixture establishes what the model received. It cannot establish the quality of its creative work.

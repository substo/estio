# Knowledge v2 — Phase 1 acceptance test (tracker 1.9)

Live build: `_aS-GMXGVtrNtz6bSPgSw` (release `f18b39df`, batch 5). Run it signed in on https://estio.co. It takes about 20 minutes.
Texts come from the evaluation set `lib/studio/knowledge-eval/phase1-eval.fixture.json` (expected results: `documentation/knowledge-v2-eval/README.md`).

Pass criteria (§16): no duplicate Knowledge, correct changes, working citations, recoverable history.

## Before you start
- Open `/studio/knowledge`. Check the Form home: search (`/`), subject cards with artwork, Latest changes.
- The Mac companion must be online (Devices page). Pastes are processed by it.

## Steps

**1. Create the subject.** Press **Add subject**, name it `Estio test`, choose **Set up with Ask AI**, accept the proposed topics once.
- Expect: topics appear; suggested sources stay off until you allow them.

**2. Paste the base text** into Ask AI on the subject page.
```text
Estio is the real-estate edition of a web app that runs from one Next.js codebase. Substo is the generic edition of the same app, for any kind of business. A customer is called a Location, which is a business with a team. Each edition has two products: the CRM and Studio. The CRM covers contacts, conversations, a pipeline and tasks. Studio is for content creation, research and competitor tracking. The app uses the customer's own Mac and existing subscriptions first, not paid APIs. A paid hosted API is used only when a person turns it on in Settings with their own key. Local models must fit an 8 GB Apple-silicon Mac, with one model loaded at a time. No local model generates video, so video comes from footage that people shoot.
```
- Expect: 10 statements, each with a headline, bullets and full text. Every citation number opens the exact quote in the pasted text. You get one notification; it opens the subject page.

**3. Paste the same text again** (identical to step 2).
- Expect: still 10 statements. No new or changed statement. No notification.

**4. Paste the paraphrase.**
```text
Work runs first on the customer's Mac and the subscriptions they already own; paid APIs are not the default. The word Location names a customer: a business together with its team. Video is never produced by a local model, so it is built from footage people record. The real-estate edition, Estio, is served from a single Next.js codebase. Contacts, conversations, a pipeline and tasks make up the CRM. Any local model has to fit in 8 GB on an Apple-silicon Mac, and only one is loaded at a time. For any kind of business there is Substo, the generic edition of the same app. People can switch on a paid hosted API in Settings, but only by entering their own key. Two products exist in each edition: the CRM, and Studio. Studio handles content creation, research and tracking of competitors.
```
- Expect: still 10 statements. Wording does not change (confirm only).

**5. Paste the version with two new facts.**
```text
Estio is the real-estate edition of a web app that runs from one Next.js codebase. Substo is the generic edition of the same app, for any kind of business. A customer is called a Location, which is a business with a team. Voices are generated locally with the Qwen3-TTS model. Each edition has two products: the CRM and Studio. The CRM covers contacts, conversations, a pipeline and tasks. Studio is for content creation, research and competitor tracking. The app uses the customer's own Mac and existing subscriptions first, not paid APIs. Music and sound effects come from the Stable Audio 3 Small model. A paid hosted API is used only when a person turns it on in Settings with their own key. Local models must fit an 8 GB Apple-silicon Mac, with one model loaded at a time. No local model generates video, so video comes from footage that people shoot.
```
- Expect: 12 statements. Two new: Qwen3-TTS voices, Stable Audio 3 Small music. Nothing else changes.

**6. Paste the correction (8 GB → 16 GB).**
```text
Estio is the real-estate edition of a web app that runs from one Next.js codebase. Substo is the generic edition of the same app, for any kind of business. A customer is called a Location, which is a business with a team. Each edition has two products: the CRM and Studio. The CRM covers contacts, conversations, a pipeline and tasks. Studio is for content creation, research and competitor tracking. The app uses the customer's own Mac and existing subscriptions first, not paid APIs. A paid hosted API is used only when a person turns it on in Settings with their own key. Local models must fit a 16 GB Apple-silicon Mac, with one model loaded at a time. No local model generates video, so video comes from footage that people shoot.
```
- Expect: the "8 GB" statement now says 16 GB. Its **History** shows the 8 GB wording and evidence. Open **Recent changes**, press **Undo**, confirm: 8 GB returns. Paste the correction again: 16 GB returns.

**7. Paste the conflicting statement.**
```text
A forum comment says Estio sends work to a paid hosted API by default, without asking the customer. Studio keeps every statement's earlier revisions so a change can be undone.
```
- Expect: **Review · 1** appears. The review bar shows the conflict in place (Before/After, saved evidence). The paid-API statement stays current until you decide. The unrelated new fact (earlier revisions are kept for undo) is added: 13 statements.

**8. Review in place.** In the review: use ← / → or `[` `]`, read the quote, press **Skip** (S) on the conflict.
- Expect: the original paid-API statement stays; no inbox anywhere.

**9. Ask-first mode.** In `···` → Knowledge settings, set this subject to **Ask first**. Paste step 5's text again into a fresh subject or add one new sentence of your own.
- Expect: changes wait in **Review** instead of applying.

**10. Mobile and dark mode.** Repeat a quick look at home and the subject page on your phone and in dark mode.

## Report back
Tell me pass/fail per step, and anything that looks wrong. If a step fails, I fix it before Phase 2.

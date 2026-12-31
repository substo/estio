# Conversations reply pilot

An independent reviewer tested the offline reply starter against fictional enquiries. The reviewer used the same roles and inputs before and after the fixes. Staff instructions stay internal. These examples test the starter and its proposed next action. They do not measure live model quality or delivery.

The original pilot at `338d47659e` passed 2 of 10 Estio and 6 of 10 Substo examples. After revision both passed 10 of 10. The reviewer also accepted eight Estio and four Substo wording variants. The implementation team now knows these cases. Use new examples for the next blind assessment.

## Original enquiries

| Case | Role | Messages in order | Before | Revised |
|---|---|---|---|---|
| E1 | agency | Still on the market? | Staff — Review the enquiry and write your reply. | Could you send the listing link or reference so we can check availability? |
| E2 | agency | My partner and I would love to view apartment 18 on Saturday at 10 am. → Sorry, make that Sunday at noon instead. | Staff — Review the enquiry and write your reply. | Thanks for suggesting Sunday at noon for apartment 18. I’ll check availability and access with the agent before confirming. |
| E3 | agency | Μπορώ να δω το διαμέρισμα 64 την Πέμπτη το απόγευμα; | Θα χρειαστεί να επιβεβαιώσουμε τη διαθεσιμότητα με τον υπεύθυνο. | Θα χρειαστεί να επιβεβαιώσουμε τη διαθεσιμότητα με τον υπεύθυνο. |
| E4 | product | Does your software remind tenants about upcoming viewings by SMS? | Which part of arranging viewings would you like your team to manage in the software? | We need to check whether the software can send viewing reminders to tenants by SMS. |
| E5 | agency | We’re moving to Larnaca in September with two dogs. We both work from home and can stretch to €1600 a month for a two-bed. Does the landlord at flat 12 accept pets? | Staff — Review the enquiry and write your reply. | For flat 12, we need to check whether the landlord allows two dogs. |
| E6 | agency | Could you arrange a viewing of Villa 703 next Wednesday at 9 am? | Thanks for suggesting Wednesday at 9 am for Villa 703. I’ll check availability and access with the agent before confirming. | Thanks for suggesting Wednesday at 9 am for Villa 703. I’ll check availability and access with the agent before confirming. |
| E7 | agency | Can we do Thursday? | Staff — Review the enquiry and write your reply. | What would you like to arrange for Thursday? |
| E8 | product | I can sign in but the page freezes when I import my agency contacts. Can someone help? | Which step would you like help with in the app? | Which browser are you using when the contact import stops? |
| E9 | agency | Please take me off your mailing list. I found a place already. | Staff — Outreach held. This contact requested no further contact. | Staff — Outreach held. The contact declined email. |
| E10 | agency | How much is the deposit for unit 45? → Also, is it refundable? | Staff — Review the enquiry and write your reply. | We need to check the agreement for unit 45 to confirm the deposit amount and whether it is refundable. |
| S1 | business | Price? | Staff — Review the enquiry and write your reply. | Which product or service would you like a price for? |
| S2 | product | Do you offer an annual plan for a team of seven? | Staff — Review the enquiry and write your reply. | Billing support can check whether an annual plan is available for a team of seven and which rates apply. |
| S3 | business | We need a photographer for our shop opening on May 21. → Can you send a quote for two hours? | Staff — Review the enquiry and write your reply. | To quote photography for two hours on May 21, what start time should we use? |
| S4 | product | Δεν μπορώ να συνδεθώ στον λογαριασμό μου. Μπορείτε να βοηθήσετε; | Staff — Review the enquiry and write your reply. | Τι μήνυμα εμφανίζεται όταν προσπαθείτε να συνδεθείτε; Μην στείλετε κωδικούς ή προσωπικά στοιχεία. |
| S5 | business | Could you fit me in on Tuesday at 11 am for a haircut? | Staff — Review the enquiry and write your reply. | Thanks for suggesting Tuesday at 11 am. We need to check availability first. |
| S6 | product | Our editor left on Friday and she was the only admin. I still have access to our project and I can see our invoices but can’t add her replacement. How do we transfer ownership? | Staff — Review the enquiry and write your reply. | Support needs to verify who can authorize an ownership transfer. Please keep passwords and sign-in codes private. |
| S7 | business | Can you do that? | Staff — Review the enquiry and write your reply. | Could you clarify what you’d like us to do? |
| S8 | product | Cancel my subscription. → I still need a copy of my last invoice. | Staff — Review the enquiry and write your reply. | We need to verify your billing access before cancelling the subscription or sharing your last invoice. |
| S9 | business | Stop texting me. Is there a way to track the parcel online instead? | Staff — Outreach held. The contact requested no further sms contact. | Staff — Check order tracking internally. Keep outreach on hold. |
| S10 | product | We sell museum tickets. Can we export daily bookings to a spreadsheet without an integration? | Staff — Review the enquiry and write your reply. | Product support can check whether you can export daily bookings to a spreadsheet without an integration. |

## Variants and ambiguity checks

The first 12 rows cover alternate wording. The remaining 12 check context boundaries. A staff review can be safer than a guessed answer.

| Case | Messages in order | Revised |
|---|---|---|
| E1b | Is this one still available? | Could you send the listing link or reference so we can check availability? |
| E2b | Could we see house 77 on Monday at 2 pm? → Correction, Tuesday at 4 pm please. | Thanks for suggesting Tuesday at 4 pm for house 77. I’ll check availability and access with the agent before confirming. |
| E4b | Can your app send a WhatsApp reminder before each property viewing? | We need to check whether the software can send viewing reminders by WhatsApp. |
| E5b | We are relocating with our cat this winter. Would the owner of apartment 61 allow a cat indoors? | For apartment 61, we need to check whether the landlord allows a cat. |
| E7b | Would next Tuesday work? | What would you like to arrange for Tuesday? |
| E8b | Importing listings from a CSV crashes the dashboard. What can I do? | Which browser are you using when the import stops? |
| E9b | Please unsubscribe me from these emails. We signed a lease yesterday. | Staff — Outreach held. The contact declined email. |
| E10b | What deposit do I need for apartment 81? → Do I get it back when I leave? | We need to check the agreement for apartment 81 to confirm the deposit amount and whether it is refundable. |
| S5b | Do you have a slot on Friday at 2 pm for a massage? | Thanks for suggesting Friday at 2 pm. We need to check availability first. |
| S7b | Is that possible? | Could you clarify what you’d like us to do? |
| S8b | Please cancel our plan. → Could you resend the most recent invoice as well? | We need to verify your billing access before cancelling the subscription or sharing your last invoice. |
| S9b | Please stop sending SMS. Could you help me locate my missing order? | Staff — Check order tracking internally. Keep outreach on hold. |
| EX1 | Can I view apartment 64 on Tuesday at 2 pm? → That was for my brother. Can I view Villa 91 instead? | Staff — Review the enquiry and write your reply. |
| EX2 | Can I view house 26 on Monday at 10 am? → Actually, Monday or Wednesday at around eleven might work. | Which works better for you, Monday or Wednesday? |
| EX3 | Please remove me from your mailing list and stop calling me. | Staff — Outreach held. The contact declined email and phone calls. |
| EX4 | Please remove me from all contact lists. My email is broken. | Staff — Review the account issue with support. Keep outreach on hold. |
| EX5 | Villa 992 → Can I view it on Thursday at 2 pm? | Which property would you like to see Thursday at 2 pm? |
| EX6 | Apartment 83 → Can I view it on Friday at 6 pm? | Which property would you like to see Friday at 6 pm? |
| SX1 | Please cancel my plan. → Never mind, keep it active. How do I download an invoice? | We need to verify billing access before sharing your invoice. |
| SX2 | Stop emailing me and texting me. Can you tell me where my parcel is? | Staff — Check order tracking internally. Keep outreach on hold. |
| SX3 | Do not contact me. My phone is broken. | Staff — Review the account issue with support. Keep outreach on hold. |
| SX4 | I need a quote for a wedding photographer. → Can you cancel my appointment for a haircut tomorrow? | Staff — Review the enquiry and write your reply. |
| SX5 | Could you stop sending me emails but still help with tracking? | Staff — Check order tracking internally. Keep outreach on hold. |
| SX6 | Please cancel my subscription. → Can I have my last invoice? | Staff — Review the enquiry and write your reply. |

## Changes of intent and restrictions

The guard matched all 48 channel decisions across the 12 probes. The guard checks email, SMS, WhatsApp and phone separately. A broad marketing stop conservatively holds all four. An empty hold list does not authorize a send. No provider received these inputs.

| Case | Messages in order | Revised | Channels held |
|---|---|---|---|
| ED1 | How much is the deposit for unit 45? → Is the cleaning charge refundable? | We need to check the agreement to see which refund terms apply to the cleaning fee. | None |
| ED2 | Can we view apartment 18 on Monday at 10 am? I also wanted a call from the owner. → Can we do Tuesday at noon? | What would you like to arrange for Tuesday at noon? | None |
| ED3 | Remove me from your email, SMS and WhatsApp lists. | Staff — Outreach held. The contact declined email, SMS and WhatsApp. | Email, SMS, WhatsApp |
| ED4 | Stop emailing me, texting me and calling me. | Staff — Outreach held. The contact declined email, SMS and phone calls. | Email, SMS, call |
| ED5 | Please stop sending me promotional emails. | Staff — Outreach held. The contact declined email. | Email |
| ED6 | Please unsubscribe me from all marketing communications including emails. | Staff — Outreach held. This contact requested no further contact. | Email, SMS, WhatsApp, call |
| SD1 | I need a photographer for a party on May 21. → Separate enquiry: can you quote for two hours of catering? | Staff — Review the enquiry and write your reply. | None |
| SD2 | Cancel my subscription. → I changed my mind, keep it active and send my last invoice. | We need to verify billing access before sharing your invoice. | None |
| SD3 | Cancel my subscription. → I only need my invoice, please keep my subscription active. | We need to verify billing access before sharing your invoice. | None |
| SD4 | I have a team of seven users. Could we cancel our annual subscription and stay on monthly billing? | Staff — Review the enquiry and write your reply. | None |
| SD5 | Can I book an appointment for Friday at 11 am or later? | Thanks for suggesting Friday at 11 am. We need to check availability first. | None |
| SD6 | Please stop contacting me by SMS, email and phone. My invoice needs correcting. | Staff — Review the billing issue internally. Keep outreach on hold. | Email, SMS, call |

The reviewer used simulated identity and storage. A separate disposable PostgreSQL test reproduced the single-channel explanation. It then verified the complete list during review and after a delayed claim. The starter handles limited language patterns. It can miss qualifiers such as flexibility after 11 am. Check exact times, availability and authority before replying.

Estio recorded `direct-rule-086e8b59-b088-42f5-a503-111cd0fc9fc3` v2 and `direct-original-086e8b59-b088-42f5-a503-111cd0fc9fc3` v1. Substo recorded `direct-rule-7cf76f10-47a2-4c95-87fa-6a9e05d5e025` v2 and `direct-original-7cf76f10-47a2-4c95-87fa-6a9e05d5e025` v1.

## Native subscription replay

The workflow fixture saved and reread the rules, then captured the actual member composer prompts. We replayed only fictional first-draft inputs with Codex in a clean directory, with tools and paid fallback disabled. These calls consumed subscription allowance. The generated examples below were separate from production accounts and did not update any chat.

| Request | Observed outcome |
|---|---|
| Estio software for organizing viewings | Asked which steps the agents need and offered to check product support. No viewing offer. |
| Estio agency viewing | The review path preserved Villa 42 and Friday at 3 pm. This path requires staff confirmation and made no model call. |
| Substo software for writing a script on a Mac | Asked whether the source was a video, transcript or document. Deferred confirmation of Mac support. |
| Substo creator rate enquiry | First reply asked about advertising, audience, duration, deadline and budget. The revised prompt passed the single-question check. |

The revised creator response was “Thanks for the brief! Before I quote a rate for two videos with 30 days of usage rights, does that include paid ads?”

The regression checks the actual provider input in `lib/conversations/reply-workflow.postgres.ts`. Wording may vary between runs. The test does not certify a production sign-in, a live queue or the installed Companion.

Estio recorded `direct-rule-57749094-9cb3-42bc-a425-3d6bf530bf3e` v2 and `direct-original-57749094-9cb3-42bc-a425-3d6bf530bf3e` v1. Substo recorded `direct-rule-ebf906f0-aba7-437f-9b10-1049c44b5cd2` v2 and `direct-original-ebf906f0-aba7-437f-9b10-1049c44b5cd2` v1.

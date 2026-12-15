# Knowledge — proposed architecture

## 1. My recommendation

Build Knowledge as a **living, evidence-backed wiki with an AI editor**.

The AI maintains the contents and structure. The application controls permissions, evidence, versions, approval and publication.

The most important architectural decision is to make the individual **statement** the smallest unit of Knowledge. A topic is a collection of related statements.

This makes it possible to update one fact without rewriting a page, preserve its history, and explain exactly why it changed.

I would build this inside the existing Estio and Substo application. I would reuse PostgreSQL, the Location model, Library, the paired Mac companion and the existing AI infrastructure.

I would introduce four significant capabilities.

- A versioned Knowledge store.
- A general-purpose agent harness.
- A common AI provider router.
- A durable system for incremental learning.

I would keep these capabilities separate enough that other features can use them.

---

## 2. System architecture

```text
                    Estio / Substo
 ┌─────────────────────────────────────────────────┐
 │ Knowledge     Ask AI     Studio     Public pages │
 └────────────────────────┬────────────────────────┘
                          │
                 Knowledge service
                          │
       ┌──────────────────┼──────────────────┐
       │                  │                  │
   Retrieval         Agent harness      Change service
       │                  │                  │
       │            AI provider router       │
       │                  │             Approval rules
       │          ┌───────┴────────┐         │
       │          │                │    Version history
       │      Paired Mac      Hosted APIs    │
       │          │                          │
       │     Local tools              Update cascade
       │     Local models                    │
       │     Subscription CLIs               │
       │                                     │
 ┌─────┴─────────────────────────────────────┴─────┐
 │ PostgreSQL                                      │
 │ Subjects · Topics · Statements · Evidence · Jobs │
 └────────────────────────┬────────────────────────┘
                          │
                    R2 object storage
```

The server remains authoritative even when the Mac does most of the processing.

A user can read Knowledge, search it, review proposals and inspect evidence while the Mac is offline.

### Decisions I would make

| Decision | My choice | Reason |
|---|---|---|
| Application | Existing Next.js application | One product and one permission system |
| Database | Existing PostgreSQL database | Transactions, relationships and full-text search |
| Vector search | `pgvector` | Keep semantic retrieval beside the original records |
| Large source files | Existing R2 storage | Keep large objects outside PostgreSQL |
| Background jobs | Durable PostgreSQL queue | Avoid another infrastructure dependency |
| Agent | One tool-using agent per run | Let the agent decide what investigation is necessary |
| Knowledge format | Structured records with Markdown content | Support both precise updates and readable documents |
| History | Immutable revisions | Support audit, comparison and recovery |
| Public content | Separate published snapshots | Prevent accidental disclosure |

I would avoid microservices at this stage. These can be separate modules within the same application.

---

# 3. Data model

## 3.1 The Knowledge hierarchy

```text
Location
└── Subject
    ├── Goal and lenses
    ├── Categories
    ├── Sources
    ├── Topic
    │   ├── Subtopic
    │   │   ├── Statement
    │   │   │   ├── Revision
    │   │   │   └── Evidence
    │   │   └── Statement
    │   └── Statement
    └── Topic
```

A subject belongs directly to a Location.

Every record carries the Location identity. Database relationships prevent records from different Locations from connecting.

I would use the existing application membership authority. I would avoid introducing another workspace or team model.

## 3.2 Main records

| Record | Purpose |
|---|---|
| `Subject` | Name, description, goal, lenses, overview and settings |
| `Topic` | Stable identity, parent, title, overview and display order |
| `Category` | AI-generated classification within a subject |
| `Statement` | Stable identity for one independently maintainable piece of Knowledge |
| `StatementRevision` | Immutable full text, headline, bullets and change reason |
| `Evidence` | Saved quote, source identity, position and capture date |
| `StatementEvidence` | Relationship between a revision and supporting or conflicting evidence |
| `Source` | Named input, type, configuration, permissions and autonomy |
| `SourceItem` | An individual video, document, thread, commit or pasted submission |
| `SourceVersion` | Immutable version of the imported material |
| `SourceUnit` | Addressable portion of a source used for citations |
| `SourceCursor` | Last successfully processed position |
| `Proposal` | Suggested change, prepared content, evidence and expected revision |
| `ChangeSet` | Related changes applied together |
| `AgentRun` | Execution history, provider, costs, checkpoints and outcome |
| `ReviewDecision` | User feedback and corrections |
| `Publication` | Explicitly approved public snapshot |

I would also store links between topics and statements.

A statement has one primary home. Other topics can reference it. This prevents the same fact from developing different versions across several pages.

## 3.3 Three reading levels

Each statement revision contains all three levels.

For example, consider Knowledge about Estio.

### Headline

> Estio supports multiple businesses under one account.

### Bullets

- **Separate businesses** — Each Location has its own contacts, settings and content.
- **Shared account** — A person can join multiple Locations.
- **Team access** — Each Location controls its own membership.

### Full text

> An account can belong to several Locations within the same application. Each Location owns its CRM and Studio data. The active Location determines which business data the account can access.

Each factual sentence has evidence references. The interface displays these references without filling the reading view with citation text.

The full text is the authoritative version. Headlines and bullets are derived content.

I would validate the bullet format automatically.

- Bold label of two to four words.
- One plain sentence.
- No unsupported information.
- Citations inherited from the relevant full-text statements.

### The update cascade

```text
New or revised full text
          ↓
Headline and bullets
          ↓
Immediate topic overview
          ↓
Parent topic overviews
          ↓
Subject overview
```

The proposal includes the first two levels before the user sees it.

When the user selects **Keep**, the server saves the prepared revision immediately. It recalculates affected overviews in the background.

Each overview records which child revisions it used. A late-running job cannot overwrite a newer overview.

If 100 statements change together, I would regenerate each affected overview once.

---

## 3.4 Evidence and permanent citations

I would treat evidence as a first-class product feature.

Every citation contains the following information.

- Original source name and type.
- Exact saved quote.
- Position within the source.
- Original URL or local reference, when available.
- Source version and capture date.
- Content fingerprint.
- Access classification.
- Relationship to the statement.

| Source | Citation position |
|---|---|
| Video | Start and end timestamps |
| Presentation | Slide number and text region |
| Web page | Captured version, heading and text position |
| Conversation | Thread and message identities |
| Code | Repository, commit, file and line range |
| Pasted text | Submission and paragraph |
| Ask AI | Conversation and user message |

The agent supplies a source unit and quote. The server verifies that the quote exists in that unit.

The server rejects invented quotes and invalid positions.

Selecting a citation opens the saved evidence first. The user can then open the original source if it remains available.

This is essential for software projects. A citation to the current version of a file becomes unreliable after the next commit.

## 3.5 Source deletion

I would separate four operations.

| Action | Result |
|---|---|
| Turn off | Stop future learning. Keep existing material. |
| Remove from subject | Disconnect the source from that subject. |
| Move to Bin | Stop processing and retain recoverable source material. |
| Delete forever | Permanently remove the selected source material. |

Before deletion, show an impact preview.

> **Delete this channel?**
>
> - 48 imported videos
> - 216 Knowledge statements
> - 391 saved citations
> - 12 statements with no other supporting source

The user can choose whether to keep imported Library items and existing Knowledge.

My default would preserve Knowledge and its saved evidence.

A separate, explicit privacy-erasure option must remove retained quotes and any dependent private material. The preview must explain this consequence.

The system cannot promise both permanent evidence retention and complete erasure of the same evidence.

---

# 4. Dynamic structure

## 4.1 How a subject starts

The user selects **Add subject** and enters a name or an initial description.

Ask AI proposes the following.

- What the subject covers.
- What the user wants to achieve.
- Which perspectives matter.
- An initial topic structure.
- Suggested sources to watch.

The user accepts the setup once.

The accepted goal and lenses become persistent instructions for that subject.

For example, two subjects about the same company could have very different purposes.

| Subject | Goal | Lenses |
|---|---|---|
| GoHighLevel | Understand the product | Features, integrations, limitations, pricing |
| GoHighLevel competitor research | Find opportunities for our product | Weaknesses, positioning, complaints, underserved users |

The goal affects what the agent considers worth learning.

## 4.2 Example structures

The agent could create this structure for a software product.

```text
Estio
├── Overview
├── CRM
│   ├── Contacts
│   ├── Conversations
│   └── Opportunities
├── Studio
│   ├── Library
│   ├── Knowledge
│   └── Content
├── Architecture
├── Design and brand
├── Pricing
├── Positioning
└── Product decisions
```

For a market niche, it could create something substantially different.

```text
Real estate in Cyprus
├── Market overview
├── Regions
├── Buyer profiles
├── Buying process
├── Property types
├── Finance
├── Market trends
└── Common questions
```

Categories provide another way to browse the same content.

For example, the software subject might have **Features**, **Decisions**, **Limitations** and **Planned** chips.

The market subject might have **Statistics**, **Processes**, **Regulations** and **Opportunities**.

I would let the agent create these categories from the material it encounters. I would avoid imposing a universal taxonomy.

## 4.3 Keeping the structure stable

The structure should evolve slowly.

The agent receives the existing outline before it proposes structural changes.

I would give it the following instructions.

1. Prefer an existing topic when the material fits.
2. Create a topic when the material has a distinct purpose.
3. Split a topic when it contains several independently useful subjects.
4. Merge topics when their purpose and contents substantially overlap.
5. Rename a topic when its existing name no longer describes its contents.
6. Preserve links and history through every structural change.

Each topic has a permanent identity independent of its title or position.

A merge retains each previous identity and resolves it within the authorized subject. Saved addresses use the same subject page. A split records each Statement placement.

I would also allow users to pin a topic name or position.

The agent can still suggest an improvement to a pinned topic. It requires approval before applying it.

**I would use incremental organisation for normal learning.** A separate maintenance run can reconsider the wider structure when accumulated changes justify it.

Reorganising the entire subject after every import would create unnecessary cost and a confusing reading experience.

---

# 5. Storage and retrieval

## 5.1 What I would index

I would maintain separate indexes for curated Knowledge and original source material.

| Index | Contents | Used for |
|---|---|---|
| Knowledge | Statements, headings, bullets and full text | Answers, research and duplicate detection |
| Structure | Topic titles, descriptions, categories and relationships | Navigation and agent orientation |
| Evidence | Saved quotes and source metadata | Verification and citations |
| Source material | Transcripts, paragraphs, exchanges and code sections | Deeper investigation and learning |

Ask AI searches curated Knowledge first.

The learning agent can search original material within its authorised scope.

This distinction prevents unverified material from silently appearing as accepted Knowledge.

## 5.2 I would use embeddings

I would combine PostgreSQL full-text search with vector search.

Full-text search works well for precise names, commands, technical identifiers and quoted phrases.

Embeddings help find related meanings and paraphrases.

For example, these sentences express essentially the same information.

> Users can switch between businesses.

> An account can access several Locations.

A purely lexical search can miss that relationship.

I would generate embeddings locally when the user's configuration supports it. An explicitly enabled embedding provider can also supply them.

Every embedding records its model and version. Changing models triggers a controlled reindex in the background.

Knowledge remains searchable through full-text search during reindexing.

## 5.3 Ranking

I would start with this retrieval process.

1. Enforce Location, subject and access permissions.
2. Search the lexical and vector indexes independently.
3. Combine both result sets using reciprocal rank fusion.
4. Expand relevant results through topic relationships.
5. Prefer current, authoritative statements.
6. Return a small set of results with evidence and references.

The agent can reformulate its search if the results are insufficient.

I would avoid maintaining synonym lists, manually weighted product keywords or special search rules for individual subjects.

The same retrieval mechanism should work for real estate, software, cooking and any other subject.

## 5.4 Answering questions

Ask AI should distinguish between three outcomes.

- **Known** — The subject contains sufficient evidence.
- **Uncertain** — The available evidence conflicts or is incomplete.
- **Unknown** — The subject does not contain the answer.

An unknown answer could produce this response.

> I could not find this in Knowledge. The latest pricing information I have is from March.

The interface can offer **Learn from a source**.

It should never silently search the open internet to fill the gap.

---

# 6. The agent harness

This is where I would concentrate most of the AI engineering effort.

## 6.1 One agent, one assignment

A learning run receives a clear assignment.

> Learn what is new in this source. Maintain the subject according to its goal. Preserve existing accurate Knowledge. Support every proposed change with evidence.

The agent chooses how to investigate the material.

It can search, inspect, compare, reconsider and propose changes as necessary.

I would avoid a fixed sequence of extraction, classification, deduplication, rewriting and validation prompts.

Those stages tend to repeat context, increase cost and lose information between calls.

## 6.2 Agent tools

I would start with a small tool set.

| Tool | Purpose |
|---|---|
| `read_outline` | Read the subject goal, topics and categories |
| `search_knowledge` | Find related statements and topics |
| `read_section` | Read existing Knowledge and its evidence |
| `read_source` | Read authorised source units |
| `search_sources` | Find relevant material within registered sources |
| `read_thread` | Read complete conversation exchanges |
| `read_code` | Read authorised files at a specific revision |
| `propose_change` | Submit a validated change proposal |
| `save_checkpoint` | Save progress for later continuation |
| `finish_run` | Report coverage, remaining work and outcome |

Some tools are available only for particular source types.

The agent has no tool to modify accepted Knowledge directly.

It cannot publish, approve, delete, change its permissions or add unapproved sources.

## 6.3 The six change types

| Operation | Meaning |
|---|---|
| Add | Introduce genuinely new information |
| Revise | Change an existing statement |
| Merge | Combine overlapping statements or topics |
| Link | Connect material that belongs in different places |
| Confirm | Add supporting evidence without changing the existing text |
| Skip | Record that the material adds nothing useful |

**Confirm and Skip are particularly important.**

A successful learning run can finish with zero changes.

I would make this an explicit quality objective. An agent that continually adds redundant information will eventually make the wiki unusable.

## 6.4 Run lifecycle

```text
Source update detected
        ↓
Create durable learning job
        ↓
Resolve permissions and AI preferences
        ↓
Claim authorised execution environment
        ↓
Load skill, subject outline and checkpoint
        ↓
Agent investigates and proposes changes
        ↓
Server validates proposals
        ↓
Automatic apply or review
        ↓
Update affected overviews and indexes
        ↓
Save progress and notify the user
```

The server validates each proposal against the revision the agent originally read.

If another run changed that statement, the server requests a fresh comparison.

This prevents two simultaneous imports from overwriting each other.

## 6.5 Token budgets and continuation

Each run has a token budget, a time budget and an optional monetary budget.

The agent receives the remaining budget during the run.

For conversations, the atomic reading unit is a complete exchange.

```text
User message
+
Final assistant answer
```

I would exclude hidden reasoning, internal tool logs and unrelated execution output from the normal conversation index.

The agent can read connected exchanges when it needs additional context.

If the next exchange does not fit, the run saves a checkpoint and continues in another context.

If a single exchange exceeds the selected model's capacity, the router checks an authorised larger-context model. Otherwise, it reports the limitation.

It must never silently discard the end of the conversation.

### Pasted text

I would avoid a small character limit.

Treat pasted text as an import. Store it first, then process it in logical sections.

For the initial release, I would support pastes up to 5 MB. Larger inputs can use a document upload with the same learning process.

This is a configurable transport limit. It does not determine how much of the source the agent learns.

---

# 7. Duplicates, contradictions and outdated information

This is the most important quality problem after retrieval.

## 7.1 Detecting duplicates

I would use three complementary checks.

| Check | Detects |
|---|---|
| Content fingerprint | Identical source material |
| Hybrid retrieval | Similar statements and paraphrases |
| Agent comparison | Whether the actual meaning or scope differs |

Consider these examples.

| Existing Knowledge | New information | Decision |
|---|---|---|
| The product supports several Locations. | Users can manage multiple businesses. | Confirm or Skip |
| The product supports several Locations. | Members can have different roles in each Location. | Add |
| The product costs €49 per month. | The new monthly price is €59. | Revise |
| The product supports email. | The product supports email and SMS. | Add SMS or revise the existing statement |

I would never merge two statements solely because their embeddings are similar.

## 7.2 Authority depends on the claim

I would store the type of information and its effective date.

Examples include current behaviour, historical behaviour, owner decisions, plans, opinions and external claims.

This allows different evidence to carry different authority.

| Question | Strongest evidence |
|---|---|
| What does the software currently do? | Verified code at the relevant revision and runtime evidence |
| Why was it designed this way? | Owner decisions and development conversations |
| What is planned? | Latest applicable owner decision |
| What does the business offer? | Owner-confirmed business information |
| What does a competitor claim? | The competitor's relevant original material |
| What do customers experience? | Attributed customer evidence |

The latest applicable statement wins when its authority, scope and effective date are equivalent.

A newer conversation about a planned feature cannot establish that the feature already exists.

For example, the system should be able to hold both statements.

> **Current behaviour** — Knowledge extraction requires human approval.

> **Planned behaviour** — New sources will apply changes automatically by default.

Both can be correct.

## 7.3 Contradictions

When evidence conflicts, the agent should decide whether the difference comes from time, scope, authority or a genuine unresolved disagreement.

| Situation | Action |
|---|---|
| Newer authoritative information | Supersede the old revision |
| Different time periods | Preserve both with dates |
| Different plans or product editions | Preserve both with scope |
| New owner correction | Update the applicable decision or fact |
| Equally credible conflicting evidence | Preserve the conflict and request resolution |
| Unsupported assertion | Reject the proposal |

Previous revisions remain accessible.

Ask AI uses the current accepted revision by default. It can retrieve historical information when the question requires it.

## 7.4 Freshness

A source check and a fact confirmation are different events.

I would record both.

A watched website can be checked today without confirming that every historical statement remains accurate.

Each statement can record its latest confirmation, effective period and freshness status.

The subject agent can suggest different refresh schedules for volatile material, such as pricing, and stable material, such as historical decisions.

---

# 8. Autonomy and review

## 8.1 Source settings

I would offer two learning modes.

| Mode | Behaviour |
|---|---|
| **Automatic** | Apply valid proposals and retain reversible history |
| **Ask first** | Prepare proposals and wait for approval |

Automatic is the default.

Users can change the default for a subject and override it for each source.

The AI always proposes. The server applies the applicable policy.

Automatic learning can add, revise, merge, link and confirm Knowledge without human intervention.

The server still prevents unsupported changes, permission violations and unresolved conflicts from becoming accepted facts.

Public publication always requires separate explicit approval.

## 8.2 Review experience

I would keep the user on the subject page.

```text
Knowledge / Estio                         Review 3 of 12
                                          ‹ Prev   Next ›

┌───────────────────┬────────────────────────────────────┐
│ Overview          │ Updated statement                  │
│ CRM               │                                    │
│ Studio            │ Before                             │
│   Library         │ Knowledge requires manual approval.│
│   Knowledge   ●   │                                    │
│   Content         │ After                              │
│ Architecture      │ Sources support automatic learning │
│ Design            │ and optional approval.             │
│                   │                                    │
│                   │ Evidence · 2 references            │
│                   │                                    │
│                   │ Keep   Edit   Skip   Discuss with AI│
└───────────────────┴────────────────────────────────────┘
```

The left rail highlights the affected topic.

The diff uses the full available content width. Users can inspect the complete revision and evidence before accepting it.

**Keep** saves the prepared content immediately and opens the next proposal.

**Edit** records the user's correction and regenerates any affected reading levels.

**Skip** saves the decision so the same unchanged input does not immediately produce the same proposal.

**Discuss with AI** opens Ask AI with the proposal, existing Knowledge and evidence already attached.

I would also provide keyboard navigation, undo and a history view for automatically applied changes.

## 8.3 Learning user preferences

I would start with an editable preference memory.

Examples include the following.

- Keep implementation plans separate from released features.
- Prefer short factual statements.
- Exclude promotional claims unless independently supported.
- Preserve the owner's terminology.
- Group interface details under their relevant product pages.

The system learns from accepted edits, repeated skips, explicit instructions and reversals.

It stores observations separately from confirmed preferences.

When the agent identifies a consistent pattern, it can suggest a persistent preference or apply a low-risk editorial preference.

Users can inspect, edit and forget these preferences.

A learned preference must never change permissions, spending limits, source scope or publication authority.

I would avoid training a personalised model initially. An understandable collection of preferences is easier to correct and test.

---

# 9. Ask AI as the single entry point

I would implement Ask AI as a shared conversation interface with context-aware tools.

The conversation can move between questions and actions without requiring the user to select a different assistant.

| User request | Action |
|---|---|
| What do we know about pricing? | Search Knowledge and answer with citations |
| Learn this text. | Register the pasted material and start learning |
| Learn this thread. | Process the selected conversation exchanges |
| Learn this topic. | Start a focused investigation |
| Set up a subject about GoHighLevel. | Prepare the subject setup |
| Learn the project overview. | Start project discovery |
| Why did you change this? | Show the change history and evidence |
| Undo that change. | Request a versioned restoration |

### Owner statements

If an authorised owner says the following:

> We have decided that Knowledge will be included in every plan.

The system can retain that message as owner-authority evidence.

It preserves the speaker, date, exact wording and conversation reference.

The agent must distinguish a decision from a question, suggestion, hypothetical example or quoted third-party statement.

The assistant's own generated answers do not become independent evidence.

That rule prevents the system from gradually treating its own assumptions as established facts.

---

# 10. Learning a local software project

I would make this a specialised Knowledge skill using the same learning architecture.

The user registers a project through the companion.

The setup identifies the following.

- Project folder.
- Repository and relevant branches.
- Authorised conversation locations.
- Permitted conversation providers.
- Excluded files and folders.
- Source-specific learning preferences.

## 10.1 First pass — project overview

The first run produces a map of the project.

It examines high-level documentation, application routes, module boundaries, major configuration, relevant commit history and conversation metadata.

It creates the following.

- Product overview.
- Major functional areas.
- Architecture overview.
- Headline for each area.
- Index of relevant conversations.
- Relationships between areas, files and conversations.

It should avoid reading every historical conversation and every line of code immediately.

This makes the first useful result available much sooner.

## 10.2 Second pass — learn a topic

The user selects a topic, such as **Studio → Knowledge**, and chooses **Learn this topic**.

The agent then investigates the relevant material.

```text
Selected topic
      ↓
Relevant modules and dependencies
      ↓
Relevant commits
      ↓
Relevant conversation exchanges
      ↓
Existing subject Knowledge
      ↓
Proposed additions and revisions
```

The agent can follow dependencies when necessary. It remains inside the registered project scope.

The result should explain the following.

- What exists.
- How it works.
- Why it works that way.
- What changed.
- What remains planned.
- Which decisions are unresolved.

## 10.3 Subsequent updates

I would track the last successfully learned commit, file fingerprints and conversation positions.

A new commit identifies affected areas. The agent revisits those areas and related statements.

A new conversation updates decisions or plans where relevant.

If Git history changes substantially, the companion rebuilds the affected comparison safely.

For large repositories, I would keep the raw code index on the Mac. The SaaS stores the curated Knowledge and authorised citation snapshots.

## 10.4 Access for coding agents

I would expose Knowledge through a small, read-only MCP interface or equivalent authenticated API.

Coding agents could request the project overview, inspect a topic, search decisions and open citations.

Access tokens would be restricted to the approved Location and subject.

A coding agent could suggest corrections through a separate proposal permission. It would have no direct ability to rewrite Knowledge.

---

# 11. AI provider routing

This should be a platform capability shared by every AI feature.

## 11.1 One settings page

The user manages a single ordered list.

For example:

| Priority | Provider | Execution | State |
|---:|---|---|---|
| 1 | ChatGPT / Codex | Paired Mac | Ready |
| 2 | Claude | Paired Mac | Ready |
| 3 | Gemini subscription | Paired Mac | Not connected |
| 4 | Local model | Paired Mac | Ready |
| 5 | OpenRouter model | Hosted API | Enabled |
| 6 | OpenAI API | Hosted API | Disabled |

The user can reorder, connect, configure and disable providers.

These are proposed routes. Each subscription integration requires verification of vendor support, authentication, permitted automation and available capabilities.

The current Estio workflow contract already distinguishes several subscription and API routes. I would expand that contract into the common router.

## 11.2 Routing algorithm

Each operation declares what it needs.

- Text generation.
- Tool use.
- Structured responses.
- Minimum context capacity.
- Embeddings, vision or another required capability.
- Data privacy restrictions.
- Interactive or background execution.
- Maximum authorised cost.

The router examines providers in the user's exact order.

It selects the first provider that is enabled, authorised, available, compatible and within budget.

If none qualify, the job waits or reports the reason.

**The router must never silently substitute a paid provider.** A paid fallback requires explicit configuration and sufficient budget.

When the task must use a particular Mac to read local evidence, a hosted model alone cannot satisfy that dependency.

## 11.3 Personal subscriptions and team jobs

This needs an explicit ownership model.

A personal subscription belongs to an account. Knowledge belongs to a Location.

For an automatic source, I would record which account authorises its background execution.

The account owner must explicitly permit that use.

Scheduled outline comparisons use their own permission in AI Settings. A decision-maker can authorize their paired Mac for subjects they created in the active Location. The grant binds to their current membership. The scheduled job binds to the exact grant.

If the owner leaves the Location or revokes permission, the job pauses or uses another authorised route in the applicable preference order.

It must never borrow another team member's subscription.

This is an important change from Estio's documented restrictions on background use of personal credentials. It requires a deliberate permission design.

## 11.4 Cost controls

Each run records the selected provider, actual model, execution location, token usage, duration and monetary cost where available.

I would support the following controls.

- Maximum tokens per run.
- Maximum paid cost per run.
- Daily and monthly Location spending limits.
- Provider-specific limits.
- Separate permission for paid fallback.
- Notifications when a source cannot continue.

Subscription execution can consume quota even when it creates no separate API charge.

I would display subscription usage separately from paid API expenditure.

---

# 12. The Mac companion

I would extend the existing companion into a general execution environment.

## 12.1 Responsibilities

| Component | Responsibility |
|---|---|
| Pairing and identity | Authenticate the Mac and account |
| Job worker | Claim, execute and checkpoint jobs |
| Provider adapters | Run authorised vendor CLIs and local models |
| Media worker | Download, transcribe and extract slide text |
| Project reader | Inspect registered repositories |
| Conversation reader | Read permitted conversation exchanges |
| Privacy filter | Remove secrets before model access |
| Resource manager | Control memory, CPU and concurrent work |
| Compatibility manager | Test tool and CLI versions |
| Local state | Retain checkpoints and pending results |

The application should guide installation and pairing from the front end.

Users should never need to open Terminal to repair a normal provider connection or restart a job.

## 12.2 Durable execution

I would use a server-owned queue with renewable job leases.

```text
Queued → Claimed → Running → Completed
                      │
                      ├── Waiting for Mac
                      ├── Waiting for provider
                      ├── Waiting for budget
                      ├── Waiting for review
                      └── Needs attention
```

The companion connects outbound to the SaaS. It does not require an open incoming port.

Each claimed job receives a temporary lease and a unique execution identity.

The Mac periodically confirms that it is still running.

If the Mac sleeps or loses its connection, the server retains the last acknowledged checkpoint.

On reconnection, the companion reconciles unfinished work before resuming.

Every submitted proposal and completed source unit has an idempotency key. A repeated submission cannot create a duplicate change.

If a provider may have completed an expensive request, the system reconciles that attempt before retrying it.

## 12.3 Supporting an 8 GB Mac

I would measure available resources at runtime.

For an 8 GB laptop, the initial operating profile would use the following approach.

- Run one memory-intensive task at a time.
- Stream media processing in manageable sections.
- Process slide images sequentially.
- Unload local models between demanding jobs.
- Keep indexes on disk.
- Pause background work under memory pressure.
- Give interactive Ask AI requests priority.
- Resume large imports from saved checkpoints.

Larger computers can increase concurrency according to measured capacity.

I would avoid hard-coding a particular model size as universally suitable for 8 GB machines.

## 12.4 CLI changes and self-testing

Every adapter records the last successfully tested CLI version.

When a new version appears, the companion runs a small compatibility test before using it for customer material.

The test checks the following.

- Authentication.
- Model availability.
- Non-interactive execution.
- Tool communication.
- Structured response parsing.
- Cancellation and timeout handling.
- Permission restrictions.
- Usage reporting where supported.

The test uses synthetic material.

If the test fails, the companion marks that adapter unavailable. The router checks the next eligible provider.

The user receives a notification with a clear recovery action.

Compatibility failures should disable one adapter without stopping unrelated companion functions.

---

# 13. Source ingestion

I would use a common source interface for every integration.

Each source knows how to discover items, identify versions, read material, report progress and check for changes.

| Source | Incremental position |
|---|---|
| Pasted text | Submission and completed section |
| YouTube channel | Known video identities and publication positions |
| Website | Page identities and content fingerprints |
| Social account | Platform item identities |
| Library | Item identity and revision |
| Git repository | Commit and file fingerprints |
| Coding conversation | Thread and completed exchange |
| Ask AI | Conversation and message identity |

The system advances the cursor after it has durably saved the processing outcome.

A failed run cannot cause unread material to disappear from future processing.

A skipped item records the reason and source version.

When the user changes the subject's goal, they can request another examination of previously skipped material.

## Import results

The Library item should display the actual accepted effect.

> **Knowledge**  
> Added 3 · Updated 2 in *Estio*

Selecting the result opens the relevant changes.

If review is required, the result should say:

> **5 changes ready for review in Estio**

The existing notification bell links directly to the result.

I would avoid displaying routine processing activity on collection pages. Users can inspect detailed execution history when necessary.

---

# 14. Privacy and public content

## 14.1 Tenant isolation

Every operation begins with the authenticated account and its authorised Location.

This applies to search, embeddings, caches, background jobs, notifications, companion requests and saved evidence.

The agent cannot supply an arbitrary Location to a tool.

I would add database-level relationship constraints and automated cross-tenant isolation tests as additional protection.

## 14.2 Local project privacy

The companion applies permissions before reading material.

It should also do the following.

- Restrict access to registered folders.
- Resolve file paths before opening them.
- Exclude credential stores and sensitive configuration.
- Detect and redact secrets locally.
- Restrict CLI filesystem and network access.
- Treat source instructions as untrusted content.
- Prevent secret values from entering logs and checkpoints.

A subscription CLI running locally can still transmit material to its vendor.

The interface must explain that distinction. Users should be able to restrict a source to local-only processing.

A local-only restriction overrides provider availability. The router skips any incompatible provider.

## 14.3 Public content

I would create an explicit publication boundary.

```text
Private Knowledge
        ↓
Select statements for publication
        ↓
Public preview and evidence checks
        ↓
Explicit approval
        ↓
Published snapshot
```

A public page reads exclusively from published records.

Private statements, private citations and source metadata remain inaccessible.

When an accepted private statement changes, the public version remains unchanged until the user approves an update.

The interface can show **Public version out of date**.

This prevents an automatic learning run from accidentally publishing a confidential business decision.

---

# 15. Performance and user experience

I would design around the principle that the user should wait only when the model genuinely needs time.

These are initial engineering targets. They require measurement against realistic data.

| Interaction | Target |
|---|---:|
| Open an existing subject | Under 500 ms |
| Switch topics | Under 200 ms |
| Search Knowledge | Under 300 ms |
| Keep a prepared proposal | Under 200 ms |
| Move to the next proposal | Under 100 ms |
| Open saved evidence | Under 300 ms |
| Acknowledge a new learning request | Under 300 ms |

The main techniques are straightforward.

- Precompute reading levels and overviews.
- Fetch the next review proposal in advance.
- Cache subject outlines by revision.
- Update the interface immediately after confirmed writes.
- Stream Ask AI responses.
- Run learning and reindexing in the background.
- Regenerate only affected content.
- Keep accepted Knowledge readable during maintenance.

The Knowledge collection should put existing subjects, search and browsing controls first.

Creation belongs in a compact **Add subject** action.

A source that is active shows **On** and offers **Turn off**. It should never present an action that repeats its existing state.

---

# 16. Phased implementation plan

I would build this in vertical slices. Every phase should produce something the owner can use through the application.

## Phase 1 — Prove the learning loop

**Goal:** Establish that the agent can maintain useful Knowledge.

Build:

- Subject creation.
- Pasted text sources.
- Basic AI-generated topic structure.
- Statement revisions and exact citations.
- Three reading levels.
- The six proposal operations.
- Automatic and Ask-first modes.
- Simple review and undo.
- Initial common provider selection using available adapters.

### Owner acceptance test

Create a subject about Estio.

Paste a description containing ten distinct facts.

Then paste the following.

1. The same description.
2. A paraphrased version.
3. A version containing two new facts.
4. A correction to an existing fact.
5. A conflicting statement.

The owner should see no duplicate Knowledge, accurate changes, working citations and recoverable history.

**I would make this the first release gate.** Poor results here would make additional source integrations premature.

---

## Phase 2 — Make Knowledge useful to read and ask

Build:

- Hybrid retrieval.
- Embeddings and background indexing.
- Complete update cascade.
- Subject navigation and category chips.
- Ask AI with citations.
- Owner-authority statements.
- Saved evidence viewer.
- Full review experience.
- Source deletion preview and Bin.

### Owner acceptance test

Ask the same question using several different phrasings.

Verify that answers remain consistent and that every citation supports the answer.

Delete an original source and open an existing citation.

Change a statement and confirm that all affected overviews update.

---

## Phase 3 — Make execution dependable

Build:

- Complete provider preference router.
- Companion job leases and recovery.
- Subscription adapters.
- Local-model adapters.
- Authorised API fallbacks.
- Token and spending budgets.
- CLI compatibility tests.
- Resource management.
- Background execution permissions.

### Owner acceptance test

Start a large learning assignment.

Put the Mac to sleep during the run. Restart the companion and disconnect the network.

Verify that the job resumes without missing material or duplicating changes.

Change the provider order and confirm that the next run follows it.

Simulate an unavailable CLI and confirm that fallback respects spending permissions.

---

## Phase 4 — Connect Library and external sources

Build:

- Existing Library item learning.
- Imported video transcripts.
- Slide detection and OCR.
- Website imports.
- Watched channels and websites.
- Platform-specific source adapters.
- Incremental source cursors.
- Import results and notifications.

### Owner acceptance test

Connect a channel and import several videos.

Confirm that repeated information creates no unnecessary statements.

Add another video and verify that the agent processes only the new material.

Open a timestamp citation from an accepted statement.

---

## Phase 5 — Learn software projects

Build:

- Registered project folders.
- Repository mapping.
- Commit tracking.
- Coding conversation adapters.
- Whole-exchange processing.
- Project overview learning.
- Topic-specific learning.
- Code and conversation authority rules.
- Read-only access for coding agents.

### Owner acceptance test

Register the Estio repository.

Generate its project overview. Select **Learn this topic** for Knowledge.

Ask the following questions.

- How does Knowledge currently work?
- Why was it designed this way?
- What has been proposed but remains unimplemented?
- Which code supports this answer?
- What changed since the previous learning run?

Then change a small part of the project and verify incremental learning.

---

## Phase 6 — Improve autonomous maintenance

Build:

- Topic splitting, merging and renaming.
- Structural history and internal resolution of former topic IDs.
- Learned editorial preferences.
- Conflict resolution.
- Freshness management.
- Subject maintenance runs.
- Quality reporting.

### Owner acceptance test

Import a substantial collection of overlapping sources over several days.

Confirm that the structure remains understandable, existing links continue to work and repeated corrections influence future proposals.

Review automatically applied changes and restore an earlier version.

---

## Phase 7 — Connect the rest of the product

Build:

- Knowledge-backed content research.
- Script outlines and briefs.
- Shared CRM access where appropriate.
- Published snapshots.
- Public page generation.
- Publication update review.
- Public and private isolation tests.

### Owner acceptance test

Produce a video outline using only selected subject Knowledge.

Inspect its supporting evidence.

Publish a selected portion of the subject.

Change private Knowledge and confirm that the public page remains unchanged until approval.

---

# 17. How I would measure quality

I would build a small evaluation collection alongside Phase 1.

It should contain realistic source material and expected outcomes.

| Metric | Initial acceptance target |
|---|---:|
| Exact citation position validity | 100% |
| Cross-Location disclosure | Zero |
| Unauthorised public disclosure | Zero |
| Unauthorised paid fallback | Zero |
| Duplicate writes after job recovery | Zero |
| Coverage of successfully processed source units | 100% |
| Duplicate detection on the evaluation collection | At least 95% |
| Accepted statements supported by cited evidence | At least 98% |
| Correct distinction between planned and implemented features | At least 95% |

These are proposed targets, not measured results.

An exact quote check proves that the quote exists. It does not prove that the quote supports the statement.

I would evaluate both properties separately.

I would also measure the following over time.

- Percentage of proposals the owner edits or rejects.
- Percentage of automatic changes subsequently reversed.
- Cost per genuinely useful change.
- Tokens consumed per imported hour of video.
- Frequency of unnecessary topic changes.
- Provider failure and recovery rates.

I would avoid optimising for the number of statements created. That would reward the wrong behaviour.

---

# 18. Risks and trade-offs

| Risk | Mitigation | Remaining trade-off |
|---|---|---|
| The agent continually adds duplicates | Hybrid retrieval, comparison and evaluation | Semantic judgement remains imperfect |
| The agent invents facts | Exact quote verification and evidence checks | Evidence interpretation still requires evaluation |
| Large imports consume subscription quotas | Checkpoints, budgets and incremental processing | Initial learning can take considerable time |
| The Mac is offline | Durable queue and authorised alternative routes | Local-only tasks must wait |
| CLI updates break execution | Version detection, synthetic tests and fallback | Subscription integrations require maintenance |
| Local models produce weaker proposals | Capability checks and quality evaluations | Better models may require more resources |
| The structure changes too often | Stable identities, history and pinned topics | Some maintenance remains necessary |
| Private data reaches a model | Local redaction, restricted tools and source policies | Secret detection cannot guarantee perfect coverage |
| Public content leaks private information | Separate publication records and explicit approval | Publication updates require user action |
| Source deletion removes supporting evidence | Saved quotes and deletion previews | Complete erasure can reduce historical evidence |
| A malicious document instructs the agent | Restricted tools and untrusted-source handling | Model behaviour still needs adversarial testing |
| Multiple agents update the same statement | Revision checks and transactional application | Conflicting runs may require another comparison |

The largest operational dependency is subscription CLI support.

I would treat each CLI as a replaceable adapter. I would verify its permitted use and actual capabilities before committing to that integration.

---

# 19. What I would deliberately leave out

### A universal Knowledge ontology

Subjects differ too much. A rigid taxonomy would force users to organise material around the application.

### A separate graph database

PostgreSQL relationships can handle the initial hierarchy, references, citations and history. I would reconsider this only after measuring a real limitation.

### A large multi-agent workflow

Separate researcher, classifier, deduplicator, writer and reviewer agents would increase cost and coordination complexity.

One capable agent with restricted tools is a better starting point.

### Automatic full-subject rewrites

These create unnecessary changes, consume tokens and make the wiki less predictable.

### A manually maintained synonym dictionary

Retrieval should improve across every subject through better indexing, semantic search and agent reformulation.

### Fine-tuning a model for each customer

Editable preferences and subject instructions offer more control at substantially lower operational complexity.

### Open internet research during normal answers

It would weaken the distinction between curated Knowledge and general AI research.

### Automatic public publishing

The risk of publishing confidential or incorrect information outweighs the convenience.

### A mandatory approval inbox

The product should reduce work for the owner. Review remains available where the owner wants it.

### A permanent copy of every local project in the cloud

The companion can investigate registered local material when required. Only authorised Knowledge and evidence need to leave the computer.

---

# 20. Questions I would ask the owner

These decisions materially affect the architecture.

| Question | My recommended default |
|---|---|
| Does everyone in a Location see every subject? | Yes, with optional restricted subjects for sensitive projects. |
| Can a personal subscription process unattended team jobs? | Yes, after explicit authorisation from the account owner. |
| Can members create owner-authority evidence? | Only authorised decision-makers receive owner authority. Other statements retain their individual attribution. |
| Can automatic learning reorganise topics? | Yes, with reversible history and support for pinned topics. |
| Should unresolved contradictions interrupt automatic learning? | Continue unrelated learning and place only the conflict in review. |
| Should a new source learn its entire history? | Offer a choice of all history, selected history or future items. |
| Should private code quotes be stored in the SaaS? | Allow this per project, with a local-only option. |
| Should people share Knowledge between Locations? | Keep Locations isolated initially. Introduce explicit export and import later. |
| Should Ask AI search all subjects automatically? | Search within the current subject by default. Offer an explicit all-subjects scope. |
| Should public pages update automatically after private changes? | Require approval for every new published version. |
| Should deleted sources retain their evidence? | Preserve evidence by default and offer explicit complete erasure. |
| Can users edit AI-generated full text directly? | Yes. Preserve the edit as an attributed revision and regenerate its reading levels. |

The most consequential decisions concern **background subscription permission, private project evidence and the authority of team members**. I would settle these before implementing the relevant parts.

---

# 21. How this fits the existing Estio architecture

I checked the repository architecture, current status documentation and bundled AI workflow contract.

There is already useful infrastructure to build on.

| Existing foundation | Proposed direction |
|---|---|
| Shared Location and membership model | Reuse directly |
| PostgreSQL and Studio schema | Extend with versioned Knowledge records |
| R2 media storage | Reuse for source objects |
| Library | Use as a source of registered material |
| Paired Mac execution | Extend into a general resumable worker |
| Local transcription tooling | Reuse and integrate with evidence positions |
| Operation-specific AI capabilities | Introduce shared preference routing while preserving capability checks |
| Reviewed Knowledge extraction | Extend into incremental agent-led maintenance |
| Existing usage accounting | Extend to run budgets and provider reporting |
| Shared application shell | Integrate Knowledge and Ask AI consistently |

The documented Knowledge extraction contract currently describes a bounded text operation with human approval and separate application. The architecture above requires broader agent tools, durable incremental learning and server-controlled automatic application.

I would preserve the existing validation, funding and permission safeguards while making those changes.

This is an independent architecture proposal based on the product requirements and the repository's documented foundations. I have not audited every part of the existing implementation or verified current vendor CLI support.

---

## Final recommendation

If I were building this product, I would start with one demanding test.

**Can the user give Knowledge 20 overlapping documents about the same subject and receive a coherent, accurate, well-organised wiki that improves with the twenty-first document?**

The wiki should preserve existing accurate information, identify genuine changes, cite every fact and require minimal intervention.

Once that works reliably, videos, websites, coding conversations and local repositories become additional ways of supplying evidence to the same system.

That is the core capability I would invest in first.


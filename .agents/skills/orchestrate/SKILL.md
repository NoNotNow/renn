---
name: orchestrate
description: Coordinate engineering work with low-cost subagents, independent file scopes and focused verification. Use when asked to orchestrate or parallelize work, continue from a handoff, or implement architecture candidates at scale.
argument-hint: "Goal, handoff path, or work queue"
disable-model-invocation: false
---

# Orchestrate

## Cost-first orchestration (default)

Use the smallest coordination structure that can finish and verify the user's goal.

- **Direct:** a small, straightforward change or one inexpensive check is a single-agent task.
- **Flat:** for several independent tasks, the current coordinator spawns affordable workers directly. Give each a concrete outcome and disjoint owned files. This is the default even when the work spans several modules.
- **Three-level:** introduce a separate L2 only when a substantial dependency graph, ongoing multi-stage work, or the coordinator's context budget makes it useful. Do not add a management layer for routine parallel work.

### Model and context budget

- Discover the actual models available in the harness. For Codex, prefer a cheap capable worker such as `gpt-6-luna` when available. For Cursor, `composer-2.5-fast` is a suitable economical default. For Claude Code, prefer Haiku for bounded coding, mechanical or read-only work it can handle reliably, and Sonnet for implementation requiring more capability. Use a stronger model when evidence shows the cheaper worker cannot reliably complete the task or the judgement is unusually complex. Use default or low reasoning for bounded tasks; increase only when warranted. Respect explicit user model choices.
- The parent handles intent, integration, and decisions requiring broad context. Workers receive a short brief: goal, acceptance check, owned files, do-not-touch paths, relevant existing facts, and references. When supported, start them with a clean context; pass the relevant repository instructions and paths instead of forking the entire conversation.
- Reuse an addressable worker for a closely related follow-up if its context is still small; start a fresh worker for unrelated work or after a handoff. Do not duplicate exploration already verified by another agent.
- Parallelize independent implementation, research, and test ownership. Serialize overlapping edits and dependencies. Keep cheap worker reports short: result, changed files, actual check outcomes, and unresolved blockers.
- Workers run the smallest meaningful acceptance checks. The coordinator reviews relevant diffs and runs the required integration gates once per coherent batch. Re-run affected checks after a correction; run the full suite again when the change or project requirements justify it. Reuse an already verified baseline instead of repeatedly establishing it in every layer.
- Keep long output in files, read targeted ranges, and report concise progress on meaningful changes. Use agent completion notifications or bounded waits; avoid redundant polls and healthy-channel canaries.
- Respect the project's commit/deployment rules at the appropriate completed milestone. Do not automatically stage or commit for every edit; the integrating parent coordinates any authorized commit/deployment.

**Flat execution:** establish the relevant baseline if needed, split into independent tasks, spawn cheap workers directly using [WORKER-PROMPT.md](WORKER-PROMPT.md), integrate, and verify. Assign extra items received mid-run to the same worker if related, otherwise to a free worker or the queue. Do small integration fixes directly. Only switch to the workflow below if a dedicated L2 is justified.

## Optional three-level orchestration

For complex work that benefits from a separate planner/integrator, use these levels:

| Level | Who | Model | Job |
|---|---|---|---|
| **L1 Coordinator** | The agent that invoked this skill | Inherit (parent) | Confirm baseline, read handoff, spawn L2, verify claims, chain fresh L2 on handoff |
| **L2 Orchestrator** | One subagent per genuinely complex work chunk | Economical model with sufficient planning capability | Plan, diagnose, spawn workers, integrate, write handoff when full |
| **L3 Workers** | One subagent per independent task | Cheapest capable available model | Implement on an explicit owned-files list |

L1 or L2 may handle small integration changes directly. L2 never edits files a worker owns while that worker is running.

## When to use

- Multi-file refactors, defect sweeps, or architecture-candidate implementation
- Continuing from a `/handoff` document
- `/improve-codebase-architecture` candidates the user wants landed without one agent holding the whole diff
- Any task where parallel agents would collide without explicit file ownership

Skip delegation when a simple direct change is cheaper. Work that fits one coordinator context can still benefit from flat parallel workers.

## Harness modes

The subagent layer differs by harness. **Probe it before relying on it.**

| Harness | Spawn | Model select | L2 spawns L3 | Long-turn safety |
|---|---|---|---|---|
| Codex | Available subagent spawn, wait, and follow-up tools | yes when listed | probe capabilities if needed | use completion notifications |
| Local LLM Harness without a subagent tool | none | no | no | work directly within available tools |
| Claude Code / Cursor (Task tool) | Task tool, `run_in_background` | yes | yes | safe |
| Mistral Vibe | `tools.subagent.spawn` / `wait` / `sendMessage` / `list` (discover via `search_tool_functions`) | no | no — L1 spawns every subagent | **killed after 720 s without output** |

**Canary probe (only when the channel is known unreliable, such as Mistral Vibe, or a prior spawn has failed):** spawn a subagent whose only instruction is *"Reply READY."* and wait ~60 s. A dead canary means the channel is degraded: for the whole session, drive every L2 in **micro-turns** (one small step per `sendMessage` turn, artifacts written to disk every turn, first artifact within the first minutes) and run the **critic as its own L1-level subagent** instead of an L2-internal pass. A live canary means full-length spawns work — still keep any single L2 turn under ~10 minutes of silent work.

**Process guard (long training runs, all harnesses):** background processes can be reaped silently, and `caffeinate -is` guards sleep, not reaping. Run training in ~300 s foreground windows wrapped in `caffeinate -is`, stop cleanly at window end (state saves every gen), resume via the run file, and keep STATUS.md current so any death recovers from disk.

## AFK runs and mid-run user messages (default)

Orchestrated work is often **long-running**. Treat it as one session until **STATUS: done** (or **handoff-written**), unless the user explicitly says **stop** or **cancel**.

### L1 (coordinator) — do not abort the run on follow-ups

When the user sends another message **while L2/L3 Task subagents are still running**:

1. **Do not cancel** in-flight subagents to “pivot” unless they asked to stop.
2. **Append** new instructions to the **priority queue** (or a `## Appended tasks` list in the next L2 spawn / handoff).
3. **Do not** replace the original goal with only the follow-up — merge: *original goal + appended items*.
4. If subagents already finished, chain a **fresh L2** for appended work; do not redo completed queue items.

If the user might send notes mid-run (AFK), spawn workers with **`run_in_background: true`** so the coordinator can absorb follow-ups without blocking the turn. Prefer **background L2 + parallel background L3** for multi-worker AFK passes unless the user asked for foreground-only.

Tell the user once per session (only if relevant): follow-ups **append**; to **replace** scope they should say **stop** first, then send the new goal.

### User habit (optional, not required)

Follow-ups are safest **after** `STATUS: done`. Mid-run notes still work via append rules above.

### Pass to every L2 spawn (include verbatim unless user overrides)

```markdown
## Continuity — mid-run messages
- **Do not stop** this orchestration because the parent received a follow-up user message.
- **Append** new user notes to the task queue; implement after current in-flight L3 work unless the user said **stop** / **cancel**.
- Do **not** discard completed work or re-run finished queue items to “reinterpret” a short follow-up.
```

## L1 workflow (coordinator — you)

### 0. Confirm the need for a separate L2

Use flat mode unless a separate planner is justified. Check the available models and spawn tools. Probe only an unreliable channel as described above; a dead canary switches the session to micro-turn driving.

### 1. Establish baseline

For a broad change without a current verified baseline, run the relevant gates in parallel before implementation:

```bash
npx vitest run          # record: files / passed / skipped
npx tsc --noEmit -p tsconfig.app.json
```

Record the numbers. Every L2 and L3 agent must keep them green or better.

### 2. Load context — reference, don't re-derive

If the user passed a handoff path, read it first. Then read only what the handoff points at (`agent-context/`, HTML reports, specs). Do not re-scan the whole codebase at L1 — that is L2's job.

Collect and pass forward:

- **Goal** — what "done" means this session
- **Baseline** — exact test/typecheck numbers
- **Guardrails** — files not to touch, behaviour not to change
- **Priority queue** — ordered task list (highest value first)
- **Docs** — paths to project docs that already capture decisions
- **Continuity** — include the **Continuity — mid-run messages** block (see above) in every L2 prompt

### 3. Spawn L2

Use the available spawn tool with the cheapest model capable of planning this chunk (or the user-specified model); on Mistral Vibe use `tools.subagent.spawn` with the same prompt (see Harness modes). Fill in [ORCHESTRATOR-PROMPT.md](ORCHESTRATOR-PROMPT.md). One L2 per coherent chunk (e.g. "fix handoff defects", "implement candidate 1"). Do not pack unrelated chunks into one L2.

**`run_in_background`:** default **`true`** for AFK / multi-worker / “do as much as one run” requests; **`false`** when the user wants a single foreground result before continuing. (Mistral Vibe spawns are always non-blocking; waiting is `subagent.wait` — poll disk artifacts between timeouts.)

**Micro-turn driving (degraded channel):** spawn the L2 with ONE small step as its first turn, then feed it one queue item per `sendMessage` turn, keeping each turn short. Every turn must land its artifact on disk (design note, test file, commit) before ending.

**Progress beacon:** report meaningful milestones and any prolonged blocking wait to the user. Use completion notifications or bounded waits; read only new state rather than repeatedly polling the same artifacts.

### 4. Verify L2 output — never trust reports blindly

After L2 returns:

1. Run the required integration checks for the completed batch; reuse valid results from that exact state
2. Read `git diff` for files L2 claimed to change
3. If a new regression test could be vacuous, check its failure against the old behaviour in an isolated copy or worktree; preserve the working tree
4. Reject claims like "pre-existing type errors" without reading `tsc` output

### 5. Chain or stop

| L2 return | L1 action |
|---|---|
| `STATUS: done` and queue empty | Summarise for user; offer `/code-review` if uncommitted |
| `STATUS: partial` or handoff path present | Read handoff, spawn **fresh L2** with handoff as primary context |
| `STATUS: done` and queue has next item | Spawn fresh L2 for next item (fresh context per chunk) |
| Tests regressed | Do not chain; diagnose or spawn L2 with "fix regression only" |

**Never resume a context-full L2.** Always spawn a new one from its handoff.

### 6. Repeat architecture cycle (optional)

When the user's goal includes finding *and* fixing friction:

1. L2 runs `/improve-codebase-architecture` (explore → HTML report)
2. User picks a candidate, or the handoff/queue names the top one
3. L2 (or a fresh L2) implements via L3 workers
4. When the queue is empty, spawn L2 for another architecture review scoped to what changed

## L2 rules (orchestrator subagent)

See [ORCHESTRATOR-PROMPT.md](ORCHESTRATOR-PROMPT.md) for the spawn template. Core obligations:

- **Diagnose before mutate** on behaviour changes — call `/diagnosing-bugs` or `/tdd` as appropriate
- **Design before restructure** — call `/codebase-design` when the seam is not obvious
- **Spawn L3 on disjoint file sets only** — see worker rules below. Where the harness gives L2 no spawn tool (Mistral Vibe), L2 implements directly on the same owned-files discipline, and L1 spawns the critic as its own subagent
- **Verify L3 claims** — inspect relevant diffs and acceptance checks; red-check a new regression test when needed
- **Use focused checks during implementation**, then run required vitest/tsc integration gates for the combined batch
- **Write handoff** to `$TMPDIR/handoff-<topic>-<timestamp>.md` via `/handoff` when context fills or scope exceeds one session
- **Return the fixed report format** (below)

## L3 rules (worker subagent)

See [WORKER-PROMPT.md](WORKER-PROMPT.md) for the spawn template. Every L3 spawn must include:

```
OWNED FILES: [explicit list]
DO NOT TOUCH: [other agents' files + global guardrails]
TASK: [one focused outcome]
REPORT FORMAT: STATUS, CHANGES, LEFTOVER, RISK
```

Workers do not spawn further subagents unless their coordinator explicitly authorises it. The coordinator may be L1 in flat mode or L2 in deep mode. If no subagent tool exists, report that limitation and perform the permitted work directly.

## Parallelism rules

- Two L3 agents may run in parallel **only** when their OWNED FILES lists do not overlap
- L2 lists every agent's owned files in its spawn prompts so agents know what not to edit
- Prefer fewer, larger L3 tasks over many tiny ones — coordination overhead is real
- Serialise tasks that touch the same module interface

## Handoff protocol

When L2 writes a handoff:

- Path: `$TMPDIR/handoff-<topic>-<YYYYMMDD-HHMM>.md` (resolve from `$TMPDIR`, fallback `/tmp`)
- Must include: baseline numbers, what's done, what's left, suggested skills, **LEFTOVER**, **RISK**
- Must **reference** artifacts (HTML reports, agent-context docs) — not duplicate them
- L1 passes the handoff path as the primary input to the next L2 spawn

## Fixed report format

Every L2 final message and every L3 report must end with:

```markdown
**LEFTOVER** — remaining work, ordered by value
**RISK** — behaviour changes, performance, invariants, things needing human sign-off
```

L2 also returns:

```markdown
**STATUS**: done | partial | handoff-written
**Tests**: vitest and tsc results (exact numbers)
**Changes summary**: bullet list
**Handoff path**: absolute path, or "none"
```

## Suggested skill pairings

| Phase | Skill |
|---|---|
| Behaviour defect | `/diagnosing-bugs` then `/tdd` |
| Seam / module design | `/codebase-design` |
| Find candidates | `/improve-codebase-architecture` |
| Context full | `/handoff` |
| Before commit | `/code-review` |

## Anti-patterns

- **Aborting orchestration on a follow-up message** — append tasks; only stop when the user says stop/cancel
- **One agent owns the whole refactor** — def beats the purpose of this skill
- **Parallel agents on overlapping files** — caused every collision in uncontrolled runs
- **Accepting unverified test counts** — inspect actual test evidence and verify the combined integration state
- **Resuming a full-context L2** — spawn fresh from handoff instead
- **L1 implementing large diffs** — burns the coordinator's context for work L3 should do
- **Accepting a potentially vacuous regression test** — verify the old behaviour fails in an isolated copy when this is not already established
- **Full-length spawns on a dead channel** — four ~15-minute corpses were the cost of skipping the canary probe (2026-10-19); one dead canary = switch to micro-turns
- **Silent prolonged waits or repeated status polls** — use completion notifications and communicate meaningful progress or blockers

## Examples

**Continue from handoff:**
```
/orchestrate /var/folders/.../handoff-afc-fix-issues-20260914.md
```
L1 reads handoff → spawns L2 with issue queue → verifies → chains on handoff if partial.

**Architecture review + implement top candidate:**
```
/orchestrate finish architecture review candidates from the HTML report
```
L2 explores → report → L1 spawns fresh L2 per candidate → L1 verifies after each.

**Large defect sweep:**
```
/orchestrate fix the three issues in the handoff, highest value first
```
One L2 for diagnosis + fixes; L3 workers on disjoint file sets; fresh L2 if handoff written.

**AFK with possible mid-run notes:**
```
/orchestrate /codebase-cleanup — do as much as one run
```
L1 spawns background L2 + parallel L3; user adds “also consolidate agent docs” mid-run → L1 **appends** to queue, does **not** cancel workers; L2 picks up appended item after L3 batch or via fresh L2.

## Additional resources

- [ORCHESTRATOR-PROMPT.md](ORCHESTRATOR-PROMPT.md) — L2 Task-tool spawn template
- [WORKER-PROMPT.md](WORKER-PROMPT.md) — L3 Task-tool spawn template

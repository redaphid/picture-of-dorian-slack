---
name: slack-expression
description: Generate the next Slack profile picture by distilling the user's recent Slack messages into an emotion and applying it (via local ComfyUI + IP-Adapter) to the previous picture, so the avatar's mood tracks what they've been saying. Use when asked to update/refresh the mood avatar, generate a new expression, or run the slack-expressions flow.
---

# slack-expression

Produce the next profile picture: same face/style as the last one (IP-Adapter
reference), new mood (distilled from recent Slack messages). Then let the user
review before anything touches Slack.

## Preconditions

- ComfyUI reachable at `http://127.0.0.1:8188` (the `ssh soul` config forwards it).
  Check: `curl -s -m5 http://127.0.0.1:8188/system_stats` returns JSON.
- Run from the repo root so `node generate.ts` and `workflows/` resolve.

## Steps

### 1. Distill the mood
Pull the user's recent messages with Henchman search:
`includeUsers: ["U068ZPGDB0S"]`, `since: "5d"`, `sort: "newest"`, exclude noisy
channels (`sst-errors`, `guzzle`, `bot_testing`, `sibi-firehose-events`,
`platform-pull-requests`).

Read them and write **one short emotion/mood phrase** — the felt tone, not a
summary of topics. e.g. "weary but wryly amused, sleep-deprived, dark humor,
overstimulated". Capture the dominant affect; don't list events.

### 2. Pick the reference (the "last one")
Preferred: the current Slack avatar. If the token is live, fetch
`users.profile.get` → `image_original`/`image_512` → save to `input/`.
**The token is currently revoked** — until refreshed, use the most recent image
in `output/` (or a seed in `input/`) as the reference. This is what gives slow
visual continuity; feeding the previous output makes each picture a child of the
last.

### 3. Describe the reference
Read the reference image and write a brief literal description (subject, palette,
style). This reinforces identity alongside the IP-Adapter embedding.

### 4. Build the prompt
`<reference description>, <distilled emotion>, highly detailed`

### 5. Generate
```bash
node generate.ts --ref <reference> --prompt "<built prompt>" --out output
```
Defaults already apply the de-plasticking recipe (see CLAUDE.md). Lower `--weight`
or `--endAt` if the mood needs to push harder against the reference; raise them
for tighter continuity. The poll loop tolerates ssh-tunnel drops — if the client
errors but `GET /history` shows `status: success`, the image exists; re-fetch via
`/view` rather than regenerating.

### 6. Review
Read the new image and the reference. Confirm: identity/style carried over, and
the mood is legible. Then open both for the user:
```bash
open <reference> output/<new>.png
```
Report what changed (style preserved? emotion landed?). Iterate on prompt/params
if it misses.

### 7. Update the avatar (GATED — only on explicit go-ahead)
Needs a fresh `SLACK_USER_TOKEN` with `users.profile:write`. `POST` the chosen
image to `https://slack.com/api/users.setPhoto`. Never hardcode the token —
source it from the environment. Keep every generated image so the user can revert.

## Notes
- Mood distillation and reference description are yours to do (Henchman is an MCP;
  the Node script can't reach it). The script only does image generation.
- Don't set the avatar without an explicit instruction in this turn.

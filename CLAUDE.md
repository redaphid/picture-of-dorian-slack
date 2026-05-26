# slack-expressions

Evolve a Slack profile picture over time: take the *previous* picture as an
IP-Adapter reference (so each new image resembles the last), and steer it with
an **emotion** distilled from the user's recent Slack messages. The face/style
drifts slowly; the mood tracks what the user has been saying.

## Flow

1. **Mood** — pull the user's recent Slack messages (Henchman MCP) and distill
   them into a short emotion/mood phrase.
2. **Reference** — the current Slack avatar (or the last generated image) is the
   IP-Adapter reference. Describe it in words too.
3. **Prompt** — `<reference description> + <distilled emotion> + quality tags`.
4. **Generate** — `generate.ts` drives the local ComfyUI IP-Adapter workflow.
5. **Review** — inspect the output, open before/after, then (gated) set it as the
   Slack avatar.

Message-pulling and mood distillation are **Claude-driven** (Henchman is an MCP,
not callable from Node). `generate.ts` is the deterministic image executor. The
orchestration lives in `.claude/skills/slack-expression/SKILL.md`.

## Drift is the point (intentional)

The avatar should visibly *drift* over time — fun to watch evolve — but **only a
little per step**. Each new picture is a child of the last.

**Mechanism — img2img, not txt2img.** The drift step seeds the KSampler with the
*previous frame* as the init latent (VAEEncode → KSampler) and runs at **low
denoise**. `denoise` is the drift-amount dial:

- `~0.3` — barely a nudge (slow drift)
- `~0.4–0.5` — a gentle wander
- `denoise 1.0` + empty latent (txt2img) — only for the *first* image from a seed

Per drift step:
- **init latent = previous frame**, low denoise → the small step + continuity
- **anchor image as IP-Adapter**, low weight (~0.3) → gravity toward canonical
  "you" so small per-step biases don't accumulate into a muddy blob over weeks
- **mood prompt** → the day's gentle steer

**Anti-collapse.** Low-denoise feedback is the classic death spiral
(oversaturation → mud). Counter it with: the anchor (above), a **levels/color
normalize each step** to kill saturation/brightness creep, and keeping every frame
so you can re-anchor/revert. Keep the gallery → assemble a timelapse GIF (the
payoff). `workflows/ipadapter-sdxl.json` is the txt2img seed workflow; the drift
step needs a separate img2img workflow (VAEEncode of the previous frame).

## ComfyUI (the `soul` box)

Reachable at `http://127.0.0.1:8188` — the `ssh soul` config already forwards the
port. Two instances run via Docker; **only touch 8188** (`comfyui`). 8189
(`comfyui2`) is config-isolated via `extra_model_paths_comfy2.yaml`.

| | container | Windows host | WSL |
|---|---|---|---|
| input | `/input` | `D:/comfy/input` | `/mnt/d/comfy/input` |
| output | `/output` | `D:/sync/comfy` | `/mnt/d/sync/comfy` (Syncthing'd to Mac `~/Comfy Output`) |
| models | `/models` | `D:/comfyshared/ComfyModels` | shared with 8189 |
| config | `/app/config` | `D:/mechs/windows-setup` | docker-compose dir |

**Upload/download is via the HTTP API over the tunnel**, not Syncthing (input
isn't synced): `POST /upload/image` → input, `POST /prompt` → queue,
`GET /view?filename=…&type=output` → result.

IPAdapter models live at `D:/comfyshared/ComfyModels/ipadapter`. They only show up
because `extra_model_paths.yaml` has an `ipadapter: ipadapter` line — if the
loader list ever goes empty again, that line (or a container restart) is why.

## generate.ts

```bash
node generate.ts --ref <image> --prompt "<text>" [flags]
```

Uploads `--ref`, injects prompt + params into `workflows/ipadapter-sdxl.json`,
queues, polls `/history` (tolerant of tunnel drops), downloads to `output/`.

| flag | default | note |
|---|---|---|
| `--weight` | `0.65` | IP-Adapter strength |
| `--weightType` | `ease out` | fades influence over the schedule |
| `--endAt` | `0.7` | stop IP-Adapter before final steps (texture) |
| `--cfg` | `5.0` | lower = less baked |
| `--embeds` | `K+V w/ C penalty` | scaling mode |
| `--ckpt` | Juggernaut XI SDXL | |
| `--preset` | `PLUS (high strength)` | UnifiedLoader preset |
| `--seed` | random | |

### De-plasticking recipe

IP-Adapter's waxy/airbrushed look comes from injecting the reference embedding
into every attention layer for the whole denoise. Counter it with: `endAt` < 1.0
(biggest lever — frees late steps for texture), lower `weight`, `weightType`
`ease out`/`style transfer`, lower `cfg`, `embeds` `K+V w/ C penalty`, and a
negative prompt with `plastic, airbrushed, cgi, waxy, smooth`. The defaults above
already bake this in. A low-denoise detailer second pass is the next step if more
grain is needed.

## Known gaps

- **Slack user token is revoked** — fetching the live avatar and setting it both
  need a fresh `SLACK_USER_TOKEN` (`users.profile:write`, `users.profile:read`).
  Until then, use a seed/last image as the reference.
- Profile-pic *update* is not wired yet (the gated final step).

## Conventions

- pnpm only. ESM only. Node 25 runs `.ts` natively.
- Fail fast (asserts, no fallbacks), Zod for external data, no comments unless asked.
- Don't edit generated files. Keep changes minimal.

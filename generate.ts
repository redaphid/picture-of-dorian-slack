import { parseArgs } from "node:util"
import { readFile, writeFile, mkdir } from "node:fs/promises"
import { basename, join } from "node:path"
import { z } from "zod"

const { values } = parseArgs({
  options: {
    ref: { type: "string" },
    prompt: { type: "string" },
    neg: { type: "string", default: "plastic, airbrushed, cgi, 3d render, waxy, smooth, lowres, worst quality, low quality, blurry, jpeg artifacts, deformed, watermark, text, signature" },
    ckpt: { type: "string", default: "SDXL1.0/juggernautXL_juggXIByRundiffusion.safetensors" },
    preset: { type: "string", default: "PLUS (high strength)" },
    weight: { type: "string", default: "0.65" },
    weightType: { type: "string", default: "ease out" },
    endAt: { type: "string", default: "0.7" },
    cfg: { type: "string", default: "5.0" },
    embeds: { type: "string", default: "K+V w/ C penalty" },
    workflow: { type: "string", default: new URL("./workflows/ipadapter-sdxl.json", import.meta.url).pathname },
    url: { type: "string", default: "http://127.0.0.1:8188" },
    out: { type: "string", default: "output" },
    seed: { type: "string" },
  },
})

const assert = (cond: unknown, msg: string): asserts cond => {
  if (!cond) throw new Error(msg)
}

assert(values.ref, "--ref <image path> is required")
assert(values.prompt, "--prompt <text> is required")

const base = values.url
const seed = values.seed ? Number(values.seed) : Math.floor(Math.random() * 2 ** 32)

const uploadImage = async (path: string) => {
  const form = new FormData()
  form.append("image", new Blob([await readFile(path)]), basename(path))
  form.append("overwrite", "true")
  const res = await fetch(`${base}/upload/image`, { method: "POST", body: form })
  if (!res.ok) throw new Error(`upload failed: ${res.status} ${await res.text()}`)
  return z.object({ name: z.string() }).parse(await res.json()).name
}

const queue = async (workflow: unknown) => {
  const res = await fetch(`${base}/prompt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: workflow }),
  })
  if (!res.ok) throw new Error(`queue failed: ${res.status} ${await res.text()}`)
  return z.object({ prompt_id: z.string() }).parse(await res.json()).prompt_id
}

const image = z.object({ filename: z.string(), subfolder: z.string(), type: z.string() })
const history = z.record(z.object({ outputs: z.record(z.object({ images: z.array(image).optional() })).optional() }))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// the ssh tunnel drops long keep-alive sockets; transient failures are expected, not fatal
const retry = async <T>(label: string, fn: () => Promise<T>, tries = 6): Promise<T> => {
  for (let i = 1; i <= tries; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i === tries) throw new Error(`${label} failed after ${tries} tries: ${err}`)
      await sleep(2000)
    }
  }
  throw new Error("unreachable")
}

const waitForImages = async (promptId: string) => {
  for (let i = 0; i < 600; i++) {
    await sleep(2000)
    const entry = await fetch(`${base}/history/${promptId}`)
      .then((res) => res.json())
      .then((json) => history.parse(json)[promptId])
      .catch(() => undefined)
    const images = entry?.outputs ? Object.values(entry.outputs).flatMap((o) => o.images ?? []) : []
    if (images.length) return images
  }
  throw new Error("timed out waiting for generation")
}

const download = async (img: z.infer<typeof image>, dir: string) => {
  await mkdir(dir, { recursive: true })
  const dest = join(dir, img.filename)
  await retry("download", async () => {
    const res = await fetch(`${base}/view?${new URLSearchParams(img)}`)
    if (!res.ok) throw new Error(`status ${res.status}`)
    await writeFile(dest, Buffer.from(await res.arrayBuffer()))
  })
  return dest
}

const refName = await uploadImage(values.ref)
const template = await readFile(values.workflow, "utf8")
const workflow = JSON.parse(
  template
    .replaceAll("__CKPT__", values.ckpt)
    .replaceAll("__PRESET__", values.preset)
    .replaceAll("__REF_IMAGE__", refName)
    .replaceAll("__PROMPT__", JSON.stringify(values.prompt).slice(1, -1))
    .replaceAll("__NEG__", JSON.stringify(values.neg).slice(1, -1))
    .replaceAll("__WEIGHT_TYPE__", values.weightType)
    .replaceAll("__WEIGHT__", values.weight)
    .replaceAll("__END_AT__", values.endAt)
    .replaceAll("__CFG__", values.cfg)
    .replaceAll("__EMBEDS__", values.embeds)
    .replaceAll("__SEED__", String(seed)),
)

const images = await waitForImages(await queue(workflow))
const paths = await Promise.all(images.map((img) => download(img, values.out)))
console.log(paths.join("\n"))

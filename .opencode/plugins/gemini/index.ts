import { Plugin } from "@opencode/plugin"
import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import { basename, extname, join, resolve } from "node:path"
import { getApiKey } from "./env.js"

interface ImageConfig {
  outputDir?: string
  useTimestamp?: boolean
  preserveOriginal?: boolean
  customName?: string
}

interface GeminiPart {
  text?: string
  inlineData?: {
    mimeType?: string
    data?: string
  }
}

interface GeminiCandidate {
  content?: {
    parts?: GeminiPart[]
  }
}

interface GeminiResponse {
  candidates?: GeminiCandidate[]
}

function isTestMode(): boolean {
  return process.env.GEMINI_TEST_MODE === "true"
}

async function getGeminiApiKey(): Promise<string> {
  if (isTestMode()) return "test-api-key"
  return getApiKey("GEMINI_API_KEY")
}

function mimeFromPath(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg"
    case ".webp":
      return "image/webp"
    case ".gif":
      return "image/gif"
    default:
      return "image/png"
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

async function parseImageInput(input: string): Promise<{ mime: string; base64: string }> {
  if (input.startsWith("data:")) {
    const comma = input.indexOf(",")
    const base64 = comma >= 0 ? input.slice(comma + 1) : ""
    const mimeEnd = input.indexOf(";")
    const mime = mimeEnd > 5 ? input.slice(5, mimeEnd) : "image/png"
    return { mime, base64 }
  }

  const buffer = await readFile(input)
  return { mime: mimeFromPath(input), base64: buffer.toString("base64") }
}

async function ensureDirectoryExists(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true })
}

function getDateBasedPath(baseDir?: string): string {
  const root = baseDir ?? resolve(process.cwd(), "assets/images")
  const today = new Date().toISOString().split("T")[0]
  return join(root, today)
}

async function getUniqueFilename(
  directory: string,
  baseName: string,
  extension: string,
  isEdit = false,
): Promise<string> {
  await ensureDirectoryExists(directory)

  if (!isEdit) {
    const baseFilename = join(directory, `${baseName}${extension}`)
    if (!(await exists(baseFilename))) return baseFilename

    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5)
    return join(directory, `${baseName}_${timestamp}${extension}`)
  }

  let counter = 1
  let filename: string

  do {
    const editSuffix = `_edit_${counter.toString().padStart(3, "0")}`
    filename = join(directory, `${baseName}${editSuffix}${extension}`)
    counter++
  } while (await exists(filename))

  return filename
}

function imageBaseName(value: string): string {
  return value.replace(/\.(png|jpe?g|webp|gif)$/i, "")
}

export async function generateImage(
  prompt: string,
  config: ImageConfig = {},
  baseDir?: string,
): Promise<string> {
  const apiKey = await getGeminiApiKey()
  const outputRoot = config.outputDir ?? getDateBasedPath(baseDir)
  const generationsDir = join(outputRoot, "generations")
  const baseName = imageBaseName(config.customName ?? "generated")

  if (isTestMode()) {
    const outputPath = await getUniqueFilename(generationsDir, baseName, ".png", false)
    return `[TEST MODE] Would generate image: ${outputPath} for prompt: "${prompt.substring(0, 50)}..."`
  }

  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image-preview:generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    },
  )

  if (!res.ok) {
    throw new Error(`API error (${res.status}): ${await res.text()}`)
  }

  const json = (await res.json()) as GeminiResponse
  const parts = json.candidates?.[0]?.content?.parts
  if (!parts || parts.length === 0) throw new Error("No parts in response")

  const b64 = parts.find((part) => part.inlineData?.data)?.inlineData?.data
  if (!b64) throw new Error("No image data returned from Nano Banana model")

  const outputPath = await getUniqueFilename(generationsDir, baseName, ".png", false)
  const buffer = Buffer.from(b64, "base64")
  await writeFile(outputPath, buffer)

  return `Generated image saved: ${outputPath} (${buffer.byteLength} bytes)`
}

export async function editImage(
  imagePath: string,
  prompt: string,
  config: ImageConfig = {},
  baseDir?: string,
): Promise<string> {
  const apiKey = await getGeminiApiKey()
  const outputRoot = config.outputDir ?? getDateBasedPath(baseDir)
  const editsDir = join(outputRoot, "edits")
  const originalName = basename(imagePath, extname(imagePath))
  const baseName = imageBaseName(config.customName ?? originalName)

  if (isTestMode()) {
    const outputPath = await getUniqueFilename(editsDir, baseName, ".png", true)
    return `[TEST MODE] Would edit image: ${imagePath} -> ${outputPath} with prompt: "${prompt.substring(0, 50)}..."`
  }

  const { mime, base64 } = await parseImageInput(imagePath)

  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image-preview:generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: base64 } }],
          },
        ],
      }),
    },
  )

  if (!res.ok) {
    throw new Error(`API error (${res.status}): ${await res.text()}`)
  }

  const json = (await res.json()) as GeminiResponse
  const parts = json.candidates?.[0]?.content?.parts
  if (!parts || parts.length === 0) throw new Error("No parts in response")

  const b64 = parts.find((part) => part.inlineData?.data)?.inlineData?.data
  if (!b64) throw new Error("No image data returned from Nano Banana model")

  const outputPath = await getUniqueFilename(editsDir, baseName, ".png", true)
  const buffer = Buffer.from(b64, "base64")
  await writeFile(outputPath, buffer)

  return `Edited image saved: ${outputPath} (${buffer.byteLength} bytes)`
}

export async function analyzeImage(imagePath: string, question: string): Promise<string> {
  const apiKey = await getGeminiApiKey()

  if (isTestMode()) {
    return `[TEST MODE] Would analyze image: ${imagePath} with question: "${question.substring(0, 50)}..." - Mock analysis: This is a test image analysis response.`
  }

  const { mime, base64 } = await parseImageInput(imagePath)

  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: question }, { inlineData: { mimeType: mime, data: base64 } }],
          },
        ],
      }),
    },
  )

  if (!res.ok) {
    throw new Error(`API error (${res.status}): ${await res.text()}`)
  }

  const json = (await res.json()) as GeminiResponse
  const text = json.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text
  if (!text) throw new Error("No analysis returned")

  return text
}

export default Plugin.define({
  id: "openagents.gemini",
  async setup(ctx) {
    const baseDir = resolve(ctx.location.directory, "assets/images")

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "gemini_generate",
        description: "Generate an image using Gemini Nano Banana from a text prompt",
        input: {
          type: "object",
          properties: {
            prompt: { type: "string", description: "Text description of the image to generate" },
            outputDir: {
              type: "string",
              description: "Custom output directory (default: assets/images/YYYY-MM-DD/generations/)",
            },
            filename: { type: "string", description: "Custom filename (default: generated)" },
          },
          required: ["prompt"],
          additionalProperties: false,
        },
        async execute(input) {
          const args = (input ?? {}) as { prompt?: string; outputDir?: string; filename?: string }
          if (!args.prompt) return { content: "Error: prompt is required" }

          try {
            return {
              content: await generateImage(args.prompt, { outputDir: args.outputDir, customName: args.filename }, baseDir),
            }
          } catch (error) {
            return { content: `Error: ${error instanceof Error ? error.message : String(error)}` }
          }
        },
      })

      editor.add({
        name: "gemini_edit",
        description: "Edit an existing image using Gemini Nano Banana",
        input: {
          type: "object",
          properties: {
            image: { type: "string", description: "File path or data URL of image to edit" },
            prompt: { type: "string", description: "Edit instruction" },
            outputDir: {
              type: "string",
              description: "Custom output directory (default: assets/images/YYYY-MM-DD/edits/)",
            },
            filename: {
              type: "string",
              description: "Custom filename (default: original name with _edit_XXX)",
            },
          },
          required: ["image", "prompt"],
          additionalProperties: false,
        },
        async execute(input) {
          const args = (input ?? {}) as {
            image?: string
            prompt?: string
            outputDir?: string
            filename?: string
          }
          if (!args.image || !args.prompt) return { content: "Error: image and prompt are required" }

          try {
            return {
              content: await editImage(
                args.image,
                args.prompt,
                { outputDir: args.outputDir, customName: args.filename },
                baseDir,
              ),
            }
          } catch (error) {
            return { content: `Error: ${error instanceof Error ? error.message : String(error)}` }
          }
        },
      })

      editor.add({
        name: "gemini_analyze",
        description: "Analyze an image using Gemini (text analysis only)",
        input: {
          type: "object",
          properties: {
            image: { type: "string", description: "File path or data URL of image to analyze" },
            question: { type: "string", description: "What to analyze about the image" },
          },
          required: ["image", "question"],
          additionalProperties: false,
        },
        async execute(input) {
          const args = (input ?? {}) as { image?: string; question?: string }
          if (!args.image || !args.question) return { content: "Error: image and question are required" }

          try {
            return { content: await analyzeImage(args.image, args.question) }
          } catch (error) {
            return { content: `Error: ${error instanceof Error ? error.message : String(error)}` }
          }
        },
      })
    })
  },
})

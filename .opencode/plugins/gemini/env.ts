import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

/**
 * Configuration for environment variable loading
 */
export interface EnvLoaderConfig {
  /** Custom paths to search for .env files (relative to current working directory) */
  searchPaths?: string[]
  /** Whether to log when environment variables are loaded */
  verbose?: boolean
  /** Whether to override existing environment variables */
  override?: boolean
}

/**
 * Default search paths for .env files
 */
const DEFAULT_ENV_PATHS = ["./.env", "../.env", "../../.env", "../../../.env"]

/**
 * Load environment variables from .env files.
 * Searches multiple common locations and loads them into process.env.
 */
export async function loadEnvVariables(config: EnvLoaderConfig = {}): Promise<Record<string, string>> {
  const { searchPaths = DEFAULT_ENV_PATHS, verbose = false, override = false } = config
  const loadedVars: Record<string, string> = {}

  for (const envPath of searchPaths) {
    try {
      const fullPath = resolve(envPath)
      const content = await readFile(fullPath, "utf8")

      if (verbose) console.log(`Checking .env file: ${envPath}`)

      for (const line of content.split("\n")) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue

        const [key, ...valueParts] = trimmed.split("=")
        const value = valueParts.join("=").trim()
        const cleanValue = value.replace(/^["']|["']$/g, "")

        if (key && cleanValue && (override || !process.env[key])) {
          process.env[key] = cleanValue
          loadedVars[key] = cleanValue
          if (verbose) console.log(`Loaded ${key} from ${envPath}`)
        }
      }
    } catch (error) {
      if (verbose) {
        console.log(`Could not read ${envPath}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  return loadedVars
}

/**
 * Get a specific environment variable with automatic .env file loading.
 */
export async function getEnvVariable(varName: string, config: EnvLoaderConfig = {}): Promise<string | null> {
  let value = process.env[varName]

  if (!value) {
    const loadedVars = await loadEnvVariables(config)
    value = loadedVars[varName] || process.env[varName]
  }

  return value || null
}

/**
 * Get a required environment variable with automatic .env file loading.
 */
export async function getRequiredEnvVariable(varName: string, config: EnvLoaderConfig = {}): Promise<string> {
  const value = await getEnvVariable(varName, config)

  if (!value) {
    const searchPaths = config.searchPaths || DEFAULT_ENV_PATHS
    throw new Error(`${varName} not found. Please set it in your environment or .env file.

To fix this:
1. Add to .env file: ${varName}=your_value_here
2. Or export it: export ${varName}=your_value_here

Current working directory: ${process.cwd()}
Searched paths: ${searchPaths.join(", ")}`)
  }

  return value
}

/**
 * Load multiple required environment variables at once.
 */
export async function getRequiredEnvVariables(
  varNames: string[],
  config: EnvLoaderConfig = {},
): Promise<Record<string, string>> {
  const result: Record<string, string> = {}
  await loadEnvVariables(config)

  for (const varName of varNames) {
    const value = process.env[varName]
    if (!value) {
      throw new Error(`Required environment variable ${varName} not found. Please set it in your environment or .env file.`)
    }
    result[varName] = value
  }

  return result
}

/**
 * Get an API key from the environment, loading .env files when needed.
 */
export async function getApiKey(apiKeyName: string, config: EnvLoaderConfig = {}): Promise<string> {
  return getRequiredEnvVariable(apiKeyName, config)
}

/**
 * Abilities System - Type Definitions
 *
 * Covers script, agent, skill, approval, and workflow steps plus execution
 * tracking and the injectable executor context used by the SDK/plugin layer.
 */

// ─────────────────────────────────────────────────────────────
// INPUT TYPES
// ─────────────────────────────────────────────────────────────

export type InputType = 'string' | 'number' | 'boolean' | 'array' | 'object'

export interface InputDefinition {
  type: InputType
  required?: boolean
  default?: unknown
  description?: string
  pattern?: string
  enum?: string[]
  minLength?: number
  maxLength?: number
  min?: number
  max?: number
}

export type InputValues = Record<string, unknown>

// ─────────────────────────────────────────────────────────────
// STEP TYPES
// ─────────────────────────────────────────────────────────────

export interface StepValidation {
  exit_code?: number
  stdout_contains?: string
  stderr_contains?: string
  file_exists?: string
}

export interface BaseStep {
  id: string
  description?: string
  needs?: string[]
  when?: string
  timeout?: string
  on_failure?: 'stop' | 'continue' | 'retry' | 'ask'
  max_retries?: number
  validation?: StepValidation
}

export interface ScriptStep extends BaseStep {
  type: 'script'
  run: string
  cwd?: string
  env?: Record<string, string>
}

export interface AgentStep extends BaseStep {
  type: 'agent'
  agent: string
  prompt: string
  context?: string[]
  summarize?: boolean | string
}

export interface SkillStep extends BaseStep {
  type: 'skill'
  skill: string
  inputs?: Record<string, unknown>
}

export interface ApprovalOption {
  label: string
  value: string
}

export interface ApprovalStep extends BaseStep {
  type: 'approval'
  prompt: string
  options?: ApprovalOption[]
}

export interface WorkflowStep extends BaseStep {
  type: 'workflow'
  workflow: string
  inputs?: Record<string, unknown>
}

export type Step = ScriptStep | AgentStep | SkillStep | ApprovalStep | WorkflowStep

// ─────────────────────────────────────────────────────────────
// ABILITY DEFINITION
// ─────────────────────────────────────────────────────────────

export interface AbilityTriggers {
  keywords?: string[]
  patterns?: string[]
}

export interface AbilitySettings {
  timeout?: string
  parallel?: boolean
  enforcement?: 'strict' | 'normal' | 'loose'
  approval?: 'plan' | 'checkpoint' | 'none'
  on_failure?: 'stop' | 'continue' | 'retry' | 'ask'
}

export interface AbilityHooks {
  before?: string[]
  after?: string[]
}

export interface Ability {
  name: string
  description: string
  version?: string
  triggers?: AbilityTriggers
  inputs?: Record<string, InputDefinition>
  steps: Step[]
  settings?: AbilitySettings
  hooks?: AbilityHooks
  compatible_agents?: string[]
  exclusive_agent?: string
  _meta?: {
    filePath: string
    directory: string
    loadedAt?: number
  }
}

// ─────────────────────────────────────────────────────────────
// EXECUTION TYPES
// ─────────────────────────────────────────────────────────────

export type ExecutionStatus = 'running' | 'completed' | 'failed' | 'cancelled'
export type StepStatus = 'completed' | 'failed' | 'skipped'

export interface StepResult {
  stepId: string
  status: StepStatus
  output?: string
  error?: string
  startedAt: number
  completedAt: number
  duration: number
}

export interface AbilityExecution {
  id: string
  ability: Ability
  inputs: InputValues
  status: ExecutionStatus
  currentStep: Step | null
  currentStepIndex: number
  completedSteps: StepResult[]
  pendingSteps: Step[]
  startedAt: number
  completedAt?: number
  error?: string
}

// ─────────────────────────────────────────────────────────────
// VALIDATION TYPES
// ─────────────────────────────────────────────────────────────

export interface ValidationError {
  path: string
  message: string
  code?: string
}

export interface ValidationResult {
  valid: boolean
  errors: ValidationError[]
  ability?: Ability
}

// ─────────────────────────────────────────────────────────────
// LOADER TYPES
// ─────────────────────────────────────────────────────────────

export interface LoaderOptions {
  projectDir?: string
  globalDir?: string
  includeGlobal?: boolean
}

export interface LoadedAbility {
  ability: Ability
  filePath: string
  source: 'project' | 'global'
}

// ─────────────────────────────────────────────────────────────
// EXECUTOR TYPES
// ─────────────────────────────────────────────────────────────

export interface AgentCallOptions {
  agent: string
  prompt: string
}

export interface SkillLoadOptions {
  name: string
}

export interface ApprovalRequestOptions {
  prompt: string
  options?: string[]
}

export interface AgentExecutor {
  call(options: AgentCallOptions): Promise<string>
  background(options: AgentCallOptions): Promise<string>
}

export interface SkillExecutor {
  load(name: string): Promise<string>
}

export interface ApprovalExecutor {
  request(options: ApprovalRequestOptions): Promise<boolean>
}

export interface NestedAbilityExecutor {
  get(name: string): Ability | undefined
  execute(ability: Ability, inputs: InputValues): Promise<AbilityExecution>
}

export interface ExecutorContext {
  cwd: string
  env: Record<string, string>
  agents?: AgentExecutor
  skills?: SkillExecutor
  approval?: ApprovalExecutor
  abilities?: NestedAbilityExecutor
  onStepStart?: (step: Step) => void
  onStepComplete?: (step: Step, result: StepResult) => void
  onStepFail?: (step: Step, error: Error) => void
}

import { spawn } from 'child_process'
import { existsSync } from 'fs'
import type {
  Ability,
  Step,
  ScriptStep,
  AgentStep,
  SkillStep,
  ApprovalStep,
  WorkflowStep,
  AbilityExecution,
  StepResult,
  ExecutorContext,
  InputValues,
} from '../types/index.js'
import { validateInputs } from '../validator/index.js'

const MAX_CONTEXT_CHARS = 4000
const CONTEXT_HEADER = '## Context from prior steps'

function generateExecutionId(): string {
  return `exec_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function resultOutputByStep(results: StepResult[], stepId: string): string | undefined {
  return results.find((result) => result.stepId === stepId)?.output
}

function interpolateVariables(
  text: string,
  inputs: InputValues,
  results: StepResult[] = []
): string {
  return text
    .replace(/\{\{inputs\.(\w+)\}\}/g, (match, name) => {
      const value = inputs[name]
      return value !== undefined ? String(value) : match
    })
    .replace(/\{\{steps\.([\w-]+)\.output\}\}/g, (match, stepId) => {
      return resultOutputByStep(results, stepId) ?? match
    })
}

function interpolateValue(
  value: unknown,
  inputs: InputValues,
  results: StepResult[]
): unknown {
  if (typeof value === 'string') return interpolateVariables(value, inputs, results)
  if (Array.isArray(value)) return value.map((item) => interpolateValue(item, inputs, results))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        interpolateValue(item, inputs, results),
      ])
    )
  }
  return value
}

function evaluateCondition(expression: string | undefined, inputs: InputValues): boolean {
  if (!expression) return true

  const match = expression.trim().match(/^inputs\.(\w+)\s*(==|!=)\s*"?([^"]*)"?$/)
  if (!match) return true

  const [, name, operator, rawExpected] = match
  const actual = String(inputs[name] ?? '')
  const expected = rawExpected.trim()
  return operator === '==' ? actual === expected : actual !== expected
}

function summarizeOutput(output: string): string {
  const lines = output.split('\n').filter((line) => line.length > 0)
  if (lines.length <= 10) return output

  const omitted = lines.length - 6
  return [
    'Output Summary',
    `(${omitted} lines omitted)`,
    ...lines.slice(0, 3),
    '...',
    ...lines.slice(-3),
  ].join('\n')
}

function contextOutput(step: Step | undefined, output: string): string {
  if (step && typeof step === 'object' && 'summarize' in step && step.summarize) {
    return summarizeOutput(output)
  }
  if (output.length > MAX_CONTEXT_CHARS) {
    return `${output.slice(0, MAX_CONTEXT_CHARS)}\n... [truncated]`
  }
  return output
}

function buildPriorContext(steps: Step[], results: StepResult[]): string {
  const lines: string[] = [CONTEXT_HEADER, '']

  for (const result of results) {
    if (!result.output || result.status !== 'completed') continue
    const definition = steps.find((step) => step.id === result.stepId)
    lines.push(`### ${result.stepId}`)
    lines.push(contextOutput(definition, result.output))
    lines.push('')
  }

  return lines.length > 2 ? lines.join('\n') : ''
}

async function runScript(
  command: string,
  options: { cwd?: string; env?: Record<string, string> }
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve) => {
    const proc = spawn('sh', ['-c', command], {
      cwd: options.cwd || process.cwd(),
      env: { ...process.env, ...options.env },
    })

    let stdout = ''
    let stderr = ''

    proc.stdout.on('data', (data) => {
      stdout += data.toString()
    })

    proc.stderr.on('data', (data) => {
      stderr += data.toString()
    })

    proc.on('close', (code) => {
      resolve({ stdout, stderr, exitCode: code ?? 1 })
    })

    proc.on('error', (error) => {
      resolve({ stdout, stderr: error.message, exitCode: 1 })
    })
  })
}

function scriptError(
  step: ScriptStep,
  result: { stdout: string; stderr: string; exitCode: number }
): string | undefined {
  const validation = step.validation
  if (validation?.exit_code !== undefined && result.exitCode !== validation.exit_code) {
    return `Exit code ${result.exitCode}, expected ${validation.exit_code}`
  }
  if (validation?.stdout_contains && !result.stdout.includes(validation.stdout_contains)) {
    return `stdout did not contain '${validation.stdout_contains}'`
  }
  if (validation?.stderr_contains && !result.stderr.includes(validation.stderr_contains)) {
    return `stderr did not contain '${validation.stderr_contains}'`
  }
  if (validation?.file_exists && !existsSync(validation.file_exists)) {
    return `Expected file does not exist: ${validation.file_exists}`
  }
  if (!validation?.exit_code && result.exitCode !== 0) {
    return result.stderr || `Command exited with code ${result.exitCode}`
  }
  return undefined
}

async function executeScriptStep(
  step: ScriptStep,
  execution: AbilityExecution,
  ctx: ExecutorContext,
  results: StepResult[]
): Promise<StepResult> {
  const startedAt = Date.now()
  const command = interpolateVariables(step.run, execution.inputs, results)
  console.log(`[abilities] Executing: ${command}`)

  try {
    const result = await runScript(command, {
      cwd: step.cwd || ctx.cwd,
      env: { ...ctx.env, ...step.env },
    })
    const error = scriptError(step, result)

    return {
      stepId: step.id,
      status: error ? 'failed' : 'completed',
      output: result.stdout || result.stderr,
      error,
      startedAt,
      completedAt: Date.now(),
      duration: Date.now() - startedAt,
    }
  } catch (err) {
    return {
      stepId: step.id,
      status: 'failed',
      error: err instanceof Error ? err.message : String(err),
      startedAt,
      completedAt: Date.now(),
      duration: Date.now() - startedAt,
    }
  }
}

async function executeAgentStep(
  step: AgentStep,
  execution: AbilityExecution,
  ctx: ExecutorContext,
  results: StepResult[],
  steps: Step[]
): Promise<StepResult> {
  const startedAt = Date.now()
  if (!ctx.agents) {
    return failure(step.id, 'Agent execution not available', startedAt)
  }

  try {
    const prompt = interpolateVariables(step.prompt, execution.inputs, results)
    const prior = buildPriorContext(steps, results)
    const output = await ctx.agents.call({
      agent: step.agent,
      prompt: prior ? `${prompt}\n\n${prior}` : prompt,
    })

    return {
      stepId: step.id,
      status: 'completed',
      output: step.summarize ? summarizeOutput(output) : output,
      startedAt,
      completedAt: Date.now(),
      duration: Date.now() - startedAt,
    }
  } catch (err) {
    return failure(step.id, err instanceof Error ? err.message : String(err), startedAt)
  }
}

async function executeSkillStep(
  step: SkillStep,
  ctx: ExecutorContext
): Promise<StepResult> {
  const startedAt = Date.now()
  if (!ctx.skills) {
    return failure(step.id, 'Skill execution not available', startedAt)
  }

  try {
    const output = await ctx.skills.load(step.skill)
    return {
      stepId: step.id,
      status: 'completed',
      output,
      startedAt,
      completedAt: Date.now(),
      duration: Date.now() - startedAt,
    }
  } catch (err) {
    return failure(step.id, err instanceof Error ? err.message : String(err), startedAt)
  }
}

async function executeApprovalStep(
  step: ApprovalStep,
  execution: AbilityExecution,
  ctx: ExecutorContext,
  results: StepResult[]
): Promise<StepResult> {
  const startedAt = Date.now()
  if (!ctx.approval) {
    return failure(step.id, 'Approval not available', startedAt)
  }

  try {
    const prompt = interpolateVariables(step.prompt, execution.inputs, results)
    const approved = await ctx.approval.request({
      prompt,
      options: step.options?.map((option) => option.label),
    })

    return {
      stepId: step.id,
      status: approved ? 'completed' : 'failed',
      output: approved ? 'Approved' : 'Rejected',
      error: approved ? undefined : 'Approval rejected',
      startedAt,
      completedAt: Date.now(),
      duration: Date.now() - startedAt,
    }
  } catch (err) {
    return failure(step.id, err instanceof Error ? err.message : String(err), startedAt)
  }
}

async function executeWorkflowStep(
  step: WorkflowStep,
  execution: AbilityExecution,
  ctx: ExecutorContext,
  results: StepResult[]
): Promise<StepResult> {
  const startedAt = Date.now()
  if (!ctx.abilities) {
    return failure(step.id, 'Nested workflow execution not available', startedAt)
  }

  const nested = ctx.abilities.get(step.workflow)
  if (!nested) {
    return failure(step.id, `Nested ability '${step.workflow}' not found`, startedAt)
  }

  try {
    const inputs = (interpolateValue(step.inputs ?? {}, execution.inputs, results) ??
      {}) as InputValues
    const nestedExecution = await ctx.abilities.execute(nested, inputs)
    const completed = nestedExecution.status === 'completed'

    return {
      stepId: step.id,
      status: completed ? 'completed' : 'failed',
      output: completed
        ? `Nested ability '${step.workflow}' completed successfully`
        : `Nested ability '${step.workflow}' ${nestedExecution.status}`,
      error: completed ? undefined : nestedExecution.error,
      startedAt,
      completedAt: Date.now(),
      duration: Date.now() - startedAt,
    }
  } catch (err) {
    return failure(step.id, err instanceof Error ? err.message : String(err), startedAt)
  }
}

function failure(stepId: string, error: string, startedAt: number): StepResult {
  return {
    stepId,
    status: 'failed',
    error,
    startedAt,
    completedAt: Date.now(),
    duration: Date.now() - startedAt,
  }
}

function buildExecutionOrder(steps: Step[]): Step[] {
  const result: Step[] = []
  const completed = new Set<string>()
  const remaining = [...steps]

  while (remaining.length > 0) {
    const next = remaining.find((step) => {
      if (!step.needs || step.needs.length === 0) return true
      return step.needs.every((dep) => completed.has(dep))
    })

    if (!next) {
      console.error('[abilities] Unable to resolve step order - circular dependency?')
      break
    }

    result.push(next)
    completed.add(next.id)
    remaining.splice(remaining.indexOf(next), 1)
  }

  return result
}

async function executeStep(
  step: Step,
  execution: AbilityExecution,
  ctx: ExecutorContext,
  results: StepResult[],
  steps: Step[]
): Promise<StepResult> {
  switch (step.type) {
    case 'script':
      return executeScriptStep(step, execution, ctx, results)
    case 'agent':
      return executeAgentStep(step, execution, ctx, results, steps)
    case 'skill':
      return executeSkillStep(step, ctx)
    case 'approval':
      return executeApprovalStep(step, execution, ctx, results)
    case 'workflow':
      return executeWorkflowStep(step, execution, ctx, results)
  }
}

export async function executeAbility(
  ability: Ability,
  inputs: InputValues,
  ctx: ExecutorContext
): Promise<AbilityExecution> {
  const inputErrors = validateInputs(ability, inputs)
  if (inputErrors.length > 0) {
    return {
      id: generateExecutionId(),
      ability,
      inputs,
      status: 'failed',
      currentStep: null,
      currentStepIndex: -1,
      completedSteps: [],
      pendingSteps: ability.steps,
      startedAt: Date.now(),
      completedAt: Date.now(),
      error: `Input validation failed: ${inputErrors.map((e) => e.message).join(', ')}`,
    }
  }

  const resolvedInputs: InputValues = { ...inputs }
  if (ability.inputs) {
    for (const [name, def] of Object.entries(ability.inputs)) {
      if (resolvedInputs[name] === undefined && def.default !== undefined) {
        resolvedInputs[name] = def.default
      }
    }
  }

  const orderedSteps = buildExecutionOrder(ability.steps)
  const execution: AbilityExecution = {
    id: generateExecutionId(),
    ability,
    inputs: resolvedInputs,
    status: 'running',
    currentStep: null,
    currentStepIndex: -1,
    completedSteps: [],
    pendingSteps: [...orderedSteps],
    startedAt: Date.now(),
  }

  for (let i = 0; i < orderedSteps.length; i++) {
    const step = orderedSteps[i]
    execution.currentStep = step
    execution.currentStepIndex = i

    ctx.onStepStart?.(step)

    if (!evaluateCondition(step.when, resolvedInputs)) {
      const skipped: StepResult = {
        stepId: step.id,
        status: 'skipped',
        startedAt: Date.now(),
        completedAt: Date.now(),
        duration: 0,
      }
      execution.completedSteps.push(skipped)
      execution.pendingSteps = execution.pendingSteps.filter((item) => item.id !== step.id)
      ctx.onStepComplete?.(step, skipped)
      continue
    }

    console.log(`[abilities] Step ${i + 1}/${orderedSteps.length}: ${step.id}`)
    const result = await executeStep(
      step,
      execution,
      ctx,
      execution.completedSteps,
      orderedSteps
    )
    execution.completedSteps.push(result)
    execution.pendingSteps = execution.pendingSteps.filter((item) => item.id !== step.id)

    if (result.status === 'failed') {
      ctx.onStepFail?.(step, new Error(result.error ?? 'Step failed'))
      if (step.on_failure !== 'continue') {
        execution.status = 'failed'
        execution.error = result.error
        execution.completedAt = Date.now()
        return execution
      }
    } else {
      ctx.onStepComplete?.(step, result)
    }
  }

  execution.status = 'completed'
  execution.currentStep = null
  execution.completedAt = Date.now()
  return execution
}

export function formatExecutionResult(execution: AbilityExecution): string {
  const lines: string[] = []

  lines.push(`Ability: ${execution.ability.name}`)
  lines.push(
    `Status: ${
      execution.status === 'completed'
        ? '✅ Complete'
        : execution.status === 'cancelled'
          ? '⚠️ Cancelled'
          : '❌ Failed'
    }`
  )

  if (execution.error) lines.push(`Error: ${execution.error}`)

  lines.push('')
  lines.push('Steps:')
  for (const step of execution.completedSteps) {
    const icon =
      step.status === 'completed' ? '✅' : step.status === 'skipped' ? '⏭️' : '❌'
    lines.push(`${icon} ${step.stepId} (${step.duration}ms)`)
    if (step.error) lines.push(`   Error: ${step.error}`)
  }

  return lines.join('\n')
}

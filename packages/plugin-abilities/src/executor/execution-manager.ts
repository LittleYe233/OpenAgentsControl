import type { Ability, AbilityExecution, ExecutorContext } from '../types/index.js'
import { executeAbility } from './index.js'

const MAX_HISTORY = 50

/**
 * Tracks ability executions. A single execution is active at a time; completed
 * executions are retained as a bounded history for status/cancel lookups.
 */
export class ExecutionManager {
  private activeExecution: AbilityExecution | null = null
  private history = new Map<string, AbilityExecution>()

  async execute(
    ability: Ability,
    inputs: Record<string, unknown>,
    ctx: ExecutorContext
  ): Promise<AbilityExecution> {
    if (this.activeExecution && this.activeExecution.status === 'running') {
      throw new Error(`Already executing ability: ${this.activeExecution.ability.name}`)
    }

    console.log(`[abilities] Starting execution: ${ability.name}`)
    const execution = await executeAbility(ability, inputs, ctx)
    this.record(execution)

    if (execution.status === 'running') {
      this.activeExecution = execution
    } else {
      this.activeExecution = null
    }

    return execution
  }

  private record(execution: AbilityExecution): void {
    this.history.set(execution.id, execution)
    this.prune()
  }

  private prune(): void {
    while (this.history.size > MAX_HISTORY) {
      const oldest = this.history.keys().next().value as string | undefined
      if (!oldest) return
      this.history.delete(oldest)
    }
  }

  get(id: string): AbilityExecution | undefined {
    return this.history.get(id)
  }

  list(): AbilityExecution[] {
    return Array.from(this.history.values())
  }

  getActive(): AbilityExecution | null {
    return this.activeExecution
  }

  cancel(id?: string): boolean {
    if (id) {
      const execution = this.history.get(id)
      if (!execution || execution.status !== 'running') return false
      execution.status = 'cancelled'
      execution.completedAt = Date.now()
      if (this.activeExecution?.id === id) this.activeExecution = null
      return true
    }
    return this.cancelActive()
  }

  cancelActive(): boolean {
    if (!this.activeExecution || this.activeExecution.status !== 'running') {
      return false
    }

    this.activeExecution.status = 'cancelled'
    this.activeExecution.error = 'Cancelled by user'
    this.activeExecution.completedAt = Date.now()
    this.activeExecution = null
    return true
  }

  onSessionDeleted(_sessionId: string): void {
    // Executions are not session-scoped in this package; kept for the plugin API.
    this.cleanup()
  }

  cleanup(): void {
    this.activeExecution = null
    this.history.clear()
  }
}

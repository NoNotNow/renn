/**
 * Shared default cadence for logic verification runs.
 *
 * Lives in its own browser-safe module: browser code (useLogicVerificationBrowserAttach) imports only this
 * constant, keeping the node-only logic verification host (which reads stage code from disk) out of the
 * browser bundle graph.
 */
export const DEFAULT_LOGIC_VERIFICATION_DT = 1 / 60

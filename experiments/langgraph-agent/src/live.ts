/**
 * The live Ask CareQ code the graph reuses, in one place. Nothing here is copied or changed:
 * every name is re-exported from the deployed server modules.
 */
export {
  AVAILABILITY_Q,
  POSITION_Q,
  WHEN_Q,
  MAX_TOOL_CALLS,
  ASK_DEADLINE_MS,
  SYSTEM_INSTRUCTION,
  TOOL_DECLARATIONS,
  answerQueueQuestion,
  askFailureKind,
  askFallback,
  finaliseAnswer,
  logAskFallback,
  parseModelAnswer,
  passageForModel,
  retrieveForAsk,
  withAskModel,
} from '../../../server/askAgent';
export type { AskContext, AskPassage, AskResult } from '../../../server/askAgent';
export { BASIC_SEARCH_NOTICE as BASIC_SEARCH_NOTICE_FOR_GRAPH } from '../../../server/retrieval';

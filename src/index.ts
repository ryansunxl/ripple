/**
 * Forge function entry points. Each export is referenced from manifest.yml as
 * `index.<name>`.
 */

export { issueEventHandler } from './handlers/trigger';
export { dailyHandler } from './handlers/scheduled';
export { verdictWebtrigger } from './handlers/webtrigger';
export { handler as resolverHandler } from './handlers/resolvers';
export {
  getDependentsAction,
  getRiskAction,
  getUpstreamChangesAction,
  findRelatedAction,
  followWorkAction,
  confirmLinkAction,
} from './handlers/actions';

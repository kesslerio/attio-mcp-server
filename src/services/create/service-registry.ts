import type { CreateService } from './types.js';

let overrideFactory: (() => CreateService) | null = null;

/**
 * Registers a test-supplied CreateService factory without importing production
 * creator modules at test-setup evaluation time.
 * @public
 */
export function registerCreateServiceOverride(
  factory: (() => CreateService) | null
): void {
  overrideFactory = factory;
}

export function getCreateServiceOverride(): (() => CreateService) | null {
  return overrideFactory;
}

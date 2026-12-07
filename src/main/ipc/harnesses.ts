/**
 * IPC Handlers for harness sources.
 *
 * Handler:
 * - harnesses:list: adapter/profile descriptors with live availability
 */

import { getErrorMessage } from '@shared/utils/errorHandling';
import { createLogger } from '@shared/utils/logger';
import { type IpcMain } from 'electron';

import type { ServiceContextRegistry } from '../services';
import type { HarnessDescriptor } from '@shared/types';

const logger = createLogger('IPC:harnesses');
const CHANNEL = 'harnesses:list';

let registry: ServiceContextRegistry | null = null;

export function initializeHarnessHandlers(contextRegistry: ServiceContextRegistry): void {
  registry = contextRegistry;
}

export function registerHarnessHandlers(ipcMain: IpcMain): void {
  ipcMain.handle(
    CHANNEL,
    async (): Promise<{
      success: boolean;
      data?: HarnessDescriptor[];
      error?: string;
    }> => {
      try {
        const aggregator = registry?.getActive().harnessAggregator ?? null;
        if (!aggregator) {
          return { success: true, data: [] };
        }
        return { success: true, data: await aggregator.listDescriptors() };
      } catch (error) {
        logger.error(`Cannot list harness descriptors: ${getErrorMessage(error)}`);
        return { success: false, error: getErrorMessage(error) };
      }
    }
  );
}

export function removeHarnessHandlers(ipcMain: IpcMain): void {
  ipcMain.removeHandler(CHANNEL);
}

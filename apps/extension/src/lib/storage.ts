import { browser } from "wxt/browser";

import { STORAGE_KEYS } from "./constants.ts";
import type { ExtensionStatus } from "./popup-protocol.ts";

export type StoredBag = Record<string, unknown>;

export interface StorageAreaLike {
  get: (keys: string | string[]) => Promise<StoredBag>;
  remove: (keys: string | string[]) => Promise<void>;
  set: (items: StoredBag) => Promise<void>;
}

export interface PersistedEngineState {
  clientId: string | null;
  deviceName: string | null;
  lastSyncedAt: string | null;
  lastSyncedKey: string | null;
  paused: boolean;
  profileAlias: string | null;
}

export interface ExtensionStorage {
  clearSyncKey: () => Promise<void>;
  loadEngineState: () => Promise<PersistedEngineState>;
  saveHandshake: (clientId: string, deviceName: string | null) => Promise<void>;
  savePaused: (paused: boolean) => Promise<void>;
  saveProfileAlias: (profileAlias: string) => Promise<void>;
  saveStatus: (status: ExtensionStatus) => Promise<void>;
  saveSyncResult: (
    lastSyncedAt: string,
    lastSyncedKey: string | null,
    paused: boolean
  ) => Promise<void>;
}

const readString = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const readBoolean = (value: unknown): boolean => value === true;

const defaultStorageArea = (): StorageAreaLike => ({
  get: async (keys: string | string[]): Promise<StoredBag> =>
    (await browser.storage.local.get(keys)) as StoredBag,
  remove: async (keys: string | string[]): Promise<void> => {
    await browser.storage.local.remove(keys);
  },
  set: async (items: StoredBag): Promise<void> => {
    await browser.storage.local.set(items);
  },
});

export const createExtensionStorage = (
  area: StorageAreaLike = defaultStorageArea()
): ExtensionStorage => ({
  clearSyncKey: async (): Promise<void> => {
    await area.remove(STORAGE_KEYS.lastSyncedKey);
  },
  loadEngineState: async (): Promise<PersistedEngineState> => {
    const bag = await area.get([
      STORAGE_KEYS.clientId,
      STORAGE_KEYS.deviceName,
      STORAGE_KEYS.lastSyncedAt,
      STORAGE_KEYS.lastSyncedKey,
      STORAGE_KEYS.paused,
      STORAGE_KEYS.profileAlias,
    ]);
    return {
      clientId: readString(bag[STORAGE_KEYS.clientId]),
      deviceName: readString(bag[STORAGE_KEYS.deviceName]),
      lastSyncedAt: readString(bag[STORAGE_KEYS.lastSyncedAt]),
      lastSyncedKey: readString(bag[STORAGE_KEYS.lastSyncedKey]),
      paused: readBoolean(bag[STORAGE_KEYS.paused]),
      profileAlias: readString(bag[STORAGE_KEYS.profileAlias]),
    };
  },
  saveHandshake: async (
    clientId: string,
    deviceName: string | null
  ): Promise<void> => {
    if (deviceName === null) {
      await area.set({ [STORAGE_KEYS.clientId]: clientId });
      await area.remove(STORAGE_KEYS.deviceName);
      return;
    }
    await area.set({
      [STORAGE_KEYS.clientId]: clientId,
      [STORAGE_KEYS.deviceName]: deviceName,
    });
  },
  savePaused: async (paused: boolean): Promise<void> => {
    await area.set({ [STORAGE_KEYS.paused]: paused });
  },
  saveProfileAlias: async (profileAlias: string): Promise<void> => {
    await area.set({ [STORAGE_KEYS.profileAlias]: profileAlias });
  },
  saveStatus: async (status: ExtensionStatus): Promise<void> => {
    await area.set({ [STORAGE_KEYS.status]: status });
  },
  saveSyncResult: async (
    lastSyncedAt: string,
    lastSyncedKey: string | null,
    paused: boolean
  ): Promise<void> => {
    const values: StoredBag = {
      [STORAGE_KEYS.lastSyncedAt]: lastSyncedAt,
      [STORAGE_KEYS.paused]: paused,
    };
    if (lastSyncedKey !== null) {
      values[STORAGE_KEYS.lastSyncedKey] = lastSyncedKey;
    }
    await area.set(values);
  },
});

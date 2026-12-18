// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

jest.mock('electron', () => ({
    contextBridge: {exposeInMainWorld: jest.fn()},
    ipcRenderer: {on: jest.fn(), send: jest.fn(), invoke: jest.fn()},
}));

const hadWindowsStore = Object.prototype.hasOwnProperty.call(process, 'windowsStore');
const originalWindowsStore = process.windowsStore;
const originalGetCPUUsage = process.getCPUUsage;

const loadExposedProcess = (windowsStore) => {
    if (windowsStore === undefined) {
        delete process.windowsStore;
    } else {
        process.windowsStore = windowsStore;
    }
    let exposed;
    jest.isolateModules(() => {
        const {contextBridge} = require('electron');
        contextBridge.exposeInMainWorld.mockClear();
        require('./internalAPI');
        const call = contextBridge.exposeInMainWorld.mock.calls.find(([name]) => name === 'process');
        exposed = call && call[1];
    });
    return exposed;
};

describe('app/preload/internalAPI exposed process', () => {
    beforeAll(() => {
        jest.spyOn(console, 'log').mockImplementation(() => {});

        // Electron-only API called at module load.
        process.getCPUUsage = jest.fn(() => ({percentCPUUsage: 0}));
    });

    afterAll(() => {
        if (hadWindowsStore) {
            process.windowsStore = originalWindowsStore;
        } else {
            delete process.windowsStore;
        }
        process.getCPUUsage = originalGetCPUUsage;
    });

    it('windowsStore is false (boolean) when process.windowsStore is undefined', () => {
        const exposed = loadExposedProcess(undefined);
        expect(exposed).toBeDefined();
        expect(exposed).toHaveProperty('windowsStore');
        expect(exposed.windowsStore).toBe(false);
    });

    it('windowsStore is true when process.windowsStore is true', () => {
        expect(loadExposedProcess(true).windowsStore).toBe(true);
    });

    it('windowsStore is false when process.windowsStore is false', () => {
        expect(loadExposedProcess(false).windowsStore).toBe(false);
    });

    it('still exposes platform alongside windowsStore', () => {
        expect(loadExposedProcess(undefined).platform).toBe(process.platform);
    });
});

// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import https from 'https';

import ServerManager from 'common/servers/serverManager';
import {parseURL} from 'common/utils/url';

import {isOnline} from './internal/utils';
import Step3 from './step3.serverConnectivity';

jest.mock('https', () => ({
    get: jest.fn(),
}));
jest.mock('common/servers/serverManager', () => ({
    getAllServers: jest.fn(),
}));
jest.mock('common/utils/url', () => ({
    parseURL: jest.fn(),
}));
jest.mock('./internal/utils', () => ({
    ...jest.requireActual('./internal/utils'),
    isOnline: jest.fn(),
}));

const logger = {
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
};

const server = {name: 'Example', url: 'https://chat.example.com', preAuthSecret: 'secret'};

describe('main/diagnostics/steps/step3.serverConnectivity', () => {
    beforeEach(() => {
        ServerManager.getAllServers.mockReturnValue([server]);
        parseURL.mockImplementation((input) => new URL(input));
    });

    afterEach(() => {
        // The community ping must never be used, whatever the outcome (AC4).
        for (const call of isOnline.mock.calls) {
            expect(call[1] === undefined ? '' : String(call[1])).not.toMatch(/mattermost\.com/i);
        }
    });

    it('should succeed when the configured server answers the ping', async () => {
        isOnline.mockResolvedValue(true);
        const result = await Step3.run(logger);
        expect(result.succeeded).toBe(true);
        expect(isOnline).toHaveBeenCalledTimes(1);
        expect(isOnline).toHaveBeenCalledWith(logger, 'https://chat.example.com/api/v4/system/ping');
        expect(result.payload).toEqual([{...server, preAuthSecret: undefined}]);
    });

    it('should fail when the configured server does not answer the ping', async () => {
        isOnline.mockResolvedValue(false);
        const result = await Step3.run(logger);
        expect(result.succeeded).toBe(false);
        expect(isOnline).toHaveBeenCalledWith(logger, 'https://chat.example.com/api/v4/system/ping');
    });

    it('should fail, and pass no fallback url, when parseURL returns undefined', async () => {
        parseURL.mockReturnValue(undefined);

        // Real isOnline semantics for an undefined url: false, no network.
        isOnline.mockImplementation(jest.requireActual('./internal/utils').isOnline);
        const result = await Step3.run(logger);
        expect(result.succeeded).toBe(false);
        expect(isOnline).toHaveBeenCalledTimes(1);
        expect(isOnline.mock.calls[0][1]).toBeUndefined();
        expect(https.get).not.toHaveBeenCalled();
    });

    it('should succeed with no servers configured and ping nothing', async () => {
        ServerManager.getAllServers.mockReturnValue([]);
        const result = await Step3.run(logger);
        expect(result.succeeded).toBe(true);
        expect(isOnline).not.toHaveBeenCalled();
    });

    it('should fail without pinging when a server has no url', async () => {
        ServerManager.getAllServers.mockReturnValue([{name: 'Broken', url: ''}]);
        const result = await Step3.run(logger);
        expect(result.succeeded).toBe(false);
        expect(isOnline).not.toHaveBeenCalled();
    });
});

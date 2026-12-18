// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {EventEmitter} from 'events';
import https from 'https';

import {isOnline} from './utils';

jest.mock('https', () => ({
    get: jest.fn(),
}));

const logger = {
    debug: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    info: jest.fn(),
};

// Mimics https.get: calls back with a response that emits `body` (if any) then ends.
const respondWith = (body) => (url, callback) => {
    const req = new EventEmitter();
    const resp = new EventEmitter();
    callback(resp);
    if (body !== undefined) {
        resp.emit('data', body);
    }
    resp.emit('end');
    return req;
};

// Mimics https.get: the request errors (e.g. DNS failure, connection refused).
const failWith = (error) => () => {
    const req = new EventEmitter();
    process.nextTick(() => req.emit('error', error));
    return req;
};

const requestedURLs = () => https.get.mock.calls.map((call) => String(call[0]));

describe('main/diagnostics/steps/internal/utils isOnline', () => {
    afterEach(() => {
        // No call may ever target a mattermost.com host (AC3: no fallback).
        for (const url of requestedURLs()) {
            expect(url).not.toMatch(/mattermost\.com/i);
        }
    });

    it('should resolve false without a request when url is undefined', async () => {
        https.get.mockImplementation(respondWith('{"status":"OK"}'));
        await expect(isOnline(logger)).resolves.toBe(false);
        await expect(isOnline(logger, undefined)).resolves.toBe(false);
        expect(https.get).not.toHaveBeenCalled();
    });

    it('should resolve false without a request when url is an empty string', async () => {
        https.get.mockImplementation(respondWith('{"status":"OK"}'));
        await expect(isOnline(logger, '')).resolves.toBe(false);
        expect(https.get).not.toHaveBeenCalled();
    });

    it('should resolve false without a request when called with no arguments at all', async () => {
        https.get.mockImplementation(respondWith('{"status":"OK"}'));
        await expect(isOnline()).resolves.toBe(false);
        expect(https.get).not.toHaveBeenCalled();
    });

    it('should request the given url and resolve true when it answers status OK', async () => {
        const url = 'https://chat.example.com/api/v4/system/ping';
        https.get.mockImplementation(respondWith('{"status":"OK"}'));
        await expect(isOnline(logger, url)).resolves.toBe(true);
        expect(https.get).toHaveBeenCalledTimes(1);
        expect(requestedURLs()).toEqual([url]);
    });

    it('should resolve false when the given url answers a non-OK status', async () => {
        const url = 'https://chat.example.com/api/v4/system/ping';
        https.get.mockImplementation(respondWith('{"status":"UNHEALTHY"}'));
        await expect(isOnline(logger, url)).resolves.toBe(false);
        expect(requestedURLs()).toEqual([url]);
    });

    it('should resolve false when the given url answers an empty body', async () => {
        const url = 'https://chat.example.com/api/v4/system/ping';
        https.get.mockImplementation(respondWith());
        await expect(isOnline(logger, url)).resolves.toBe(false);
        expect(requestedURLs()).toEqual([url]);
    });

    it('should resolve false when the given url answers a body that is not JSON', async () => {
        const url = 'https://chat.example.com/api/v4/system/ping';
        https.get.mockImplementation(respondWith('<html>gateway</html>'));
        await expect(isOnline(logger, url)).resolves.toBe(false);
        expect(logger.error).toHaveBeenCalledWith('Cannot parse response');
        expect(requestedURLs()).toEqual([url]);
    });

    it('should resolve false when the request to the given url errors, without retrying elsewhere', async () => {
        const url = 'https://chat.example.com/api/v4/system/ping';
        https.get.mockImplementation(failWith(new Error('ECONNREFUSED')));
        await expect(isOnline(logger, url)).resolves.toBe(false);
        expect(https.get).toHaveBeenCalledTimes(1);
        expect(requestedURLs()).toEqual([url]);
        expect(logger.error).toHaveBeenCalledWith('diagnostics isOnline Error', expect.anything());
    });

    it('should never resolve true for a malformed url and never fall back to another host', async () => {
        // Use the real https.get for this one: node rejects the URL synchronously, before any network I/O.
        https.get.mockImplementation((...args) => jest.requireActual('https').get(...args));
        const result = await isOnline(logger, 'not a url').catch(() => false);
        expect(result).toBe(false);
        expect(requestedURLs()).toEqual(['not a url']);
    });
});

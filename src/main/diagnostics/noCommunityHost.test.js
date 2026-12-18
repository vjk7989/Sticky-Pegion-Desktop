// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

const fs = jest.requireActual('fs');
const path = jest.requireActual('path');

// Built from parts so this guard file does not match itself.
const FORBIDDEN_HOST = ['community', 'mattermost', 'com'].join('.');

// Test files are excluded: loggerHooks.test.js uses this host as sample input
// for URL obfuscation, which never reaches the network.
const isTestFile = (file) => (/\.test\.[jt]sx?$/).test(file);

const walk = (dir) => fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
});

describe('main/diagnostics guard', () => {
    it('should find the diagnostics sources to scan', () => {
        const files = walk(__dirname).filter((file) => !isTestFile(file));
        expect(files.some((file) => file.endsWith(path.join('steps', 'internal', 'utils.ts')))).toBe(true);
        expect(files.some((file) => file.endsWith('index.ts'))).toBe(true);
    });

    it('should not reference the community server in any diagnostics source file', () => {
        const offenders = walk(__dirname).
            filter((file) => !isTestFile(file)).
            filter((file) => fs.readFileSync(file, 'utf8').toLowerCase().includes(FORBIDDEN_HOST)).
            map((file) => path.relative(__dirname, file));
        expect(offenders).toEqual([]);
    });
});

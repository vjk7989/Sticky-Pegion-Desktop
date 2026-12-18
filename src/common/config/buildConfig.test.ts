// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import buildConfig from 'common/config/buildConfig';

// Built by concatenation so this file does not match its own scan.
const OLD_RELEASE_HOST = ['releases', 'mattermost', 'com'].join('.');

const listSourceFiles = (dir: string): string[] => {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            return entry.name === 'node_modules' ? [] : listSourceFiles(full);
        }
        return (/\.(ts|tsx|js|jsx|json)$/).test(entry.name) ? [full] : [];
    });
};

describe('common/config/buildConfig update URLs', () => {
    it('updateNotificationURL is the Sticky Pigeon feed', () => {
        expect(buildConfig.updateNotificationURL).toBe('https://stickypigeon.github.io/sticky-pigeon-desktop');
    });

    it('updateNotificationURL has no trailing slash (paths are appended with "/")', () => {
        expect(buildConfig.updateNotificationURL.endsWith('/')).toBe(false);
    });

    it('macAppStoreUpdateURL is empty', () => {
        expect(buildConfig.macAppStoreUpdateURL).toBe('');
    });

    it('windowsStoreUpdateURL is empty', () => {
        expect(buildConfig.windowsStoreUpdateURL).toBe('');
    });

    it('linuxUpdateURL is the Sticky Pigeon releases page', () => {
        expect(buildConfig.linuxUpdateURL).toBe('https://github.com/stickypigeon/sticky-pigeon-desktop/releases');
    });

    it('linuxGitHubReleaseURL ends in /releases/tag with no trailing slash', () => {
        expect(buildConfig.linuxGitHubReleaseURL).toBe('https://github.com/stickypigeon/sticky-pigeon-desktop/releases/tag');
    });

    it('no update URL points at a mattermost host', () => {
        const urls = [
            buildConfig.updateNotificationURL,
            buildConfig.macAppStoreUpdateURL,
            buildConfig.windowsStoreUpdateURL,
            buildConfig.linuxUpdateURL,
            buildConfig.linuxGitHubReleaseURL,
        ];
        for (const url of urls) {
            expect(url).not.toMatch(/mattermost/i);
        }
    });

    it('no file under src/ references the old release host', () => {
        const srcDir = path.resolve(__dirname, '..', '..');
        const offenders = listSourceFiles(srcDir).filter((file) => fs.readFileSync(file, 'utf8').includes(OLD_RELEASE_HOST));
        expect(offenders).toEqual([]);
    });
});

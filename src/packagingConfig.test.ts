// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const BUILDER_PATH = path.join(ROOT, 'electron-builder.ts');
const PACKAGE_PATH = path.join(ROOT, 'package.json');

type BuilderConfig = {
    appId: string;
    publish?: unknown;
    linux: {appId?: string};
    win: {azureSignOptions?: unknown};
    msi: {upgradeCode: string};
};

type PackageJson = {
    name: string;
    productName: string;
    author: string;
    homepage: string;
    build?: {publish?: unknown};
    publish?: unknown;
};

// Load the builder config fresh, with the given env, so env-gated blocks are exercised.
const loadBuilderConfig = (env: Record<string, string | undefined> = {}): BuilderConfig => {
    const saved: Record<string, string | undefined> = {};
    Object.keys(env).forEach((key) => {
        saved[key] = process.env[key];
        if (env[key] === undefined) {
            delete process.env[key];
        } else {
            process.env[key] = env[key];
        }
    });
    let config: BuilderConfig | undefined;
    try {
        jest.isolateModules(() => {
            config = require(BUILDER_PATH);
        });
    } finally {
        Object.keys(saved).forEach((key) => {
            if (saved[key] === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = saved[key];
            }
        });
    }
    return config as BuilderConfig;
};

const builderText = fs.readFileSync(BUILDER_PATH, 'utf8');
const pkg: PackageJson = JSON.parse(fs.readFileSync(PACKAGE_PATH, 'utf8'));

describe('electron-builder.ts Windows signing', () => {
    it('azureSignOptions is null without AZURE_CLIENT_ID', () => {
        expect(loadBuilderConfig({AZURE_CLIENT_ID: undefined}).win.azureSignOptions).toBeNull();
    });

    it('azureSignOptions stays null even when AZURE_CLIENT_ID is set', () => {
        expect(loadBuilderConfig({AZURE_CLIENT_ID: 'some-client'}).win.azureSignOptions).toBeNull();
    });

    it('has no Mattermost Azure profile or publisherName in the source', () => {
        expect(builderText).not.toMatch(/certificateProfileName|codeSigningAccountName|publisherName/);
        expect(builderText).not.toMatch(/mattermost-desktop-app|DesktopAppCodeSigning|CN="Mattermost/);
    });
});

describe('electron-builder.ts publish', () => {
    it('config has no publish section', () => {
        expect(loadBuilderConfig()).not.toHaveProperty('publish');
    });

    it('source has no publish key', () => {
        expect(builderText).not.toMatch(/\bpublish\s*:/);
    });

    it('package.json has no publish section', () => {
        expect(pkg).not.toHaveProperty('publish');
        expect(pkg.build?.publish).toBeUndefined();
    });
});

describe('package.json identity', () => {
    it('author is Sticky Pigeon', () => {
        expect(pkg.author).toBe('Sticky Pigeon <feedback@stickypigeon.example>');
    });

    it('author no longer mentions Mattermost', () => {
        expect(pkg.author).not.toMatch(/mattermost/i);
    });

    it('homepage is the Sticky Pigeon desktop repo', () => {
        expect(pkg.homepage).toBe('https://github.com/stickypigeon/sticky-pigeon-desktop');
    });
});

describe('unchanged identifiers', () => {
    it('appId is unchanged', () => {
        const config = loadBuilderConfig();
        expect(config.appId).toBe('Mattermost.Desktop');
        expect(config.linux.appId).toBe('com.Mattermost.Desktop');
    });

    it('MSI upgradeCode is unchanged', () => {
        expect(loadBuilderConfig().msi.upgradeCode).toBe('{8523DAF0-699D-4CC7-9A65-C5E696A9DE6D}');
    });

    it('package name and productName are unchanged', () => {
        expect(pkg.name).toBe('mattermost-desktop');
        expect(pkg.productName).toBe('Mattermost');
    });
});

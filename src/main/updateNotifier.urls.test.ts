// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// URL checks for the update notifier against the REAL buildConfig (not mocked),
// so a wrong feed, release or store URL in buildConfig.ts fails here.

import {ipcMain as notMockedIpcMain, app as notMockedApp, net as notMockedNet, shell as notMockedShell} from 'electron';

import {
    DOWNLOAD_UPDATE_MANUALLY,
    OPEN_LINUX_GITHUB_RELEASE,
    OPEN_MAC_APP_STORE,
    OPEN_UPDATE_GUIDE,
    OPEN_WINDOWS_STORE,
} from 'common/communication';

import {UpdateNotifier} from './updateNotifier';

const ipcMain = jest.mocked(notMockedIpcMain);
const app = jest.mocked(notMockedApp);
const net = jest.mocked(notMockedNet);
const shell = jest.mocked(notMockedShell);

jest.mock('electron', () => ({
    app: {
        getAppPath: jest.fn(() => '/path/to/app'),
        getVersion: jest.fn(() => '5.0.0'),
        name: 'Mattermost',
    },
    ipcMain: {
        on: jest.fn(),
        emit: jest.fn(),
        handle: jest.fn(),
    },
    shell: {
        openExternal: jest.fn(),
    },
    net: {
        fetch: jest.fn(),
    },
}));

jest.mock('common/config', () => ({
    canUpgrade: true,
}));

jest.mock('main/notifications', () => ({
    displayUpgrade: jest.fn(),
}));

jest.mock('main/i18nManager', () => ({
    localizeMessage: jest.fn(({defaultMessage}: {defaultMessage: string}) => defaultMessage),
}));

jest.mock('common/log', () => ({
    Logger: jest.fn().mockImplementation(() => ({
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
    })),
}));

jest.mock('electron-is-dev', () => ({
    __esModule: true,
    default: false,
}));

jest.mock('main/downloadsManager', () => ({
    removeUpdateBeforeRestart: jest.fn(),
}));

jest.mock('app/mainWindow/modals/messageModal', () => ({
    __esModule: true,
    default: {
        showMessageModal: jest.fn(),
    },
}));

const FEED = 'https://stickypigeon.github.io/sticky-pigeon-desktop';
const RELEASES = 'https://github.com/stickypigeon/sticky-pigeon-desktop/releases';

const originalPlatform = process.platform;
const setPlatform = (value: string) => {
    Object.defineProperty(process, 'platform', {value});
};

const getHandler = (channel: string): (() => void) => {
    const call = ipcMain.on.mock.calls.find(([event]) => event === channel);
    if (!call) {
        throw new Error(`no ipcMain.on handler for ${channel}`);
    }
    return call[1] as () => void;
};

const openedURLs = () => shell.openExternal.mock.calls.map(([url]) => url);

describe('main/updateNotifier URLs (real buildConfig)', () => {
    afterEach(() => {
        setPlatform(originalPlatform);
        jest.clearAllMocks();
    });

    describe('update feed', () => {
        it('fetches latest.txt from the Sticky Pigeon feed for a stable version', async () => {
            app.getVersion.mockReturnValue('5.0.0');
            net.fetch.mockResolvedValue({ok: true, text: jest.fn().mockResolvedValue('5.0.0')} as unknown as Response);

            await new UpdateNotifier().performUpdateCheck(true);

            expect(net.fetch).toHaveBeenCalledTimes(1);
            expect(net.fetch).toHaveBeenCalledWith(`${FEED}/latest.txt`);
        });

        it('fetches the channel file (rc.txt) for a prerelease version', async () => {
            app.getVersion.mockReturnValue('5.11.0-rc.1');
            net.fetch.mockResolvedValue({ok: true, text: jest.fn().mockResolvedValue('5.11.0-rc.1')} as unknown as Response);

            await new UpdateNotifier().performUpdateCheck(true);

            expect(net.fetch).toHaveBeenCalledWith(`${FEED}/rc.txt`);
        });

        it('never contacts a mattermost host and has no double slash after the scheme', async () => {
            app.getVersion.mockReturnValue('5.0.0');
            net.fetch.mockResolvedValue({ok: false, status: 404} as unknown as Response);

            await new UpdateNotifier().performUpdateCheck(true);

            const url = String(net.fetch.mock.calls[0][0]);
            expect(url).not.toMatch(/mattermost/i);
            expect(url.replace(/^https:\/\//, '')).not.toContain('//');
        });

        it('builds the Windows manual download link under the Sticky Pigeon feed', () => {
            setPlatform('win32');
            const notifier = new UpdateNotifier();
            notifier.versionAvailable = '5.11.0';

            getHandler(DOWNLOAD_UPDATE_MANUALLY)();

            expect(shell.openExternal).toHaveBeenCalledTimes(1);
            expect(openedURLs()[0].startsWith(`${FEED}/5.11.0/`)).toBe(true);
        });
    });

    describe('Linux release link', () => {
        const openRelease = (version: string) => {
            setPlatform('linux');
            const notifier = new UpdateNotifier();
            notifier.versionAvailable = version;
            getHandler(OPEN_LINUX_GITHUB_RELEASE)();
            return openedURLs();
        };

        it('opens /releases/tag/v<version> for a normal version', () => {
            expect(openRelease('5.11.0')).toEqual([`${RELEASES}/tag/v5.11.0`]);
        });

        it('opens /releases/tag/v<version> for a prerelease version', () => {
            expect(openRelease('5.11.0-rc.1')).toEqual([`${RELEASES}/tag/v5.11.0-rc.1`]);
        });

        it('has exactly one slash between segments (no "//", no "/releases/v")', () => {
            const [url] = openRelease('5.11.0');
            expect(url.replace(/^https:\/\//, '')).not.toContain('//');
            expect(url).not.toContain('/releases/v');
            expect(url).toContain('/releases/tag/v5.11.0');
        });

        // Documents current behaviour: a feed value that already starts with "v"
        // (semver accepts it, so it reaches versionAvailable) is prefixed again.
        it('documents: a version already starting with "v" yields /tag/vv<version>', () => {
            expect(openRelease('v5.11.0')).toEqual([`${RELEASES}/tag/vv5.11.0`]);
        });

        it('opens nothing when no version is available', () => {
            setPlatform('linux');
            expect(new UpdateNotifier().versionAvailable).toBeUndefined();
            getHandler(OPEN_LINUX_GITHUB_RELEASE)();
            expect(shell.openExternal).not.toHaveBeenCalled();
        });

        it('opens nothing on a non-Linux platform', () => {
            setPlatform('win32');
            const notifier = new UpdateNotifier();
            notifier.versionAvailable = '5.11.0';
            getHandler(OPEN_LINUX_GITHUB_RELEASE)();
            expect(shell.openExternal).not.toHaveBeenCalled();
        });
    });

    describe('Linux update guide', () => {
        it('opens the Sticky Pigeon releases page', () => {
            setPlatform('linux');
            expect(new UpdateNotifier()).toBeDefined();
            getHandler(OPEN_UPDATE_GUIDE)();
            expect(openedURLs()).toEqual([RELEASES]);
        });
    });

    describe('empty store URLs', () => {
        it('OPEN_WINDOWS_STORE on win32 does not open an empty URL and does not throw', () => {
            setPlatform('win32');
            const notifier = new UpdateNotifier();
            notifier.versionAvailable = '5.11.0';

            expect(() => getHandler(OPEN_WINDOWS_STORE)()).not.toThrow();
            expect(shell.openExternal).not.toHaveBeenCalled();
        });

        it('OPEN_MAC_APP_STORE on darwin does not open an empty URL and does not throw', () => {
            setPlatform('darwin');
            const notifier = new UpdateNotifier();
            notifier.versionAvailable = '5.11.0';

            expect(() => getHandler(OPEN_MAC_APP_STORE)()).not.toThrow();
            expect(shell.openExternal).not.toHaveBeenCalled();
        });

        it('store handlers never pass an empty string to shell.openExternal on any platform', () => {
            for (const platform of ['win32', 'darwin', 'linux']) {
                setPlatform(platform);
                expect(new UpdateNotifier()).toBeDefined();
                getHandler(OPEN_WINDOWS_STORE)();
                getHandler(OPEN_MAC_APP_STORE)();
            }
            expect(openedURLs()).not.toContain('');
        });
    });
});

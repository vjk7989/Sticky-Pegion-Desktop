// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {DownloadedItem} from 'types/downloads';

import UpdateAvailable from './UpdateAvailable';

type Element = {
    type: unknown;
    props: Record<string, unknown> & {children: unknown[]};
};

let mockStateIndex = 0;
let mockIsMacAppStoreState = false;
const mockSetState = jest.fn();
const mockEffects: Array<() => void> = [];

jest.mock('react', () => {
    const createElement = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
        type,
        props: {...(props || {}), children},
    });

    // Second useState call in the component is isMacAppStore.
    const useState = (initial: unknown) => {
        const index = mockStateIndex++;
        return [index === 1 ? mockIsMacAppStoreState : initial, mockSetState];
    };
    const useEffect = (effect: () => void) => {
        mockEffects.push(effect);
    };
    return {
        __esModule: true,
        default: {createElement, useState, useEffect},
        createElement,
        useState,
        useEffect,
    };
});

jest.mock('react-intl', () => ({
    FormattedMessage: 'FormattedMessage',
    useIntl: () => ({formatMessage: ({defaultMessage}: {defaultMessage: string}) => defaultMessage}),
}));

jest.mock('../ThreeDotButton', () => ({
    __esModule: true,
    default: 'ThreeDotButton',
}));

jest.mock('../Thumbnail', () => ({
    __esModule: true,
    default: 'Thumbnail',
}));

const desktop = {
    openWindowsStore: jest.fn(),
    downloadUpdateManually: jest.fn(),
    openMacAppStore: jest.fn(),
    openLinuxGitHubRelease: jest.fn(),
    openUpdateGuide: jest.fn(),
    getIsMacAppStore: jest.fn(),
};

const item = {filename: '6.0.0'} as unknown as DownloadedItem;

const setWindow = (platform: string, windowsStore?: boolean) => {
    (globalThis as unknown as {window: unknown}).window = {
        process: {platform, windowsStore, env: {}},
        desktop,
    };
};

const findAll = (node: unknown, predicate: (el: Element) => boolean, found: Element[] = []): Element[] => {
    if (Array.isArray(node)) {
        node.forEach((child) => findAll(child, predicate, found));
    } else if (node && typeof node === 'object' && 'type' in node) {
        const el = node as Element;
        if (predicate(el)) {
            found.push(el);
        }
        findAll(el.props.children, predicate, found);
    }
    return found;
};

const render = (platform: string, windowsStore?: boolean, isMacAppStore = false) => {
    setWindow(platform, windowsStore);
    mockStateIndex = 0;
    mockIsMacAppStoreState = isMacAppStore;
    const tree = UpdateAvailable({item, appName: 'Sticky Pigeon'}) as unknown;
    const [button] = findAll(tree, (el) => el.type === 'button' && el.props.id === 'downloadUpdateButton');
    const [label] = findAll(button.props.children, (el) => el.type === 'FormattedMessage');
    const click = (event?: {preventDefault: jest.Mock}) => (button.props.onClick as (e?: unknown) => void)(event);
    return {tree, button, label, click};
};

const windowsApiCalls = () => desktop.openWindowsStore.mock.calls.length + desktop.downloadUpdateManually.mock.calls.length;

describe('renderer/components/DownloadsDropdown/Update/UpdateAvailable', () => {
    beforeEach(() => {
        mockEffects.length = 0;
        desktop.getIsMacAppStore.mockResolvedValue(false);
    });

    afterAll(() => {
        delete (globalThis as unknown as {window?: unknown}).window;
    });

    describe('win32 Windows Store build (windowsStore true)', () => {
        it('labels the main button "Open Windows Store"', () => {
            const {label} = render('win32', true);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.OpenWindowsStore');
            expect(label.props.defaultMessage).toBe('Open Windows Store');
        });

        it('main button calls openWindowsStore only', () => {
            const {click} = render('win32', true);
            click();
            expect(desktop.openWindowsStore).toHaveBeenCalledTimes(1);
            expect(desktop.downloadUpdateManually).not.toHaveBeenCalled();
            expect(windowsApiCalls()).toBe(1);
        });
    });

    describe('win32 non-store build (windowsStore false)', () => {
        it('labels the main button "Download update"', () => {
            const {label} = render('win32', false);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.DownloadUpdate');
            expect(label.props.defaultMessage).toBe('Download update');
        });

        it('uses the same label as a non-store Mac build', () => {
            const win = render('win32', false).label;
            const mac = render('darwin', false, false).label;
            expect(win.props.id).toBe(mac.props.id);
            expect(win.props.defaultMessage).toBe(mac.props.defaultMessage);
        });

        it('main button calls downloadUpdateManually only', () => {
            const {click} = render('win32', false);
            click();
            expect(desktop.downloadUpdateManually).toHaveBeenCalledTimes(1);
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
            expect(windowsApiCalls()).toBe(1);
        });

        it('treats a missing windowsStore flag (undefined) as non-store', () => {
            const {label, click} = render('win32', undefined);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.DownloadUpdate');
            click();
            expect(desktop.downloadUpdateManually).toHaveBeenCalledTimes(1);
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
        });

        it('prevents the default click action', () => {
            const {click} = render('win32', false);
            const event = {preventDefault: jest.fn()};
            click(event);
            expect(event.preventDefault).toHaveBeenCalledTimes(1);
        });
    });

    describe('win32 "Download installer" sub-button (unchanged)', () => {
        it.each([true, false])('is shown and calls downloadUpdateManually when windowsStore=%s', (windowsStore) => {
            const {tree} = render('win32', windowsStore);
            const links = findAll(tree, (el) => el.type === 'a');
            expect(links).toHaveLength(1);
            (links[0].props.onClick as (e?: unknown) => void)();
            expect(desktop.downloadUpdateManually).toHaveBeenCalledTimes(1);
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
        });

        it('does not ask for the Mac App Store state on win32', () => {
            render('win32', true);
            mockEffects.forEach((effect) => effect());
            expect(desktop.getIsMacAppStore).not.toHaveBeenCalled();
        });
    });

    describe('darwin (unchanged)', () => {
        it('non-store Mac build: "Download update" and downloadUpdateManually', () => {
            const {label, click} = render('darwin', false, false);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.DownloadUpdate');
            click();
            expect(desktop.downloadUpdateManually).toHaveBeenCalledTimes(1);
            expect(desktop.openMacAppStore).not.toHaveBeenCalled();
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
        });

        it('Mac App Store build: "Open Mac App Store" and openMacAppStore', () => {
            const {label, click} = render('darwin', false, true);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.OpenMacAppStore');
            expect(label.props.defaultMessage).toBe('Open Mac App Store');
            click();
            expect(desktop.openMacAppStore).toHaveBeenCalledTimes(1);
            expect(desktop.downloadUpdateManually).not.toHaveBeenCalled();
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
        });

        it('reads the Mac App Store state from getIsMacAppStore', async () => {
            desktop.getIsMacAppStore.mockResolvedValue(true);
            render('darwin', false);
            mockEffects.forEach((effect) => effect());
            expect(desktop.getIsMacAppStore).toHaveBeenCalledTimes(1);
            await Promise.resolve();
            await Promise.resolve();
            expect(mockSetState).toHaveBeenCalledWith(true);
        });

        it('ignores a windowsStore flag on darwin', () => {
            const {label, click} = render('darwin', true, false);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.DownloadUpdate');
            click();
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
            expect(desktop.downloadUpdateManually).toHaveBeenCalledTimes(1);
        });
    });

    describe('linux (unchanged)', () => {
        it.each([false, true])('"View download options" and openLinuxGitHubRelease (windowsStore=%s)', (windowsStore) => {
            const {label, click} = render('linux', windowsStore);
            expect(label.props.id).toBe('renderer.downloadsDropdown.Update.ViewDownloadOptions');
            click();
            expect(desktop.openLinuxGitHubRelease).toHaveBeenCalledTimes(1);
            expect(desktop.openWindowsStore).not.toHaveBeenCalled();
            expect(desktop.downloadUpdateManually).not.toHaveBeenCalled();
        });
    });
});

// Copyright (c) 2016-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import Diagnostics from '.';

jest.mock('app/mainWindow/mainWindow', () => ({}));
jest.mock('common/config', () => ({
    configFilePath: 'mock/config/filepath/',
}));

// The pre-change step list with Step-1 (internetConnection) removed, in order.
const EXPECTED_STEP_NAMES = [
    'diagnostic-Step-0: logConfig',
    'diagnostic-Step-2: configValidation',
    'diagnostic-Step-3: serverConnectivity',
    'diagnostic-Step-4: sessionDataValidation',
    'diagnostic-Step-5: BrowserWindowsChecks',
    'diagnostic-Step-6: PermissionsCheck',
    'diagnostic-Step-7: PerformanceAndMemory',
    'diagnostic-Step-8: LogHeuristics',
    'diagnostic-Step-9: Config',
    'diagnostic-Step-10: CrashReports',
    'diagnostic-Step-11: AuthSSO',
];

// Walk SORTED_STEPS through executeSteps without running any step:
// an invalid step is still recorded in the report with its name and index.
const collectStepNames = async () => {
    const isValidStep = jest.spyOn(Diagnostics, 'isValidStep').mockReturnValue(false);
    try {
        Diagnostics.report = [];
        await Diagnostics.executeSteps();
        return Diagnostics.report.map((entry) => entry.name);
    } finally {
        isValidStep.mockRestore();
        Diagnostics.initializeValues(true);
    }
};

describe('main/diagnostics/index step list', () => {
    it('should have exactly 11 steps', async () => {
        expect(Diagnostics.getStepCount()).toBe(11);
        expect(await collectStepNames()).toHaveLength(11);
    });

    it('should not contain the internet-connection step', async () => {
        const names = await collectStepNames();
        expect(names.some((name) => (/internetConnection/i).test(name))).toBe(false);
        expect(names.some((name) => (/Step-1:/).test(name))).toBe(false);
    });

    it('should keep the remaining step names in their original order', async () => {
        expect(await collectStepNames()).toEqual(EXPECTED_STEP_NAMES);
    });

    it('should index the steps 0..10 contiguously in the report', async () => {
        const isValidStep = jest.spyOn(Diagnostics, 'isValidStep').mockReturnValue(false);
        try {
            Diagnostics.report = [];
            await Diagnostics.executeSteps();
            expect(Diagnostics.report.map((entry) => entry.step)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        } finally {
            isValidStep.mockRestore();
            Diagnostics.initializeValues(true);
        }
    });
});

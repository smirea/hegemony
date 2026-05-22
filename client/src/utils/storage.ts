import { RoleEnum, type RoleName } from 'shared/logic/types';

import createLocalStorage from './createLocalStorage';

export type PlayerView = RoleName | 'table';

type HegemonyLocalStorage = {
	'room-id'?: string;
	'player-name'?: string;
	'selected-role'?: PlayerView;
	'testing-mode'?: boolean;
};

const searchParams = new URLSearchParams(location.search);

export const DEBUG_ID = searchParams.get('DEBUG_ID') || searchParams.get('debug_id') || null;

export const { LS, useLocalStorage } = createLocalStorage<HegemonyLocalStorage>({
	namespace: 'hegemony' + (DEBUG_ID ? '-DEBUG_ID=' + DEBUG_ID : ''),
	getDefaults: () => ({
		'room-id': 'local-table',
		'player-name': DEBUG_ID ? `Tester ${DEBUG_ID}` : 'Player',
		'selected-role': RoleEnum.workingClass,
		'testing-mode': false,
	}),
});

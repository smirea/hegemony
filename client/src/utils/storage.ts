import { debugIdFromSearch } from '@stefan.inc/local-storage';
import { createReactLocalStorage } from '@stefan.inc/local-storage/react';
import { type RoleName } from 'shared/logic/types';

export type PlayerView = RoleName | 'table';

type HegemonyLocalStorage = {
	'room-id'?: string;
	'player-id'?: string;
	'player-name'?: string;
	'selected-role'?: PlayerView;
	'testing-mode'?: boolean;
};

export const DEBUG_ID = debugIdFromSearch();

export const { LS, useLocalStorage } = createReactLocalStorage<HegemonyLocalStorage>({
	namespace: 'hegemony',
	debugId: DEBUG_ID,
	getDefaults: () => ({
		'room-id': 'local-table',
		'player-id': DEBUG_ID ? `debug-${DEBUG_ID}` : crypto.randomUUID(),
		'player-name': DEBUG_ID ? `Tester ${DEBUG_ID}` : 'Player',
		'selected-role': 'table',
		'testing-mode': false,
	}),
});

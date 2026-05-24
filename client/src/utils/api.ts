import type { SerializedGameSnapshot } from 'shared/logic/gameSnapshot';
import type { RoleName } from 'shared/logic/types';

export interface LoggedAction {
	id: number;
	at: string;
	role?: string;
	type: string;
	label: string;
	payload?: unknown;
}

export interface ActionSession {
	id: string;
	createdAt: string;
	playerCount: number;
	actions: LoggedAction[];
}

export interface RoomPlayer {
	id: string;
	name: string;
	role: RoleName | null;
	joinedAt: string;
	updatedAt: string;
}

export interface GameRoom {
	id: string;
	createdAt: string;
	updatedAt: string;
	playerCount: number;
	sessionId: string;
	session: ActionSession | null;
	players: RoomPlayer[];
	revision: number;
	updatedBy: string | null;
	gameSnapshot: SerializedGameSnapshot | null;
	phaseEvents: unknown[];
}

const apiBase = '/api';

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
	const response = await fetch(apiBase + path, {
		...init,
		headers: {
			'content-type': 'application/json',
			...init?.headers,
		},
	});
	const data = await response.json();
	if (!response.ok || data.ok === false) throw new Error(data.error ?? `Request failed: ${response.status}`);
	return data;
}

export async function createActionSession(playerCount: number) {
	const data = await apiJson<{ session: ActionSession }>('/sessions', {
		method: 'POST',
		body: JSON.stringify({ playerCount }),
	});
	return data.session;
}

export async function logSessionAction(
	sessionId: string,
	action: Omit<LoggedAction, 'id' | 'at'>,
): Promise<LoggedAction> {
	const data = await apiJson<{ action: LoggedAction }>(`/sessions/${sessionId}/actions`, {
		method: 'POST',
		body: JSON.stringify(action),
	});
	return data.action;
}

export async function getSessionActions(sessionId: string) {
	const data = await apiJson<{ actions: LoggedAction[] }>(`/sessions/${sessionId}/actions`);
	return data.actions;
}

export async function joinRoom(input: {
	roomId: string;
	playerId: string;
	playerName: string;
	role: RoleName | null;
	playerCount: number;
}) {
	const data = await apiJson<{ room: GameRoom }>(`/rooms/${encodeURIComponent(input.roomId)}/join`, {
		method: 'POST',
		body: JSON.stringify({
			playerId: input.playerId,
			playerName: input.playerName,
			role: input.role,
			playerCount: input.playerCount,
		}),
	});
	return data.room;
}

export async function getRoom(roomId: string) {
	const data = await apiJson<{ room: GameRoom }>(`/rooms/${encodeURIComponent(roomId)}`);
	return data.room;
}

export async function updateRoomState(input: {
	roomId: string;
	playerId: string;
	gameSnapshot: SerializedGameSnapshot;
	phaseEvents: unknown[];
	resetSession?: boolean;
}) {
	const data = await apiJson<{ room: GameRoom }>(`/rooms/${encodeURIComponent(input.roomId)}/state`, {
		method: 'PUT',
		body: JSON.stringify({
			playerId: input.playerId,
			gameSnapshot: input.gameSnapshot,
			phaseEvents: input.phaseEvents,
			resetSession: input.resetSession,
		}),
	});
	return data.room;
}

export function assetUrl(path: string | null | undefined) {
	if (!path) return null;
	return `${apiBase}/assets/${path}`;
}
